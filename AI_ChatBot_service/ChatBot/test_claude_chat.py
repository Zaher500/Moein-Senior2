"""Tests for Claude chat sessions (card 3). Claude, RAG and Groq are always mocked."""
import time
from types import SimpleNamespace
from unittest.mock import patch
from uuid import uuid4

import anthropic
import httpx
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import DatabaseError
from django.test import SimpleTestCase, TestCase, override_settings

from ChatBot.models import ChatAttachment, ChatMessage, ChatSession
from ChatBot.services.attachment_service import AttachmentError, ChatAttachmentService
from ChatBot.services.claude_adapter import (
    LAST_SEARCH_NOTE,
    SEARCH_TOOL,
    ClaudeChatError,
    run_chat,
)
from ChatBot.services.claude_chat import (
    REFUSAL_TEXT,
    SEARCH_UNAVAILABLE_TEXT,
    ClaudeUnavailable,
    mentions_course_material,
    read_answer,
)
from ChatBot.services.prompt_builder import (
    CLAUDE_SYSTEM_PROMPT,
    build_claude_messages,
    format_course_passages,
    safe_file_name,
)
from ChatBot.services.course_client import CourseClientError
from ChatBot.services.rag_client import RAGClientError
from ChatBot.test_attachments import PDF_BYTES, AttachmentTestMixin

GATEWAY_SECRET = "test-gateway-secret"
ANTHROPIC_PATH = "ChatBot.services.claude_adapter.anthropic.Anthropic"
RETRIEVE_PATH = "ChatBot.services.claude_chat.retrieve_context"
NAMES_PATH = "ChatBot.services.claude_chat.get_lecture_names"
# A message's fields before saved sources existed; Groq messages keep exactly these.
MESSAGE_FIELDS = {"message_id", "session", "role", "content", "created_at"}
LECTURE_NAMES = {
    "lec-1": {"lecture_name": "Testing Basics", "course_name": "Software Testing"},
    "lec-2": {"lecture_name": "Test Design", "course_name": "Software Testing"},
}

CLAUDE_SETTINGS = dict(
    GATEWAY_SECRET=GATEWAY_SECRET,
    ANTHROPIC_API_KEY="test-key",
    CLAUDE_CHAT_MODEL="claude-haiku-5-5",
    CLAUDE_CHAT_THINKING_ENABLED=False,
    CLAUDE_CHAT_MAX_TOKENS=2048,
    CLAUDE_CHAT_TIMEOUT_SECONDS=15,
    CLAUDE_CHAT_MAX_RETRIES=0,
    CLAUDE_CHAT_MAX_TOOL_CALLS=2,
    CLAUDE_CHAT_DEADLINE_SECONDS=45,
    RAG_RETRIEVAL_TIMEOUT=15,
    COURSE_LOOKUP_TIMEOUT=3,
)


class FakeClock:
    """Stands in for the adapter's `time` module so tests control elapsed time."""

    def __init__(self):
        self.now = 0.0

    def monotonic(self):
        return self.now


def text_block(text):
    return SimpleNamespace(type="text", text=text)


def tool_block(query, block_id="toolu_1", **extra_input):
    return SimpleNamespace(
        type="tool_use",
        id=block_id,
        name="search_course_materials",
        input={"query": query, **extra_input},
    )


def claude_response(stop_reason, *blocks):
    return SimpleNamespace(
        stop_reason=stop_reason,
        content=list(blocks),
        usage=SimpleNamespace(
            input_tokens=10,
            output_tokens=5,
            cache_read_input_tokens=0,
            cache_creation_input_tokens=0,
        ),
    )


def answer(text="The answer (lec3.pdf, page 2)."):
    return claude_response("end_turn", text_block(text))


def chunk(chunk_id, lecture_id="lec-1", text="Black-box testing checks behaviour."):
    return {
        "chunk_id": chunk_id,
        "lecture_id": lecture_id,
        "course_id": "course-1",
        "chunk_index": 0,
        "chunk_text": text,
        "score": 0.03,
    }


def rag_result(*chunks):
    return {"chunks": list(chunks), "context_text": "", "sources": []}


def connection_error():
    return anthropic.APIConnectionError(
        message="secret provider detail",
        request=httpx.Request("POST", "https://api.anthropic.com/v1/messages"),
    )


# ---------------------------------------------------------------------------
# Prefetch keyword rule
# ---------------------------------------------------------------------------


