"""Evidence-based rejection: the RAG "evidence" decision in the Groq and Claude
paths. RAG, Groq and Claude are always mocked."""
from datetime import timedelta
from unittest.mock import patch
from uuid import uuid4

import os

from django.core.exceptions import ImproperlyConfigured
from django.test import SimpleTestCase, TestCase, override_settings
from django.utils import timezone

from ChatBot.models import ChatAttachment, ChatMessage, ChatSession
from ChatBot.services.claude_chat import NO_PASSAGES_TEXT
from ChatBot.services.evidence_policy import (
    SEARCH_UNAVAILABLE_REPLY,
    followup_query,
    has_sufficient_evidence,
    message_language,
    previous_user_message,
)
from ChatBot.services.prompt_builder import PromptBuilder
from ChatBot.services.rag_client import RAGClientError
from core.settings import read_unit_float
from ChatBot.test_claude_chat import (
    ANTHROPIC_PATH,
    CLAUDE_SETTINGS,
    GATEWAY_SECRET,
    LECTURE_NAMES,
    MESSAGE_FIELDS,
    NAMES_PATH,
    RETRIEVE_PATH,
    answer,
    claude_response,
    tool_block,
)

GROQ_RETRIEVE_PATH = "ChatBot.services.chat_orchestrator.retrieve_context"
LLM_SERVICE_PATH = "ChatBot.services.chat_orchestrator.LLMService"

LECTURE_TEXT = "Active listening means paraphrasing what the speaker said."
RETRY_TEXT = "Paraphrasing confirms understanding before you reply."


def chunk(chunk_id="c1", text=LECTURE_TEXT, lecture_id="lec-1"):
    return {
        "chunk_id": chunk_id,
        "chunk_text": text,
        "lecture_id": lecture_id,
        "course_id": "course-1",
        "chunk_index": 0,
        "score": 0.03,
    }


def result(*chunks, sufficient=True, top=0.6):
    return {
        "chunks": list(chunks),
        "context_text": "",
        "sources": [],
        "evidence": {
            "sufficient": sufficient,
            "top_dense_score": top if chunks else None,
            "min_dense_score": 0.47,
        },
    }


def weak(*chunks):
    return result(*(chunks or (chunk("weak", "Unrelated lecture text."),)), sufficient=False, top=0.41)


# ---------------------------------------------------------------------------
# Policy helpers
# ---------------------------------------------------------------------------


class EvidencePolicyTests(SimpleTestCase):
    def test_message_language(self):
        self.assertEqual(message_language("مرحبا"), "ar")
        self.assertEqual(message_language("what is التواصل?"), "ar")
        self.assertEqual(message_language("hello"), "en")
        self.assertEqual(message_language(""), "en")

    def test_sufficiency_follows_the_evidence_field(self):
        self.assertTrue(has_sufficient_evidence(result(chunk())))
        self.assertFalse(has_sufficient_evidence(weak()))
        self.assertFalse(has_sufficient_evidence(result()))

    def test_missing_evidence_field_means_sufficient_if_there_are_chunks(self):
        self.assertTrue(has_sufficient_evidence({"chunks": [chunk()]}))
        self.assertFalse(has_sufficient_evidence({"chunks": []}))
        self.assertFalse(has_sufficient_evidence({}))

    def test_previous_user_message_skips_assistant_messages(self):
        history = [
            {"role": "user", "content": "What is active listening?"},
            {"role": "assistant", "content": "It means paraphrasing."},
        ]
        self.assertEqual(previous_user_message(history), "What is active listening?")
        self.assertIsNone(previous_user_message([{"role": "assistant", "content": "Hi"}]))
        self.assertIsNone(previous_user_message([]))

    def test_followup_query_joins_previous_and_current(self):
        self.assertEqual(followup_query("What is X?", "explain more"), "What is X?\nexplain more")


class PromptEvidenceTests(SimpleTestCase):
    def test_grounded_prompt_has_the_conversational_clause(self):
        messages = PromptBuilder().build_messages(user_message="Hi", retrieved_context=["Chunk"])

        self.assertIn("only conversational", messages[0]["content"])
        self.assertIn("invite a question about their lectures", messages[0]["content"])
        self.assertIn("Chunk", messages[1]["content"])

    def test_latest_message_language_line_is_in_both_prompts(self):
        line = "Answer only the student's latest message, in the language of that message."
        for context in (["Chunk"], []):
            with self.subTest(grounded=bool(context)):
                messages = PromptBuilder().build_messages(
                    user_message="how are you?",
                    chat_history=[{"role": "assistant", "content": "مرحباً!"}],
                    retrieved_context=context,
                )
                self.assertEqual(messages[0]["role"], "system")
                self.assertIn(line, messages[0]["content"])

    def test_no_evidence_instruction_covers_both_cases_and_history(self):
        messages = PromptBuilder().build_messages(user_message="Hi", retrieved_context=[])
        instruction = messages[1]["content"]

        self.assertIn("only conversational", instruction)
        self.assertIn("their lectures do not cover this", instruction)
        self.assertIn("Do not answer from general knowledge", instruction)
        self.assertIn("not a source of facts", instruction)


