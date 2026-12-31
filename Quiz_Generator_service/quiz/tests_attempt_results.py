from quiz.gateway_test_helpers import (
    GatewayAPIClient,
    gateway_test_settings,
)

import uuid

from django.test import TestCase
from django.urls import reverse
from django.utils import timezone
from rest_framework.test import APIClient

from quiz.models import Quiz, Question, QuizAttempt, Answer
from quiz.services.attempt_result_service import build_attempt_result


@gateway_test_settings
class QuizAttemptResultAPITests(TestCase):
    client_class = GatewayAPIClient

    def setUp(self):
        self.client = GatewayAPIClient()
        self.student_id = uuid.uuid4()
        self.other_student_id = uuid.uuid4()

        self.headers = {
            "HTTP_X_STUDENT_ID": str(self.student_id)
        }

        self.quiz = Quiz.objects.create(
            student_id=self.student_id,
            title="Database Quiz",
            source="EXISTING",
            status="READY",
            num_questions=3,
            difficulty=3,
        )

        self.q3 = Question.objects.create(
            quiz=self.quiz,
            question_type="TRUE_FALSE",
            question_text="SQL is a database.",
            correct_answer="False",
            explanation="SQL is a query language.",
            order=3,
        )

        self.q1 = Question.objects.create(
            quiz=self.quiz,
            question_type="MCQ",
            question_text="What does SQL stand for?",
            options="Structured Query Language|B|C|D",
            correct_answer="Structured Query Language",
            explanation="SQL stands for Structured Query Language.",
            order=1,
        )

        self.q2 = Question.objects.create(
            quiz=self.quiz,
            question_type="TRUE_FALSE",
            question_text="SQL supports queries.",
            correct_answer="True",
            explanation="SQL supports database queries.",
            order=2,
        )

        self.attempt = QuizAttempt.objects.create(
            quiz=self.quiz,
            student_id=self.student_id,
            status="SUBMITTED",
            score=1,
            total=3,
            submitted_at=timezone.now(),
        )

        Answer.objects.create(
            attempt=self.attempt,
            question=self.q1,
            selected_answer="Structured Query Language",
            is_correct=True,
        )

        Answer.objects.create(
            attempt=self.attempt,
            question=self.q2,
            selected_answer="False",
            is_correct=False,
        )

        self.url = reverse(
            "quiz_attempt_result",
            kwargs={"attempt_id": self.attempt.attempt_id},
        )

    def get_result(self):
        response = self.client.get(
            self.url,
            **self.headers,
        )
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.data["success"])
        return response.data["data"]

    def test_submitted_attempt_result(self):
        data = self.get_result()

        self.assertEqual(
            data["attempt_id"],
            str(self.attempt.attempt_id),
        )
        self.assertEqual(
            data["quiz_id"],
            str(self.quiz.quiz_id),
        )
        self.assertEqual(data["title"], self.quiz.title)
        self.assertEqual(data["score"], 1)
        self.assertEqual(data["total"], 3)
        self.assertEqual(data["percentage"], 33.33)
        self.assertIsNotNone(data["submitted_at"])

    def test_missing_student_header(self):
        response = self.client.get(self.url)
        self.assertEqual(response.status_code, 400)

    def test_invalid_student_header(self):
        response = self.client.get(
            self.url,
            HTTP_X_STUDENT_ID="invalid",
        )
        self.assertEqual(response.status_code, 400)

    def test_nonexistent_attempt(self):
        url = reverse(
            "quiz_attempt_result",
            kwargs={"attempt_id": uuid.uuid4()},
        )
        response = self.client.get(url, **self.headers)
        self.assertEqual(response.status_code, 404)
        self.assertFalse(response.data["success"])

    def test_other_student_cannot_access_result(self):
        response = self.client.get(
            self.url,
            HTTP_X_STUDENT_ID=str(self.other_student_id),
        )
        self.assertEqual(response.status_code, 404)
        self.assertFalse(response.data["success"])

    def test_inconsistent_quiz_ownership_is_rejected(self):
        self.quiz.student_id = self.other_student_id
        self.quiz.save(update_fields=["student_id"])

        response = self.client.get(
            self.url,
            **self.headers,
        )
        self.assertEqual(response.status_code, 404)

    def test_unfinished_attempt_does_not_expose_answers(self):
        self.attempt.status = "IN_PROGRESS"
        self.attempt.submitted_at = None
        self.attempt.save(
            update_fields=["status", "submitted_at"]
        )

        response = self.client.get(
            self.url,
            **self.headers,
        )

        self.assertEqual(response.status_code, 409)
        self.assertFalse(response.data["success"])
        self.assertNotIn(
            "correct_answer",
            response.content.decode(),
        )
        self.assertNotIn(
            "explanation",
            response.content.decode(),
        )

    def test_service_rejects_unsubmitted_attempt(self):
        self.attempt.status = "IN_PROGRESS"

        with self.assertRaises(ValueError):
            build_attempt_result(self.attempt)

    def test_every_question_is_returned_in_order(self):
        results = self.get_result()["results"]

        self.assertEqual(len(results), 3)
        self.assertEqual(
            [item["question_id"] for item in results],
            [
                str(self.q1.question_id),
                str(self.q2.question_id),
                str(self.q3.question_id),
            ],
        )
        self.assertEqual(
            [item["order"] for item in results],
            [1, 2, 3],
        )

    def test_unanswered_question_representation(self):
        result = self.get_result()["results"][2]

        self.assertIsNone(result["selected_answer"])
        self.assertFalse(result["is_correct"])
        self.assertEqual(result["correct_answer"], "False")
        self.assertEqual(
            result["explanation"],
            self.q3.explanation,
        )

    def test_question_types_and_options(self):
        results = self.get_result()["results"]

        self.assertEqual(
            results[0]["question_type"],
            "MCQ",
        )
        self.assertEqual(
            results[0]["options"],
            ["Structured Query Language", "B", "C", "D"],
        )
        self.assertEqual(
            results[1]["question_type"],
            "TRUE_FALSE",
        )
        self.assertEqual(results[1]["options"], [])

    def test_stored_grading_is_not_recalculated(self):
        Answer.objects.filter(
            attempt=self.attempt,
            question=self.q1,
        ).update(is_correct=False)

        data = self.get_result()

        self.assertFalse(data["results"][0]["is_correct"])
        self.assertEqual(data["score"], 1)
        self.assertEqual(data["percentage"], 33.33)

    def test_result_retrieval_does_not_modify_database(self):
        before_answers = Answer.objects.count()
        before_attempts = QuizAttempt.objects.count()
        before_updated_at = self.attempt.updated_at

        self.get_result()
        self.get_result()

        self.attempt.refresh_from_db()

        self.assertEqual(Answer.objects.count(), before_answers)
        self.assertEqual(
            QuizAttempt.objects.count(),
            before_attempts,
        )
        self.assertEqual(
            self.attempt.updated_at,
            before_updated_at,
        )

    def test_submit_and_get_return_same_complete_result(self):
        attempt = QuizAttempt.objects.create(
            quiz=self.quiz,
            student_id=self.student_id,
            status="IN_PROGRESS",
            score=0,
            total=3,
        )

        Answer.objects.create(
            attempt=attempt,
            question=self.q1,
            selected_answer="Structured Query Language",
        )

        submit_url = reverse(
            "quiz_submit",
            kwargs={"quiz_id": self.quiz.quiz_id},
        )

        submitted = self.client.post(
            submit_url,
            {},
            format="json",
            **self.headers,
        )

        self.assertEqual(submitted.status_code, 201)

        result_url = reverse(
            "quiz_attempt_result",
            kwargs={"attempt_id": attempt.attempt_id},
        )

        retrieved = self.client.get(
            result_url,
            **self.headers,
        )

        self.assertEqual(retrieved.status_code, 200)

        submit_data = submitted.json()["data"]
        result_data = retrieved.json()["data"]

        self.assertEqual(submit_data, result_data)
        self.assertEqual(len(submit_data["results"]), 3)
        self.assertEqual(submit_data["score"], 1)
        self.assertEqual(submit_data["percentage"], 33.33)

        self.assertIsNone(
            submit_data["results"][1]["selected_answer"]
        )
        self.assertIsNone(
            submit_data["results"][2]["selected_answer"]
        )

        self.assertEqual(attempt.answers.count(), 1)
