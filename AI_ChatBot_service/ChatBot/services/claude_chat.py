"""Chat for sessions pinned to Claude (sessions with attachments).

Steps: refuse while attachments are processing, apply the student's rate limit
and daily quota, wait for a free Claude slot, optionally prefetch course passages,
run Claude with the search tool, add lecture names to the course sources, then
save both messages (the answer with its sources) together. Nothing is
saved when Claude fails or is busy, so the client can simply retry. The tokens
used are charged to the quota whatever the outcome. One metrics line is logged
for every message that passes the attachment check.
"""
import logging
import re
import threading
import time
from contextlib import contextmanager

from django.conf import settings
from django.db import DatabaseError, transaction

from ChatBot.selectors.attachment_selector import (
    get_ready_attachments,
    get_unready_attachment_ids,
)
from ChatBot.selectors.chat_message_selector import get_llm_ready_history
from ChatBot.services.chat_message_service import ChatMessageService
from ChatBot.services.chat_metrics import ChatMetrics
from ChatBot.services.claude_adapter import (
    ClaudeChatError,
    ClaudeOverloaded,
    rag_call_seconds,
    run_chat,
    time_left_for,
)
from ChatBot.services.course_client import CourseClientError, get_lecture_names
from ChatBot.services.evidence_policy import has_sufficient_evidence
from ChatBot.services.prompt_builder import build_claude_messages, format_course_passages
from ChatBot.services.rag_client import RAGClientError, retrieve_context
from ChatBot.services.rate_limit import RateLimited, check_claude_message_rate
from ChatBot.services.token_quota import (
    DailyQuotaExceeded,
    check_daily_quota,
    quota_day,
    quota_status,
    record_usage,
)

logger = logging.getLogger(__name__)

HISTORY_LIMIT = 10

WARNING_COURSE_SEARCH_UNAVAILABLE = "course_search_unavailable"
WARNING_ANSWER_TRUNCATED = "answer_truncated"
WARNING_REFUSED = "refused"
WARNING_LECTURE_NAMES_UNAVAILABLE = "lecture_names_unavailable"

REFUSAL_TEXT = "Sorry, I can't help with that request."
SEARCH_UNAVAILABLE_TEXT = "Course search is unavailable right now."
NO_PASSAGES_TEXT = "No course passages matched this search."

# Values of "outcome" in the claude_chat metrics line.
OUTCOME_OK = "ok"
OUTCOME_REFUSED = "refused"
OUTCOME_TRUNCATED = "truncated"
OUTCOME_UNAVAILABLE = "llm_unavailable"
OUTCOME_BUSY = "llm_busy"
OUTCOME_UPSTREAM_BUSY = "upstream_busy"
OUTCOME_RATE_LIMITED = "rate_limited"
OUTCOME_QUOTA_EXCEEDED = "quota_exceeded"

# Prefetch course passages only when the question names the lectures or the course.
# Arabic: substrings, so prefixes such as ال/بال/لل and plural forms also match.
COURSE_WORDS_ARABIC = ("محاضر", "مادة", "ماده", "كورس", "سلايد")
COURSE_WORDS_ENGLISH = re.compile(r"\b(lectures?|courses?|slides?)\b", re.IGNORECASE)


class AttachmentsNotReady(Exception):
    def __init__(self, attachment_ids):
        super().__init__("Attachments are still being processed")
        self.attachment_ids = attachment_ids


class ClaudeUnavailable(Exception):
    """Claude gave no usable answer; nothing was saved."""


class ClaudeBusy(Exception):
    """No Claude slot freed up in time (upstream=False), or Claude answered
    429/529 (upstream=True). Nothing was saved."""

    def __init__(self, retry_after_seconds: int, upstream: bool = False):
        super().__init__("Claude is busy")
        self.retry_after_seconds = retry_after_seconds
        self.upstream = upstream


# Slots limiting the Claude messages handled at once by this process.
# One semaphore per configured size, so tests can change the setting.
_slot_semaphores = {}
_slot_semaphores_lock = threading.Lock()


def claude_slots() -> threading.BoundedSemaphore:
    size = settings.CLAUDE_CHAT_MAX_CONCURRENT
    with _slot_semaphores_lock:
        if size not in _slot_semaphores:
            _slot_semaphores[size] = threading.BoundedSemaphore(size)
        return _slot_semaphores[size]


