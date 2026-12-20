"""Claude chat adapter: builds the request and runs the search tool loop.

It knows nothing about students or the database. The caller passes a `search`
function that already holds the student_id from the gateway headers, so the
model can only choose the query.
"""
import logging
import math
import time

import anthropic
from django.conf import settings

from ChatBot.services.chat_metrics import ChatMetrics
from ChatBot.services.fake_provider import fake_client, fake_provider_enabled
from ChatBot.services.prompt_builder import CLAUDE_SYSTEM_PROMPT

logger = logging.getLogger(__name__)

SEARCH_TOOL_NAME = "search_course_materials"
QUERY_MAX_LENGTH = 500

SEARCH_TOOL = {
    "name": SEARCH_TOOL_NAME,
    "description": (
        "Search the student's own course lectures and return the most relevant "
        "passages, each labelled with its citation number, e.g. [3]. Use it when the "
        "question may be answered by the student's lectures and the material already "
        "in the conversation does not answer it."
    ),
    "input_schema": {
        "type": "object",
        "properties": {
            "query": {
                "type": "string",
                "description": "What to look for, as a short search query.",
            },
        },
        "required": ["query"],
        "additionalProperties": False,
    },
    "strict": True,
}

LAST_SEARCH_NOTE = "This was your last search. Answer now with the material you already have."


# Claude answers these when it is rate limiting or overloaded.
BUSY_STATUS_CODES = (429, 529)


class ClaudeChatError(Exception):
    """Claude could not produce an answer (API error, timeout or deadline)."""


class ClaudeOverloaded(ClaudeChatError):
    """Claude answered 429 or 529. retry_after_seconds comes from its Retry-After."""

    def __init__(self, retry_after_seconds: int):
        super().__init__("Claude is rate limiting or overloaded")
        self.retry_after_seconds = retry_after_seconds


# Client for chat requests: short timeout, no SDK retries by default (see settings).
# The Files API client in claude_files.py has its own, longer settings.
def get_chat_client() -> anthropic.Anthropic:
    if fake_provider_enabled():
        return fake_client(timeout=settings.CLAUDE_CHAT_TIMEOUT_SECONDS)
    if not settings.ANTHROPIC_API_KEY:
        raise ClaudeChatError("ANTHROPIC_API_KEY is not set")
    return anthropic.Anthropic(
        api_key=settings.ANTHROPIC_API_KEY,
        timeout=settings.CLAUDE_CHAT_TIMEOUT_SECONDS,
        max_retries=settings.CLAUDE_CHAT_MAX_RETRIES,
    )


def thinking_param() -> dict:
    if settings.CLAUDE_CHAT_THINKING_ENABLED:
        return {"type": "adaptive"}
    return {"type": "disabled"}


# Seconds from Claude's Retry-After header, capped; the busy default when absent
# or not a number of seconds (an HTTP date is treated as absent).
def upstream_retry_after(response) -> int:
    default = settings.CLAUDE_CHAT_BUSY_RETRY_AFTER_SECONDS
    try:
        seconds = math.ceil(float(response.headers.get("retry-after")))
    except (AttributeError, TypeError, ValueError):
        return default
    if seconds <= 0:
        return default
    return min(seconds, settings.CLAUDE_UPSTREAM_RETRY_AFTER_CAP_SECONDS)


# Map an SDK error: 429/529 -> ClaudeOverloaded, anything else -> ClaudeChatError.
def chat_error(exc: anthropic.APIError) -> ClaudeChatError:
    if isinstance(exc, anthropic.APIStatusError) and exc.status_code in BUSY_STATUS_CODES:
        return ClaudeOverloaded(upstream_retry_after(exc.response))
    return ClaudeChatError("Claude request failed")


# One Messages API call. No temperature: current Claude models reject it.
def create_message(client, messages, metrics: ChatMetrics):
    started = time.monotonic()
    metrics.calls += 1
    try:
        response = client.messages.create(
            model=settings.CLAUDE_CHAT_MODEL,
            max_tokens=settings.CLAUDE_CHAT_MAX_TOKENS,
            thinking=thinking_param(),
            system=CLAUDE_SYSTEM_PROMPT,
            tools=[SEARCH_TOOL],
            tool_choice={"type": "auto", "disable_parallel_tool_use": True},
            messages=messages,
        )
    except anthropic.APIError as exc:
        metrics.error = type(exc).__name__
        raise chat_error(exc) from exc
    finally:
        metrics.claude_ms += int((time.monotonic() - started) * 1000)
    metrics.add_usage(response)
    log_usage(response)
    return response


