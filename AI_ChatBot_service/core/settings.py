from pathlib import Path
import pymysql
import os
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env", override=True)

pymysql.install_as_MySQLdb()

# Build paths inside the project like this: BASE_DIR / 'subdir'.
BASE_DIR = Path(__file__).resolve().parent.parent


GATEWAY_SECRET = os.getenv("GATEWAY_SECRET")
SECRET_KEY = os.getenv("DJANGO_SECRET_KEY")

# SECURITY WARNING: don't run with debug turned on in production!
DEBUG = True

ALLOWED_HOSTS = []


RAG_SERVICE_URL = os.getenv(
    "RAG_SERVICE_URL",
    "http://localhost:8005",
)

RAG_INTERNAL_API_KEY = os.getenv("RAG_INTERNAL_API_KEY")

RAG_RETRIEVAL_TIMEOUT = int(
    os.getenv("RAG_RETRIEVAL_TIMEOUT", "15")
)


# A float in [0, 1] from the environment, or default when unset or blank.
def read_unit_float(name: str, default: float) -> float:
    from django.core.exceptions import ImproperlyConfigured

    raw_value = os.getenv(name)
    if raw_value is None or not raw_value.strip():
        return default
    try:
        value = float(raw_value.strip())
    except ValueError as exc:
        raise ImproperlyConfigured(f"{name} must be a number.") from exc
    if not 0.0 <= value <= 1.0:
        raise ImproperlyConfigured(f"{name} must be between 0 and 1.")
    return value


# Groq chat: when a message's best lecture match (RAG top_dense_score) is
# below this, it is also searched together with the previous user message,
# and that result is used if it matches better. Short follow-ups such as
# "explain more" score low on their own; new questions usually do not.
# Chosen on the bge-m3 calibration data (2026-12-11).
CHAT_FOLLOWUP_RETRY_BELOW = read_unit_float("CHAT_FOLLOWUP_RETRY_BELOW", 0.55)

# Course & Lecture service, called directly (not through the gateway) for the
# lecture names shown in Claude chat citations. 127.0.0.1, not localhost: on
# Windows localhost adds about 2 s per call (IPv6 first).
COURSE_SERVICE_URL = os.getenv("COURSE_SERVICE_URL", "http://127.0.0.1:8001")
# Seconds; the lookup runs only if this still fits in the message's time budget.
COURSE_LOOKUP_TIMEOUT = float(os.getenv("COURSE_LOOKUP_TIMEOUT", "3"))


# Application definition

INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "rest_framework",
    "corsheaders",
    "ChatBot",
]

MIDDLEWARE = [
    "corsheaders.middleware.CorsMiddleware",
    "django.middleware.security.SecurityMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
    "ChatBot.middleware.GatewaySecretMiddleware",
]

CORS_ALLOW_ALL_ORIGINS = True

ROOT_URLCONF = "core.urls"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.debug",
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    },
]

WSGI_APPLICATION = "core.wsgi.application"


# Database
# https://docs.djangoproject.com/en/4.2/ref/settings/#databases

DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.mysql",
        "NAME": os.getenv("DB_NAME", "moein_chatbot_service"),
        "USER": os.getenv("DB_USER", "root"),
        "PASSWORD": os.getenv("DB_PASSWORD"),
        "HOST": os.getenv("DB_HOST", "localhost"),
        "PORT": os.getenv("DB_PORT", "3306"),
    }
}


# Django connects to MySQL as utf8 (3-byte) by default, which rejects 4-byte
# characters such as emoji even in utf8mb4 columns. Other engines get nothing.
def database_options(engine: str) -> dict:
    if engine == "django.db.backends.mysql":
        return {"charset": "utf8mb4"}
    return {}


DATABASES["default"]["OPTIONS"] = database_options(DATABASES["default"]["ENGINE"])

# GROQ API settings
GROQ_API_KEY = os.getenv("GROQ_API_KEY")
GROQ_MODEL = os.getenv("GROQ_MODEL", "openai/gpt-oss-20b")

LLM_TEMPERATURE = float(os.getenv("LLM_TEMPERATURE", 0.3))
LLM_MAX_TOKENS = int(os.getenv("LLM_MAX_TOKENS", 500))
CHAT_HISTORY_LIMIT = int(os.getenv("CHAT_HISTORY_LIMIT", 10))


# Chat attachments. The storage root is private: it is never served by URL.
CHAT_ATTACHMENTS_STORAGE_ROOT = Path(
    os.getenv("CHAT_ATTACHMENTS_STORAGE_ROOT") or BASE_DIR / "attachments_storage"
)
CHAT_ATTACHMENT_MAX_SIZE_BYTES = int(os.getenv("CHAT_ATTACHMENT_MAX_SIZE_BYTES", 15 * 1024 * 1024))
CHAT_ATTACHMENT_MAX_PER_SESSION = int(os.getenv("CHAT_ATTACHMENT_MAX_PER_SESSION", 3))

