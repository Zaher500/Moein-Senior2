from quiz.gateway_test_helpers import (
    GatewayAPIClient,
    gateway_test_settings,
)

import uuid

from django.test import TestCase
from rest_framework.test import APIClient

from quiz.models import Quiz, Question, QuizAttempt, Answer


@gateway_test_settings
class QuizSubmitIdempotencyTests(TestCase):
    client_class = GatewayAPIClient

    def setUp(self):
        self.client = GatewayAPIClient()
        self.student_id = uuid.uuid4()
        self.headers = {
            "HTTP_X_STUDENT_ID": str(self.student_id)
        }

        self.quiz = Quiz.objects.create(
            student_id=self.student_id,
            title="Idempotency Quiz",
            source="EXISTING",
            status="READY",
            num_questions=2,
            difficulty=3,
        )

        self.question1 = self.create_question(1)
        self.question2 = self.create_question(2)

        self.attempt = QuizAttempt.objects.create(
            quiz=self.quiz,
            student_id=self.student_id,
            status="IN_PROGRESS",
            total=2,
        )

        self.url = f"/quiz/{self.quiz.quiz_id}/submit/"

    def create_question(self, order):
        return Question.objects.create(
            quiz=self.quiz,
            question_type="MCQ",
            question_text=f"Question {order}",
            options="Alpha|Beta|Gamma|Delta",
            correct_answer="Alpha",
            explanation="Alpha is correct.",
            order=order,
        )

    def submit(self, attempt_id, answers=None):
        payload = {"attempt_id": str(attempt_id)}

        if answers is not None:
            payload["answers"] = answers

        return self.client.post(
            self.url,
            payload,
            format="json",
            **self.headers,
        )

    def correct_answers(self):
        return [
            {
                "question_id": str(self.question1.question_id),
                "selected_answer": "Alpha",
            },
            {
                "question_id": str(self.question2.question_id),
                "selected_answer": "Alpha",
            },
        ]

    def test_first_explicit_submission(self):
        response = self.submit(
            self.attempt.attempt_id,
            self.correct_answers(),
        )

        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json()["data"]["score"], 2)
        self.assertEqual(QuizAttempt.objects.count(), 1)

        self.attempt.refresh_from_db()
        self.assertEqual(self.attempt.status, "SUBMITTED")

    def test_repeated_submission_returns_original_result(self):
        first = self.submit(
            self.attempt.attempt_id,
            self.correct_answers(),
        )

        second = self.submit(
            self.attempt.attempt_id,
            self.correct_answers(),
        )

        self.assertEqual(first.status_code, 201)
        self.assertEqual(second.status_code, 200)
        self.assertEqual(
            first.json()["data"],
            second.json()["data"],
        )
        self.assertEqual(QuizAttempt.objects.count(), 1)
        self.assertEqual(Answer.objects.count(), 2)

    def test_replay_with_different_answers_does_not_modify_result(self):
        first = self.submit(
            self.attempt.attempt_id,
            self.correct_answers(),
        )
        self.assertEqual(first.status_code, 201)

        self.attempt.refresh_from_db()
        submitted_at = self.attempt.submitted_at
        updated_at = self.attempt.updated_at

        second = self.submit(
            self.attempt.attempt_id,
            [{
                "question_id": str(self.question1.question_id),
                "selected_answer": "Beta",
            }],
        )

        self.assertEqual(second.status_code, 200)
        self.assertEqual(
            first.json()["data"],
            second.json()["data"],
        )

        self.attempt.refresh_from_db()
        self.assertEqual(self.attempt.score, 2)
        self.assertEqual(self.attempt.submitted_at, submitted_at)
        self.assertEqual(self.attempt.updated_at, updated_at)
        self.assertEqual(QuizAttempt.objects.count(), 1)
        self.assertEqual(Answer.objects.count(), 2)

        self.assertEqual(
            Answer.objects.get(
                attempt=self.attempt,
                question=self.question1,
            ).selected_answer,
            "Alpha",
        )

    def test_replay_without_answers(self):
        first = self.submit(
            self.attempt.attempt_id,
            self.correct_answers(),
        )

        second = self.submit(self.attempt.attempt_id)

        self.assertEqual(first.status_code, 201)
        self.assertEqual(second.status_code, 200)
        self.assertEqual(
            first.json()["data"],
            second.json()["data"],
        )

    def test_replay_ignores_malformed_answers(self):
        first = self.submit(
            self.attempt.attempt_id,
            self.correct_answers(),
        )

        second = self.submit(
            self.attempt.attempt_id,
            "invalid answers payload",
        )

        self.assertEqual(first.status_code, 201)
        self.assertEqual(second.status_code, 200)
        self.assertEqual(
            first.json()["data"],
            second.json()["data"],
        )

    def test_invalid_attempt_id(self):
        response = self.submit(
            "invalid-uuid",
            self.correct_answers(),
        )

        self.assertEqual(response.status_code, 400)
        self.assertEqual(QuizAttempt.objects.count(), 1)

    def test_null_attempt_id(self):
        response = self.client.post(
            self.url,
            {
                "attempt_id": None,
                "answers": self.correct_answers(),
            },
            format="json",
            **self.headers,
        )

        self.assertEqual(response.status_code, 400)
        self.assertEqual(QuizAttempt.objects.count(), 1)

    def test_nonexistent_attempt(self):
        response = self.submit(
            uuid.uuid4(),
            self.correct_answers(),
        )

        self.assertEqual(response.status_code, 404)
        self.assertEqual(QuizAttempt.objects.count(), 1)

    def test_another_students_attempt(self):
        foreign_attempt = QuizAttempt.objects.create(
            quiz=self.quiz,
            student_id=uuid.uuid4(),
            status="IN_PROGRESS",
            total=2,
        )

        response = self.submit(
            foreign_attempt.attempt_id,
            self.correct_answers(),
        )

        self.assertEqual(response.status_code, 404)
        self.assertEqual(Answer.objects.count(), 0)

    def test_attempt_from_another_quiz(self):
        other_quiz = Quiz.objects.create(
            student_id=self.student_id,
            title="Another Quiz",
            source="EXISTING",
            status="READY",
            num_questions=2,
        )

        other_attempt = QuizAttempt.objects.create(
            quiz=other_quiz,
            student_id=self.student_id,
            status="IN_PROGRESS",
            total=2,
        )

        response = self.submit(
            other_attempt.attempt_id,
            self.correct_answers(),
        )

        self.assertEqual(response.status_code, 404)
        self.assertEqual(Answer.objects.count(), 0)

    def test_replay_does_not_submit_new_active_attempt(self):
        first = self.submit(
            self.attempt.attempt_id,
            self.correct_answers(),
        )

        new_attempt = QuizAttempt.objects.create(
            quiz=self.quiz,
            student_id=self.student_id,
            status="IN_PROGRESS",
            total=2,
        )

        replay = self.submit(
            self.attempt.attempt_id,
            self.correct_answers(),
        )

        self.assertEqual(first.status_code, 201)
        self.assertEqual(replay.status_code, 200)
        self.assertEqual(
            first.json()["data"],
            replay.json()["data"],
        )

        new_attempt.refresh_from_db()
        self.assertEqual(new_attempt.status, "IN_PROGRESS")
        self.assertEqual(new_attempt.answers.count(), 0)
        self.assertEqual(QuizAttempt.objects.count(), 2)

    def test_explicit_submission_uses_saved_answers(self):
        Answer.objects.create(
            attempt=self.attempt,
            question=self.question1,
            selected_answer="Alpha",
        )

        response = self.submit(self.attempt.attempt_id)

        self.assertEqual(response.status_code, 201)

        data = response.json()["data"]
        self.assertEqual(data["score"], 1)
        self.assertEqual(data["total"], 2)
        self.assertEqual(data["percentage"], 50.0)
        self.assertIsNone(
            data["results"][1]["selected_answer"]
        )

    def test_legacy_submission_remains_compatible(self):
        response = self.client.post(
            self.url,
            {"answers": self.correct_answers()},
            format="json",
            **self.headers,
        )

        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json()["data"]["score"], 2)
        self.assertEqual(QuizAttempt.objects.count(), 1)