# Hold one slot for the whole message (prefetch, tool loop). Waits at most
# CLAUDE_CHAT_QUEUE_WAIT_SECONDS, then raises ClaudeBusy.
@contextmanager
def claude_slot(metrics: ChatMetrics):
    slots = claude_slots()
    started = time.monotonic()
    acquired = slots.acquire(timeout=settings.CLAUDE_CHAT_QUEUE_WAIT_SECONDS)
    metrics.wait_ms = int((time.monotonic() - started) * 1000)
    if not acquired:
        raise ClaudeBusy(settings.CLAUDE_CHAT_BUSY_RETRY_AFTER_SECONDS)
    try:
        yield
    finally:
        slots.release()


def mentions_course_material(text: str) -> bool:
    if COURSE_WORDS_ENGLISH.search(text):
        return True
    return any(word in text for word in COURSE_WORDS_ARABIC)


class CourseSearch:
    """RAG searches for one message. student_id comes from the gateway headers,
    never from the model. Numbers passages [1], [2], ... in one sequence across the
    prefetch and the tool calls; a chunk seen again keeps its number."""

    def __init__(self, student_id, metrics: ChatMetrics = None):
        self.student_id = student_id
        self.metrics = metrics or ChatMetrics()
        self.numbers = {}          # chunk key -> citation number
        self.numbered_chunks = []  # (number, chunk), each chunk once, in number order
        self.failed = False

    # The chunk's citation number, assigning the next one to a new chunk.
    def number(self, chunk) -> int:
        key = chunk.get("chunk_id") or chunk["chunk_text"]
        if key not in self.numbers:
            self.numbers[key] = len(self.numbers) + 1
            self.numbered_chunks.append((self.numbers[key], chunk))
        return self.numbers[key]

    # Returns (number, text) pairs for the chunks found, or None when RAG failed.
    # Chunks whose evidence RAG judged insufficient count as none found: they
    # are not numbered, not shown to Claude and not listed as sources.
    def fetch(self, query: str):
        started = time.monotonic()
        try:
            result = retrieve_context(student_id=self.student_id, query=query)
        except RAGClientError:
            logger.warning("Course search failed for a Claude chat message")
            self.failed = True
            self.metrics.rag_failures += 1
            return None
        finally:
            self.metrics.rag_ms += int((time.monotonic() - started) * 1000)
        if not has_sufficient_evidence(result):
            return []
        return [
            (self.number(chunk), chunk["chunk_text"])
            for chunk in result.get("chunks", [])
            if chunk.get("chunk_text")
        ]

    # The search_course_materials tool: returns (text, is_error).
    def __call__(self, query: str) -> tuple:
        passages = self.fetch(query)
        if passages is None:
            return SEARCH_UNAVAILABLE_TEXT, True
        return format_course_passages(passages) or NO_PASSAGES_TEXT, False


# Not counted against the rate limit and not logged while attachments are
# processing (409): such a message never reaches Claude. The quota is checked
# after the rate limit and before the slot, and keyed by the session's student
# (the same id as the header, already validated by the session lookup).
def send_with_claude(session, student_id, message_text: str) -> dict:
    unready_ids = get_unready_attachment_ids(session)
    if unready_ids:
        raise AttachmentsNotReady(unready_ids)

    metrics = ChatMetrics(session_id=str(session.session_id), model=settings.CLAUDE_CHAT_MODEL)
    day = quota_day()
    try:
        check_claude_message_rate(student_id)
        check_daily_quota(session.student_id, day)
        with claude_slot(metrics):
            result = answer_with_claude(session, student_id, message_text, metrics)
    except RateLimited:
        metrics.outcome = OUTCOME_RATE_LIMITED
        raise
    except DailyQuotaExceeded:
        metrics.outcome = OUTCOME_QUOTA_EXCEEDED
        raise
    except ClaudeBusy as exc:
        metrics.outcome = OUTCOME_UPSTREAM_BUSY if exc.upstream else OUTCOME_BUSY
        raise
    except ClaudeUnavailable:
        metrics.outcome = OUTCOME_UNAVAILABLE
        raise
    finally:
        charge_usage(session.student_id, day, metrics)
        metrics.log()
    result["quota"] = read_quota(session.student_id, day)
    return result


# Charge the tokens of every Claude call that returned, also when the message
# failed later (502, deadline, failed save). A failed write is logged and never
# changes the response; those tokens are then not counted.
def charge_usage(student_id, day, metrics: ChatMetrics) -> None:
    try:
        record_usage(student_id, day, metrics.units())
    except DatabaseError:
        logger.exception("Could not record Claude token usage")


# The quota object for the 201 response, or None when it cannot be read: the
# messages are already saved, so a failed read must not turn into an error.
def read_quota(student_id, day):
    try:
        return quota_status(student_id, day)
    except DatabaseError:
        logger.exception("Could not read the Claude token quota")
        return None