class CourseKeywordTests(SimpleTestCase):
    def test_arabic_course_words_match(self):
        for text in (
            "ماذا تقول المحاضرة الثالثة؟",
            "لخص محاضرات الأسبوع",
            "ما المطلوب في المادة؟",
            "هل هذا موجود بالمادة",
            "اشرح أهم نقاط الكورس",
            "راجع السلايدات",
        ):
            with self.subTest(text=text):
                self.assertTrue(mentions_course_material(text))

    def test_english_course_words_match(self):
        for text in (
            "What does lecture 3 say?",
            "Summarize the Lectures",
            "Is this in the course?",
            "Check the slides",
            "Which slide covers it?",
        ):
            with self.subTest(text=text):
                self.assertTrue(mentions_course_material(text))

    def test_other_questions_do_not_match(self):
        for text in (
            "What is polymorphism?",
            "Explain the diagram in my file",
            "Explain the coursework rules",
            "اشرح هذا الملف",
            "ما هو التعريف؟",
        ):
            with self.subTest(text=text):
                self.assertFalse(mentions_course_material(text))


# ---------------------------------------------------------------------------
# Claude adapter: client, request and tool loop
# ---------------------------------------------------------------------------


@override_settings(**CLAUDE_SETTINGS)
class ClaudeAdapterTests(SimpleTestCase):
    def setUp(self):
        patcher = patch(ANTHROPIC_PATH)
        self.anthropic_class = patcher.start()
        self.addCleanup(patcher.stop)
        self.create = self.anthropic_class.return_value.messages.create
        self.messages = [{"role": "user", "content": [{"type": "text", "text": "Hi"}]}]
        self.searches = []

    def search(self, query):
        self.searches.append(query)
        return f"passages for {query}", False

    def chat(self, deadline=None):
        return run_chat(self.messages, self.search, deadline or time.monotonic() + 45)

    def test_client_uses_short_timeout_and_no_retries(self):
        self.create.return_value = answer()
        self.chat()
        self.anthropic_class.assert_called_once_with(
            api_key="test-key", timeout=15, max_retries=0
        )

    def test_request_parameters(self):
        self.create.return_value = answer()
        self.chat()

        kwargs = self.create.call_args.kwargs
        self.assertEqual(kwargs["model"], "claude-haiku-5-5")
        self.assertEqual(kwargs["max_tokens"], 2048)
        self.assertEqual(kwargs["thinking"], {"type": "disabled"})
        self.assertEqual(kwargs["system"], CLAUDE_SYSTEM_PROMPT)
        self.assertEqual(kwargs["tools"], [SEARCH_TOOL])
        self.assertEqual(
            kwargs["tool_choice"], {"type": "auto", "disable_parallel_tool_use": True}
        )
        self.assertEqual(kwargs["messages"], self.messages)
        for name in ("temperature", "top_p", "top_k"):
            self.assertNotIn(name, kwargs)

    def test_search_tool_accepts_only_a_query(self):
        schema = SEARCH_TOOL["input_schema"]
        self.assertTrue(SEARCH_TOOL["strict"])
        self.assertEqual(list(schema["properties"]), ["query"])
        self.assertFalse(schema["additionalProperties"])

    @override_settings(CLAUDE_CHAT_MODEL="claude-sonnet-5-5", CLAUDE_CHAT_THINKING_ENABLED=True)
    def test_thinking_setting_switches_to_adaptive(self):
        self.create.return_value = answer()
        self.chat()
        kwargs = self.create.call_args.kwargs
        self.assertEqual(kwargs["model"], "claude-sonnet-5-5")
        self.assertEqual(kwargs["thinking"], {"type": "adaptive"})

    def test_tool_result_is_sent_after_the_assistant_turn(self):
        tool_response = claude_response("tool_use", tool_block("testing levels"))
        self.create.side_effect = [tool_response, answer()]

        self.chat()

        second_messages = self.create.call_args_list[1].kwargs["messages"]
        self.assertEqual(second_messages[:-2], self.messages)
        self.assertEqual(
            second_messages[-2], {"role": "assistant", "content": tool_response.content}
        )
        result = second_messages[-1]["content"][0]
        self.assertEqual(result["type"], "tool_result")
        self.assertEqual(result["tool_use_id"], "toolu_1")
        self.assertFalse(result["is_error"])
        self.assertTrue(result["content"].startswith("passages for testing levels"))
        # The first request keeps exactly what it sent.
        self.assertEqual(len(self.create.call_args_list[0].kwargs["messages"]), 1)

    def test_at_most_two_searches_and_three_calls(self):
        self.create.side_effect = [
            claude_response("tool_use", tool_block(f"query {n}", block_id=f"toolu_{n}"))
            for n in range(5)
        ]

        response = self.chat()

        self.assertEqual(self.create.call_count, 3)
        self.assertEqual(self.searches, ["query 0", "query 1"])
        self.assertEqual(response.stop_reason, "tool_use")

        third_messages = self.create.call_args_list[2].kwargs["messages"]
        first_result = third_messages[2]["content"][0]["content"]
        last_result = third_messages[4]["content"][0]["content"]
        self.assertNotIn(LAST_SEARCH_NOTE, first_result)
        self.assertTrue(last_result.endswith(LAST_SEARCH_NOTE))

    def test_empty_query_is_not_searched(self):
        self.create.side_effect = [claude_response("tool_use", tool_block("   ")), answer()]
        self.chat()

        self.assertEqual(self.searches, [])
        result = self.create.call_args_list[1].kwargs["messages"][-1]["content"][0]
        self.assertTrue(result["is_error"])

    def test_extra_tool_calls_in_one_turn_get_an_error(self):
        self.create.side_effect = [
            claude_response(
                "tool_use", tool_block("first", "toolu_a"), tool_block("second", "toolu_b")
            ),
            answer(),
        ]
        self.chat()

        self.assertEqual(self.searches, ["first"])
        results = self.create.call_args_list[1].kwargs["messages"][-1]["content"]
        self.assertEqual([r["tool_use_id"] for r in results], ["toolu_a", "toolu_b"])
        self.assertEqual([r["is_error"] for r in results], [False, True])

    def test_api_error_becomes_claude_chat_error(self):
        self.create.side_effect = connection_error()
        with self.assertRaises(ClaudeChatError):
            self.chat()

    def test_no_call_after_the_deadline(self):
        with self.assertRaises(ClaudeChatError):
            self.chat(deadline=time.monotonic() - 1)
        self.create.assert_not_called()

    def test_no_claude_call_when_its_worst_case_does_not_fit(self):
        # 14 s left; a Claude call may take 15 s (no SDK retries).
        with self.assertRaises(ClaudeChatError):
            self.chat(deadline=time.monotonic() + 14)
        self.create.assert_not_called()

    def use_fake_clock(self):
        clock = FakeClock()
        patcher = patch("ChatBot.services.claude_adapter.time", clock)
        patcher.start()
        self.addCleanup(patcher.stop)
        return clock

    @override_settings(CLAUDE_CHAT_DEADLINE_SECONDS=60)
    def test_stops_when_too_little_time_is_left_for_another_claude_call(self):
        clock = self.use_fake_clock()
        first = claude_response("tool_use", text_block("Partial answer"), tool_block("q"))

        def slow_search(query):
            self.searches.append(query)
            clock.now += 41  # a slow RAG call
            return "passages", False

        def first_call(**kwargs):
            clock.now += 5
            return first

        self.create.side_effect = first_call

        # Call 1 at 0 s, the search fits at 5 s (5 + 15 <= 60), but at 46 s
        # another Claude call (15 s) would end at 61 s, past the 60 s deadline.
        response = run_chat(self.messages, slow_search, deadline=60)

        self.assertIs(response, first)
        self.assertEqual(self.searches, ["q"])
        self.assertEqual(self.create.call_count, 1)

    def test_no_search_when_its_worst_case_does_not_fit(self):
        clock = self.use_fake_clock()
        first = claude_response("tool_use", tool_block("q"))

        def first_call(**kwargs):
            clock.now += 31
            return first

        self.create.side_effect = first_call

        # At 31 s, a search (15 s) would end at 46 s, past the 45 s deadline.
        response = self.chat(deadline=45)

        self.assertIs(response, first)
        self.assertEqual(self.searches, [])
        self.assertEqual(self.create.call_count, 1)

    @override_settings(ANTHROPIC_API_KEY=None)
    def test_missing_api_key_is_a_chat_error(self):
        with self.assertRaises(ClaudeChatError):
            self.chat()
        self.anthropic_class.assert_not_called()


