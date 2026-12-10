"""Settings for local load tests only. Never deploy with them.

    DJANGO_SETTINGS_MODULE=core.settings_loadtest

Everything in core.settings, plus:
- the fake Claude provider (loadtest/fake_claude.py): no Claude call can leave
  the machine, and no API key is needed or used;
- no API keys at all, so a path that skipped the fake could not authenticate;
- its own database, RabbitMQ queue and storage folder, so the real worker never
  receives fake jobs and fake file ids never reach real attachments.
Importing this module fails if any of that isolation is missing.
"""
import os

from django.core.exceptions import ImproperlyConfigured

from core import settings as base
from core.settings import *  # noqa: F401,F403

CLAUDE_FAKE_PROVIDER = True
ANTHROPIC_API_KEY = None
GROQ_API_KEY = None

DATABASES = {
    "default": {
        **base.DATABASES["default"],
        "NAME": os.getenv("LOADTEST_DB_NAME", "moein_chatbot_loadtest"),
    }
}
CHAT_ATTACHMENT_QUEUE = "chat_attachment_processing_loadtest"
CHAT_ATTACHMENTS_STORAGE_ROOT = base.BASE_DIR / "loadtest" / "attachments_storage"

# Fake provider behaviour (read by loadtest/fake_claude.py).
FAKE_CLAUDE = {
    "latency_median_seconds": float(os.getenv("FAKE_CLAUDE_LATENCY_MEDIAN_SECONDS", 2.5)),
    "latency_p95_seconds": float(os.getenv("FAKE_CLAUDE_LATENCY_P95_SECONDS", 8)),
    "rate_limit_rate": float(os.getenv("FAKE_CLAUDE_429_RATE", 0.02)),
    "server_error_rate": float(os.getenv("FAKE_CLAUDE_5XX_RATE", 0.01)),
    "retry_after_seconds": int(os.getenv("FAKE_CLAUDE_RETRY_AFTER_SECONDS", 5)),
    "tool_use_rate": float(os.getenv("FAKE_CLAUDE_TOOL_USE_RATE", 0.3)),
    "upload_seconds": float(os.getenv("FAKE_CLAUDE_UPLOAD_SECONDS", 1.5)),
}


def check_isolation():
    if DATABASES["default"]["NAME"] == base.DATABASES["default"]["NAME"]:
        raise ImproperlyConfigured("The load test must not use the normal ChatBot database")
    if CHAT_ATTACHMENT_QUEUE == base.CHAT_ATTACHMENT_QUEUE:
        raise ImproperlyConfigured("The load test must not use the normal attachment queue")
    if CHAT_ATTACHMENTS_STORAGE_ROOT == base.CHAT_ATTACHMENTS_STORAGE_ROOT:
        raise ImproperlyConfigured("The load test must not use the normal attachment storage")


check_isolation()
