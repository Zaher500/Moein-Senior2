import json
import uuid
from unittest.mock import Mock, patch

from django.db import OperationalError, InterfaceError
from django.test import TestCase

from quiz.models import Quiz
from quiz.management.commands.run_quiz_worker import Command


WORKER = "quiz.management.commands.run_quiz_worker"


class WorkerDatabaseFailureTests(TestCase):

    def setUp(self):
        self.command = Command()

        self.quiz = Quiz.objects.create(
            student_id=uuid.uuid4(),
            title="Database failure test",
            source="EXISTING",
            status="PENDING",
            num_questions=1,
            difficulty=3,
        )

        self.body = json.dumps({
            "quiz_id": str(self.quiz.pk),
            "student_id": str(self.quiz.student_id),
            "text": "Test lecture content",
            "num_questions": 1,
            "difficulty": 3,
        }).encode("utf-8")

        self.connection = Mock()
        self.channel = Mock()
        self.channel.is_open = True

        self.connection.add_callback_threadsafe.side_effect = (
            lambda callback: callback()
        )

    def deliver(self, body=None):
        with patch(
            f"{WORKER}.close_old_connections"
        ), patch(
            f"{WORKER}.sleep"
        ) as mock_sleep:

            self.command.process_delivery(
                self.connection,
                self.channel,
                42,
                self.body if body is None else body,
            )

        return mock_sleep

    def assert_requeued(self, mock_sleep):
        self.channel.basic_ack.assert_not_called()

        self.channel.basic_nack.assert_called_once_with(
            delivery_tag=42,
            requeue=True,
        )

        mock_sleep.assert_called_once_with(5)

    def test_operational_error_before_claim_requeues(self):
        with patch(
            f"{WORKER}.claim_quiz",
            side_effect=OperationalError("Simulated DB outage"),
        ), patch(
            f"{WORKER}.generate_quiz"
        ) as mock_generate:

            mock_sleep = self.deliver()

        self.assert_requeued(mock_sleep)

        self.quiz.refresh_from_db()
        self.assertEqual(self.quiz.status, "PENDING")
        self.assertIsNone(self.quiz.processing_token)
        mock_generate.assert_not_called()

    def test_interface_error_before_claim_requeues(self):
        with patch(
            f"{WORKER}.claim_quiz",
            side_effect=InterfaceError("Simulated connection loss"),
        ):
            mock_sleep = self.deliver()

        self.assert_requeued(mock_sleep)

        self.quiz.refresh_from_db()
        self.assertEqual(self.quiz.status, "PENDING")

    def test_database_error_after_claim_preserves_lease(self):
        with patch(
            f"{WORKER}.LeaseHeartbeat"
        ) as mock_heartbeat, patch(
            f"{WORKER}.generate_quiz",
            side_effect=OperationalError("Simulated DB failure"),
        ):
            mock_sleep = self.deliver()

        self.assert_requeued(mock_sleep)

        self.quiz.refresh_from_db()

        self.assertEqual(self.quiz.status, "PROCESSING")
        self.assertIsNotNone(self.quiz.processing_token)
        self.assertIsNotNone(self.quiz.processing_heartbeat_at)
        self.assertEqual(self.quiz.questions.count(), 0)

        mock_heartbeat.return_value.stop.assert_called_once()

    def test_invalid_json_is_not_requeued(self):
        mock_sleep = self.deliver(b"invalid-json")

        self.channel.basic_ack.assert_not_called()

        self.channel.basic_nack.assert_called_once_with(
            delivery_tag=42,
            requeue=False,
        )

        mock_sleep.assert_not_called()

    def test_duplicate_ready_quiz_is_acknowledged(self):
        self.quiz.status = "READY"
        self.quiz.save(update_fields=["status"])

        with patch(
            f"{WORKER}.generate_quiz"
        ) as mock_generate:
            mock_sleep = self.deliver()

        self.channel.basic_ack.assert_called_once_with(
            delivery_tag=42
        )

        self.channel.basic_nack.assert_not_called()
        mock_generate.assert_not_called()
        mock_sleep.assert_not_called()