# ---------------------------------------------------------------------------
# Message building
# ---------------------------------------------------------------------------


def fake_attachment(name, detected_type, file_id):
    return SimpleNamespace(
        original_name=name, detected_type=detected_type, provider_file_id=file_id
    )


class ClaudeMessageBuildingTests(SimpleTestCase):
    def test_attachments_come_first_with_a_cache_breakpoint_on_the_last_block(self):
        attachments = [
            fake_attachment("lec3.pdf", "application/pdf", "file_pdf"),
            fake_attachment("diagram.png", "image/png", "file_png"),
        ]
        messages = build_claude_messages(attachments, [], "Explain page 2")

        first = messages[0]["content"]
        self.assertEqual(first[0], {"type": "text", "text": "Attached file: lec3.pdf"})
        self.assertEqual(
            first[1], {"type": "document", "source": {"type": "file", "file_id": "file_pdf"}}
        )
        self.assertEqual(first[2], {"type": "text", "text": "Attached file: diagram.png"})
        self.assertEqual(first[3]["type"], "image")
        self.assertEqual(first[3]["source"], {"type": "file", "file_id": "file_png"})
        self.assertEqual(first[3]["cache_control"], {"type": "ephemeral"})
        self.assertEqual(sum("cache_control" in block for block in first), 1)

    def test_current_turn_has_passages_then_question_with_a_breakpoint(self):
        passages = format_course_passages([(1, "first"), (2, "second")])
        messages = build_claude_messages([], [], "What is it?", passages)

        current = messages[-1]
        self.assertEqual(current["role"], "user")
        self.assertIn("[1]\nfirst\n\n[2]\nsecond", current["content"][0]["text"])
        self.assertEqual(current["content"][1]["text"], "What is it?")
        self.assertEqual(current["content"][1]["cache_control"], {"type": "ephemeral"})

    def test_history_is_kept_and_cannot_start_with_assistant(self):
        history = [
            {"role": "assistant", "content": "old answer"},
            {"role": "user", "content": "earlier question"},
            {"role": "assistant", "content": ""},
            {"role": "assistant", "content": "earlier answer"},
        ]
        messages = build_claude_messages([], history, "Now?")

        self.assertEqual(
            messages[:2],
            [
                {"role": "user", "content": "earlier question"},
                {"role": "assistant", "content": "earlier answer"},
            ],
        )
        self.assertEqual(len(messages), 3)

    def test_file_names_are_one_short_line(self):
        self.assertEqual(safe_file_name("lec\n3\t.pdf"), "lec 3 .pdf")
        self.assertEqual(len(safe_file_name("a" * 300)), 100)
        self.assertEqual(safe_file_name("\n"), "unnamed file")


