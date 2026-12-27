import logging
from threading import Event, Thread

from django.conf import settings
from django.db import close_old_connections, connections

from quiz.services.processing_lease_service import (
    recover_stale_quizzes,
)


logger = logging.getLogger(__name__)


class PeriodicQuizRecovery:

    def __init__(self):
        self.interval = settings.QUIZ_RECOVERY_INTERVAL

        if self.interval <= 0:
            raise ValueError(
                "Quiz recovery interval must be positive"
            )

        self.stop_event = Event()

        self.thread = Thread(
            target=self._run,
            name="quiz-stale-recovery",
            daemon=True,
        )

    def start(self):
        self.thread.start()

    def stop(self):
        self.stop_event.set()

        if self.thread.ident is not None:
            self.thread.join(timeout=5)

            if self.thread.is_alive():
                logger.warning(
                    "Quiz recovery thread did not stop promptly"
                )

    def _run(self):
        try:
            while not self.stop_event.is_set():
                try:
                    close_old_connections()

                    recovered = recover_stale_quizzes()

                    if recovered:
                        logger.info(
                            "Recovered %s stale quizzes",
                            recovered,
                        )

                except Exception:
                    logger.exception(
                        "Periodic quiz recovery failed"
                    )

                if self.stop_event.wait(self.interval):
                    break

        finally:
            connections.close_all()
