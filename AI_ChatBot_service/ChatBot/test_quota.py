"""Daily Claude token quota: units, quota day, storage, and the message path."""
from datetime import date, datetime, timezone as dt_timezone
from types import SimpleNamespace
from unittest.mock import patch
from uuid import uuid4

from django.core.exceptions import ImproperlyConfigured
from django.db import DatabaseError
from django.test import SimpleTestCase, TestCase, override_settings

from ChatBot.models import ChatAttachment, ChatMessage, ChatSession, ChatTokenUsage
from ChatBot.services import token_quota
from ChatBot.services.chat_metrics import ChatMetrics
from ChatBot.services.claude_chat import claude_slots
from ChatBot.services.token_quota import (
    DailyQuotaExceeded,
    check_daily_quota,
    get_daily_token_limit,
    next_reset,
    quota_day,
    quota_status,
    record_usage,
    seconds_until,
    validate_quota_time_zone,
)
from ChatBot.test_claude_chat import (
    ANTHROPIC_PATH,
    GATEWAY_SECRET,
    answer,
    chunk,
    claude_response,
    connection_error,
    rag_result,
    tool_block,
)
from ChatBot.test_hardening import METRICS_LOGGER, ClaudeSendTestBase, metrics_lines

QUOTA_SETTINGS = dict(CLAUDE_DAILY_TOKEN_LIMIT=1000, CLAUDE_QUOTA_TIME_ZONE="Asia/Damascus")

# answer() and claude_response() use 10 input + 5 output tokens: 10 + 5 * 5 = 35 units.
UNITS_PER_CALL = 35


def utc(*args):
    return datetime(*args, tzinfo=dt_timezone.utc)


# ---------------------------------------------------------------------------
# Units, quota day, settings
# ---------------------------------------------------------------------------


class UnitsTests(SimpleTestCase):
    def test_tokens_are_weighted_by_price(self):
        metrics = ChatMetrics(input_tokens=1000, output_tokens=200, cache_read=25000, cache_write=4000)
        # 1000 + 5 * 200 + 0.1 * 25000 + 1.25 * 4000
        self.assertEqual(metrics.units(), 9500)

    def test_units_round_up_and_stay_exact(self):
        self.assertEqual(ChatMetrics().units(), 0)
        self.assertEqual(ChatMetrics(cache_read=1).units(), 1)
        self.assertEqual(ChatMetrics(cache_read=30).units(), 3)  # 0.1 * 30 in floats is 3.0000000000000004
        self.assertEqual(ChatMetrics(cache_write=1).units(), 2)
        self.assertEqual(ChatMetrics(cache_write=4).units(), 5)

    def test_metrics_line_includes_units(self):
        metrics = ChatMetrics(input_tokens=10, output_tokens=5)
        with self.assertLogs(METRICS_LOGGER, level="INFO") as logs:
            metrics.log()
        self.assertIn(" units=35 ", metrics_lines(logs)[0])


@override_settings(**QUOTA_SETTINGS)
class QuotaDayTests(SimpleTestCase):
    def test_damascus_day_starts_at_21_utc(self):
        self.assertEqual(quota_day(utc(2026, 12, 10, 20, 59, 59)), date(2026, 12, 10))
        self.assertEqual(quota_day(utc(2026, 12, 10, 21, 0)), date(2026, 12, 11))

    def test_reset_is_next_local_midnight(self):
        self.assertEqual(next_reset(date(2026, 12, 10)).isoformat(), "2026-12-11T00:00:00+03:00")

    @override_settings(CLAUDE_QUOTA_TIME_ZONE="UTC")
    def test_zone_is_configurable(self):
        self.assertEqual(quota_day(utc(2026, 12, 10, 21, 0)), date(2026, 12, 10))
        self.assertEqual(next_reset(date(2026, 12, 10)).isoformat(), "2026-12-11T00:00:00+00:00")

    def test_seconds_until_reset(self):
        with patch("ChatBot.services.token_quota.timezone.now", return_value=utc(2026, 12, 10, 20, 0)):
            self.assertEqual(seconds_until(next_reset(date(2026, 12, 10))), 3600)
            self.assertEqual(seconds_until(utc(2026, 12, 10, 19, 0)), 1)  # never below 1

    def test_limit_comes_from_the_setting(self):
        self.assertEqual(get_daily_token_limit(uuid4()), 1000)

    def test_valid_zone_passes_the_startup_check(self):
        validate_quota_time_zone()

    def test_unknown_zone_fails_the_startup_check(self):
        for zone in ("Mars/Olympus", "", "../etc", "Asia"):
            with self.subTest(zone=zone), override_settings(CLAUDE_QUOTA_TIME_ZONE=zone):
                with self.assertRaises(ImproperlyConfigured):
                    validate_quota_time_zone()


# ---------------------------------------------------------------------------
# Storage and the check
# ---------------------------------------------------------------------------