# ---------------------------------------------------------------------------
# Send message API for a Claude session
# ---------------------------------------------------------------------------


@override_settings(**CLAUDE_SETTINGS)
class ClaudeSessionSendMessageTests(TestCase):
    def setUp(self):
        self.student_id = uuid4()
        self.session = ChatSession.objects.create(
            student_id=self.student_id,
            title="With files",
            llm_provider=ChatSession.PROVIDER_CLAUDE,
        )
        self.pdf = self.make_attachment("lec3.pdf", ChatAttachment.STATUS_READY, "file_pdf")

        anthropic_patcher = patch(ANTHROPIC_PATH)
        self.anthropic_class = anthropic_patcher.start()
        self.addCleanup(anthropic_patcher.stop)
        self.create = self.anthropic_class.return_value.messages.create
        self.create.return_value = answer()

        retrieve_patcher = patch(RETRIEVE_PATH)
        self.retrieve = retrieve_patcher.start()
        self.addCleanup(retrieve_patcher.stop)
        self.retrieve.return_value = rag_result(chunk("c1"))

        names_patcher = patch(NAMES_PATH, return_value=LECTURE_NAMES)
        self.lecture_names = names_patcher.start()
        self.addCleanup(names_patcher.stop)

    def make_attachment(self, name, status, file_id=None, detected_type="application/pdf"):
        return ChatAttachment.objects.create(
            session=self.session,
            student_id=self.student_id,
            original_name=name,
            detected_type=detected_type,
            size_bytes=10,
            storage_path=f"{uuid4()}.pdf",
            status=status,
            provider_file_id=file_id,
        )

    def send(self, content):
        return self.client.post(
            f"/api/chat/sessions/{self.session.session_id}/messages/send/",
            {"content": content},
            content_type="application/json",
            HTTP_X_GATEWAY_SECRET=GATEWAY_SECRET,
            HTTP_X_STUDENT_ID=str(self.student_id),
        )

    def sent_messages(self, call_index=0):
        return self.create.call_args_list[call_index].kwargs["messages"]

    def test_question_without_course_words_skips_prefetch(self):
        response = self.send("Explain the diagram on page 2")

        self.assertEqual(response.status_code, 201)
        body = response.json()
        self.assertEqual(
            set(body), {"user_message", "assistant_message", "sources", "warnings", "quota"}
        )
        self.assertEqual(body["assistant_message"]["content"], "The answer (lec3.pdf, page 2).")
        self.assertEqual(body["warnings"], [])
        self.assertEqual(
            body["sources"],
            [{
                "type": "attachment",
                "attachment_id": str(self.pdf.attachment_id),
                "original_name": "lec3.pdf",
            }],
        )
        self.retrieve.assert_not_called()
        current_turn = self.sent_messages()[-1]["content"]
        self.assertEqual(len(current_turn), 1)
        self.assertEqual(ChatMessage.objects.filter(session=self.session).count(), 2)

    def test_english_course_word_prefetches_passages(self):
        response = self.send("What does the lecture say about testing?")

        self.assertEqual(response.status_code, 201)
        self.retrieve.assert_called_once_with(
            student_id=str(self.student_id),
            query="What does the lecture say about testing?",
        )
        passages = self.sent_messages()[-1]["content"][0]["text"]
        self.assertIn("[1]\nBlack-box testing checks behaviour.", passages)
        self.assertEqual(
            response.json()["sources"][1],
            {
                "type": "course",
                "ref": 1,
                "lecture_name": "Testing Basics",
                "course_name": "Software Testing",
                "chunk_id": "c1",
                "lecture_id": "lec-1",
                "course_id": "course-1",
                "chunk_index": 0,
            },
        )

    def test_arabic_course_word_prefetches_passages(self):
        response = self.send("ماذا تقول المحاضرة عن الاختبار؟")

        self.assertEqual(response.status_code, 201)
        self.retrieve.assert_called_once()
        self.assertIn("[1]\n", self.sent_messages()[-1]["content"][0]["text"])

    def test_attachments_are_sent_as_file_blocks_and_failed_ones_are_skipped(self):
        self.make_attachment("broken.pdf", ChatAttachment.STATUS_FAILED)
        self.send("Summarize my file")

        first_turn = self.sent_messages()[0]["content"]
        self.assertEqual(
            first_turn,
            [
                {"type": "text", "text": "Attached file: lec3.pdf"},
                {
                    "type": "document",
                    "source": {"type": "file", "file_id": "file_pdf"},
                    "cache_control": {"type": "ephemeral"},
                },
            ],
        )

    def test_tool_search_uses_the_student_id_from_the_headers(self):
        self.retrieve.side_effect = [
            rag_result(chunk("c1")),
            rag_result(chunk("c1"), chunk("c2", lecture_id="lec-2")),
        ]
        self.create.side_effect = [
            claude_response(
                "tool_use", tool_block("black box testing", student_id=str(uuid4()))
            ),
            answer(),
        ]

        response = self.send("Compare my file with the course")

        self.assertEqual(response.status_code, 201)
        self.assertEqual(self.retrieve.call_args_list[1].kwargs, {
            "student_id": str(self.student_id),
            "query": "black box testing",
        })
        course = [(s["ref"], s["chunk_id"]) for s in response.json()["sources"] if s["type"] == "course"]
        self.assertEqual(course, [(1, "c1"), (2, "c2")])

    def test_numbers_run_across_prefetch_and_tool_and_repeats_keep_theirs(self):
        self.retrieve.side_effect = [
            rag_result(chunk("c1", text="Passage one."), chunk("c2", text="Passage two.")),
            rag_result(chunk("c3", text="Passage three."), chunk("c1", text="Passage one.")),
        ]
        self.create.side_effect = [
            claude_response("tool_use", tool_block("more")),
            answer("Answer [1] and [3]."),
        ]

        response = self.send("What does the course say?")

        prefetch_text = self.sent_messages(0)[-1]["content"][0]["text"]
        self.assertIn("[1]\nPassage one.\n\n[2]\nPassage two.", prefetch_text)
        tool_text = self.sent_messages(1)[-1]["content"][0]["content"]
        self.assertTrue(tool_text.startswith("[3]\nPassage three.\n\n[1]\nPassage one."))

        refs = {s["ref"]: s["chunk_id"] for s in response.json()["sources"] if s["type"] == "course"}
        self.assertEqual(refs, {1: "c1", 2: "c2", 3: "c3"})

    def test_no_ids_reach_the_model(self):
        self.retrieve.return_value = rag_result(chunk("chunk-uuid-1", lecture_id="lecture-uuid-1"))
        self.create.side_effect = [claude_response("tool_use", tool_block("q")), answer()]

        self.send("What does the lecture say?")

        sent = str(self.sent_messages(1))
        for identifier in ("chunk-uuid-1", "lecture-uuid-1", "course-1", str(self.pdf.attachment_id)):
            self.assertNotIn(identifier, sent)

    def test_course_sources_carry_lecture_names_and_the_text_is_unchanged(self):
        self.retrieve.return_value = rag_result(chunk("c1"), chunk("c2", lecture_id="lec-2"))
        self.create.return_value = answer("Black-box testing [1]. Both [1][2].")

        response = self.send("What does the lecture say?")

        self.assertEqual(response.status_code, 201)
        body = response.json()
        self.assertEqual(body["assistant_message"]["content"], "Black-box testing [1]. Both [1][2].")
        self.assertEqual(body["warnings"], [])
        self.lecture_names.assert_called_once_with(str(self.student_id), ["lec-1", "lec-2"])
        course = [
            (s["ref"], s["lecture_name"], s["course_name"]) for s in body["sources"] if s["type"] == "course"
        ]
        self.assertEqual(course, [
            (1, "Testing Basics", "Software Testing"),
            (2, "Test Design", "Software Testing"),
        ])

    def test_lookup_failure_gives_null_names_and_a_warning(self):
        self.lecture_names.side_effect = CourseClientError("down")
        self.create.return_value = answer("Black-box testing [1].")

        with self.assertLogs("ChatBot.services.claude_chat", level="WARNING"):
            response = self.send("What does the lecture say?")

        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json()["assistant_message"]["content"], "Black-box testing [1].")
        self.assertEqual(response.json()["warnings"], ["lecture_names_unavailable"])
        course = response.json()["sources"][1]
        self.assertIsNone(course["lecture_name"])
        self.assertIsNone(course["course_name"])
        self.assertEqual(ChatMessage.objects.count(), 2)

    def test_lecture_course_does_not_know_gets_null_names_and_a_warning(self):
        # For example a deleted lecture whose chunks are still in Milvus.
        self.lecture_names.return_value = {}

        response = self.send("What does the lecture say?")

        self.assertIsNone(response.json()["sources"][1]["lecture_name"])
        self.assertEqual(response.json()["warnings"], ["lecture_names_unavailable"])

    def test_no_lookup_and_no_warning_without_course_passages(self):
        response = self.send("Explain the diagram on page 2")

        self.assertEqual(response.status_code, 201)
        self.lecture_names.assert_not_called()
        self.assertEqual(response.json()["warnings"], [])

    # 46 s: never fits in the 45 s budget, while the RAG and Claude calls do.
    @override_settings(COURSE_LOOKUP_TIMEOUT=46)
    def test_lookup_is_skipped_when_it_does_not_fit_the_budget(self):
        response = self.send("What does the lecture say?")

        self.assertEqual(response.status_code, 201)
        self.lecture_names.assert_not_called()
        self.assertIsNone(response.json()["sources"][1]["lecture_name"])
        self.assertEqual(response.json()["warnings"], ["lecture_names_unavailable"])

    def test_sources_are_saved_with_the_answer_only(self):
        response = self.send("What does the lecture say?")

        sources = response.json()["sources"]
        self.assertEqual(ChatMessage.objects.get(role="assistant").sources, sources)
        self.assertIsNone(ChatMessage.objects.get(role="user").sources)
        self.assertEqual(response.json()["assistant_message"]["sources"], sources)
        self.assertNotIn("sources", response.json()["user_message"])

    def test_warnings_are_not_saved(self):
        self.lecture_names.return_value = {}
        self.send("What does the lecture say?")

        saved = ChatMessage.objects.get(role="assistant").sources
        self.assertTrue(all("warnings" not in source for source in saved))

    def test_history_returns_saved_sources_and_omits_null_ones(self):
        ChatMessage.objects.create(session=self.session, role="assistant", content="Older answer")
        sent = self.send("What does the lecture say?").json()

        response = self.client.get(
            f"/api/chat/sessions/{self.session.session_id}/",
            HTTP_X_GATEWAY_SECRET=GATEWAY_SECRET,
            HTTP_X_STUDENT_ID=str(self.student_id),
        )

        self.assertEqual(response.status_code, 200)
        messages = {m["content"]: m for m in response.json()["messages"]}
        older = messages["Older answer"]
        question = messages["What does the lecture say?"]
        reply = messages[sent["assistant_message"]["content"]]
        self.assertEqual(set(older), MESSAGE_FIELDS)
        self.assertEqual(set(question), MESSAGE_FIELDS)
        self.assertEqual(set(reply), MESSAGE_FIELDS | {"sources"})
        self.assertEqual(reply["sources"], sent["sources"])
        self.assertEqual(reply["sources"][1]["lecture_name"], "Testing Basics")

    def test_history_comes_after_the_attachments(self):
        ChatMessage.objects.create(session=self.session, role="user", content="Earlier question")
        ChatMessage.objects.create(session=self.session, role="assistant", content="Earlier answer")

        self.send("Next question")

        messages = self.sent_messages()
        self.assertEqual(messages[1], {"role": "user", "content": "Earlier question"})
        self.assertEqual(messages[2], {"role": "assistant", "content": "Earlier answer"})
        self.assertEqual(messages[3]["content"][-1]["text"], "Next question")

    def test_unready_attachment_returns_409_and_saves_nothing(self):
        pending = self.make_attachment("new.pdf", ChatAttachment.STATUS_PENDING)

        response = self.send("Explain my file")

        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.json()["code"], "attachments_not_ready")
        self.assertEqual(response.json()["attachment_ids"], [str(pending.attachment_id)])
        self.assertEqual(ChatMessage.objects.count(), 0)
        self.anthropic_class.assert_not_called()

    def test_claude_error_returns_502_and_saves_nothing(self):
        self.create.side_effect = connection_error()

        response = self.send("Explain my file")

        self.assertEqual(response.status_code, 502)
        self.assertEqual(response.json()["code"], "llm_unavailable")
        self.assertNotIn("secret provider detail", response.content.decode())
        self.assertEqual(ChatMessage.objects.count(), 0)

    def test_empty_answer_returns_502(self):
        self.create.return_value = claude_response("end_turn", text_block("  "))
        response = self.send("Explain my file")
        self.assertEqual(response.status_code, 502)
        self.assertEqual(ChatMessage.objects.count(), 0)

    def test_prefetch_failure_still_answers_with_a_warning(self):
        self.retrieve.side_effect = RAGClientError("down")

        response = self.send("What does the course say?")

        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json()["warnings"], ["course_search_unavailable"])
        self.assertEqual([s["type"] for s in response.json()["sources"]], ["attachment"])

    def test_tool_search_failure_is_an_error_result(self):
        self.retrieve.side_effect = RAGClientError("down")
        self.create.side_effect = [claude_response("tool_use", tool_block("x")), answer()]

        response = self.send("Explain my file")

        self.assertEqual(response.status_code, 201)
        result = self.sent_messages(1)[-1]["content"][0]
        self.assertTrue(result["is_error"])
        self.assertTrue(result["content"].startswith(SEARCH_UNAVAILABLE_TEXT))
        self.assertEqual(response.json()["warnings"], ["course_search_unavailable"])

    def test_refusal_saves_a_fixed_reply(self):
        self.create.return_value = claude_response("refusal")

        response = self.send("Explain my file")

        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json()["assistant_message"]["content"], REFUSAL_TEXT)
        self.assertEqual(response.json()["warnings"], ["refused"])

    def test_truncated_answer_is_kept_with_a_warning(self):
        self.create.return_value = claude_response("max_tokens", text_block("Partial"))

        response = self.send("Explain my file")

        self.assertEqual(response.json()["assistant_message"]["content"], "Partial")
        self.assertEqual(response.json()["warnings"], ["answer_truncated"])

    # 14 s: shorter than one 15 s Claude call.
    @override_settings(CLAUDE_CHAT_DEADLINE_SECONDS=14)
    def test_budget_too_short_for_claude_returns_502(self):
        response = self.send("Explain my file")

        self.assertEqual(response.status_code, 502)
        self.create.assert_not_called()
        self.assertEqual(ChatMessage.objects.count(), 0)

    @override_settings(CLAUDE_CHAT_DEADLINE_SECONDS=14)
    def test_prefetch_is_skipped_when_its_worst_case_does_not_fit(self):
        # 14 s left: no room for a 15 s RAG call, nor for a 15 s Claude call.
        response = self.send("What does the lecture say?")

        self.assertEqual(response.status_code, 502)
        self.retrieve.assert_not_called()
        self.create.assert_not_called()