from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

from django.db import connections, close_old_connections
from django.test import TransactionTestCase, skipUnlessDBFeature


@gateway_test_settings
class QuizSubmitConcurrencyTests(TransactionTestCase):
    client_class = GatewayAPIClient

    @skipUnlessDBFeature("has_select_for_update")
    def test_concurrent_submission_is_idempotent(self):
        student_id = uuid.uuid4()

        quiz = Quiz.objects.create(
            student_id=student_id,
            title="Concurrent Submission Quiz",
            source="EXISTING",
            status="READY",
            num_questions=1,
            difficulty=3,
        )

        question = Question.objects.create(
            quiz=quiz,
            question_type="MCQ",
            question_text="Concurrency question",
            options="Alpha|Beta|Gamma|Delta",
            correct_answer="Alpha",
            explanation="Alpha is correct.",
            order=1,
        )

        attempt = QuizAttempt.objects.create(
            quiz=quiz,
            student_id=student_id,
            status="IN_PROGRESS",
            total=1,
        )

        url = f"/quiz/{quiz.quiz_id}/submit/"
        barrier = Barrier(2)

        def submit(selected_answer):
            close_old_connections()

            try:
                client = GatewayAPIClient()

                payload = {
                    "attempt_id": str(attempt.attempt_id),
                    "answers": [{
                        "question_id": str(question.question_id),
                        "selected_answer": selected_answer,
                    }],
                }

                barrier.wait(timeout=10)

                response = client.post(
                    url,
                    payload,
                    format="json",
                    HTTP_X_STUDENT_ID=str(student_id),
                )

                return response.status_code, response.json()

            finally:
                connections.close_all()

        with ThreadPoolExecutor(max_workers=2) as executor:
            first = executor.submit(submit, "Alpha")
            second = executor.submit(submit, "Beta")

            responses = [
                first.result(timeout=30),
                second.result(timeout=30),
            ]

        self.assertEqual(
            sorted(status for status, _ in responses),
            [200, 201],
        )

        first_data = responses[0][1]["data"]
        second_data = responses[1][1]["data"]

        self.assertEqual(first_data, second_data)

        self.assertEqual(
            QuizAttempt.objects.filter(quiz=quiz).count(),
            1,
        )

        self.assertEqual(
            Answer.objects.filter(attempt=attempt).count(),
            1,
        )

        attempt.refresh_from_db()

        self.assertEqual(attempt.status, "SUBMITTED")

        answer = Answer.objects.get(
            attempt=attempt,
            question=question,
        )

        expected_score = (
            1 if answer.selected_answer == "Alpha" else 0
        )

        self.assertEqual(attempt.score, expected_score)
        self.assertEqual(first_data["score"], expected_score)
        self.assertEqual(
            first_data["results"][0]["selected_answer"],
            answer.selected_answer,
        )

