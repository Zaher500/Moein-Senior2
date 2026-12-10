import json
import logging
import time
import uuid

import pika
from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import close_old_connections
from pika.exceptions import AMQPError

from ChatBot.services.attachment_processor import process_attachment
from ChatBot.services.chat_metrics import AttachmentJobMetrics
from ChatBot.services.fake_provider import fake_provider_enabled

logger = logging.getLogger(__name__)

# Processing runs inside the message callback, so no heartbeat is sent while a
# file is checked and uploaded. The heartbeat timeout must stay above that time.
# pika always uses the client's value when one is set (connection.py,
# _tune_heartbeat_timeout).
HEARTBEAT_SECONDS = 600
RECONNECT_DELAY_SECONDS = 5


# Seconds the message waited in the queue, from its AMQP timestamp; None for
# messages published without one (before this field was added).
def queue_age_seconds(properties):
    timestamp = getattr(properties, "timestamp", None)
    if timestamp is None:
        return None
    return max(0, round(time.time() - timestamp))


# Read the attachment id from a message body; None if the message is malformed.
def parse_message(body: bytes):
    try:
        return uuid.UUID(json.loads(body)["attachment_id"])
    except (ValueError, KeyError, TypeError, AttributeError):
        return None


class Command(BaseCommand):
    help = "Consume chat attachment messages and upload each attachment to the Claude Files API."

    # Check the configuration, then consume forever, reconnecting after
    # RabbitMQ connection problems. Ctrl+C stops the worker.
    def handle(self, *args, **options):
        # Log handlers and levels come from settings.LOGGING.
        self.check_configuration()

        while True:
            try:
                self.consume()
            except AMQPError:
                logger.exception("RabbitMQ connection lost; reconnecting in %s s", RECONNECT_DELAY_SECONDS)
                time.sleep(RECONNECT_DELAY_SECONDS)
            except KeyboardInterrupt:
                logger.info("Attachment worker stopped")
                return

    # Fail at start-up instead of failing every attachment later.
    def check_configuration(self):
        if not settings.ANTHROPIC_API_KEY and not fake_provider_enabled():
            raise CommandError("ANTHROPIC_API_KEY is not set")
        busy_seconds = (
            settings.CHAT_ATTACHMENT_UPLOAD_TIMEOUT_SECONDS
            + settings.CHAT_ATTACHMENT_PDF_CHECK_TIMEOUT_SECONDS
        )
        if busy_seconds >= HEARTBEAT_SECONDS:
            raise CommandError("Upload timeout plus PDF check timeout must be below the heartbeat")
        if busy_seconds >= settings.CHAT_ATTACHMENT_PROCESSING_STALE_SECONDS:
            raise CommandError("CHAT_ATTACHMENT_PROCESSING_STALE_SECONDS is too low")

    # One connection: durable queue, one message at a time, manual ack.
    def consume(self):
        parameters = pika.URLParameters(settings.RABBITMQ_URL)
        parameters.heartbeat = HEARTBEAT_SECONDS
        connection = pika.BlockingConnection(parameters)
        try:
            channel = connection.channel()
            channel.queue_declare(queue=settings.CHAT_ATTACHMENT_QUEUE, durable=True)
            channel.basic_qos(prefetch_count=1)
            channel.basic_consume(
                queue=settings.CHAT_ATTACHMENT_QUEUE,
                on_message_callback=self.on_message,
                auto_ack=False,
            )
            logger.info("Attachment worker started. Queue: %s", settings.CHAT_ATTACHMENT_QUEUE)
            channel.start_consuming()
        finally:
            if connection.is_open:
                connection.close()

    # Handle one message. The database holds the attachment state, so the message
    # is always acked once handled: duplicates are ignored by the conditional
    # claim, and anything left unfinished is picked up by the reconciler.
    def on_message(self, channel, method, properties, body):
        attachment_id = parse_message(body)
        if attachment_id is None:
            logger.warning("Malformed attachment message rejected")
            channel.basic_reject(delivery_tag=method.delivery_tag, requeue=False)
            return

        job = AttachmentJobMetrics(
            attachment_id=str(attachment_id),
            queue_age_s=queue_age_seconds(properties),
        )
        # A long-running process must drop database connections the server has closed.
        close_old_connections()
        try:
            process_attachment(attachment_id, job)
        except Exception:
            logger.exception("Unexpected error for attachment %s", attachment_id)
        job.log()

        channel.basic_ack(delivery_tag=method.delivery_tag)
