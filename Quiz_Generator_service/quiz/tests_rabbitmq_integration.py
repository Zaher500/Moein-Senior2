import json
import os
import uuid
from time import monotonic, sleep
from unittest.mock import patch

import pika

from django.conf import settings
from django.test import TransactionTestCase, override_settings

from quiz.models import Quiz
from quiz.management.commands.run_quiz_worker import Command


@override_settings(
    QUIZ_PROCESSING_HEARTBEAT_INTERVAL=1,
    QUIZ_PROCESSING_LEASE_TIMEOUT=4,
    QUIZ_RECOVERY_INTERVAL=1,
)
class RabbitMQIntegrationTests(TransactionTestCase):

    def test_slow_generation_preserves_connection_and_lease(self):

        if os.getenv("RUN_RABBITMQ_INTEGRATION") != "1":
            self.skipTest("RabbitMQ integration is opt-in")

        queue_name = f"quiz_integration_{uuid.uuid4().hex}"

        quiz = Quiz.objects.create(
            student_id=uuid.uuid4(),
            title="RabbitMQ integration test",
            source="EXISTING",
            status="PENDING",
            num_questions=1,
            difficulty=3,
        )

        payload = {
            "quiz_id": str(quiz.pk),
            "student_id": str(quiz.student_id),
            "text": "Unit testing verifies individual units.",
            "num_questions": 1,
            "question_mode": "mcq",
            "difficulty": 3,
        }

        credentials = pika.PlainCredentials(
            settings.RABBITMQ_USER,
            settings.RABBITMQ_PASSWORD,
        )

        params = pika.ConnectionParameters(
            host=settings.RABBITMQ_HOST,
            port=settings.RABBITMQ_PORT,
            credentials=credentials,
            heartbeat=4,
            blocked_connection_timeout=10,
        )

        real_connection = pika.BlockingConnection
        publisher = real_connection(params)

        observations = []
        ack_calls = []
        timed_out = []

        def slow_generation(**kwargs):
            deadline = monotonic() + 20

            while monotonic() < deadline:
                quiz.refresh_from_db()

                observations.append((
                    quiz.status,
                    quiz.processing_heartbeat_at,
                ))

                sleep(1)

            return "mock response", [
                {
                    "question_type": "MCQ",
                    "question_text": "What does unit testing verify?",
                    "options": [
                        "A. Individual units",
                        "B. Networks",
                        "C. Databases",
                        "D. Operating systems",
                    ],
                    "correct_answer": "A. Individual units",
                    "explanation": "Unit tests verify individual units.",
                    "topic": "Unit Testing",
                }
            ]

        def worker_connection(*args, **kwargs):
            connection = real_connection(params)
            original_channel = connection.channel

            def open_channel(*args, **kwargs):
                channel = original_channel(*args, **kwargs)
                original_ack = channel.basic_ack

                def acknowledge(*args, **kwargs):
                    original_ack(*args, **kwargs)
                    ack_calls.append(1)
                    channel.stop_consuming()

                def timeout():
                    timed_out.append(True)
                    if channel.is_open:
                        channel.stop_consuming()

                channel.basic_ack = acknowledge
                connection.call_later(45, timeout)

                return channel

            connection.channel = open_channel
            return connection

        try:
            publisher_channel = publisher.channel()

            publisher_channel.queue_declare(
                queue=queue_name,
                durable=True,
            )

            publisher_channel.confirm_delivery()

            publisher_channel.basic_publish(
                exchange="",
                routing_key=queue_name,
                body=json.dumps(payload),
            )

            # Publishing is complete. Do not leave an idle
            # connection open during the slow generation.
            publisher.close()

            with override_settings(
                RABBITMQ_QUEUE=queue_name,
            ), patch(
                "quiz.management.commands.run_quiz_worker.pika.BlockingConnection",
                side_effect=worker_connection,
            ), patch(
                "quiz.management.commands.run_quiz_worker.generate_quiz",
                side_effect=slow_generation,
            ) as mock_generate, patch(
                "quiz.management.commands.run_quiz_worker.store_llm_response",
            ):
                started = monotonic()

                Command().handle()

                elapsed = monotonic() - started

            quiz.refresh_from_db()

            self.assertFalse(timed_out)
            self.assertGreaterEqual(elapsed, 20)
            self.assertEqual(mock_generate.call_count, 1)
            self.assertEqual(ack_calls, [1])

            self.assertEqual(quiz.status, "READY")
            self.assertEqual(quiz.questions.count(), 1)
            self.assertIsNone(quiz.processing_token)
            self.assertIsNone(quiz.processing_heartbeat_at)
            self.assertIsNone(quiz.error_code)

            self.assertGreaterEqual(len(observations), 10)

            self.assertTrue(all(
                status == "PROCESSING"
                for status, heartbeat in observations
            ))

            heartbeats = {
                heartbeat
                for status, heartbeat in observations
                if heartbeat is not None
            }

            self.assertGreaterEqual(len(heartbeats), 3)

            # Use a fresh connection for queue verification.
            publisher = real_connection(params)
            publisher_channel = publisher.channel()

            # Verify that the message was not requeued.
            method, _, _ = publisher_channel.basic_get(
                queue=queue_name,
                auto_ack=False,
            )

            self.assertIsNone(method)

            print(f"\nGeneration duration: {elapsed:.2f}s")
            print(f"Observed heartbeat values: {len(heartbeats)}")
            print("RabbitMQ connection: SURVIVED")
            print("Database lease: PRESERVED")
            print("Quiz final status: READY")
            print("ACK and empty queue: VERIFIED")
            print("Real LLM calls: 0")

        finally:
            try:
                if not publisher.is_open:
                    publisher = real_connection(params)

                cleanup_channel = publisher.channel()
                cleanup_channel.queue_delete(queue=queue_name)

            finally:
                if publisher.is_open:
                    publisher.close()
