from quiz.gateway_test_helpers import (
    GatewayAPIClient,
    gateway_test_settings,
)

import uuid
from datetime import timedelta

from django.test import override_settings
from django.utils import timezone
from rest_framework.test import APITestCase

from quiz.models import Quiz


@override_settings(
    QUIZ_PROCESSING_HEARTBEAT_INTERVAL=15,
    QUIZ_PROCESSING_LEASE_TIMEOUT=120,
)
@gateway_test_settings
class APIRecoveryTests(APITestCase):
    client_class = GatewayAPIClient

    def setUp(self):
        self.student_id = uuid.uuid4()
        self.headers = {
            "HTTP_X_STUDENT_ID": str(self.student_id)
        }

    def create_quiz(
        self,
        stale=True,
        student_id=None,
        status="PROCESSING",
        legacy=False,
    ):
        heartbeat = timezone.now() - timedelta(
            seconds=180 if stale else 10
        )

        quiz = Quiz.objects.create(
            student_id=student_id or self.student_id,
            title="Recovery test",
            source="EXISTING",
            status=status,
            num_questions=5,
            difficulty=3,
            processing_token=None if legacy else uuid.uuid4(),
            processing_heartbeat_at=None if legacy else heartbeat,
        )

        if legacy:
            Quiz.objects.filter(pk=quiz.pk).update(
                updated_at=heartbeat
            )

        return quiz

    def assert_recovered(self, quiz):
        quiz.refresh_from_db()
        self.assertEqual(quiz.status, "FAILED")
        self.assertEqual(quiz.error_code, "timed_out")
        self.assertIsNone(quiz.processing_token)
        self.assertIsNone(quiz.processing_heartbeat_at)

    def test_status_recovers_stale_quiz(self):
        quiz = self.create_quiz()

        response = self.client.get(
            f"/quiz/{quiz.pk}/status/",
            **self.headers,
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["data"]["status"], "FAILED")
        self.assert_recovered(quiz)

    def test_detail_recovers_stale_quiz(self):
        quiz = self.create_quiz()

        response = self.client.get(
            f"/quiz/{quiz.pk}/",
            **self.headers,
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["data"]["status"], "FAILED")
        self.assert_recovered(quiz)

    def test_mine_recovers_all_owned_stale_quizzes(self):
        quizzes = [self.create_quiz() for _ in range(3)]

        response = self.client.get(
            "/quiz/mine/?page=1&page_size=1",
            **self.headers,
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["data"]["count"], 3)

        for quiz in quizzes:
            self.assert_recovered(quiz)

    def test_healthy_quiz_is_preserved(self):
        quiz = self.create_quiz(stale=False)

        for url in (
            f"/quiz/{quiz.pk}/status/",
            f"/quiz/{quiz.pk}/",
            "/quiz/mine/",
        ):
            response = self.client.get(url, **self.headers)
            self.assertEqual(response.status_code, 200)

            quiz.refresh_from_db()
            self.assertEqual(quiz.status, "PROCESSING")

    def test_foreign_quiz_is_not_recovered(self):
        quiz = self.create_quiz(student_id=uuid.uuid4())

        for url in (
            f"/quiz/{quiz.pk}/status/",
            f"/quiz/{quiz.pk}/",
        ):
            response = self.client.get(url, **self.headers)
            self.assertEqual(response.status_code, 404)

        response = self.client.get(
            "/quiz/mine/",
            **self.headers,
        )

        self.assertEqual(response.status_code, 200)

        quiz.refresh_from_db()
        self.assertEqual(quiz.status, "PROCESSING")

    def test_legacy_stale_quiz_is_recovered(self):
        quiz = self.create_quiz(legacy=True)

        response = self.client.get(
            f"/quiz/{quiz.pk}/status/",
            **self.headers,
        )

        self.assertEqual(response.status_code, 200)
        self.assert_recovered(quiz)

    def test_other_statuses_are_preserved(self):
        for status in ("PENDING", "READY", "FAILED"):
            quiz = self.create_quiz(status=status)

            response = self.client.get(
                f"/quiz/{quiz.pk}/status/",
                **self.headers,
            )

            self.assertEqual(response.status_code, 200)

            quiz.refresh_from_db()
            self.assertEqual(quiz.status, status)

    def test_repeated_recovery_is_idempotent(self):
        quiz = self.create_quiz()
        url = f"/quiz/{quiz.pk}/status/"

        first = self.client.get(url, **self.headers)
        self.assertEqual(first.status_code, 200)
        self.assert_recovered(quiz)

        updated_at = quiz.updated_at

        second = self.client.get(url, **self.headers)
        self.assertEqual(second.status_code, 200)

        quiz.refresh_from_db()
        self.assertEqual(quiz.updated_at, updated_at)
        self.assertEqual(quiz.status, "FAILED")