@override_settings(**QUOTA_SETTINGS)
class QuotaStorageTests(TestCase):
    def setUp(self):
        self.student_id = uuid4()
        self.day = date(2026, 12, 10)

    def units(self, student_id=None, day=None):
        row = ChatTokenUsage.objects.get(student_id=student_id or self.student_id, day=day or self.day)
        return row.units

    def test_first_record_creates_the_row_then_increments_it(self):
        record_usage(self.student_id, self.day, 40)
        record_usage(self.student_id, self.day, 2)
        self.assertEqual(self.units(), 42)
        self.assertEqual(ChatTokenUsage.objects.count(), 1)

    def test_zero_units_write_nothing(self):
        record_usage(self.student_id, self.day, 0)
        self.assertFalse(ChatTokenUsage.objects.exists())

    def test_lost_race_to_create_the_row_falls_back_to_the_update(self):
        ChatTokenUsage.objects.create(student_id=self.student_id, day=self.day, units=5)
        real_add_units = token_quota.add_units
        calls = []

        # The first update sees no row, as if another message created it just after.
        def add_units(*args):
            calls.append(args)
            return 0 if len(calls) == 1 else real_add_units(*args)

        with patch.object(token_quota, "add_units", side_effect=add_units):
            record_usage(self.student_id, self.day, 7)
        self.assertEqual(len(calls), 2)
        self.assertEqual(self.units(), 12)

    def test_students_and_days_are_separate(self):
        other_student, next_day = uuid4(), date(2026, 12, 11)
        record_usage(self.student_id, self.day, 1)
        record_usage(other_student, self.day, 2)
        record_usage(self.student_id, next_day, 3)
        self.assertEqual(self.units(), 1)
        self.assertEqual(self.units(student_id=other_student), 2)
        self.assertEqual(self.units(day=next_day), 3)

    def test_check_passes_below_the_limit(self):
        record_usage(self.student_id, self.day, 999)
        check_daily_quota(self.student_id, self.day)

    def test_check_refuses_at_and_above_the_limit(self):
        record_usage(self.student_id, self.day, 1000)
        with self.assertRaises(DailyQuotaExceeded) as caught:
            check_daily_quota(self.student_id, self.day)
        self.assertEqual(caught.exception.quota, {
            "limit": 1000, "used": 1000, "remaining": 0, "resets_at": "2026-12-11T00:00:00+03:00",
        })
        self.assertGreaterEqual(caught.exception.retry_after_seconds, 1)

        record_usage(self.student_id, self.day, 500)
        with self.assertRaises(DailyQuotaExceeded):
            check_daily_quota(self.student_id, self.day)

    @override_settings(CLAUDE_DAILY_TOKEN_LIMIT=0)
    def test_limit_zero_turns_the_quota_off(self):
        record_usage(self.student_id, self.day, 10**9)
        check_daily_quota(self.student_id, self.day)
        self.assertEqual(quota_status(self.student_id, self.day), {
            "limit": None, "used": 10**9, "remaining": None, "resets_at": "2026-12-11T00:00:00+03:00",
        })

    def test_status_of_a_student_without_usage(self):
        self.assertEqual(quota_status(self.student_id, self.day)["remaining"], 1000)


# ---------------------------------------------------------------------------
# Claude session messages
# ---------------------------------------------------------------------------


