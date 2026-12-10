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
CLAUDE_CHAT_MAX_RETRIES = int(os.getenv("CLAUDE_CHAT_MAX_RETRIES", 1))
CLAUDE_CHAT_MAX_TOOL_CALLS = int(os.getenv("CLAUDE_CHAT_MAX_TOOL_CALLS", 2))
# Total time budget for one chat message (gateway timeout is 60 s). A call starts
# only if its worst case fits: Claude = timeout x (retries + 1), RAG = RAG_RETRIEVAL_TIMEOUT.
CLAUDE_CHAT_DEADLINE_SECONDS = float(os.getenv("CLAUDE_CHAT_DEADLINE_SECONDS", 45))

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
