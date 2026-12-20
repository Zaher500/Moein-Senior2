import json
import time

import pika
from django.conf import settings


# Connection settings for a short-lived publisher connection.
# Short timeouts keep the upload request from hanging when RabbitMQ is down.
def _connection_parameters():
    parameters = pika.URLParameters(settings.RABBITMQ_URL)
    parameters.socket_timeout = 5
    parameters.blocked_connection_timeout = 10
    return parameters


# Publish {"attachment_id": ...} as a persistent message on the durable queue.
# timestamp (AMQP, whole seconds) lets the worker log how long it waited.
# Publisher confirms are on, so pika raises if the broker refuses the message
# (NackError) or cannot route it (UnroutableError). Same pattern as Study Plan.
def publish_attachment(attachment_id) -> None:
    connection = pika.BlockingConnection(_connection_parameters())
    try:
        channel = connection.channel()
        channel.queue_declare(queue=settings.CHAT_ATTACHMENT_QUEUE, durable=True)
        channel.confirm_delivery()
        channel.basic_publish(
            exchange="",
            routing_key=settings.CHAT_ATTACHMENT_QUEUE,
            body=json.dumps({"attachment_id": str(attachment_id)}).encode("utf-8"),
            properties=pika.BasicProperties(
                content_type="application/json",
                delivery_mode=2,
                message_id=str(attachment_id),
                timestamp=int(time.time()),
            ),
            mandatory=True,
        )
    finally:
        if connection.is_open:
            connection.close()
