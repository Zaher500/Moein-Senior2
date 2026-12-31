import os
from pathlib import Path
from dotenv import load_dotenv

load_dotenv()

GATEWAY_SECRET = os.getenv("GATEWAY_SECRET")

BASE_DIR = Path(__file__).resolve().parent.parent

SECRET_KEY = os.getenv('SECRET_KEY', 'django-insecure-dummy-key')
DEBUG = os.getenv('DEBUG', 'True') == 'True'
ALLOWED_HOSTS = os.getenv('ALLOWED_HOSTS', 'localhost,127.0.0.1').split(',')

INSTALLED_APPS = [
    'django.contrib.admin',
    'django.contrib.auth',
    'django.contrib.contenttypes',
    'django.contrib.sessions',
    'django.contrib.messages',
    'django.contrib.staticfiles',
    'corsheaders',
    'rest_framework',
    'quiz.apps.QuizConfig',
]

MIDDLEWARE = [
    'quiz.middleware.GatewaySecretMiddleware',
    'corsheaders.middleware.CorsMiddleware',
    'django.middleware.security.SecurityMiddleware',
    'django.contrib.sessions.middleware.SessionMiddleware',
    'django.middleware.common.CommonMiddleware',
    'django.middleware.csrf.CsrfViewMiddleware',
    'django.contrib.auth.middleware.AuthenticationMiddleware',
    'django.contrib.messages.middleware.MessageMiddleware',
    'django.middleware.clickjacking.XFrameOptionsMiddleware',
]

ROOT_URLCONF = 'core.urls'

TEMPLATES = [
    {
        'BACKEND': 'django.template.backends.django.DjangoTemplates',
        'DIRS': [],
        'APP_DIRS': True,
        'OPTIONS': {
            'context_processors': [
                'django.template.context_processors.debug',
                'django.template.context_processors.request',
                'django.contrib.auth.context_processors.auth',
                'django.contrib.messages.context_processors.messages',
            ],
        },
    },
]

WSGI_APPLICATION = 'core.wsgi.application'

DATABASES = {
    'default': {
        'ENGINE': 'django.db.backends.mysql',
        'NAME': os.getenv('MYSQL_DB', 'quiz_db'),
        'USER': os.getenv('MYSQL_USER', 'root'),
        'PASSWORD': os.getenv('MYSQL_PASSWORD', 'your_password'),
        'HOST': os.getenv('MYSQL_HOST', 'localhost'),
        'PORT': os.getenv('MYSQL_PORT', '3306'),
    }
}

# MongoDB configuration
MONGO_URI = os.getenv('MONGO_URI', 'mongodb://localhost:27017')
MONGO_DB = os.getenv('MONGO_DB', 'quiz_results')
# RabbitMQ configuration
RABBITMQ_HOST = os.getenv("RABBITMQ_HOST", "localhost")
RABBITMQ_PORT = int(os.getenv("RABBITMQ_PORT", 5672))
RABBITMQ_USER = os.getenv("RABBITMQ_USER", "guest")
RABBITMQ_PASSWORD = os.getenv("RABBITMQ_PASSWORD", "guest")
RABBITMQ_QUEUE = os.getenv("RABBITMQ_QUEUE", "quiz_generation")

CORS_ALLOWED_ORIGINS = [
    "http://localhost:5173",
]

LANGUAGE_CODE = 'en-us'
TIME_ZONE = 'UTC'
USE_I18N = True
USE_TZ = True

STATIC_URL = 'static/'
DEFAULT_AUTO_FIELD = 'django.db.models.BigAutoField'

# Quiz processing lease configuration (seconds)
QUIZ_PROCESSING_HEARTBEAT_INTERVAL = int(
    os.getenv("QUIZ_PROCESSING_HEARTBEAT_INTERVAL", "15")
)

QUIZ_PROCESSING_LEASE_TIMEOUT = int(
    os.getenv("QUIZ_PROCESSING_LEASE_TIMEOUT", "120")
)

# Periodic stale quiz recovery interval in seconds.
QUIZ_RECOVERY_INTERVAL = int(
    os.getenv("QUIZ_RECOVERY_INTERVAL", "30")
)


# LLM request reliability configuration.
QUIZ_LLM_TIMEOUT = float(
    os.getenv("QUIZ_LLM_TIMEOUT", "180")
)

QUIZ_LLM_MAX_RETRIES = int(
    os.getenv("QUIZ_LLM_MAX_RETRIES", "0")
)


# Course Service lecture download timeouts (seconds).
QUIZ_COURSE_CONNECT_TIMEOUT = float(
    os.getenv("QUIZ_COURSE_CONNECT_TIMEOUT", "5")
)

QUIZ_COURSE_READ_TIMEOUT = float(
    os.getenv("QUIZ_COURSE_READ_TIMEOUT", "60")
)
