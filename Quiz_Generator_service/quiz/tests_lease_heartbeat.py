import uuid
from datetime import timedelta
from time import monotonic, sleep

from django.test import TransactionTestCase, override_settings
from django.utils import timezone

from quiz.models import Quiz
from quiz.services.lease_heartbeat import LeaseHeartbeat
from quiz.services.processing_lease_service import (
    claim_quiz,
    recover_stale_quizzes,
)


@override_settings(
    QUIZ_PROCESSING_HEARTBEAT_INTERVAL=1,
    QUIZ_PROCESSING_LEASE_TIMEOUT=4,
)
class LeaseHeartbeatTests(TransactionTestCase):

    def setUp(self):
        self.quiz = Quiz.objects.create(
            student_id=uuid.uuid4(),
            title="Heartbeat test",
            source="EXISTING",
            status="PENDING",
            num_questions=5,
            difficulty=3,
        )

        self.token = claim_quiz(self.quiz.quiz_id)
        self.assertIsNotNone(self.token)
        self.quiz.refresh_from_db()

        self.heartbeat = LeaseHeartbeat(
            self.quiz.quiz_id,
            self.token,
        )

        self.addCleanup(self.heartbeat.stop)

    def wait_until(self, predicate, timeout=10):
        deadline = monotonic() + timeout

        while monotonic() < deadline:
            if predicate():
                return

            sleep(0.1)

        self.fail("Condition was not reached before timeout")

    def test_heartbeat_renews_database_lease(self):
        original = self.quiz.processing_heartbeat_at
        self.heartbeat.start()

        def renewed():
            self.quiz.refresh_from_db()
            return self.quiz.processing_heartbeat_at > original

        self.wait_until(renewed)

        self.assertEqual(self.quiz.status, "PROCESSING")
        self.assertEqual(self.quiz.processing_token, self.token)

    def test_healthy_job_survives_lease_timeout(self):
        self.heartbeat.start()
        deadline = monotonic() + 6

        while monotonic() < deadline:
            recovered = recover_stale_quizzes(
                Quiz.objects.filter(pk=self.quiz.pk)
            )
            self.assertEqual(recovered, 0)
            sleep(0.25)

        self.quiz.refresh_from_db()
        self.assertEqual(self.quiz.status, "PROCESSING")
        self.assertEqual(self.quiz.processing_token, self.token)

    def test_stopped_heartbeat_allows_recovery(self):
        self.heartbeat.start()
        self.heartbeat.stop()

        self.assertFalse(self.heartbeat.thread.is_alive())

        Quiz.objects.filter(pk=self.quiz.pk).update(
            processing_heartbeat_at=(
                timezone.now() - timedelta(seconds=5)
            )
        )

        recovered = recover_stale_quizzes(
            Quiz.objects.filter(pk=self.quiz.pk)
        )

        self.assertEqual(recovered, 1)

        self.quiz.refresh_from_db()
        self.assertEqual(self.quiz.status, "FAILED")
        self.assertEqual(self.quiz.error_code, "timed_out")
        self.assertIsNone(self.quiz.processing_token)

    def test_heartbeat_stops_after_ownership_loss(self):
        new_token = uuid.uuid4()

        Quiz.objects.filter(pk=self.quiz.pk).update(
            processing_token=new_token
        )

        self.heartbeat.start()

        self.wait_until(
            lambda: not self.heartbeat.thread.is_alive()
        )

        self.quiz.refresh_from_db()
        self.assertEqual(self.quiz.processing_token, new_token)
        self.assertEqual(self.quiz.status, "PROCESSING")
