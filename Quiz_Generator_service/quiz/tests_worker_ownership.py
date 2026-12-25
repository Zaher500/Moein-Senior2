import json
import uuid
from datetime import timedelta
from io import BytesIO
from types import SimpleNamespace
from unittest.mock import patch

from django.test import TestCase, override_settings
from django.utils import timezone

from quiz.models import Quiz, Question
from quiz.management.commands.run_quiz_worker import Command
from quiz.services.processing_lease_service import (
    recover_stale_quizzes,
)


WORKER = "quiz.management.commands.run_quiz_worker"


@override_settings(
    QUIZ_PROCESSING_HEARTBEAT_INTERVAL=15,
    QUIZ_PROCESSING_LEASE_TIMEOUT=120,
)
class WorkerOwnershipLossTests(TestCase):

    def setUp(self):
        self.student_id = uuid.uuid4()

    def create_quiz(self, source="EXISTING"):
        return Quiz.objects.create(
            student_id=self.student_id,
            title="Worker Ownership Test",
            source=source,
            status="PENDING",
            num_questions=1,
            difficulty=3,
        )

    def expire_and_recover(self, quiz):
        quiz.refresh_from_db()

        self.assertEqual(quiz.status, "PROCESSING")
        self.assertIsNotNone(quiz.processing_token)

        Quiz.objects.filter(pk=quiz.pk).update(
            processing_heartbeat_at=(
                timezone.now() - timedelta(seconds=121)
            )
        )

        recovered = recover_stale_quizzes(
            Quiz.objects.filter(pk=quiz.pk)
        )

        self.assertEqual(recovered, 1)

    def generated_question(self):
        return {
            "question_type": "TRUE_FALSE",
            "question_text": "Late generated question",
            "options": "",
            "correct_answer": "True",
            "explanation": "Test explanation",
            "topic": "Testing",
        }

    def run_worker(self, quiz, mock_connection):
        channel = (
            mock_connection.return_value.channel.return_value
        )

        connection_patcher = patch("quiz.management.commands.run_quiz_worker.close_old_connections")
        connection_patcher.start()
        self.addCleanup(connection_patcher.stop)
        recovery_patcher = patch(
            "quiz.management.commands.run_quiz_worker.PeriodicQuizRecovery"
        )
        recovery_patcher.start()
        self.addCleanup(recovery_patcher.stop)
        from quiz.worker_test_helpers import InlineExecutor

        connection = mock_connection.return_value
        connection.add_callback_threadsafe.side_effect = (
            lambda callback: callback()
        )

        with patch(
            "quiz.management.commands.run_quiz_worker.ThreadPoolExecutor",
            InlineExecutor,
        ), patch(
            "quiz.management.commands.run_quiz_worker.close_old_connections",
        ):
            Command().handle()

        callback = channel.basic_consume.call_args.kwargs[
            "on_message_callback"
        ]

        payload = {
            "quiz_id": str(quiz.pk),
            "student_id": str(self.student_id),
            "source_type": quiz.source,
            "text": "Valid lecture content",
            "num_questions": 1,
            "question_mode": "true_false",
            "difficulty": 3,
        }

        callback(
            channel,
            SimpleNamespace(delivery_tag=1001),
            None,
            json.dumps(payload).encode("utf-8"),
        )

        channel.basic_ack.assert_called_once_with(
            delivery_tag=1001
        )

    def assert_timed_out(self, quiz):
        quiz.refresh_from_db()

        self.assertEqual(quiz.status, "FAILED")
        self.assertEqual(quiz.error_code, "timed_out")
        self.assertEqual(
            quiz.error,
            "Quiz generation timed out.",
        )
        self.assertIsNone(quiz.processing_token)
        self.assertIsNone(quiz.processing_heartbeat_at)
        self.assertEqual(quiz.questions.count(), 0)

    @patch(WORKER + ".store_llm_response")
    @patch(WORKER + ".generate_quiz")
    @patch(WORKER + ".pika.BlockingConnection")
    def test_late_success_cannot_overwrite_recovered_quiz(
        self, mock_connection, mock_generate, mock_store
    ):
        quiz = self.create_quiz()

        def generate(**kwargs):
            self.expire_and_recover(quiz)
            return "raw response", [self.generated_question()]

        mock_generate.side_effect = generate

        self.run_worker(quiz, mock_connection)

        self.assert_timed_out(quiz)
        mock_generate.assert_called_once()
        mock_store.assert_not_called()

    @patch(WORKER + ".store_llm_response")
    @patch(WORKER + ".generate_quiz")
    @patch(WORKER + ".pika.BlockingConnection")
    def test_late_exception_preserves_timeout_error(
        self, mock_connection, mock_generate, mock_store
    ):
        quiz = self.create_quiz()

        def generate(**kwargs):
            self.expire_and_recover(quiz)
            raise RuntimeError("Late model failure")

        mock_generate.side_effect = generate

        self.run_worker(quiz, mock_connection)

        self.assert_timed_out(quiz)
        mock_generate.assert_called_once()
        mock_store.assert_not_called()

    @patch("quiz.services.exam_staging.cleanup_exam_staging")
    @patch("quiz.services.exam_staging.open_staged_exam_lecture_file")
    @patch(WORKER + ".store_llm_response")
    @patch(WORKER + ".generate_exam_questions")
    @patch(WORKER + ".extract_text_from_file")
    @patch(WORKER + ".pika.BlockingConnection")
    def test_stale_exam_worker_cannot_cleanup_staging(
        self,
        mock_connection,
        mock_extract,
        mock_generate,
        mock_store,
        mock_open,
        mock_cleanup,
    ):
        quiz = self.create_quiz(source="EXAM")
        lecture_id = str(uuid.uuid4())

        quiz.exam_lecture_ids = [lecture_id]
        quiz.save(update_fields=["exam_lecture_ids"])

        mock_open.return_value = (
            BytesIO(b"lecture content"),
            "lecture.pdf",
        )

        mock_extract.return_value = "Valid lecture text"

        def generate(**kwargs):
            self.expire_and_recover(quiz)

            question = self.generated_question()
            question["source_lecture_id"] = lecture_id

            return {"lecture": "raw"}, [question]

        mock_generate.side_effect = generate

        self.run_worker(quiz, mock_connection)

        self.assert_timed_out(quiz)
        mock_generate.assert_called_once()
        mock_store.assert_not_called()
        mock_cleanup.assert_not_called()

    @patch(WORKER + ".store_llm_response")
    @patch(WORKER + ".generate_quiz")
    @patch(WORKER + ".pika.BlockingConnection")
    def test_wrong_token_cannot_replace_questions(
        self, mock_connection, mock_generate, mock_store
    ):
        quiz = self.create_quiz()
        new_token = uuid.uuid4()

        original = Question.objects.create(
            quiz=quiz,
            question_type="TRUE_FALSE",
            question_text="Original question",
            correct_answer="True",
            explanation="Original explanation",
            order=1,
        )

        def generate(**kwargs):
            quiz.refresh_from_db()

            self.assertEqual(quiz.status, "PROCESSING")
            self.assertIsNotNone(quiz.processing_token)
            self.assertNotEqual(
                quiz.processing_token,
                new_token,
            )

            Quiz.objects.filter(pk=quiz.pk).update(
                processing_token=new_token,
                processing_heartbeat_at=timezone.now(),
            )

            return "raw response", [self.generated_question()]

        mock_generate.side_effect = generate

        self.run_worker(quiz, mock_connection)

        quiz.refresh_from_db()

        self.assertEqual(quiz.status, "PROCESSING")
        self.assertEqual(quiz.processing_token, new_token)
        self.assertEqual(quiz.questions.count(), 1)
        self.assertTrue(
            Question.objects.filter(pk=original.pk).exists()
        )

        mock_generate.assert_called_once()
        mock_store.assert_not_called()
