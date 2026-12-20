"""Per-student request limits: fixed-window counters in the Django cache.

The key is the student id from the gateway headers (the gateway sets it from the
JWT and drops any value the client sent). cache.incr is atomic in the local-memory,
Redis and Memcached backends, so a burst from one student cannot slip past the limit.
A fixed window lets up to twice the limit through around a window boundary.
"""
import math
import time

from django.conf import settings
from django.core.cache import cache

SCOPE_CLAUDE_MESSAGE = "claude_message"
SCOPE_ATTACHMENT_UPLOAD = "attachment_upload"

MINUTE = 60
HOUR = 3600


class RateLimited(Exception):
    def __init__(self, retry_after_seconds: int):
        super().__init__("Rate limit reached")
        self.retry_after_seconds = retry_after_seconds


# Count this request in the current window; raise RateLimited once the count
# passes `limit`. A limit of 0 or less turns the check off.
def check_rate(scope: str, student_id, limit: int, window_seconds: int) -> None:
    if limit <= 0:
        return
    now = time.time()
    window_start = int(now // window_seconds) * window_seconds
    window_end = window_start + window_seconds
    key = f"ratelimit:{scope}:{student_id}:{window_start}"

    # The key outlives its window by a second so incr never races the expiry.
    cache.add(key, 0, timeout=math.ceil(window_end - now) + 1)
    try:
        count = cache.incr(key)
    except ValueError:  # evicted between add and incr
        cache.add(key, 1, timeout=math.ceil(window_end - now) + 1)
        count = 1

    if count > limit:
        raise RateLimited(max(1, math.ceil(window_end - now)))


def check_claude_message_rate(student_id) -> None:
    check_rate(SCOPE_CLAUDE_MESSAGE, student_id, settings.CLAUDE_CHAT_RATE_PER_MINUTE, MINUTE)


def check_upload_rate(student_id) -> None:
    check_rate(SCOPE_ATTACHMENT_UPLOAD, student_id, settings.CHAT_ATTACHMENT_UPLOAD_RATE_PER_HOUR, HOUR)