# The deadline starts once a slot is held, so the slot wait is not taken from it.
def answer_with_claude(session, student_id, message_text: str, metrics: ChatMetrics) -> dict:
    deadline = time.monotonic() + settings.CLAUDE_CHAT_DEADLINE_SECONDS
    attachments = get_ready_attachments(session)
    history = get_llm_ready_history(session=session, limit=HISTORY_LIMIT)
    search = CourseSearch(student_id, metrics)

    course_passages = ""
    if mentions_course_material(message_text) and time_left_for(deadline, rag_call_seconds()):
        metrics.prefetch = True
        course_passages = format_course_passages(search.fetch(message_text) or [])

    messages = build_claude_messages(attachments, history, message_text, course_passages)
    response = call_claude(messages, search, deadline, metrics)

    answer, warnings = read_answer(response)
    metrics.outcome = outcome_for(warnings)
    if search.failed:
        warnings.insert(0, WARNING_COURSE_SEARCH_UNAVAILABLE)

    names = find_lecture_names(student_id, search.numbered_chunks, deadline)
    sources = build_sources(attachments, search.numbered_chunks, names)
    if any(source["type"] == "course" and not source["lecture_name"] for source in sources):
        warnings.append(WARNING_LECTURE_NAMES_UNAVAILABLE)

    with transaction.atomic():
        user_message = ChatMessageService.create_user_message(session=session, content=message_text)
        assistant_message = ChatMessageService.create_assistant_message(
            session=session, content=answer, sources=sources
        )

    return {
        "user_message": user_message,
        "assistant_message": assistant_message,
        "sources": sources,
        "warnings": warnings,
    }


# run_chat with its errors mapped: 429/529 -> ClaudeBusy, others -> ClaudeUnavailable.
def call_claude(messages, search, deadline: float, metrics: ChatMetrics):
    try:
        return run_chat(messages, search, deadline, metrics)
    except ClaudeOverloaded as exc:
        logger.warning("Claude chat refused: Claude is rate limiting or overloaded")
        raise ClaudeBusy(exc.retry_after_seconds, upstream=True) from exc
    except ClaudeChatError as exc:
        logger.warning("Claude chat failed: %s", exc)
        raise ClaudeUnavailable() from exc


def outcome_for(warnings) -> str:
    if WARNING_REFUSED in warnings:
        return OUTCOME_REFUSED
    if WARNING_ANSWER_TRUNCATED in warnings:
        return OUTCOME_TRUNCATED
    return OUTCOME_OK


# The answer text and warnings from Claude's final response.
def read_answer(response) -> tuple:
    if response.stop_reason == "refusal":
        return REFUSAL_TEXT, [WARNING_REFUSED]

    text = "".join(block.text for block in response.content if block.type == "text").strip()
    if not text:
        raise ClaudeUnavailable()

    if response.stop_reason == "max_tokens":
        return text, [WARNING_ANSWER_TRUNCATED]
    return text, []


# Lecture and course names for the numbered chunks: {lecture_id: {...}}. Empty
# when there are no chunks, the lookup no longer fits in the time budget, or Course
# fails; those sources then have null names.
def find_lecture_names(student_id, numbered_chunks, deadline: float) -> dict:
    lecture_ids = [chunk.get("lecture_id") for _, chunk in numbered_chunks]
    if not any(lecture_ids) or not time_left_for(deadline, settings.COURSE_LOOKUP_TIMEOUT):
        return {}
    try:
        return get_lecture_names(student_id, lecture_ids)
    except CourseClientError:
        logger.warning("Lecture name lookup failed for a Claude chat message")
        return {}


# Everything Claude was given: the ready attachments, then each course passage
# once, with "ref" = the [n] the answer cites it by and its lecture and course
# names (None when unknown). The RRF score is left out: it means nothing to clients.
def build_sources(attachments, numbered_chunks, names) -> list:
    sources = [
        {
            "type": "attachment",
            "attachment_id": str(attachment.attachment_id),
            "original_name": attachment.original_name,
        }
        for attachment in attachments
    ]
    sources.extend(
        {
            "type": "course",
            "ref": number,
            "lecture_name": names.get(chunk.get("lecture_id"), {}).get("lecture_name"),
            "course_name": names.get(chunk.get("lecture_id"), {}).get("course_name"),
            "chunk_id": chunk.get("chunk_id"),
            "lecture_id": chunk.get("lecture_id"),
            "course_id": chunk.get("course_id"),
            "chunk_index": chunk.get("chunk_index"),
        }
        for number, chunk in numbered_chunks
    )
    return sources