# Token counts only, never content. The per-message totals are in the metrics line.
def log_usage(response) -> None:
    usage = getattr(response, "usage", None)
    logger.debug(
        "Claude chat call: stop=%s input=%s cache_read=%s cache_write=%s output=%s",
        getattr(response, "stop_reason", None),
        getattr(usage, "input_tokens", None),
        getattr(usage, "cache_read_input_tokens", None),
        getattr(usage, "cache_creation_input_tokens", None),
        getattr(usage, "output_tokens", None),
    )


# Worst-case seconds of one call: a Claude call (the timeout; with the default of
# no SDK retries nothing is added), or one RAG call. SDK retries would add their
# waits, which this cannot bound, so CLAUDE_CHAT_MAX_RETRIES stays 0.
def claude_call_seconds() -> float:
    return settings.CLAUDE_CHAT_TIMEOUT_SECONDS * (settings.CLAUDE_CHAT_MAX_RETRIES + 1)


def rag_call_seconds() -> float:
    return settings.RAG_RETRIEVAL_TIMEOUT


# True when calls needing `seconds` in the worst case still finish before the deadline.
def time_left_for(deadline: float, seconds: float) -> bool:
    return time.monotonic() + seconds <= deadline


# Run the search the model asked for. Returns (text, is_error).
def run_search(search, tool_input) -> tuple:
    query = str((tool_input or {}).get("query", "")).strip()[:QUERY_MAX_LENGTH]
    if not query:
        return "The search query is empty.", True
    return search(query)


# Answer every tool_use block of the response. Only the first is executed
# (parallel calls are disabled, so normally there is one); any other gets an error.
def tool_results(response, search, is_last_search) -> list:
    results = []
    for block in response.content:
        if block.type != "tool_use":
            continue
        if results or block.name != SEARCH_TOOL_NAME:
            text, is_error = "Only one search per turn is allowed.", True
        else:
            text, is_error = run_search(search, block.input)
            if is_last_search:
                text = f"{text}\n\n{LAST_SEARCH_NOTE}"
        results.append({
            "type": "tool_result",
            "tool_use_id": block.id,
            "content": text,
            "is_error": is_error,
        })
    return results


# Out of time: return the last response (the caller uses its text, if any),
# or fail when no call was made at all.
def stop_for_time(response, metrics: ChatMetrics):
    logger.warning("Claude chat stopped: not enough time left before the deadline")
    metrics.error = "deadline"
    if response is None:
        raise ClaudeChatError("Not enough time left for a Claude call")
    return response


# Call Claude, running searches while it asks for them: at most
# CLAUDE_CHAT_MAX_TOOL_CALLS searches and one more call than that.
# A call starts only if its worst case fits before the deadline; otherwise the
# loop stops and returns the last response. Returns the final response, whose
# stop_reason and text the caller checks.
def run_chat(messages, search, deadline: float, metrics: ChatMetrics = None):
    metrics = metrics or ChatMetrics()
    client = get_chat_client()
    max_searches = settings.CLAUDE_CHAT_MAX_TOOL_CALLS
    searches_done = 0
    response = None

    while True:
        if not time_left_for(deadline, claude_call_seconds()):
            return stop_for_time(response, metrics)
        response = create_message(client, messages, metrics)
        if response.stop_reason != "tool_use" or searches_done == max_searches:
            return response

        if not time_left_for(deadline, rag_call_seconds()):
            return stop_for_time(response, metrics)
        searches_done += 1
        metrics.searches = searches_done
        results = tool_results(response, search, is_last_search=searches_done == max_searches)
        # A new list each time: earlier requests keep the exact messages they sent.
        messages = messages + [
            {"role": "assistant", "content": response.content},
            {"role": "user", "content": results},
        ]
