import json
import uuid
from unittest.mock import patch

from django.test import TestCase

from quiz.models import Quiz
from quiz.management.commands.run_quiz_worker import Command
from quiz.services.generation_errors import ModelTimeoutError


WORKER = "quiz.management.commands.run_quiz_worker"


class WorkerModelTimeoutTests(TestCase):

    def test_model_timeout_marks_quiz_failed(self):
        quiz = Quiz.objects.create(
            student_id=uuid.uuid4(),
            title="Model timeout test",
            source="EXISTING",
            status="PENDING",
            num_questions=1,
            difficulty=3,
        )

        body = json.dumps({
            "quiz_id": str(quiz.pk),
            "student_id": str(quiz.student_id),
            "text": "Test lecture content",
            "num_questions": 1,
            "question_mode": "mcq",
            "difficulty": 3,
        }).encode("utf-8")

        with patch(
            f"{WORKER}.LeaseHeartbeat"
        ) as mock_heartbeat, patch(
            f"{WORKER}.generate_quiz",
            side_effect=ModelTimeoutError(
                "Simulated provider timeout"
            ),
        ) as mock_generate:

            Command().process_message(body)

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

        mock_generate.assert_called_once()
        mock_heartbeat.return_value.start.assert_called_once()
        mock_heartbeat.return_value.stop.assert_called_once()
