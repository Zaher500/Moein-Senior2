"""Tests for card 5: rate limits, the Claude slot limit, upstream 429/529, metrics
lines, logging, the publish timestamp and the fake load-test provider.
Claude, RAG, Groq and RabbitMQ are always mocked or faked; nothing leaves the machine."""
import importlib
import inspect
import logging
import os
from types import SimpleNamespace
from unittest.mock import MagicMock, patch
from uuid import uuid4

import anthropic
import httpx2
import pika
from django.conf import settings
from django.core.cache import cache
from django.core.exceptions import ImproperlyConfigured
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import SimpleTestCase, TestCase, override_settings

from ChatBot.management.commands import process_chat_attachments as worker_module
from ChatBot.management.commands.process_chat_attachments import Command as WorkerCommand
from ChatBot.management.commands.process_chat_attachments import queue_age_seconds
from ChatBot.models import ChatAttachment, ChatMessage, ChatSession
from ChatBot.services import claude_files, rate_limit
from ChatBot.services.attachment_processor import process_attachment
from ChatBot.services.attachment_queue import publish_attachment
from ChatBot.services.chat_metrics import AttachmentJobMetrics, ChatMetrics, format_line
from ChatBot.services.claude_adapter import (
    ClaudeChatError,
    ClaudeOverloaded,
    create_message,
    get_chat_client,
    run_chat,
    upstream_retry_after,
)
from ChatBot.services.claude_chat import claude_slot, claude_slots
from ChatBot.services.fake_provider import LOADTEST_SETTINGS_MODULE, fake_provider_enabled
from ChatBot.services.rate_limit import RateLimited, check_rate
from ChatBot.test_attachment_processing import (
    WORKER,
    WORKER_SETTINGS,
    ProcessorTestMixin,
    api_status_error,
)
from ChatBot.test_attachments import EXE_BYTES, PDF_BYTES, AttachmentTestMixin
from ChatBot.test_claude_chat import (
    ANTHROPIC_PATH,
    CLAUDE_SETTINGS,
    GATEWAY_SECRET,
    RETRIEVE_PATH,
    answer,
    claude_response,
    rag_result,
    text_block,
)
from loadtest import fake_claude

METRICS_LOGGER = "ChatBot.metrics"
SECRET_QUESTION = "What does my secret-question-text say?"

PRICES = dict(
    CLAUDE_PRICE_INPUT_PER_MTOK=1.0,
    CLAUDE_PRICE_OUTPUT_PER_MTOK=2.0,
    CLAUDE_PRICE_CACHE_READ_PER_MTOK=0.1,
    CLAUDE_PRICE_CACHE_WRITE_PER_MTOK=1.25,
)
NO_PRICES = {name: None for name in PRICES}

HARDENING_SETTINGS = dict(
    CLAUDE_SETTINGS,
    CLAUDE_CHAT_RATE_PER_MINUTE=8,
    CHAT_ATTACHMENT_UPLOAD_RATE_PER_HOUR=10,
    CLAUDE_CHAT_MAX_CONCURRENT=4,
    CLAUDE_CHAT_QUEUE_WAIT_SECONDS=5,
    CLAUDE_CHAT_BUSY_RETRY_AFTER_SECONDS=5,
    CLAUDE_UPSTREAM_RETRY_AFTER_CAP_SECONDS=30,
    **NO_PRICES,
)

FAST_FAKE = dict(
    latency_median_seconds=0,
    latency_p95_seconds=0,
    rate_limit_rate=0,
    server_error_rate=0,
    retry_after_seconds=5,
    tool_use_rate=0,
    upload_seconds=0,
)


def busy_error(error_class, status_code, retry_after=None):
    headers = {} if retry_after is None else {"retry-after": retry_after}
    request = httpx2.Request("POST", "https://api.anthropic.com/v1/messages")
    response = httpx2.Response(status_code, headers=headers, request=request)
    return error_class("busy", response=response, body=None)


def metrics_lines(logs, event="claude_chat"):
    return [line for line in logs.output if f"{METRICS_LOGGER}:{event} " in line]