class ReadAnswerTests(SimpleTestCase):
    def test_loop_stopped_for_time_keeps_the_text_it_has(self):
        response = claude_response("tool_use", text_block("Partial answer"), tool_block("q"))
        self.assertEqual(read_answer(response), ("Partial answer", []))

    def test_loop_stopped_for_time_without_text_is_unavailable(self):
        with self.assertRaises(ClaudeUnavailable):
            read_answer(claude_response("tool_use", tool_block("q")))


# ---------------------------------------------------------------------------
# Text-only (Groq) sessions are unchanged
# ---------------------------------------------------------------------------


@override_settings(**CLAUDE_SETTINGS)
class GroqSessionUnchangedTests(TestCase):
    @patch(ANTHROPIC_PATH)
    @patch("ChatBot.services.chat_orchestrator.retrieve_context")
    @patch("ChatBot.services.chat_orchestrator.LLMService")
    def test_text_only_session_keeps_groq_and_response_shape(
        self, llm_service_class, retrieve, anthropic_class
    ):
        student_id = uuid4()
        session = ChatSession.objects.create(student_id=student_id)
        retrieve.return_value = rag_result()
        llm_service_class.return_value.generate_response.return_value = "Groq answer"

        response = self.client.post(
            f"/api/chat/sessions/{session.session_id}/messages/send/",
            {"content": "What is testing?"},
            content_type="application/json",
            HTTP_X_GATEWAY_SECRET=GATEWAY_SECRET,
            HTTP_X_STUDENT_ID=str(student_id),
        )

        self.assertEqual(response.status_code, 201)
        self.assertEqual(set(response.json()), {"user_message", "assistant_message"})
        self.assertEqual(set(response.json()["user_message"]), MESSAGE_FIELDS)
        self.assertEqual(set(response.json()["assistant_message"]), MESSAGE_FIELDS)
        self.assertEqual(response.json()["assistant_message"]["content"], "Groq answer")
        llm_service_class.return_value.generate_response.assert_called_once()
        anthropic_class.assert_not_called()
        self.assertFalse(ChatMessage.objects.filter(sources__isnull=False).exists())

        history = self.client.get(
            f"/api/chat/sessions/{session.session_id}/",
            HTTP_X_GATEWAY_SECRET=GATEWAY_SECRET,
            HTTP_X_STUDENT_ID=str(student_id),
        )
        self.assertEqual(history.status_code, 200)
        self.assertEqual([set(m) for m in history.json()["messages"]], [MESSAGE_FIELDS, MESSAGE_FIELDS])


