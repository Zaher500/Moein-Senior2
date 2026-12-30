import json
from unittest.mock import patch

from django.test import SimpleTestCase

from .rabbitmq_publisher import publish_password_reset_request


class PasswordResetPublisherTests(SimpleTestCase):

    @patch("account.rabbitmq_publisher.pika.BlockingConnection")
    def test_publish_password_reset_request(self, connect):
        connection = connect.return_value
        channel = connection.channel.return_value

        publish_password_reset_request("student@example.com")

        channel.queue_declare.assert_called_once_with(
            queue="password_reset_requests_queue",
            durable=True,
        )

        channel.confirm_delivery.assert_called_once()

        message = channel.basic_publish.call_args.kwargs

        self.assertEqual(
            message["routing_key"],
            "password_reset_requests_queue",
        )

        self.assertEqual(
            json.loads(message["body"]),
            {"email": "student@example.com"},
        )

        self.assertEqual(message["properties"].delivery_mode, 2)

        connection.close.assert_called_once()