# ---------------------------------------------------------------------------
# Rate-limit counter
# ---------------------------------------------------------------------------


class CheckRateTests(SimpleTestCase):
    def setUp(self):
        cache.clear()
        clock = patch("ChatBot.services.rate_limit.time.time", return_value=1_000_050.0)
        self.time = clock.start()
        self.addCleanup(clock.stop)

    def test_allows_the_limit_then_refuses_until_the_window_ends(self):
        for _ in range(3):
            check_rate("scope", "student-a", limit=3, window_seconds=60)

        with self.assertRaises(RateLimited) as raised:
            check_rate("scope", "student-a", limit=3, window_seconds=60)
        # The window is [1_000_020, 1_000_080); 30 s are left.
        self.assertEqual(raised.exception.retry_after_seconds, 30)

    def test_students_and_scopes_are_counted_separately(self):
        check_rate("scope", "student-a", limit=1, window_seconds=60)
        check_rate("scope", "student-b", limit=1, window_seconds=60)
        check_rate("other", "student-a", limit=1, window_seconds=60)
        with self.assertRaises(RateLimited):
            check_rate("scope", "student-a", limit=1, window_seconds=60)

    def test_next_window_starts_a_new_count(self):
        check_rate("scope", "student-a", limit=1, window_seconds=60)
        self.time.return_value = 1_000_080.0
        check_rate("scope", "student-a", limit=1, window_seconds=60)

    def test_zero_limit_turns_the_check_off(self):
        for _ in range(50):
            check_rate("scope", "student-a", limit=0, window_seconds=60)

    def test_retry_after_is_at_least_one_second(self):
        self.time.return_value = 1_000_079.9
        check_rate("scope", "student-a", limit=1, window_seconds=60)
        with self.assertRaises(RateLimited) as raised:
            check_rate("scope", "student-a", limit=1, window_seconds=60)
        self.assertEqual(raised.exception.retry_after_seconds, 1)

    def test_evicted_key_restarts_at_one(self):
        with patch.object(rate_limit.cache, "incr", side_effect=ValueError):
            check_rate("scope", "student-a", limit=1, window_seconds=60)


# ---------------------------------------------------------------------------
# Claude session messages: rate limit, slots, upstream errors, metrics
# ---------------------------------------------------------------------------


