import json
from unittest.mock import patch

from django.test import SimpleTestCase

from .rabbitmq_publisher import publish_otp
from .services import send_otp


class OTPDeliveryPurposeTests(SimpleTestCase):

    @patch("account.rabbitmq_publisher.pika.BlockingConnection")
    def test_rabbitmq_password_reset_purpose(self, connect):
        channel = connect.return_value.channel.return_value

        publish_otp(
            "student@example.com",
            "123456",
            purpose="PASSWORD_RESET",
        )

        message = json.loads(
            channel.basic_publish.call_args.kwargs["body"]
        )

        self.assertEqual(message["purpose"], "PASSWORD_RESET")

    @patch("account.services.publish_otp")
    def test_registration_is_default_purpose(self, publish):
        send_otp("student@example.com", "123456", "student")

        publish.assert_called_once_with(
            "student@example.com",
            "123456",
            purpose="REGISTRATION",
        )

    @patch("account.services.requests.post")
    @patch("account.services.publish_otp")
    def test_http_fallback_includes_purpose(self, publish, post):
        publish.side_effect = ConnectionError()

        send_otp(
            "student@example.com",
            "123456",
            "student",
            purpose="PASSWORD_RESET",
        )

        payload = post.call_args.kwargs["json"]

        self.assertEqual(payload["purpose"], "PASSWORD_RESET")