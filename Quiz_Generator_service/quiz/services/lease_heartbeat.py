import logging
from threading import Event, Thread

from django.conf import settings
from django.db import close_old_connections, connections

from quiz.services.processing_lease_service import renew_lease


logger = logging.getLogger(__name__)


class LeaseHeartbeat:

    def __init__(self, quiz_id, token):
        self.quiz_id = quiz_id
        self.token = token
        self.interval = settings.QUIZ_PROCESSING_HEARTBEAT_INTERVAL
        self.stop_event = Event()

        self.thread = Thread(
            target=self._run,
            name=f"quiz-lease-{quiz_id}",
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
                    "Lease heartbeat thread did not stop promptly"
                )

    def _run(self):
        try:
            while not self.stop_event.wait(self.interval):
                try:
                    close_old_connections()

                    if not renew_lease(
                        self.quiz_id,
                        self.token,
                    ):
                        return

                except Exception:
                    logger.exception(
                        "Quiz lease renewal failed"
                    )

        finally:
            connections.close_all()
