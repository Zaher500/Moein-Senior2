import os
import threading

from django.apps import AppConfig


class AccountConfig(AppConfig):
    default_auto_field = "django.db.models.BigAutoField"
    name = "account"

    def ready(self):
        if os.environ.get("RUN_MAIN") != "true":
            return

        from .password_reset_consumer import start_consuming

        threading.Thread(
            target=start_consuming,
            daemon=True,
        ).start()