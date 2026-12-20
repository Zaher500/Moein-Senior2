"""Daily Claude quota per student, in price-weighted token units.

1 unit = the price of one uncached input token (weights in chat_metrics.py).
The day starts at midnight in CLAUDE_QUOTA_TIME_ZONE. A message is checked
before it starts and charged after it ends, whatever its outcome, so messages
running at the same time can pass the limit by their own usage.
"""
import math
from datetime import datetime, time, timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from django.conf import settings
from django.core.exceptions import ImproperlyConfigured
from django.db import IntegrityError, transaction
from django.db.models import F
from django.utils import timezone

from ChatBot.models import ChatTokenUsage


class DailyQuotaExceeded(Exception):
    def __init__(self, quota: dict, retry_after_seconds: int):
        super().__init__("Daily quota reached")
        self.quota = quota
        self.retry_after_seconds = retry_after_seconds


# Called at startup (ChatbotConfig.ready): a zone missing from the time-zone
# database must stop the service, not fail the first Claude message.
def validate_quota_time_zone() -> None:
    try:
        ZoneInfo(settings.CLAUDE_QUOTA_TIME_ZONE)
    except (ZoneInfoNotFoundError, ValueError, OSError) as exc:
        raise ImproperlyConfigured(
            f"CLAUDE_QUOTA_TIME_ZONE {settings.CLAUDE_QUOTA_TIME_ZONE!r} is not a known time zone"
        ) from exc


def quota_zone() -> ZoneInfo:
    return ZoneInfo(settings.CLAUDE_QUOTA_TIME_ZONE)


# Today's date in the quota time zone.
def quota_day(now: datetime = None):
    return (now or timezone.now()).astimezone(quota_zone()).date()


# Midnight after `day` in the quota time zone.
def next_reset(day) -> datetime:
    return datetime.combine(day + timedelta(days=1), time.min, tzinfo=quota_zone())


def seconds_until(moment: datetime) -> int:
    return max(1, math.ceil((moment - timezone.now()).total_seconds()))


# One limit for everyone for now; 0 or less turns the quota off.
def get_daily_token_limit(student_id) -> int:
    return settings.CLAUDE_DAILY_TOKEN_LIMIT


def used_units(student_id, day) -> int:
    rows = ChatTokenUsage.objects.filter(student_id=student_id, day=day)
    return rows.values_list("units", flat=True).first() or 0


# The quota object of the API. limit and remaining are None when the quota is off.
def quota_status(student_id, day) -> dict:
    limit = get_daily_token_limit(student_id)
    used = used_units(student_id, day)
    enabled = limit > 0
    return {
        "limit": limit if enabled else None,
        "used": used,
        "remaining": max(0, limit - used) if enabled else None,
        "resets_at": next_reset(day).isoformat(),
    }


# Raise DailyQuotaExceeded once the day's usage has reached the limit.
def check_daily_quota(student_id, day) -> None:
    if get_daily_token_limit(student_id) <= 0:
        return
    quota = quota_status(student_id, day)
    if quota["remaining"] == 0:
        raise DailyQuotaExceeded(quota, seconds_until(next_reset(day)))


def add_units(student_id, day, units: int) -> int:
    rows = ChatTokenUsage.objects.filter(student_id=student_id, day=day)
    return rows.update(units=F("units") + units)


# Add `units` to the day's row, creating it if needed. Safe when two messages
# of one student finish together: the update is atomic, and a lost race to
# create the row falls back to the update.
def record_usage(student_id, day, units: int) -> None:
    if units <= 0 or add_units(student_id, day, units):
        return
    try:
        with transaction.atomic():
            ChatTokenUsage.objects.create(student_id=student_id, day=day, units=units)
    except IntegrityError:
        add_units(student_id, day, units)
