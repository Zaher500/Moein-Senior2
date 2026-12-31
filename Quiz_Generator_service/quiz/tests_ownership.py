from quiz.gateway_test_helpers import (
    GatewayAPIClient,
    gateway_test_settings,
)

import uuid
from unittest.mock import patch

from django.test import TestCase
from django.urls import reverse
from rest_framework.test import APIClient

from .models import Answer, Quiz, Question, QuizAttempt


@gateway_test_settings
class QuizOwnershipAPITests(TestCase):
    client_class = GatewayAPIClient

    def setUp(self):
        self.client = GatewayAPIClient()

        self.owner_id = uuid.uuid4()
        self.other_id = uuid.uuid4()
        self.lecture_id = uuid.uuid4()
        self.course_id = uuid.uuid4()

        self.owner_headers = {
            "HTTP_X_STUDENT_ID": str(self.owner_id)
        }

        self.other_headers = {
            "HTTP_X_STUDENT_ID": str(self.other_id)
        }

        self.quiz = Quiz.objects.create(
            student_id=self.owner_id,
            lecture_id=self.lecture_id,
            course_id=self.course_id,
            title="Owner Quiz",
            source="EXISTING",
            status="READY",
            num_questions=1,
            difficulty=3,
        )

        self.other_quiz = Quiz.objects.create(
            student_id=self.other_id,
            lecture_id=self.lecture_id,
            course_id=self.course_id,
            title="Other Student Quiz",
            source="EXISTING",
            status="READY",
            num_questions=1,
            difficulty=3,
        )

        self.question = Question.objects.create(
            quiz=self.quiz,
            question_type="TRUE_FALSE",
            question_text="Test question",
            correct_answer="True",
            explanation="Test explanation",
            order=1,
        )

        kwargs = {"quiz_id": self.quiz.quiz_id}

        self.detail_url = reverse("quiz_detail", kwargs=kwargs)
        self.status_url = reverse("quiz_status", kwargs=kwargs)
        self.start_url = reverse("quiz_attempt_start", kwargs=kwargs)
        self.submit_url = reverse("quiz_submit", kwargs=kwargs)

        self.lecture_url = reverse(
            "quiz_by_lecture",
            kwargs={"lecture_id": self.lecture_id},
        )

        self.in_progress_url = reverse(
            "quiz_in_progress_attempts"
        )

    def test_owner_can_fetch_quiz(self):
        response = self.client.get(
            self.detail_url, **self.owner_headers
        )
        self.assertEqual(response.status_code, 200)

    def test_other_student_cannot_fetch_quiz(self):
        response = self.client.get(
            self.detail_url, **self.other_headers
        )
        self.assertEqual(response.status_code, 404)

    def test_owner_can_fetch_status(self):
        response = self.client.get(
            self.status_url, **self.owner_headers
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["data"]["status"], "READY")

    def test_other_student_cannot_fetch_status(self):
        response = self.client.get(
            self.status_url, **self.other_headers
        )
        self.assertEqual(response.status_code, 404)

    @patch("quiz.views.MongoClient")
    def test_other_student_cannot_delete_quiz(self, mock_mongo):
        response = self.client.delete(
            self.detail_url, **self.other_headers
        )

        self.assertEqual(response.status_code, 404)
        self.assertTrue(
            Quiz.objects.filter(pk=self.quiz.pk).exists()
        )
        self.assertTrue(
            Question.objects.filter(pk=self.question.pk).exists()
        )
        mock_mongo.assert_not_called()

    @patch("quiz.views.MongoClient")
    def test_owner_can_delete_quiz(self, mock_mongo):
        response = self.client.delete(
            self.detail_url, **self.owner_headers
        )

        self.assertEqual(response.status_code, 204)
        self.assertFalse(
            Quiz.objects.filter(pk=self.quiz.pk).exists()
        )
        self.assertTrue(
            Quiz.objects.filter(pk=self.other_quiz.pk).exists()
        )

    def test_lecture_quizzes_are_isolated_by_student(self):
        for headers, expected_quiz in (
            (self.owner_headers, self.quiz),
            (self.other_headers, self.other_quiz),
        ):
            with self.subTest(student=headers):
                response = self.client.get(
                    self.lecture_url, **headers
                )

                self.assertEqual(response.status_code, 200)
                self.assertEqual(len(response.data["data"]), 1)
                self.assertEqual(
                    str(response.data["data"][0]["quiz_id"]),
                    str(expected_quiz.quiz_id),
                )

    def test_lecture_without_owned_quizzes_returns_empty_list(self):
        response = self.client.get(
            self.lecture_url,
            HTTP_X_STUDENT_ID=str(uuid.uuid4()),
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["data"], [])

    def test_other_student_cannot_start_attempt(self):
        response = self.client.post(
            self.start_url, **self.other_headers
        )

        self.assertEqual(response.status_code, 404)
        self.assertFalse(
            QuizAttempt.objects.filter(quiz=self.quiz).exists()
        )

    def test_other_student_cannot_submit_quiz(self):
        response = self.client.post(
            self.submit_url,
            {
                "answers": [
                    {
                        "question_id": str(self.question.question_id),
                        "selected_answer": "True",
                    }
                ]
            },
            format="json",
            **self.other_headers,
        )

        self.assertEqual(response.status_code, 404)
        self.assertFalse(
            QuizAttempt.objects.filter(quiz=self.quiz).exists()
        )

    def test_missing_student_header_is_rejected(self):
        requests = [
            ("get", self.detail_url),
            ("delete", self.detail_url),
            ("get", self.status_url),
            ("get", self.lecture_url),
            ("post", self.start_url),
            ("post", self.submit_url),
            ("get", self.in_progress_url),
        ]

        for method, url in requests:
            with self.subTest(method=method, url=url):
                response = getattr(self.client, method)(url)

                self.assertEqual(response.status_code, 400)
                self.assertFalse(response.data["success"])

    def test_invalid_student_header_is_rejected(self):
        requests = [
            ("get", self.detail_url),
            ("delete", self.detail_url),
            ("get", self.status_url),
            ("get", self.lecture_url),
            ("post", self.start_url),
            ("post", self.submit_url),
            ("get", self.in_progress_url),
        ]

        for method, url in requests:
            with self.subTest(method=method, url=url):
                response = getattr(self.client, method)(
                    url,
                    HTTP_X_STUDENT_ID="invalid-uuid",
                )

                self.assertEqual(response.status_code, 400)
                self.assertFalse(response.data["success"])

    def test_nonexistent_and_foreign_quiz_return_404(self):
        missing_url = reverse(
            "quiz_detail",
            kwargs={"quiz_id": uuid.uuid4()},
        )

        for url in (missing_url, self.detail_url):
            with self.subTest(url=url):
                response = self.client.get(
                    url, **self.other_headers
                )
                self.assertEqual(response.status_code, 404)

    def test_inconsistent_attempt_cannot_be_updated(self):
        attempt = QuizAttempt.objects.create(
            quiz=self.quiz,
            student_id=self.other_id,
            status="IN_PROGRESS",
            total=1,
        )

        url = reverse(
            "quiz_attempt_answer",
            kwargs={"attempt_id": attempt.attempt_id},
        )

        response = self.client.put(
            url,
            {
                "question_id": str(self.question.question_id),
                "selected_answer": "True",
            },
            format="json",
            **self.other_headers,
        )

        self.assertEqual(response.status_code, 404)
        self.assertFalse(
            Answer.objects.filter(attempt=attempt).exists()
        )

    def test_inconsistent_attempt_is_hidden_from_list(self):
        QuizAttempt.objects.create(
            quiz=self.quiz,
            student_id=self.other_id,
            status="IN_PROGRESS",
            total=1,
        )

        response = self.client.get(
            self.in_progress_url,
            **self.other_headers,
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["data"], [])