# ---------------------------------------------------------------------------
# Groq path
# ---------------------------------------------------------------------------


@override_settings(**CLAUDE_SETTINGS, CHAT_FOLLOWUP_RETRY_BELOW=0.55)
class GroqEvidenceTests(TestCase):
    def setUp(self):
        self.student_id = uuid4()
        self.session = ChatSession.objects.create(student_id=self.student_id)

        retrieve_patcher = patch(GROQ_RETRIEVE_PATH)
        self.retrieve = retrieve_patcher.start()
        self.addCleanup(retrieve_patcher.stop)

        llm_patcher = patch(LLM_SERVICE_PATH)
        self.llm_class = llm_patcher.start()
        self.addCleanup(llm_patcher.stop)
        self.generate = self.llm_class.return_value.generate_response
        self.generate.return_value = "Groq answer"

    def add_history(self, *pairs):
        # Explicit, increasing timestamps keep the history order deterministic.
        start = timezone.now() - timedelta(minutes=10)
        for offset, (role, content) in enumerate(pairs):
            message = ChatMessage.objects.create(session=self.session, role=role, content=content)
            ChatMessage.objects.filter(pk=message.pk).update(
                created_at=start + timedelta(seconds=offset)
            )

    def send(self, content):
        return self.client.post(
            f"/api/chat/sessions/{self.session.session_id}/messages/send/",
            {"content": content},
            content_type="application/json",
            HTTP_X_GATEWAY_SECRET=GATEWAY_SECRET,
            HTTP_X_STUDENT_ID=str(self.student_id),
        )

    def prompt_text(self):
        messages = self.generate.call_args.kwargs["messages"]
        return "\n".join(message["content"] for message in messages)

    def queries(self):
        return [call.kwargs["query"] for call in self.retrieve.call_args_list]

    def test_sufficient_evidence_puts_the_chunks_in_the_prompt(self):
        self.retrieve.return_value = result(chunk())

        response = self.send("What is active listening?")

        self.assertEqual(response.status_code, 201)
        self.assertEqual(self.queries(), ["What is active listening?"])
        self.assertIn(LECTURE_TEXT, self.prompt_text())
        self.assertNotIn("No relevant course content was retrieved", self.prompt_text())

    def test_insufficient_evidence_calls_groq_without_chunks(self):
        self.retrieve.return_value = weak()

        response = self.send("What is the capital of France?")

        self.assertEqual(response.status_code, 201)
        self.assertEqual(set(response.json()), {"user_message", "assistant_message"})
        self.assertEqual(response.json()["assistant_message"]["content"], "Groq answer")
        self.assertEqual(self.queries(), ["What is the capital of France?"])  # no history, no retry
        self.generate.assert_called_once()
        self.assertNotIn("Unrelated lecture text.", self.prompt_text())
        self.assertIn("No relevant course content was retrieved", self.prompt_text())

    def test_followup_retry_rescues_the_answer(self):
        self.add_history(
            ("user", "What is active listening?"),
            ("assistant", "Earlier answer."),
        )
        self.retrieve.side_effect = [weak(), result(chunk("c2", RETRY_TEXT))]

        response = self.send("explain more")

        self.assertEqual(response.status_code, 201)
        self.assertEqual(
            self.queries(),
            ["explain more", "What is active listening?\nexplain more"],
        )
        self.assertIn(RETRY_TEXT, self.prompt_text())
        self.assertNotIn("Unrelated lecture text.", self.prompt_text())
        self.assertNotIn("No relevant course content was retrieved", self.prompt_text())

    def test_retry_uses_the_latest_user_message(self):
        self.add_history(
            ("user", "Old question"),
            ("assistant", "Old answer"),
            ("user", "What is active listening?"),
            ("assistant", "Earlier answer."),
        )
        self.retrieve.side_effect = [weak(), result(chunk())]

        self.send("وضح أكثر")

        self.assertEqual(self.queries()[1], "What is active listening?\nوضح أكثر")

    def test_double_failure_calls_groq_without_chunks(self):
        self.add_history(("user", "What is active listening?"), ("assistant", "Earlier answer."))
        self.retrieve.side_effect = [weak(), weak(chunk("w2", "Another unrelated text."))]

        response = self.send("What is the capital of France?")

        self.assertEqual(response.status_code, 201)
        self.assertEqual(len(self.queries()), 2)
        self.generate.assert_called_once()
        prompt = self.prompt_text()
        self.assertNotIn("Unrelated lecture text.", prompt)
        self.assertNotIn("Another unrelated text.", prompt)
        self.assertIn("No relevant course content was retrieved", prompt)
        # History still reaches the model, as conversation context only.
        self.assertIn("Earlier answer.", prompt)

    # --- Follow-up rule: weak match (< CHAT_FOLLOWUP_RETRY_BELOW) also tries
    # "<previous>\n<message>" and keeps the better-matching result.

    def test_weak_but_sufficient_followup_uses_combined_when_it_matches_better(self):
        self.add_history(("user", "What is active listening?"), ("assistant", "Earlier answer."))
        self.retrieve.side_effect = [
            result(chunk("own", "Generic unrelated passage."), top=0.53),
            result(chunk("c2", RETRY_TEXT), top=0.61),
        ]

        self.send("explain more")

        self.assertEqual(
            self.queries(), ["explain more", "What is active listening?\nexplain more"]
        )
        self.assertIn(RETRY_TEXT, self.prompt_text())
        self.assertNotIn("Generic unrelated passage.", self.prompt_text())

    def test_message_result_is_kept_when_combined_matches_worse(self):
        self.add_history(("user", "What is active listening?"), ("assistant", "Earlier answer."))
        self.retrieve.side_effect = [
            result(chunk("own", LECTURE_TEXT), top=0.52),
            result(chunk("c2", RETRY_TEXT), top=0.50),
        ]

        self.send("What is paraphrasing?")

        self.assertEqual(len(self.queries()), 2)
        self.assertIn(LECTURE_TEXT, self.prompt_text())
        self.assertNotIn(RETRY_TEXT, self.prompt_text())

    def test_strong_match_makes_no_second_call(self):
        self.add_history(("user", "What is active listening?"), ("assistant", "Earlier answer."))
        self.retrieve.return_value = result(chunk(), top=0.55)  # boundary: not below

        self.send("What is the Shannon-Weaver model?")

        self.assertEqual(self.queries(), ["What is the Shannon-Weaver model?"])
        self.assertIn(LECTURE_TEXT, self.prompt_text())

    def test_weak_match_without_a_previous_message_makes_no_second_call(self):
        self.retrieve.return_value = result(chunk(), top=0.50)

        self.send("explain more")

        self.assertEqual(self.queries(), ["explain more"])
        self.assertIn(LECTURE_TEXT, self.prompt_text())

    def test_older_rag_without_evidence_makes_no_second_call(self):
        self.add_history(("user", "What is active listening?"), ("assistant", "Earlier answer."))
        self.retrieve.return_value = {"chunks": [chunk()], "context_text": "", "sources": []}

        self.send("explain more")

        self.assertEqual(len(self.queries()), 1)

    @override_settings(CHAT_FOLLOWUP_RETRY_BELOW=0.47)
    def test_retry_bound_follows_the_setting(self):
        self.add_history(("user", "What is active listening?"), ("assistant", "Earlier answer."))
        self.retrieve.return_value = result(chunk(), top=0.50)

        self.send("explain more")

        self.assertEqual(len(self.queries()), 1)

    def test_rag_failure_gives_a_fixed_reply_without_groq(self):
        self.retrieve.side_effect = RAGClientError("down")

        for content, language in (("What is listening?", "en"), ("ما هو الإصغاء؟", "ar")):
            with self.subTest(language=language):
                response = self.send(content)

                self.assertEqual(response.status_code, 201)
                body = response.json()
                self.assertEqual(set(body), {"user_message", "assistant_message"})
                self.assertEqual(set(body["assistant_message"]), MESSAGE_FIELDS)
                self.assertEqual(
                    body["assistant_message"]["content"], SEARCH_UNAVAILABLE_REPLY[language]
                )
        self.llm_class.assert_not_called()
        saved = ChatMessage.objects.filter(session=self.session, role="assistant")
        self.assertEqual(
            sorted(saved.values_list("content", flat=True)),
            sorted(SEARCH_UNAVAILABLE_REPLY.values()),
        )

    def test_rag_failure_on_the_retry_gives_the_fixed_reply(self):
        self.add_history(("user", "What is active listening?"), ("assistant", "Earlier answer."))
        self.retrieve.side_effect = [weak(), RAGClientError("down")]

        response = self.send("explain more")

        self.assertEqual(response.status_code, 201)
        self.assertEqual(
            response.json()["assistant_message"]["content"], SEARCH_UNAVAILABLE_REPLY["en"]
        )
        self.llm_class.assert_not_called()

    def test_unavailable_reply_never_says_the_lectures_do_not_cover_it(self):
        for text in SEARCH_UNAVAILABLE_REPLY.values():
            self.assertNotIn("cover", text)
            self.assertNotIn("لا تغطي", text)

    def test_missing_evidence_field_with_chunks_is_answered_from_them(self):
        self.retrieve.return_value = {"chunks": [chunk()], "context_text": "", "sources": []}

        self.send("What is active listening?")

        self.assertEqual(len(self.queries()), 1)
        self.assertIn(LECTURE_TEXT, self.prompt_text())

    def test_missing_evidence_field_without_chunks_is_insufficient(self):
        self.retrieve.return_value = {"chunks": [], "context_text": "", "sources": []}

        self.send("hello")

        self.assertIn("No relevant course content was retrieved", self.prompt_text())


