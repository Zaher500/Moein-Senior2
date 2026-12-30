import json
from smtplib import SMTPAuthenticationError
from types import SimpleNamespace
from unittest.mock import Mock, patch

from django.db import DatabaseError
from django.test import TestCase

from .models import FailedOTP
from .rabbitmq_consumer import callback


class FailedOTPConsumerTests(TestCase):

    def setUp(self):
        self.channel = Mock()
        self.method = SimpleNamespace(delivery_tag=1)

    def consume(self, retry_count):
        body = json.dumps({
            "email": "student@example.com",
            "otp": "123456",
            "retry_count": retry_count,
        }).encode()

        callback(self.channel, self.method, None, body)

    @patch("notifications.rabbitmq_consumer.send_email_otp")
    def test_successful_email_is_not_recorded(self, send_email):
        self.consume(0)

        self.assertEqual(FailedOTP.objects.count(), 0)
        self.channel.basic_publish.assert_not_called()
        self.channel.basic_ack.assert_called_once()

    @patch("notifications.rabbitmq_consumer.send_email_otp")
    def test_retry_is_not_recorded(self, send_email):
        send_email.side_effect = TimeoutError()

        self.consume(1)

        self.assertEqual(FailedOTP.objects.count(), 0)
        self.assertEqual(
            self.channel.basic_publish.call_args.kwargs["routing_key"],
            "send_otp_queue",
        )
        self.channel.basic_ack.assert_called_once()

    @patch("notifications.rabbitmq_consumer.send_email_otp")
    def test_final_failure_is_recorded(self, send_email):
        send_email.side_effect = SMTPAuthenticationError(
            535, b"Authentication failed"
        )

        self.consume(3)

        record = FailedOTP.objects.get()

        self.assertEqual(record.email, "student@example.com")
        self.assertEqual(record.retry_count, 3)
        self.assertEqual(
            record.failure_reason,
            "SMTP_AUTHENTICATION_FAILED",
        )
        self.assertEqual(
            self.channel.basic_publish.call_args.kwargs["routing_key"],
            "send_otp_failed_queue",
        )
        self.channel.basic_ack.assert_called_once()

    @patch("notifications.rabbitmq_consumer.send_email_otp")
    def test_database_failure_does_not_interrupt_consumer(
        self, send_email
    ):
        send_email.side_effect = TimeoutError()

        with patch.object(
            FailedOTP.objects,
            "create",
            side_effect=DatabaseError("Database unavailable"),
        ) as create_record:
            self.consume(3)

        create_record.assert_called_once()

        self.assertEqual(
            self.channel.basic_publish.call_args.kwargs["routing_key"],
            "send_otp_failed_queue",
        )
        self.channel.basic_ack.assert_called_once()