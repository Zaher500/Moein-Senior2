"""Chat for sessions pinned to Claude (sessions with attachments).

Steps: refuse while attachments are processing, optionally prefetch course
passages, run Claude with the search tool, then save both messages together.
Nothing is saved when Claude fails, so the client can simply retry.
"""
import logging
import re
import time

from django.conf import settings
from django.db import transaction

from ChatBot.selectors.attachment_selector import (
    get_ready_attachments,
    get_unready_attachment_ids,
)
from ChatBot.selectors.chat_message_selector import get_llm_ready_history
from ChatBot.services.chat_message_service import ChatMessageService
from ChatBot.services.claude_adapter import (
    ClaudeChatError,
    rag_call_seconds,
    run_chat,
    time_left_for,
)
from ChatBot.services.prompt_builder import build_claude_messages, format_course_passages
from ChatBot.services.rag_client import RAGClientError, retrieve_context

logger = logging.getLogger(__name__)

HISTORY_LIMIT = 10

WARNING_COURSE_SEARCH_UNAVAILABLE = "course_search_unavailable"
WARNING_ANSWER_TRUNCATED = "answer_truncated"
WARNING_REFUSED = "refused"

REFUSAL_TEXT = "Sorry, I can't help with that request."
SEARCH_UNAVAILABLE_TEXT = "Course search is unavailable right now."
NO_PASSAGES_TEXT = "No course passages matched this search."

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


def mentions_course_material(text: str) -> bool:
    if COURSE_WORDS_ENGLISH.search(text):
        return True
    return any(word in text for word in COURSE_WORDS_ARABIC)


class CourseSearch:
    """RAG searches for one message. student_id comes from the gateway headers,
    never from the model. Collects the chunks used, for the sources list."""

    def __init__(self, student_id):
        self.student_id = student_id
        self.chunks = []
        self.failed = False

    # Returns the chunks found, or None when RAG failed.
    def fetch(self, query: str):
        try:
            result = retrieve_context(student_id=self.student_id, query=query)
        except RAGClientError:
            logger.warning("Course search failed for a Claude chat message")
            self.failed = True
            return None
        chunks = [chunk for chunk in result.get("chunks", []) if chunk.get("chunk_text")]
        self.chunks.extend(chunks)
        return chunks

    # The search_course_materials tool: returns (text, is_error).
    def __call__(self, query: str) -> tuple:
        chunks = self.fetch(query)
        if chunks is None:
            return SEARCH_UNAVAILABLE_TEXT, True
        return format_course_passages(chunks) or NO_PASSAGES_TEXT, False


def send_with_claude(session, student_id, message_text: str) -> dict:
    unready_ids = get_unready_attachment_ids(session)
    if unready_ids:
        raise AttachmentsNotReady(unready_ids)

    deadline = time.monotonic() + settings.CLAUDE_CHAT_DEADLINE_SECONDS
    attachments = get_ready_attachments(session)
    history = get_llm_ready_history(session=session, limit=HISTORY_LIMIT)
    search = CourseSearch(student_id)

    course_passages = ""
    if mentions_course_material(message_text) and time_left_for(deadline, rag_call_seconds()):
        course_passages = format_course_passages(search.fetch(message_text) or [])

    messages = build_claude_messages(attachments, history, message_text, course_passages)
    try:
        response = run_chat(messages, search, deadline)
    except ClaudeChatError as exc:
        logger.warning("Claude chat failed: %s", exc)
        raise ClaudeUnavailable() from exc

    answer, warnings = read_answer(response)
    if search.failed:
        warnings.insert(0, WARNING_COURSE_SEARCH_UNAVAILABLE)

    with transaction.atomic():
        user_message = ChatMessageService.create_user_message(session=session, content=message_text)
        assistant_message = ChatMessageService.create_assistant_message(session=session, content=answer)

    return {
        "user_message": user_message,
        "assistant_message": assistant_message,
        "sources": build_sources(attachments, search.chunks),
        "warnings": warnings,
    }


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


# Everything Claude was given: the ready attachments, then the course passages
# (de-duplicated by chunk). The RRF score is left out: it means nothing to clients.
def build_sources(attachments, chunks) -> list:
    sources = [
        {
            "type": "attachment",
            "attachment_id": str(attachment.attachment_id),
            "original_name": attachment.original_name,
        }
        for attachment in attachments
    ]
    seen = set()
    for chunk in chunks:
        if chunk.get("chunk_id") in seen:
            continue
        seen.add(chunk.get("chunk_id"))
        sources.append({
            "type": "course",
            "chunk_id": chunk.get("chunk_id"),
            "lecture_id": chunk.get("lecture_id"),
            "course_id": chunk.get("course_id"),
            "chunk_index": chunk.get("chunk_index"),
        })
    return sources
