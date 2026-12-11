import os
from pathlib import Path

from dotenv import load_dotenv
from django.core.exceptions import ImproperlyConfigured

BASE_DIR = Path(__file__).resolve().parent.parent

# Local development only. Production should provide environment variables
# through the deployment environment.
load_dotenv(BASE_DIR / ".env")


SECRET_KEY = os.getenv("SECRET_KEY")

if not SECRET_KEY:
    raise ImproperlyConfigured("SECRET_KEY environment variable is required.")


DEBUG = os.getenv("DEBUG", "False").strip().lower() in {
    "1",
    "true",
    "yes",
    "on",
}

ALLOWED_HOSTS = [
    host.strip()
    for host in os.getenv(
        "ALLOWED_HOSTS",
        "localhost,127.0.0.1",
    ).split(",")
    if host.strip()
]


HF_TOKEN = os.getenv("HF_TOKEN")

EMBEDDING_MODEL = os.getenv(
    "EMBEDDING_MODEL",
    "BAAI/bge-m3",
)

EMBEDDING_DIMENSION = int(os.getenv("EMBEDDING_DIMENSION", "1024"))

MILVUS_HOST = os.getenv(
    "MILVUS_HOST",
    "localhost",
)

MILVUS_PORT = os.getenv(
    "MILVUS_PORT",
    "19530",
)

MILVUS_COLLECTION = os.getenv(
    "MILVUS_COLLECTION",
    "chatbot_lecture_chunks",
)

MILVUS_METRIC_TYPE = os.getenv(
    "MILVUS_METRIC_TYPE",
    "COSINE",
)


def read_int_setting(name: str, default: int) -> int:
    raw_value = os.getenv(name)

    if raw_value is None or not raw_value.strip():
        return default

    try:
        return int(raw_value.strip())
    except ValueError as exc:
        raise ImproperlyConfigured(
            f"{name} must be an integer."
        ) from exc


def validate_top_k_settings(default_top_k: int, max_top_k: int) -> None:
    if not 1 <= default_top_k <= max_top_k:
        raise ImproperlyConfigured(
            "RAG Top-K settings must satisfy "
            "1 <= RAG_DEFAULT_TOP_K <= RAG_MAX_TOP_K."
        )


# Number of RRF-fused chunks returned when a request omits top_k.
# Dense, sparse, and fused retrieval limits all equal the resolved top_k.
RAG_DEFAULT_TOP_K = read_int_setting("RAG_DEFAULT_TOP_K", 8)

# Upper bound accepted for an explicit top_k in retrieval requests.
RAG_MAX_TOP_K = read_int_setting("RAG_MAX_TOP_K", 20)

validate_top_k_settings(RAG_DEFAULT_TOP_K, RAG_MAX_TOP_K)

# Seconds a Milvus delete or list call may take before RAG answers 503.
# Keep it below Course's RAG_DELETE_TIMEOUT (10 s) so RAG answers first,
# and so no retry keeps running after the caller has given up.
MILVUS_TIMEOUT = read_int_setting("MILVUS_TIMEOUT", 5)

if MILVUS_TIMEOUT < 1:
    raise ImproperlyConfigured("MILVUS_TIMEOUT must be at least 1 second.")


# Blank or unset returns None. Otherwise a float in [0, 1].
def read_min_dense_score(name: str = "RAG_MIN_DENSE_SCORE") -> float | None:
    raw_value = os.getenv(name)

    if raw_value is None or not raw_value.strip():
        return None

    try:
        value = float(raw_value.strip())
    except ValueError as exc:
        raise ImproperlyConfigured(f"{name} must be a number.") from exc

    if not 0.0 <= value <= 1.0:
        raise ImproperlyConfigured(f"{name} must be between 0 and 1.")

    return value


# Evidence is sufficient when the best returned chunk's dense cosine
# (bge-m3) is at least this value. None turns the check off.
# Calibrated for bge-m3 on 2026-12-11: recalibrate if EMBEDDING_MODEL changes.
RAG_MIN_DENSE_SCORE = read_min_dense_score()

INSTALLED_APPS = [
    "rest_framework",
    "rag.apps.RagConfig",
]


RAG_INTERNAL_API_KEY = os.getenv("RAG_INTERNAL_API_KEY")


MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "django.middleware.common.CommonMiddleware",
]


ROOT_URLCONF = "core.urls"

TEMPLATES = []

WSGI_APPLICATION = "core.wsgi.application"


DATABASES = {}


AUTH_PASSWORD_VALIDATORS = []


LANGUAGE_CODE = "en-us"
TIME_ZONE = "UTC"

USE_I18N = True
USE_TZ = True


DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"


REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": [],
    "DEFAULT_PERMISSION_CLASSES": [],
    "DEFAULT_RENDERER_CLASSES": [
        "rest_framework.renderers.JSONRenderer",
    ],
    "UNAUTHENTICATED_USER": None,
}


# Without this, the rag logger's INFO lines (rag_evidence) are dropped.
LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "formatters": {
        "plain": {"format": "%(asctime)s %(levelname)s %(name)s %(message)s"},
    },
    "handlers": {
        "console": {"class": "logging.StreamHandler", "formatter": "plain"},
    },
    "loggers": {
        "rag": {
            "handlers": ["console"],
            "level": os.getenv("RAG_LOG_LEVEL", "INFO"),
            "propagate": False,
        },
    },
}


# Defensive defaults for an API-only internal service.
SECURE_CONTENT_TYPE_NOSNIFF = True
X_FRAME_OPTIONS = "DENY"
