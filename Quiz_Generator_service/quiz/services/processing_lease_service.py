import uuid
from datetime import timedelta

from django.conf import settings
from django.db.models import Exists, OuterRef, Q
from django.utils import timezone

from quiz.models import Quiz, QuizAttempt


def lease_timeout():
    timeout = settings.QUIZ_PROCESSING_LEASE_TIMEOUT
    interval = settings.QUIZ_PROCESSING_HEARTBEAT_INTERVAL

    if interval <= 0 or timeout <= interval * 2:
        raise ValueError("Invalid quiz processing lease configuration")

    return timedelta(seconds=timeout)


def claim_quiz(quiz_id):
    lease_timeout()

    token = uuid.uuid4()
    now = timezone.now()

    has_attempts = QuizAttempt.objects.filter(
        quiz_id=OuterRef("pk")
    )

    claimed = (
        Quiz.objects.filter(
            quiz_id=quiz_id,
            status="PENDING",
        )
        .filter(~Exists(has_attempts))
        .update(
            status="PROCESSING",
            error=None,
            error_code=None,
            processing_token=token,
            processing_heartbeat_at=now,
            updated_at=now,
        )
    )

    return token if claimed else None


def renew_lease(quiz_id, token):
    if token is None:
        return False

    now = timezone.now()

    updated = Quiz.objects.filter(
        quiz_id=quiz_id,
        status="PROCESSING",
        processing_token=token,
        processing_heartbeat_at__gt=now - lease_timeout(),
    ).update(
        processing_heartbeat_at=now,
    )

    return updated == 1


def owns_lease(quiz_id, token):
    if token is None:
        return False

    return Quiz.objects.filter(
        quiz_id=quiz_id,
        status="PROCESSING",
        processing_token=token,
        processing_heartbeat_at__gt=(
            timezone.now() - lease_timeout()
        ),
    ).exists()


def recover_stale_quizzes(queryset=None):
    now = timezone.now()
    cutoff = now - lease_timeout()

    if queryset is None:
        queryset = Quiz.objects.all()

    return (
        queryset.filter(status="PROCESSING")
        .filter(
            Q(processing_heartbeat_at__lte=cutoff)
            | Q(
                processing_heartbeat_at__isnull=True,
                updated_at__lte=cutoff,
            )
        )
        .update(
            status="FAILED",
            error="Quiz generation timed out.",
            error_code="timed_out",
            processing_token=None,
            processing_heartbeat_at=None,
            updated_at=now,
        )
    )