@override_settings(**QUOTA_SETTINGS)
class ClaudeMessageQuotaTests(ClaudeSendTestBase):
    def use_up_quota(self):
        ChatTokenUsage.objects.create(student_id=self.student_id, day=quota_day(), units=1000)

    def used(self):
        row = ChatTokenUsage.objects.filter(student_id=self.student_id, day=quota_day()).first()
        return row.units if row else 0

    def assert_all_slots_free(self):
        slots = claude_slots()
        acquired = [slots.acquire(blocking=False) for _ in range(4)]
        for _ in range(sum(acquired)):
            slots.release()
        self.assertTrue(all(acquired))

    def test_used_up_quota_answers_429_without_calling_claude(self):
        self.use_up_quota()
        with self.assertLogs(METRICS_LOGGER, level="INFO") as logs:
            response = self.send()

        self.assertEqual(response.status_code, 429)
        body = response.json()
        seconds = body["retry_after_seconds"]
        self.assertEqual(body, {
            "error": body["error"],
            "code": "daily_quota_exceeded",
            "retry_after_seconds": seconds,
            "quota": {
                "limit": 1000, "used": 1000, "remaining": 0,
                "resets_at": next_reset(quota_day()).isoformat(),
            },
        })
        self.assertTrue(body["error"])
        self.assertTrue(1 <= seconds <= 86400)
        self.assertEqual(response["Retry-After"], str(seconds))
        self.create.assert_not_called()
        self.assertFalse(ChatMessage.objects.exists())
        self.assertEqual(self.used(), 1000)
        self.assertIn("outcome=quota_exceeded", metrics_lines(logs)[0])
        self.assert_all_slots_free()

    def test_attachments_not_ready_comes_before_the_quota(self):
        self.use_up_quota()
        self.attachment.status = ChatAttachment.STATUS_PROCESSING
        self.attachment.save()
        self.assertEqual(self.send().status_code, 409)

    @override_settings(CLAUDE_CHAT_RATE_PER_MINUTE=1)
    def test_rate_limit_comes_before_the_quota(self):
        self.use_up_quota()
        self.assertEqual(self.send().json()["code"], "daily_quota_exceeded")
        self.assertEqual(self.send().json()["code"], "rate_limited")

    def test_answered_message_is_charged_and_returns_the_quota(self):
        response = self.send()

        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json()["quota"], {
            "limit": 1000,
            "used": UNITS_PER_CALL,
            "remaining": 1000 - UNITS_PER_CALL,
            "resets_at": next_reset(quota_day()).isoformat(),
        })
        self.assertEqual(self.used(), UNITS_PER_CALL)

    def test_message_started_below_the_limit_may_pass_it(self):
        ChatTokenUsage.objects.create(student_id=self.student_id, day=quota_day(), units=999)
        response = self.send()

        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json()["quota"]["used"], 999 + UNITS_PER_CALL)
        self.assertEqual(response.json()["quota"]["remaining"], 0)
        self.assertEqual(self.send().json()["code"], "daily_quota_exceeded")

    def test_failure_after_a_successful_call_still_charges_its_tokens(self):
        self.retrieve.return_value = rag_result(chunk("c1"))
        self.create.side_effect = [claude_response("tool_use", tool_block("testing")), connection_error()]
        response = self.send()

        self.assertEqual(response.status_code, 502)
        self.assertEqual(self.create.call_count, 2)
        self.assertEqual(self.used(), UNITS_PER_CALL)

    def test_answer_without_text_still_charges_its_tokens(self):
        self.create.return_value = claude_response("end_turn")
        self.assertEqual(self.send().status_code, 502)
        self.assertEqual(self.used(), UNITS_PER_CALL)

    def test_failed_first_call_charges_nothing(self):
        self.create.side_effect = connection_error()
        self.assertEqual(self.send().status_code, 502)
        self.assertFalse(ChatTokenUsage.objects.exists())

    def test_cache_tokens_are_charged_at_their_weights(self):
        response = answer()
        response.usage = SimpleNamespace(
            input_tokens=100, output_tokens=50, cache_read_input_tokens=1000, cache_creation_input_tokens=200,
        )
        self.create.return_value = response
        self.assertEqual(self.send().status_code, 201)
        self.assertEqual(self.used(), 100 + 250 + 100 + 250)

    def test_failed_usage_write_keeps_the_answer(self):
        with patch("ChatBot.services.claude_chat.record_usage", side_effect=DatabaseError("down")), \
                self.assertLogs("ChatBot.services.claude_chat", level="ERROR"):
            response = self.send()

        self.assertEqual(response.status_code, 201)
        self.assertEqual(ChatMessage.objects.count(), 2)

    def test_failed_usage_write_keeps_the_502(self):
        self.create.return_value = claude_response("end_turn")
        with patch("ChatBot.services.claude_chat.record_usage", side_effect=DatabaseError("down")), \
                self.assertLogs("ChatBot.services.claude_chat", level="ERROR"):
            self.assertEqual(self.send().status_code, 502)

    def test_failed_quota_read_after_the_answer_returns_null_quota(self):
        with patch("ChatBot.services.claude_chat.quota_status", side_effect=DatabaseError("down")), \
                self.assertLogs("ChatBot.services.claude_chat", level="ERROR"):
            response = self.send()

        self.assertEqual(response.status_code, 201)
        self.assertIsNone(response.json()["quota"])
        self.assertEqual(self.used(), UNITS_PER_CALL)

    @override_settings(CLAUDE_DAILY_TOKEN_LIMIT=0)
    def test_quota_off_still_counts_usage(self):
        self.use_up_quota()
        response = self.send()

        self.assertEqual(response.status_code, 201)
        self.assertIsNone(response.json()["quota"]["limit"])
        self.assertIsNone(response.json()["quota"]["remaining"])
        self.assertEqual(self.used(), 1000 + UNITS_PER_CALL)


@override_settings(**QUOTA_SETTINGS, GATEWAY_SECRET=GATEWAY_SECRET)
class GroqSessionQuotaTests(TestCase):
    @patch(ANTHROPIC_PATH)
    @patch("ChatBot.services.chat_orchestrator.LLMService")
    @patch("ChatBot.services.chat_orchestrator.retrieve_context")
    def test_groq_session_is_not_checked_or_charged(self, retrieve, llm_service_class, anthropic_class):
        retrieve.return_value = rag_result()
        llm_service_class.return_value.generate_response.return_value = "Groq answer"
        student_id = uuid4()
        session = ChatSession.objects.create(student_id=student_id)
        ChatTokenUsage.objects.create(student_id=student_id, day=quota_day(), units=10**6)

        response = self.client.post(
            f"/api/chat/sessions/{session.session_id}/messages/send/",
            {"content": "Hi"},
            content_type="application/json",
            HTTP_X_GATEWAY_SECRET=GATEWAY_SECRET,
            HTTP_X_STUDENT_ID=str(student_id),
        )

        self.assertEqual(response.status_code, 201)
        self.assertEqual(set(response.json()), {"user_message", "assistant_message"})
        self.assertEqual(ChatTokenUsage.objects.get().units, 10**6)
        anthropic_class.assert_not_called()