# ---------------------------------------------------------------------------
# Claude path
# ---------------------------------------------------------------------------


@override_settings(**CLAUDE_SETTINGS)
class ClaudeEvidenceTests(TestCase):
    def setUp(self):
        self.student_id = uuid4()
        self.session = ChatSession.objects.create(
            student_id=self.student_id,
            title="With files",
            llm_provider=ChatSession.PROVIDER_CLAUDE,
        )
        ChatAttachment.objects.create(
            session=self.session,
            student_id=self.student_id,
            original_name="lec3.pdf",
            detected_type="application/pdf",
            size_bytes=10,
            storage_path=f"{uuid4()}.pdf",
            status=ChatAttachment.STATUS_READY,
            provider_file_id="file_pdf",
        )

        anthropic_patcher = patch(ANTHROPIC_PATH)
        self.create = anthropic_patcher.start().return_value.messages.create
        self.addCleanup(anthropic_patcher.stop)
        self.create.return_value = answer()

        retrieve_patcher = patch(RETRIEVE_PATH)
        self.retrieve = retrieve_patcher.start()
        self.addCleanup(retrieve_patcher.stop)

        names_patcher = patch(NAMES_PATH, return_value=LECTURE_NAMES)
        self.lecture_names = names_patcher.start()
        self.addCleanup(names_patcher.stop)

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

    def test_insufficient_prefetch_injects_no_passages(self):
        self.retrieve.return_value = weak()

        response = self.send("What does the lecture say about my file?")

        self.assertEqual(response.status_code, 201)
        self.retrieve.assert_called_once()
        current_turn = self.sent_messages()[-1]["content"]
        self.assertEqual(len(current_turn), 1)  # the question only
        self.assertNotIn("Unrelated lecture text.", str(self.sent_messages()))
        self.assertEqual([s["type"] for s in response.json()["sources"]], ["attachment"])
        self.assertEqual(response.json()["warnings"], [])
        self.lecture_names.assert_not_called()

    def test_insufficient_tool_search_returns_no_passages_text(self):
        self.retrieve.return_value = weak()
        self.create.side_effect = [claude_response("tool_use", tool_block("listening")), answer()]

        response = self.send("Explain my file")

        self.assertEqual(response.status_code, 201)
        tool_result = self.sent_messages(1)[-1]["content"][0]
        self.assertFalse(tool_result["is_error"])
        self.assertEqual(tool_result["content"], NO_PASSAGES_TEXT)
        self.assertEqual([s["type"] for s in response.json()["sources"]], ["attachment"])

    def test_sufficient_prefetch_still_injects_passages(self):
        self.retrieve.return_value = result(chunk())

        response = self.send("What does the lecture say about my file?")

        self.assertIn(f"[1]\n{LECTURE_TEXT}", self.sent_messages()[-1]["content"][0]["text"])
        self.assertEqual(
            [s["type"] for s in response.json()["sources"]], ["attachment", "course"]
        )


class FollowupSettingTests(SimpleTestCase):
    def read(self, raw):
        env = {k: v for k, v in os.environ.items() if k != "CHAT_TEST_BOUND"}
        if raw is not None:
            env["CHAT_TEST_BOUND"] = raw
        with patch.dict(os.environ, env, clear=True):
            return read_unit_float("CHAT_TEST_BOUND", 0.55)

    def test_unset_or_blank_uses_the_default(self):
        self.assertEqual(self.read(None), 0.55)
        self.assertEqual(self.read("  "), 0.55)

    def test_parses_values_from_zero_to_one(self):
        self.assertEqual(self.read("0.6"), 0.6)
        self.assertEqual(self.read("0"), 0.0)
        self.assertEqual(self.read("1"), 1.0)

    def test_rejects_invalid_values(self):
        with self.assertRaisesMessage(ImproperlyConfigured, "CHAT_TEST_BOUND must be a number."):
            self.read("high")
        for raw in ("-0.1", "1.5"):
            with self.subTest(raw=raw):
                with self.assertRaisesMessage(
                    ImproperlyConfigured, "CHAT_TEST_BOUND must be between 0 and 1."
                ):
                    self.read(raw)