# Attachment processing (RabbitMQ worker + Claude Files API).
ANTHROPIC_API_KEY = os.getenv("ANTHROPIC_API_KEY")
RABBITMQ_URL = os.getenv("RABBITMQ_URL", "amqp://guest:guest@127.0.0.1:5672/%2F")
CHAT_ATTACHMENT_QUEUE = os.getenv("CHAT_ATTACHMENT_QUEUE", "chat_attachment_processing")
CHAT_ATTACHMENT_MAX_ATTEMPTS = int(os.getenv("CHAT_ATTACHMENT_MAX_ATTEMPTS", 3))
CHAT_ATTACHMENT_MAX_SESSION_PAGES = int(os.getenv("CHAT_ATTACHMENT_MAX_SESSION_PAGES", 30))
CHAT_ATTACHMENT_PDF_CHECK_TIMEOUT_SECONDS = int(os.getenv("CHAT_ATTACHMENT_PDF_CHECK_TIMEOUT_SECONDS", 30))
CHAT_ATTACHMENT_UPLOAD_TIMEOUT_SECONDS = int(os.getenv("CHAT_ATTACHMENT_UPLOAD_TIMEOUT_SECONDS", 300))
CHAT_ATTACHMENT_RETRY_AFTER_SECONDS = int(os.getenv("CHAT_ATTACHMENT_RETRY_AFTER_SECONDS", 300))
# Must stay above the upload timeout plus the PDF check timeout.
CHAT_ATTACHMENT_PROCESSING_STALE_SECONDS = int(os.getenv("CHAT_ATTACHMENT_PROCESSING_STALE_SECONDS", 900))
CHAT_ATTACHMENT_ORPHAN_GRACE_SECONDS = int(os.getenv("CHAT_ATTACHMENT_ORPHAN_GRACE_SECONDS", 3600))
# Timeout of one Claude file delete (session delete, attachment expiry, worker, reconciler).
CHAT_ATTACHMENT_DELETE_TIMEOUT_SECONDS = int(os.getenv("CHAT_ATTACHMENT_DELETE_TIMEOUT_SECONDS", 5))
# expire_chat_attachments: days without activity before a session's attachments are removed.
CHAT_ATTACHMENT_INACTIVE_DAYS = int(os.getenv("CHAT_ATTACHMENT_INACTIVE_DAYS", 30))

# Claude chat (sessions pinned to Claude because they have attachments).
# Thinking off suits Haiku 5.5. Sonnet 5.5 rejects disabled thinking, so set
# CLAUDE_CHAT_THINKING_ENABLED=True together with that model.
CLAUDE_CHAT_MODEL = os.getenv("CLAUDE_CHAT_MODEL", "claude-haiku-5-5")
CLAUDE_CHAT_THINKING_ENABLED = os.getenv("CLAUDE_CHAT_THINKING_ENABLED", "False").lower() in ("1", "true", "yes")
CLAUDE_CHAT_MAX_TOKENS = int(os.getenv("CLAUDE_CHAT_MAX_TOKENS", 2048))
CLAUDE_CHAT_TIMEOUT_SECONDS = float(os.getenv("CLAUDE_CHAT_TIMEOUT_SECONDS", 15))
# Keep 0: on a 429 the SDK waits as long as the API's Retry-After says, with no
# upper limit, which the time budget below cannot account for.
CLAUDE_CHAT_MAX_RETRIES = int(os.getenv("CLAUDE_CHAT_MAX_RETRIES", 0))
CLAUDE_CHAT_MAX_TOOL_CALLS = int(os.getenv("CLAUDE_CHAT_MAX_TOOL_CALLS", 2))
# Total time budget for one chat message. A call starts only if its worst case
# fits: Claude = CLAUDE_CHAT_TIMEOUT_SECONDS (no retries), RAG = RAG_RETRIEVAL_TIMEOUT.
# The wait for a free slot comes first, so wait + deadline must stay below the
# gateway timeout (60 s): 5 + 45 = 50 s.
CLAUDE_CHAT_DEADLINE_SECONDS = float(os.getenv("CLAUDE_CHAT_DEADLINE_SECONDS", 45))

