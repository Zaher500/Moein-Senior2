import uuid
from datetime import timedelta

from django.test import TestCase, override_settings
from django.utils import timezone

from quiz.models import Quiz, QuizAttempt
from quiz.services.processing_lease_service import (
    claim_quiz,
    renew_lease,
    owns_lease,
    recover_stale_quizzes,
    lease_timeout,
)


@override_settings(
    QUIZ_PROCESSING_HEARTBEAT_INTERVAL=15,
    QUIZ_PROCESSING_LEASE_TIMEOUT=120,
)
class ProcessingLeaseTests(TestCase):

    def setUp(self):
        self.student_id = uuid.uuid4()

    def create_quiz(self, status="PENDING"):
        return Quiz.objects.create(
            student_id=self.student_id,
            title="Processing Lease Test",
            source="EXISTING",
            status=status,
            num_questions=5,
            difficulty=3,
        )

    def expire_lease(self, quiz):
        Quiz.objects.filter(pk=quiz.pk).update(
            processing_heartbeat_at=(
                timezone.now() - timedelta(seconds=121)
            )
        )

    def test_claim_pending_quiz(self):
        quiz = self.create_quiz()
        token = claim_quiz(quiz.pk)

        self.assertIsNotNone(token)

        quiz.refresh_from_db()

        self.assertEqual(quiz.status, "PROCESSING")
        self.assertEqual(quiz.processing_token, token)
        self.assertIsNotNone(quiz.processing_heartbeat_at)
        self.assertTrue(owns_lease(quiz.pk, token))

    def test_duplicate_claim_is_rejected(self):
        quiz = self.create_quiz()
        first_token = claim_quiz(quiz.pk)

        self.assertIsNone(claim_quiz(quiz.pk))

        quiz.refresh_from_db()
        self.assertEqual(quiz.processing_token, first_token)

    def test_terminal_quizzes_cannot_be_claimed(self):
        for status in ("READY", "FAILED"):
            with self.subTest(status=status):
                quiz = self.create_quiz(status=status)
                self.assertIsNone(claim_quiz(quiz.pk))

    def test_quiz_with_attempt_cannot_be_claimed(self):
        quiz = self.create_quiz()

        QuizAttempt.objects.create(
            quiz=quiz,
            student_id=self.student_id,
            status="IN_PROGRESS",
            total=5,
        )

        self.assertIsNone(claim_quiz(quiz.pk))

        quiz.refresh_from_db()
        self.assertEqual(quiz.status, "PENDING")

    def test_valid_heartbeat_renews_lease(self):
        quiz = self.create_quiz()
        token = claim_quiz(quiz.pk)

        old_heartbeat = timezone.now() - timedelta(seconds=60)

        Quiz.objects.filter(pk=quiz.pk).update(
            processing_heartbeat_at=old_heartbeat
        )

        self.assertTrue(renew_lease(quiz.pk, token))

        quiz.refresh_from_db()
        self.assertGreater(
            quiz.processing_heartbeat_at,
            old_heartbeat,
        )

    def test_wrong_token_cannot_renew_lease(self):
        quiz = self.create_quiz()
        token = claim_quiz(quiz.pk)
        wrong_token = uuid.uuid4()

        self.assertFalse(renew_lease(quiz.pk, wrong_token))
        self.assertFalse(owns_lease(quiz.pk, wrong_token))
        self.assertTrue(owns_lease(quiz.pk, token))

    def test_expired_lease_cannot_be_renewed(self):
        quiz = self.create_quiz()
        token = claim_quiz(quiz.pk)

        self.expire_lease(quiz)

        self.assertFalse(renew_lease(quiz.pk, token))
        self.assertFalse(owns_lease(quiz.pk, token))

    def test_stale_quiz_becomes_failed(self):
        quiz = self.create_quiz()
        token = claim_quiz(quiz.pk)

        self.expire_lease(quiz)

        self.assertEqual(recover_stale_quizzes(), 1)

        quiz.refresh_from_db()

        self.assertEqual(quiz.status, "FAILED")
        self.assertEqual(quiz.error_code, "timed_out")
        self.assertEqual(
            quiz.error,
            "Quiz generation timed out.",
        )
        self.assertIsNone(quiz.processing_token)
        self.assertIsNone(quiz.processing_heartbeat_at)
        self.assertFalse(owns_lease(quiz.pk, token))
        self.assertFalse(renew_lease(quiz.pk, token))

    def test_long_running_healthy_quiz_is_preserved(self):
        quiz = self.create_quiz()
        token = claim_quiz(quiz.pk)

        old_time = timezone.now() - timedelta(minutes=30)

        Quiz.objects.filter(pk=quiz.pk).update(
            created_at=old_time,
            updated_at=old_time,
        )

        self.assertEqual(recover_stale_quizzes(), 0)

        quiz.refresh_from_db()

        self.assertEqual(quiz.status, "PROCESSING")
        self.assertTrue(owns_lease(quiz.pk, token))

    def test_legacy_stale_processing_quiz_is_recovered(self):
        quiz = self.create_quiz(status="PROCESSING")

        Quiz.objects.filter(pk=quiz.pk).update(
            updated_at=timezone.now() - timedelta(minutes=10)
        )

        self.assertEqual(recover_stale_quizzes(), 1)

        quiz.refresh_from_db()

        self.assertEqual(quiz.status, "FAILED")
        self.assertEqual(quiz.error_code, "timed_out")

    def test_recent_legacy_processing_quiz_is_preserved(self):
        quiz = self.create_quiz(status="PROCESSING")

        self.assertEqual(recover_stale_quizzes(), 0)

        quiz.refresh_from_db()
        self.assertEqual(quiz.status, "PROCESSING")

    def test_recovery_does_not_modify_other_statuses(self):
        for status in ("PENDING", "READY", "FAILED"):
            quiz = self.create_quiz(status=status)

            Quiz.objects.filter(pk=quiz.pk).update(
                updated_at=timezone.now() - timedelta(hours=1)
            )

            self.assertEqual(recover_stale_quizzes(), 0)

            quiz.refresh_from_db()
            self.assertEqual(quiz.status, status)

    def test_recovery_respects_queryset_scope(self):
        first = self.create_quiz()
        second = self.create_quiz()

        claim_quiz(first.pk)
        claim_quiz(second.pk)

        self.expire_lease(first)
        self.expire_lease(second)

        recovered = recover_stale_quizzes(
            Quiz.objects.filter(pk=first.pk)
        )

        self.assertEqual(recovered, 1)

        first.refresh_from_db()
        second.refresh_from_db()

        self.assertEqual(first.status, "FAILED")
        self.assertEqual(second.status, "PROCESSING")

    def test_recovery_is_idempotent(self):
        quiz = self.create_quiz()
        claim_quiz(quiz.pk)
        self.expire_lease(quiz)

        self.assertEqual(recover_stale_quizzes(), 1)
        self.assertEqual(recover_stale_quizzes(), 0)

    @override_settings(QUIZ_PROCESSING_LEASE_TIMEOUT=20)
    def test_invalid_lease_configuration_is_rejected(self):
        with self.assertRaises(ValueError):
            lease_timeout()
