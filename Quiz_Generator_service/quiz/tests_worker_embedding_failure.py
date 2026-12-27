import json
import uuid
from unittest.mock import patch

from django.test import TestCase

from quiz.management.commands.run_quiz_worker import Command
from quiz.models import Quiz
from quiz.services.generation_errors import QuizGenerationError
from quiz.services.public_error_service import get_public_quiz_error


WORKER = "quiz.management.commands.run_quiz_worker"
GENERATOR = "quiz.services.quiz_generator"
DEDUPLICATOR = "quiz.services.question_deduplicator"


class WorkerEmbeddingFailureTests(TestCase):
    def test_embedding_failure_marks_quiz_failed(self):
        quiz = Quiz.objects.create(
            student_id=uuid.uuid4(),
            title="Embedding failure test",
            source="EXISTING",
            status="PENDING",
            num_questions=2,
            difficulty=3,
        )

        body = json.dumps(
            {
                "quiz_id": str(quiz.pk),
                "student_id": str(quiz.student_id),
                "text": "Test lecture content about software engineering.",
                "num_questions": 2,
                "question_mode": "true_false",
                "difficulty": 3,
            }
        ).encode("utf-8")

        questions = [
            {
                "question_type": "TRUE_FALSE",
                "question_text": "An API connects software components.",
                "correct_answer": "true",
                "explanation": "APIs enable communication.",
                "topic": "API",
            },
            {
                "question_type": "TRUE_FALSE",
                "question_text": "Unit testing verifies individual units.",
                "correct_answer": "true",
                "explanation": "Unit tests verify individual components.",
                "topic": "Testing",
            },
        ]

        with (
            patch(f"{WORKER}.LeaseHeartbeat") as mock_heartbeat,
            patch(
                f"{GENERATOR}._generate_quiz_batch",
                return_value=("raw-response", questions),
            ) as mock_generate,
            patch(
                f"{DEDUPLICATOR}.encode_questions",
                side_effect=RuntimeError("INTERNAL_EMBEDDING_FAILURE"),
            ) as mock_encoder,
            patch(f"{WORKER}.store_llm_response") as mock_store,
        ):
            Command().process_message(body)

        quiz.refresh_from_db()

        self.assertEqual(quiz.status, "FAILED")
        self.assertEqual(quiz.error_code, "generation_failed")
        self.assertEqual(
            quiz.error,
            QuizGenerationError.public_message,
        )

        self.assertIsNone(quiz.processing_token)
        self.assertIsNone(quiz.processing_heartbeat_at)
        self.assertEqual(quiz.questions.count(), 0)

        public_error = get_public_quiz_error(quiz)

        self.assertEqual(
            public_error,
            {
                "error": QuizGenerationError.public_message,
                "error_code": "generation_failed",
            },
        )

        self.assertNotIn(
            "INTERNAL_EMBEDDING_FAILURE",
            str(public_error),
        )

        mock_generate.assert_called_once()
        mock_encoder.assert_called_once()
        mock_store.assert_not_called()

        mock_heartbeat.return_value.start.assert_called_once()
        mock_heartbeat.return_value.stop.assert_called_once()
