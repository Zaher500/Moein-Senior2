import json
from types import SimpleNamespace
from unittest.mock import Mock, patch

from django.test import SimpleTestCase

from .password_reset_consumer import callback


class PasswordResetConsumerTests(SimpleTestCase):

    def setUp(self):
        self.channel = Mock()
        self.method = SimpleNamespace(delivery_tag=1)

    @patch("account.password_reset_consumer.process_password_reset_request")
    def test_valid_message(self, process):
        body = json.dumps({
            "email": "student@example.com"
        }).encode()

        callback(self.channel, self.method, None, body)

        process.assert_called_once_with("student@example.com")

        self.channel.basic_ack.assert_called_once_with(
            delivery_tag=1
        )

    @patch("account.password_reset_consumer.process_password_reset_request")
    def test_invalid_message(self, process):
        callback(
            self.channel,
            self.method,
            None,
            b"invalid-json",
        )

        process.assert_not_called()

        self.channel.basic_ack.assert_called_once_with(
            delivery_tag=1
        )