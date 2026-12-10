"""One metrics log line per Claude chat message and per attachment worker job.

Lines are "key=value" pairs on the ChatBot.metrics logger. They carry ids, counts,
timings and token usage only: never message text, file names or the student id.
"""
import logging
import time
from contextlib import contextmanager
from dataclasses import dataclass, field

from django.conf import settings

logger = logging.getLogger("ChatBot.metrics")

UNKNOWN = "na"

# Price weights relative to one uncached input token, counted in twentieths so
# the sum stays an exact integer: output 5x, cache read 0.1x, cache write
# (5-minute TTL) 1.25x. The daily quota is counted in these units.
UNIT_TWENTIETHS_INPUT = 20
UNIT_TWENTIETHS_OUTPUT = 100
UNIT_TWENTIETHS_CACHE_READ = 2
UNIT_TWENTIETHS_CACHE_WRITE = 25


def elapsed_ms(started: float) -> int:
    return int((time.monotonic() - started) * 1000)


def format_line(event: str, fields: dict) -> str:
    values = " ".join(f"{key}={UNKNOWN if value is None else value}" for key, value in fields.items())
    return f"{event} {values}"


# Cost in USD from the configured prices, or None when any price is unset.
def cost_usd(input_tokens, output_tokens, cache_read, cache_write):
    prices = (
        settings.CLAUDE_PRICE_INPUT_PER_MTOK,
        settings.CLAUDE_PRICE_OUTPUT_PER_MTOK,
        settings.CLAUDE_PRICE_CACHE_READ_PER_MTOK,
        settings.CLAUDE_PRICE_CACHE_WRITE_PER_MTOK,
    )
    if any(price is None for price in prices):
        return None
    tokens = (input_tokens, output_tokens, cache_read, cache_write)
    return sum(count * price for count, price in zip(tokens, prices)) / 1_000_000


@dataclass
class ChatMetrics:
    """Collected while one Claude chat message is handled; logged once at the end."""

    session_id: str = ""
    model: str = ""
    outcome: str = "error"
    calls: int = 0
    searches: int = 0
    prefetch: bool = False
    rag_ms: int = 0
    rag_failures: int = 0
    claude_ms: int = 0
    wait_ms: int = 0
    input_tokens: int = 0
    output_tokens: int = 0
    cache_read: int = 0
    cache_write: int = 0
    error: str = None
    started: float = field(default_factory=time.monotonic)

    # Add one Claude response's token usage (input excludes the cached tokens).
    def add_usage(self, response) -> None:
        usage = getattr(response, "usage", None)
        self.input_tokens += getattr(usage, "input_tokens", 0) or 0
        self.output_tokens += getattr(usage, "output_tokens", 0) or 0
        self.cache_read += getattr(usage, "cache_read_input_tokens", 0) or 0
        self.cache_write += getattr(usage, "cache_creation_input_tokens", 0) or 0

    def cost(self):
        return cost_usd(self.input_tokens, self.output_tokens, self.cache_read, self.cache_write)

    # Price-weighted units used so far, rounded up: 1 unit = one uncached input token.
    def units(self) -> int:
        twentieths = (
            UNIT_TWENTIETHS_INPUT * self.input_tokens
            + UNIT_TWENTIETHS_OUTPUT * self.output_tokens
            + UNIT_TWENTIETHS_CACHE_READ * self.cache_read
            + UNIT_TWENTIETHS_CACHE_WRITE * self.cache_write
        )
        return -(-twentieths // 20)

    def log(self) -> None:
        cost = self.cost()
        logger.info(format_line("claude_chat", {
            "outcome": self.outcome,
            "session": self.session_id,
            "model": self.model,
            "calls": self.calls,
            "searches": self.searches,
            "prefetch": int(self.prefetch),
            "rag_ms": self.rag_ms,
            "rag_failures": self.rag_failures,
            "claude_ms": self.claude_ms,
            "wait_ms": self.wait_ms,
            "total_ms": elapsed_ms(self.started),
            "input": self.input_tokens,
            "output": self.output_tokens,
            "cache_read": self.cache_read,
            "cache_write": self.cache_write,
            "units": self.units(),
            "error": self.error or "-",
            "cost_usd": None if cost is None else f"{cost:.6f}",
        }))


@dataclass
class AttachmentJobMetrics:
    """Collected while the worker handles one queue message; logged once at the end."""

    attachment_id: str = ""
    queue_age_s: int = None
    outcome: str = "error"
    detected_type: str = None
    size_bytes: int = None
    pages: int = None
    attempt: int = None
    check_ms: int = 0
    upload_ms: int = 0
    started: float = field(default_factory=time.monotonic)

    def describe(self, attachment) -> None:
        self.detected_type = attachment.detected_type
        self.size_bytes = attachment.size_bytes
        self.attempt = attachment.attempts

    # Store the time spent in the block, in ms, in the named field.
    @contextmanager
    def timer(self, field_name: str):
        started = time.monotonic()
        try:
            yield
        finally:
            setattr(self, field_name, elapsed_ms(started))

    def log(self) -> None:
        logger.info(format_line("attachment_job", {
            "outcome": self.outcome,
            "attachment": self.attachment_id,
            "type": self.detected_type,
            "size_bytes": self.size_bytes,
            "pages": self.pages,
            "attempt": self.attempt,
            "queue_age_s": self.queue_age_s,
            "check_ms": self.check_ms,
            "upload_ms": self.upload_ms,
            "total_ms": elapsed_ms(self.started),
        }))
