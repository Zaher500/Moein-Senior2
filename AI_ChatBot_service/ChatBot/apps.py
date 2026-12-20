import logging

from django.apps import AppConfig
from django.conf import settings

logger = logging.getLogger(__name__)


class ChatbotConfig(AppConfig):
    default_auto_field = 'django.db.models.BigAutoField'
    name = 'ChatBot'

    # Fail at startup on a bad quota time zone, and make a load-test process
    # impossible to mistake for a real one.
    def ready(self):
        from ChatBot.services.token_quota import validate_quota_time_zone

        validate_quota_time_zone()
        if settings.CLAUDE_FAKE_PROVIDER:
            logger.warning(
                "FAKE CLAUDE PROVIDER ENABLED (%s): answers are fake. For local load tests only.",
                settings.SETTINGS_MODULE,
            )
