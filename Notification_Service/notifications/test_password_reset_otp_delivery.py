import json
from types import SimpleNamespace
from unittest.mock import Mock, patch

from django.test import TestCase
from rest_framework.test import APIRequestFactory

from .models import FailedOTP
from .rabbitmq_consumer import callback
from .views import SendOTPEmailAPIView


class PasswordResetOTPDeliveryTests(TestCase):

    def setUp(self):
        self.channel = Mock()
        self.method = SimpleNamespace(delivery_tag=1)

    def consume(self, retry_count=0):
        body = json.dumps({
            "email": "student@example.com",
            "otp": "123456",
            "purpose": "PASSWORD_RESET",
            "retry_count": retry_count,
        }).encode()

        callback(self.channel, self.method, None, body)

    @patch("notifications.rabbitmq_consumer.send_email_otp")
    def test_password_reset_email_purpose(self, send_email):
        self.consume()

        send_email.assert_called_once_with(
            "student@example.com",
            "123456",
            purpose="PASSWORD_RESET",
        )

    @patch("notifications.rabbitmq_consumer.send_email_otp")
    def test_failed_password_reset_otp(self, send_email):
        send_email.side_effect = TimeoutError()

        self.consume(retry_count=3)

        record = FailedOTP.objects.get()

        self.assertEqual(record.purpose, "PASSWORD_RESET")

        payload = json.loads(
            self.channel.basic_publish.call_args.kwargs["body"]
        )

        self.assertNotIn("otp", payload)

    @patch("notifications.views.send_email_otp")
    def test_http_fallback_purpose(self, send_email):
        request = APIRequestFactory().post(
            "/notifications/send-otp/",
            {
                "email": "student@example.com",
                "otp": "123456",
                "username": "student",
                "purpose": "PASSWORD_RESET",
            },
            format="json",
        )

        response = SendOTPEmailAPIView.as_view()(request)

        self.assertEqual(response.status_code, 200)

        send_email.assert_called_once_with(
            "student@example.com",
            "123456",
            "student",
            purpose="PASSWORD_RESET",
        )