# Claude chat load protection. Limits are per student (X-Student-ID); 0 disables one.
CLAUDE_CHAT_RATE_PER_MINUTE = int(os.getenv("CLAUDE_CHAT_RATE_PER_MINUTE", 8))
CHAT_ATTACHMENT_UPLOAD_RATE_PER_HOUR = int(os.getenv("CHAT_ATTACHMENT_UPLOAD_RATE_PER_HOUR", 10))
# Claude chat messages handled at once by this process, and how long a message
# waits for a free slot before the 503 llm_busy answer.
# Load test (fake provider): 4 → 27–43% llm_busy, 10 → 0.
CLAUDE_CHAT_MAX_CONCURRENT = int(os.getenv("CLAUDE_CHAT_MAX_CONCURRENT", 10))
CLAUDE_CHAT_QUEUE_WAIT_SECONDS = float(os.getenv("CLAUDE_CHAT_QUEUE_WAIT_SECONDS", 5))
# retry_after_seconds when no slot is free, or when Claude's 429/529 has no Retry-After.
CLAUDE_CHAT_BUSY_RETRY_AFTER_SECONDS = int(os.getenv("CLAUDE_CHAT_BUSY_RETRY_AFTER_SECONDS", 5))
# Upper limit for a Retry-After passed on from Claude's 429/529.
CLAUDE_UPSTREAM_RETRY_AFTER_CAP_SECONDS = int(os.getenv("CLAUDE_UPSTREAM_RETRY_AFTER_CAP_SECONDS", 30))

# Daily Claude quota per student, in price-weighted units (1 unit = the price of
# one uncached input token; output 5x, cache read 0.1x, cache write 1.25x); 0 disables it.
# On Haiku 5.5, 1,000,000 units cost at most $0.10 per student per day.
# The units follow CLAUDE_CHAT_MODEL's price: review this limit whenever the model
# changes (on Sonnet 5.5 the same limit is about $2 per day).
CLAUDE_DAILY_TOKEN_LIMIT = int(os.getenv("CLAUDE_DAILY_TOKEN_LIMIT", 1_000_000))
# The quota day starts at midnight in this zone. The service refuses to start
# when the zone is missing from the time-zone database.
CLAUDE_QUOTA_TIME_ZONE = os.getenv("CLAUDE_QUOTA_TIME_ZONE", "Asia/Damascus")


# USD per million tokens, used only for the cost in the metrics log line.
# No defaults: unset means the line shows cost_usd=na. They must match CLAUDE_CHAT_MODEL.
def optional_float(name):
    value = os.getenv(name)
    return float(value) if value else None


CLAUDE_PRICE_INPUT_PER_MTOK = optional_float("CLAUDE_PRICE_INPUT_PER_MTOK")
CLAUDE_PRICE_OUTPUT_PER_MTOK = optional_float("CLAUDE_PRICE_OUTPUT_PER_MTOK")
CLAUDE_PRICE_CACHE_READ_PER_MTOK = optional_float("CLAUDE_PRICE_CACHE_READ_PER_MTOK")
CLAUDE_PRICE_CACHE_WRITE_PER_MTOK = optional_float("CLAUDE_PRICE_CACHE_WRITE_PER_MTOK")

# Fake Claude provider for load tests. Set only by core/settings_loadtest.py and
# never read from the environment, so no .env value can turn it on.
CLAUDE_FAKE_PROVIDER = False

# Rate-limit counters. Local memory belongs to one process: correct under
# runserver; several worker processes would each keep their own counts.
CACHES = {
    "default": {
        "BACKEND": "django.core.cache.backends.locmem.LocMemCache",
        "LOCATION": "moein-chatbot",
    }
}

# Without this, ChatBot INFO logs are dropped: Django configures only its own
# loggers, and Python's fallback handler prints WARNING and above.
LOG_FORMAT = "%(asctime)s %(levelname)s %(name)s %(message)s"
LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "formatters": {"plain": {"format": LOG_FORMAT}},
    "handlers": {"console": {"class": "logging.StreamHandler", "formatter": "plain"}},
    "loggers": {
        "ChatBot": {
            "handlers": ["console"],
            "level": os.getenv("CHATBOT_LOG_LEVEL", "INFO"),
            "propagate": False,
        },
        # pika logs every connection step at INFO.
        "pika": {"handlers": ["console"], "level": "WARNING", "propagate": False},
    },
}

# Password validation
# https://docs.djangoproject.com/en/4.2/ref/settings/#auth-password-validators

AUTH_PASSWORD_VALIDATORS = [
    {
        "NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator",
    },
    {
        "NAME": "django.contrib.auth.password_validation.MinimumLengthValidator",
    },
    {
        "NAME": "django.contrib.auth.password_validation.CommonPasswordValidator",
    },
    {
        "NAME": "django.contrib.auth.password_validation.NumericPasswordValidator",
    },
]


# Internationalization
# https://docs.djangoproject.com/en/4.2/topics/i18n/

LANGUAGE_CODE = "en-us"

TIME_ZONE = "UTC"

USE_I18N = True

USE_TZ = True


# Static files (CSS, JavaScript, Images)
# https://docs.djangoproject.com/en/4.2/howto/static-files/

STATIC_URL = "static/"

# Default primary key field type
# https://docs.djangoproject.com/en/4.2/ref/settings/#default-auto-field

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"