# ---------------------------------------------------------------------------
# Provider pinning on upload
# ---------------------------------------------------------------------------


class ProviderPinningTests(AttachmentTestMixin, TestCase):
    def upload(self, session=None):
        return ChatAttachmentService.upload(
            session=session or self.session,
            uploaded_file=SimpleUploadedFile("lec.pdf", PDF_BYTES),
        )

    def provider(self, session):
        session.refresh_from_db()
        return session.llm_provider

    def test_new_session_uses_groq(self):
        self.assertEqual(self.provider(self.session), ChatSession.PROVIDER_GROQ)

    def test_upload_pins_session_to_claude_and_stays_there(self):
        other = ChatSession.objects.create(student_id=self.student_id)

        self.upload()
        self.assertEqual(self.provider(self.session), ChatSession.PROVIDER_CLAUDE)
        self.upload()
        self.assertEqual(self.provider(self.session), ChatSession.PROVIDER_CLAUDE)
        self.assertEqual(self.provider(other), ChatSession.PROVIDER_GROQ)

    def test_failed_record_creation_does_not_pin(self):
        with patch.object(ChatAttachment.objects, "create", side_effect=DatabaseError):
            with self.assertRaises(AttachmentError):
                self.upload()
        self.assertEqual(self.provider(self.session), ChatSession.PROVIDER_GROQ)

    def test_failed_pin_rolls_back_the_record_and_file(self):
        pin_path = "ChatBot.services.attachment_service._pin_session_to_claude"
        with patch(pin_path, side_effect=DatabaseError):
            with self.assertRaises(AttachmentError):
                self.upload()

        self.assertEqual(ChatAttachment.objects.count(), 0)
        self.assertEqual(list(self.storage_root.rglob("*.pdf")), [])