@override_settings(**HARDENING_SETTINGS)
class ClaudeSendTestBase(TestCase):
    def setUp(self):
        cache.clear()
        self.student_id = uuid4()
        self.session = ChatSession.objects.create(
            student_id=self.student_id, llm_provider=ChatSession.PROVIDER_CLAUDE
        )
        self.attachment = ChatAttachment.objects.create(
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
        self.anthropic_class = anthropic_patcher.start()
        self.addCleanup(anthropic_patcher.stop)
        self.create = self.anthropic_class.return_value.messages.create
        self.create.return_value = answer()

        retrieve_patcher = patch(RETRIEVE_PATH)
        self.retrieve = retrieve_patcher.start()
        self.addCleanup(retrieve_patcher.stop)
        self.retrieve.return_value = rag_result()

    def send(self, content="Explain my file", session=None):
        return self.client.post(
            f"/api/chat/sessions/{(session or self.session).session_id}/messages/send/",
            {"content": content},
            content_type="application/json",
            HTTP_X_GATEWAY_SECRET=GATEWAY_SECRET,
            HTTP_X_STUDENT_ID=str(self.student_id),
        )

    def assert_retry_later(self, response, status_code, code, seconds):
        self.assertEqual(response.status_code, status_code)
        self.assertEqual(response.json(), {
            "error": response.json()["error"],
            "code": code,
            "retry_after_seconds": seconds,
        })
        self.assertTrue(response.json()["error"])
        self.assertEqual(response["Retry-After"], str(seconds))


class ClaudeMessageRateLimitTests(ClaudeSendTestBase):
    def test_ninth_message_in_a_minute_gets_429(self):
        for _ in range(8):
            self.assertEqual(self.send().status_code, 201)

        with self.assertLogs(METRICS_LOGGER, level="INFO") as logs:
            response = self.send()

        self.assertEqual(response.status_code, 429)
        self.assertEqual(response.json()["code"], "rate_limited")
        seconds = response.json()["retry_after_seconds"]
        self.assertTrue(1 <= seconds <= 60)
        self.assertEqual(response["Retry-After"], str(seconds))
        self.assertEqual(self.create.call_count, 8)
        self.assertEqual(ChatMessage.objects.count(), 16)
        self.assertIn("outcome=rate_limited", metrics_lines(logs)[0])

    def test_messages_refused_while_attachments_process_are_not_counted(self):
        self.attachment.status = ChatAttachment.STATUS_PROCESSING
        self.attachment.save()
        for _ in range(10):
            self.assertEqual(self.send().status_code, 409)

        self.attachment.status = ChatAttachment.STATUS_READY
        self.attachment.save()
        self.assertEqual(self.send().status_code, 201)

    @override_settings(CLAUDE_CHAT_RATE_PER_MINUTE=1)
    def test_other_students_are_not_affected(self):
        self.assertEqual(self.send().status_code, 201)
        self.assertEqual(self.send().status_code, 429)

        self.student_id = uuid4()
        other_session = ChatSession.objects.create(
            student_id=self.student_id, llm_provider=ChatSession.PROVIDER_CLAUDE
        )
        self.assertEqual(self.send(session=other_session).status_code, 201)


@override_settings(**HARDENING_SETTINGS)
class GroqSessionNotLimitedTests(TestCase):
    @override_settings(CLAUDE_CHAT_RATE_PER_MINUTE=1, CLAUDE_CHAT_MAX_CONCURRENT=1,
                       CLAUDE_CHAT_QUEUE_WAIT_SECONDS=0.01)
    @patch(ANTHROPIC_PATH)
    @patch("ChatBot.services.chat_orchestrator.LLMService")
    @patch("ChatBot.services.chat_orchestrator.retrieve_context")
    def test_groq_session_ignores_limits_and_keeps_its_response(
        self, retrieve, llm_service_class, anthropic_class
    ):
        cache.clear()
        retrieve.return_value = rag_result()
        llm_service_class.return_value.generate_response.return_value = "Groq answer"
        student_id = uuid4()
        session = ChatSession.objects.create(student_id=student_id)
        slots = claude_slots()
        self.assertTrue(slots.acquire(blocking=False))  # Claude slots are full
        self.addCleanup(slots.release)

        for _ in range(5):
            response = self.client.post(
                f"/api/chat/sessions/{session.session_id}/messages/send/",
                {"content": "Hi"},
                content_type="application/json",
                HTTP_X_GATEWAY_SECRET=GATEWAY_SECRET,
                HTTP_X_STUDENT_ID=str(student_id),
            )
            self.assertEqual(response.status_code, 201)
            self.assertEqual(set(response.json()), {"user_message", "assistant_message"})
        anthropic_class.assert_not_called()


class ClaudeSlotTests(ClaudeSendTestBase):
    def hold_all_slots(self):
        slots, size = claude_slots(), settings.CLAUDE_CHAT_MAX_CONCURRENT
        for _ in range(size):
            self.assertTrue(slots.acquire(blocking=False))

        def release():
            for _ in range(size):
                slots.release()

        self.addCleanup(release)

    def assert_all_slots_free(self):
        slots = claude_slots()
        acquired = [slots.acquire(blocking=False) for _ in range(settings.CLAUDE_CHAT_MAX_CONCURRENT)]
        for _ in range(sum(acquired)):
            slots.release()
        self.assertTrue(all(acquired))

    @override_settings(CLAUDE_CHAT_MAX_CONCURRENT=2, CLAUDE_CHAT_QUEUE_WAIT_SECONDS=0.05)
    def test_full_slots_answer_503_llm_busy_and_save_nothing(self):
        self.hold_all_slots()

        with self.assertLogs(METRICS_LOGGER, level="INFO") as logs:
            response = self.send()

        self.assert_retry_later(response, 503, "llm_busy", 5)
        self.create.assert_not_called()
        self.assertEqual(ChatMessage.objects.count(), 0)
        line = metrics_lines(logs)[0]
        self.assertIn("outcome=llm_busy", line)
        wait_ms = int(line.split("wait_ms=")[1].split()[0])
        self.assertGreaterEqual(wait_ms, 40)

    @override_settings(CLAUDE_CHAT_MAX_CONCURRENT=2)
    def test_slot_is_released_after_success_and_failure(self):
        self.assertEqual(self.send().status_code, 201)
        self.assert_all_slots_free()

        self.create.side_effect = api_status_error(anthropic.InternalServerError, 500)
        self.assertEqual(self.send().status_code, 502)
        self.assert_all_slots_free()

        self.create.side_effect = None
        self.create.return_value = claude_response("end_turn")  # no text
        self.assertEqual(self.send().status_code, 502)
        self.assert_all_slots_free()

    @override_settings(CLAUDE_CHAT_MAX_CONCURRENT=1)
    def test_slot_is_released_after_an_unexpected_error(self):
        with self.assertRaises(RuntimeError):
            with claude_slot(ChatMetrics()):
                raise RuntimeError("boom")
        self.assert_all_slots_free()


class UpstreamBusyTests(ClaudeSendTestBase):
    def test_claude_429_answers_503_with_its_retry_after(self):
        self.create.side_effect = busy_error(anthropic.RateLimitError, 429, "12")

        with self.assertLogs(METRICS_LOGGER, level="INFO") as logs:
            response = self.send()

        self.assert_retry_later(response, 503, "llm_busy", 12)
        self.assertEqual(ChatMessage.objects.count(), 0)
        line = metrics_lines(logs)[0]
        self.assertIn("outcome=upstream_busy", line)
        self.assertIn("error=RateLimitError", line)

    def test_claude_529_without_retry_after_uses_the_default(self):
        self.create.side_effect = busy_error(anthropic.OverloadedError, 529)
        self.assert_retry_later(self.send(), 503, "llm_busy", 5)

    def test_long_retry_after_is_capped(self):
        self.create.side_effect = busy_error(anthropic.RateLimitError, 429, "120")
        self.assert_retry_later(self.send(), 503, "llm_busy", 30)

    def test_other_errors_stay_502(self):
        self.create.side_effect = api_status_error(anthropic.InternalServerError, 500)
        response = self.send()
        self.assertEqual(response.status_code, 502)
        self.assertEqual(response.json()["code"], "llm_unavailable")


@override_settings(**HARDENING_SETTINGS)
class UpstreamRetryAfterTests(SimpleTestCase):
    def headers(self, value):
        return SimpleNamespace(headers={} if value is None else {"retry-after": value})

    def test_values(self):
        cases = {
            "7": 7, "2.1": 3, "30": 30, "31": 30, "0": 5, "-4": 5,
            None: 5, "soon": 5, "Wed, 21 Oct 2026 07:28:00 GMT": 5,
        }
        for value, expected in cases.items():
            with self.subTest(value=value):
                self.assertEqual(upstream_retry_after(self.headers(value)), expected)

    def test_missing_response_uses_the_default(self):
        self.assertEqual(upstream_retry_after(None), 5)

    def test_only_429_and_529_are_overloaded(self):
        client = MagicMock()
        for error, overloaded in (
            (busy_error(anthropic.RateLimitError, 429), True),
            (busy_error(anthropic.OverloadedError, 529), True),
            (busy_error(anthropic.InternalServerError, 500), False),
            (busy_error(anthropic.BadRequestError, 400), False),
        ):
            with self.subTest(status=error.status_code):
                client.messages.create.side_effect = error
                with self.assertRaises(ClaudeChatError) as raised:
                    create_message(client, [], ChatMetrics())
                self.assertEqual(isinstance(raised.exception, ClaudeOverloaded), overloaded)


class ChatMetricsLineTests(ClaudeSendTestBase):
    def test_one_line_without_content_or_student_id(self):
        self.create.side_effect = [
            claude_response("tool_use", SimpleNamespace(
                type="tool_use", id="toolu_1", name="search_course_materials",
                input={"query": "secret-question-text"},
            )),
            answer(),
        ]

        with self.assertLogs("ChatBot", level="DEBUG") as logs:
            response = self.send(SECRET_QUESTION + " in the lecture")

        self.assertEqual(response.status_code, 201)
        lines = metrics_lines(logs)
        self.assertEqual(len(lines), 1)
        line = lines[0]
        for expected in (
            "outcome=ok", f"session={self.session.session_id}", "model=claude-haiku-5-5",
            "calls=2", "searches=1", "prefetch=1", "rag_failures=0",
            "input=20", "output=10", "cache_read=0", "cache_write=0",
            "error=-", "cost_usd=na",
        ):
            self.assertIn(expected, line)
        everything = "\n".join(logs.output)
        self.assertNotIn("secret-question-text", everything)
        self.assertNotIn(str(self.student_id), everything)

    @override_settings(**PRICES)
    def test_cost_uses_the_configured_prices(self):
        self.create.return_value = claude_response("end_turn", text_block("Answer"))
        self.create.return_value.usage = SimpleNamespace(
            input_tokens=1000, output_tokens=500,
            cache_read_input_tokens=20000, cache_creation_input_tokens=4000,
        )
        with self.assertLogs(METRICS_LOGGER, level="INFO") as logs:
            self.send()
        # (1000 x 1 + 500 x 2 + 20000 x 0.1 + 4000 x 1.25) / 1e6 = 0.009
        self.assertIn("cost_usd=0.009000", metrics_lines(logs)[0])

    @override_settings(**dict(PRICES, CLAUDE_PRICE_CACHE_WRITE_PER_MTOK=None))
    def test_cost_is_na_when_a_price_is_missing(self):
        with self.assertLogs(METRICS_LOGGER, level="INFO") as logs:
            self.send()
        self.assertIn("cost_usd=na", metrics_lines(logs)[0])

    def test_failure_line_names_the_error(self):
        self.create.side_effect = api_status_error(anthropic.InternalServerError, 500)
        with self.assertLogs(METRICS_LOGGER, level="INFO") as logs:
            self.send()
        line = metrics_lines(logs)[0]
        self.assertIn("outcome=llm_unavailable", line)
        self.assertIn("error=InternalServerError", line)

    def test_not_ready_attachments_log_nothing(self):
        self.attachment.status = ChatAttachment.STATUS_PENDING
        self.attachment.save()
        with self.assertNoLogs(METRICS_LOGGER, level="INFO"):
            self.assertEqual(self.send().status_code, 409)


class FormatLineTests(SimpleTestCase):
    def test_none_becomes_na(self):
        self.assertEqual(format_line("event", {"a": 1, "b": None}), "event a=1 b=na")


# ---------------------------------------------------------------------------
# Upload rate limit
# ---------------------------------------------------------------------------


class UploadRateLimitTests(AttachmentTestMixin, TestCase):
    def setUp(self):
        super().setUp()
        cache.clear()

    def upload(self, name, data):
        return self.client.post(
            f"/api/chat/sessions/{self.session.session_id}/attachments/upload/",
            {"file": SimpleUploadedFile(name, data)},
            HTTP_X_GATEWAY_SECRET=GATEWAY_SECRET,
            HTTP_X_STUDENT_ID=str(self.student_id),
        )

    @override_settings(CHAT_ATTACHMENT_UPLOAD_RATE_PER_HOUR=2)
    def test_third_upload_in_an_hour_gets_429_and_rejected_files_count(self):
        self.assertEqual(self.upload("a.exe", EXE_BYTES).status_code, 415)
        self.assertEqual(self.upload("b.pdf", PDF_BYTES).status_code, 202)

        response = self.upload("c.pdf", PDF_BYTES)

        self.assertEqual(response.status_code, 429)
        body = response.json()
        self.assertEqual(body["code"], "rate_limited")
        self.assertTrue(1 <= body["retry_after_seconds"] <= 3600)
        self.assertEqual(response["Retry-After"], str(body["retry_after_seconds"]))
        self.assertEqual(ChatAttachment.objects.count(), 1)
        self.assertEqual(self.publish_mock.call_count, 1)

    @override_settings(CHAT_ATTACHMENT_UPLOAD_RATE_PER_HOUR=1)
    def test_unknown_session_is_not_counted(self):
        response = self.client.post(
            f"/api/chat/sessions/{uuid4()}/attachments/upload/",
            {"file": SimpleUploadedFile("a.pdf", PDF_BYTES)},
            HTTP_X_GATEWAY_SECRET=GATEWAY_SECRET,
            HTTP_X_STUDENT_ID=str(self.student_id),
        )
        self.assertEqual(response.status_code, 404)
        self.assertEqual(self.upload("b.pdf", PDF_BYTES).status_code, 202)


# ---------------------------------------------------------------------------
# Worker: publish timestamp, queue age and the attachment_job line
# ---------------------------------------------------------------------------


@override_settings(**WORKER_SETTINGS)
class PublishTimestampTests(SimpleTestCase):
    @patch("ChatBot.services.attachment_queue.time.time", return_value=1_700_000_000.7)
    @patch("ChatBot.services.attachment_queue.pika.BlockingConnection")
    def test_message_carries_a_timestamp(self, connection_class, _time):
        connection_class.return_value.is_open = True
        publish_attachment(uuid4())
        channel = connection_class.return_value.channel.return_value
        properties = channel.basic_publish.call_args.kwargs["properties"]
        self.assertEqual(properties.timestamp, 1_700_000_000)


class QueueAgeTests(SimpleTestCase):
    @patch(f"{WORKER}.time.time", return_value=1_000.0)
    def test_age_from_timestamp(self, _time):
        self.assertEqual(queue_age_seconds(pika.BasicProperties(timestamp=970)), 30)
        self.assertEqual(queue_age_seconds(pika.BasicProperties(timestamp=1_005)), 0)

    def test_unknown_age(self):
        self.assertIsNone(queue_age_seconds(None))
        self.assertIsNone(queue_age_seconds(pika.BasicProperties()))


@override_settings(**WORKER_SETTINGS)
class WorkerJobLineTests(SimpleTestCase):
    def setUp(self):
        for name in ("close_old_connections",):
            patcher = patch(f"{WORKER}.{name}")
            patcher.start()
            self.addCleanup(patcher.stop)

    @patch(f"{WORKER}.time.time", return_value=1_000.0)
    @patch(f"{WORKER}.process_attachment")
    def test_one_line_per_message(self, process, _time):
        def fake_process(attachment_id, job):
            job.outcome = "ready"
            job.pages = 3

        process.side_effect = fake_process
        channel = MagicMock()
        attachment_id = uuid4()

        with self.assertLogs(METRICS_LOGGER, level="INFO") as logs:
            WorkerCommand().on_message(
                channel, MagicMock(delivery_tag=3), pika.BasicProperties(timestamp=958),
                f'{{"attachment_id": "{attachment_id}"}}'.encode(),
            )

        lines = metrics_lines(logs, "attachment_job")
        self.assertEqual(len(lines), 1)
        for expected in ("outcome=ready", f"attachment={attachment_id}", "pages=3", "queue_age_s=42"):
            self.assertIn(expected, lines[0])
        channel.basic_ack.assert_called_once_with(delivery_tag=3)

    def test_worker_no_longer_configures_logging_itself(self):
        self.assertNotIn("basicConfig", inspect.getsource(worker_module))


class ProcessorOutcomeTests(ProcessorTestMixin, TestCase):
    def test_ready_job_is_described(self):
        attachment = self.make_attachment()
        job = AttachmentJobMetrics()

        self.assertEqual(process_attachment(attachment.attachment_id, job), "ready")

        self.assertEqual(job.outcome, "ready")
        self.assertEqual(job.detected_type, attachment.detected_type)
        self.assertEqual(job.size_bytes, attachment.size_bytes)
        self.assertEqual(job.pages, 1)
        self.assertEqual(job.attempt, 1)

    def test_other_outcomes(self):
        self.assertEqual(process_attachment(uuid4()), "ignored")

        missing = self.make_attachment(write_file=False)
        with self.assertLogs("ChatBot.services.attachment_processor", level="WARNING"):
            self.assertEqual(process_attachment(missing.attachment_id), "failed:file_missing")

        self.upload_mock.side_effect = api_status_error(anthropic.InternalServerError, 500)
        retried = self.make_attachment()
        with self.assertLogs("ChatBot.services.attachment_processor", level="ERROR"):
            self.assertEqual(process_attachment(retried.attachment_id), "retry")

        last = self.make_attachment(attempts=2)
        with self.assertLogs("ChatBot.services.attachment_processor", level="ERROR"):
            self.assertEqual(process_attachment(last.attachment_id), "failed:max_attempts")


# ---------------------------------------------------------------------------
# Logging configuration
# ---------------------------------------------------------------------------


class LoggingConfigTests(SimpleTestCase):
    def test_chatbot_info_logs_have_a_handler(self):
        chatbot = settings.LOGGING["loggers"]["ChatBot"]
        self.assertEqual(chatbot["handlers"], ["console"])
        self.assertFalse(chatbot["propagate"])
        logger = logging.getLogger("ChatBot.services.claude_chat")
        self.assertEqual(logger.getEffectiveLevel(), logging.INFO)
        self.assertTrue(logging.getLogger("ChatBot").handlers)


# ---------------------------------------------------------------------------
# Fake load-test provider
# ---------------------------------------------------------------------------


class FakeProviderGateTests(SimpleTestCase):
    def test_off_in_normal_settings_and_not_read_from_the_environment(self):
        self.assertFalse(settings.CLAUDE_FAKE_PROVIDER)
        self.assertFalse(fake_provider_enabled())
        source = inspect.getsource(importlib.import_module("core.settings"))
        self.assertIn("CLAUDE_FAKE_PROVIDER = False", source)
        self.assertNotIn('getenv("CLAUDE_FAKE_PROVIDER', source)

    @override_settings(CLAUDE_FAKE_PROVIDER=True, ANTHROPIC_API_KEY="test-key")
    def test_flag_outside_loadtest_settings_refuses_every_client(self):
        with self.assertRaises(ImproperlyConfigured):
            fake_provider_enabled()
        with self.assertRaises(ImproperlyConfigured):
            get_chat_client()
        with self.assertRaises(ImproperlyConfigured):
            claude_files.get_client()

    @override_settings(CLAUDE_FAKE_PROVIDER=True, SETTINGS_MODULE=LOADTEST_SETTINGS_MODULE,
                       ANTHROPIC_API_KEY=None, CLAUDE_CHAT_TIMEOUT_SECONDS=15,
                       CHAT_ATTACHMENT_UPLOAD_TIMEOUT_SECONDS=300)
    def test_loadtest_settings_get_fake_clients(self):
        self.assertIsInstance(get_chat_client(), fake_claude.FakeAnthropic)
        self.assertIsInstance(claude_files.get_client(), fake_claude.FakeAnthropic)

    @override_settings(**WORKER_SETTINGS)
    def test_worker_starts_without_a_key_only_with_the_fake(self):
        with override_settings(CLAUDE_FAKE_PROVIDER=True, SETTINGS_MODULE=LOADTEST_SETTINGS_MODULE,
                               ANTHROPIC_API_KEY=None):
            WorkerCommand().check_configuration()


# Django's override holder resets SETTINGS_MODULE in nested overrides, so each
# test sets everything in one override.
def fake_settings(**fake):
    return override_settings(**dict(
        CLAUDE_SETTINGS,
        CLAUDE_FAKE_PROVIDER=True,
        SETTINGS_MODULE=LOADTEST_SETTINGS_MODULE,
        ANTHROPIC_API_KEY=None,
        CLAUDE_CHAT_BUSY_RETRY_AFTER_SECONDS=5,
        CLAUDE_UPSTREAM_RETRY_AFTER_CAP_SECONDS=30,
        FAKE_CLAUDE=dict(FAST_FAKE, **fake),
    ))


class FakeClaudeTests(SimpleTestCase):
    def setUp(self):
        self.messages = [{"role": "user", "content": [{"type": "text", "text": "Hi"}]}]
        self.searches = []

    def search(self, query):
        self.searches.append(query)
        return "passages", False

    def test_answer_runs_through_the_real_loop(self):
        metrics = ChatMetrics()
        with fake_settings(tool_use_rate=1.0):
            response = run_chat(self.messages, self.search, deadline=10**9, metrics=metrics)

        self.assertEqual(response.stop_reason, "end_turn")
        self.assertEqual(response.content[0].text, fake_claude.FAKE_ANSWER)
        self.assertEqual(self.searches, [fake_claude.FAKE_QUERY])
        self.assertEqual((metrics.calls, metrics.searches), (2, 1))
        self.assertGreater(metrics.cache_read + metrics.cache_write, 0)

    def test_fake_429_maps_to_overloaded(self):
        with fake_settings(rate_limit_rate=1.0, retry_after_seconds=7):
            with self.assertRaises(ClaudeOverloaded) as raised:
                run_chat(self.messages, self.search, deadline=10**9)
        self.assertEqual(raised.exception.retry_after_seconds, 7)

    def test_fake_500_is_a_chat_error(self):
        with fake_settings(server_error_rate=1.0):
            with self.assertRaises(ClaudeChatError) as raised:
                run_chat(self.messages, self.search, deadline=10**9)
        self.assertNotIsInstance(raised.exception, ClaudeOverloaded)

    @patch("loadtest.fake_claude.time.sleep")
    def test_latency_above_the_timeout_times_out(self, sleep):
        with fake_settings(latency_median_seconds=100, latency_p95_seconds=100):
            with self.assertRaises(ClaudeChatError) as raised:
                run_chat(self.messages, self.search, deadline=10**9)
        self.assertIsInstance(raised.exception.__cause__, anthropic.APITimeoutError)
        sleep.assert_called_once_with(15)

    def test_latency_follows_median_and_p95(self):
        cfg = dict(FAST_FAKE, latency_median_seconds=2.5, latency_p95_seconds=8)
        samples = sorted(fake_claude.sample_latency(cfg) for _ in range(4000))
        self.assertAlmostEqual(samples[2000], 2.5, delta=0.3)
        self.assertAlmostEqual(samples[3800], 8, delta=1.5)

    @fake_settings()
    def test_files(self):
        client = fake_claude.FakeAnthropic(timeout=300)
        with open(__file__, "rb") as handle:
            uploaded = client.files.upload(file=("moein-chat-x.pdf", handle, "application/pdf"))
        self.assertTrue(uploaded.id.startswith("file_fake_"))
        self.assertEqual(list(client.files.list()), [])
        self.assertIsNone(client.files.delete(uploaded.id))


class LoadtestSettingsTests(SimpleTestCase):
    def load(self):
        module = importlib.import_module("core.settings_loadtest")
        return importlib.reload(module)

    def test_isolation(self):
        loadtest = self.load()
        base = importlib.import_module("core.settings")
        self.assertTrue(loadtest.CLAUDE_FAKE_PROVIDER)
        self.assertIsNone(loadtest.ANTHROPIC_API_KEY)
        self.assertIsNone(loadtest.GROQ_API_KEY)
        self.assertNotEqual(loadtest.DATABASES["default"]["NAME"], base.DATABASES["default"]["NAME"])
        self.assertNotEqual(loadtest.CHAT_ATTACHMENT_QUEUE, base.CHAT_ATTACHMENT_QUEUE)
        self.assertNotEqual(
            loadtest.CHAT_ATTACHMENTS_STORAGE_ROOT, base.CHAT_ATTACHMENTS_STORAGE_ROOT
        )

    def test_refuses_the_normal_database(self):
        base = importlib.import_module("core.settings")
        with patch.dict(os.environ, {"LOADTEST_DB_NAME": base.DATABASES["default"]["NAME"]}):
            with self.assertRaises(ImproperlyConfigured):
                self.load()
        self.load()  # leave a valid module behind
