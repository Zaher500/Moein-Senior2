import uuid
from datetime import timedelta
from threading import Event
from time import monotonic, sleep
from unittest.mock import patch

from django.test import TransactionTestCase, override_settings
from django.utils import timezone

from quiz.models import Quiz
from quiz.services.periodic_recovery import PeriodicQuizRecovery
from quiz.services.processing_lease_service import (
    recover_stale_quizzes,
)


@override_settings(
    QUIZ_PROCESSING_HEARTBEAT_INTERVAL=1,
    QUIZ_PROCESSING_LEASE_TIMEOUT=4,
    QUIZ_RECOVERY_INTERVAL=1,
)
class PeriodicRecoveryTests(TransactionTestCase):

    def setUp(self):
        self.recovery = PeriodicQuizRecovery()

    def tearDown(self):
        self.recovery.stop()
        super().tearDown()

    def create_quiz(self, stale=True, status="PROCESSING"):
        return Quiz.objects.create(
            student_id=uuid.uuid4(),
            title="Periodic recovery test",
            source="EXISTING",
            status=status,
            num_questions=5,
            difficulty=3,
            processing_token=uuid.uuid4(),
            processing_heartbeat_at=(
                timezone.now()
                - timedelta(seconds=10 if stale else 0)
            ),
        )

    def wait_until(self, predicate, timeout=10):
        deadline = monotonic() + timeout

        while monotonic() < deadline:
            if predicate():
                return

            sleep(0.1)

        self.fail("Condition not reached before timeout")

    def test_recovers_stale_quiz_on_startup(self):
        quiz = self.create_quiz()
        self.recovery.start()

        def recovered():
            quiz.refresh_from_db()
            return quiz.status == "FAILED"

        self.wait_until(recovered)

        self.assertEqual(quiz.error_code, "timed_out")
        self.assertIsNone(quiz.processing_token)
        self.assertIsNone(quiz.processing_heartbeat_at)

    def test_recovers_quiz_on_later_sweep(self):
        quiz = self.create_quiz(stale=False)
        first_sweep = Event()

        def sweep():
            result = recover_stale_quizzes()
            first_sweep.set()
            return result

        with patch(
            "quiz.services.periodic_recovery.recover_stale_quizzes",
            side_effect=sweep,
        ):
            self.recovery.start()

            try:
                self.assertTrue(first_sweep.wait(5))

                quiz.refresh_from_db()
                self.assertEqual(quiz.status, "PROCESSING")

                Quiz.objects.filter(pk=quiz.pk).update(
                    processing_heartbeat_at=(
                        timezone.now() - timedelta(seconds=10)
                    )
                )

                def recovered():
                    quiz.refresh_from_db()
                    return quiz.status == "FAILED"

                self.wait_until(recovered)

            finally:
                self.recovery.stop()

    def test_other_statuses_are_preserved(self):
        quizzes = [
            self.create_quiz(status=status)
            for status in ("PENDING", "READY", "FAILED")
        ]

        stale = self.create_quiz()
        self.recovery.start()

        def recovered():
            stale.refresh_from_db()
            return stale.status == "FAILED"

        self.wait_until(recovered)

        for quiz, status in zip(
            quizzes, ("PENDING", "READY", "FAILED")
        ):
            quiz.refresh_from_db()
            self.assertEqual(quiz.status, status)

    def test_recovers_after_transient_failure(self):
        quiz = self.create_quiz()
        calls = []

        def flaky_recovery():
            calls.append(1)

            if len(calls) == 1:
                raise RuntimeError("Simulated database failure")

            return recover_stale_quizzes()

        with patch(
            "quiz.services.periodic_recovery.recover_stale_quizzes",
            side_effect=flaky_recovery,
        ):
            with self.assertLogs(
                "quiz.services.periodic_recovery",
                level="ERROR",
            ):
                self.recovery.start()

                try:
                    def recovered():
                        quiz.refresh_from_db()
                        return quiz.status == "FAILED"

                    self.wait_until(recovered)
                    self.assertGreaterEqual(len(calls), 2)

                finally:
                    self.recovery.stop()

    def test_thread_stops_cleanly(self):
        first_sweep = Event()

        def sweep():
            first_sweep.set()
            return 0

        with patch(
            "quiz.services.periodic_recovery.recover_stale_quizzes",
            side_effect=sweep,
        ):
            self.recovery.start()

            try:
                self.assertTrue(first_sweep.wait(5))
            finally:
                self.recovery.stop()

            self.assertFalse(self.recovery.thread.is_alive())

    @override_settings(QUIZ_RECOVERY_INTERVAL=0)
    def test_invalid_interval_is_rejected(self):
        with self.assertRaises(ValueError):
            PeriodicQuizRecovery()
