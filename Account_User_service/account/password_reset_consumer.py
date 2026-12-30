import json
import time

import pika

from django.core.exceptions import ValidationError
from django.core.validators import validate_email
from django.db import close_old_connections

from .password_reset_service import process_password_reset_request


RECONNECT_DELAY_SECONDS = 5
QUEUE_NAME = "password_reset_requests_queue"


def callback(ch, method, properties, body):
    try:
        data = json.loads(body)

        if not isinstance(data, dict):
            raise ValueError()

        email = data.get("email")

        if not isinstance(email, str):
            raise ValueError()

        email = email.strip().lower()
        validate_email(email)

    except (ValueError, ValidationError, TypeError):
        print("Invalid password reset message discarded.")

        ch.basic_ack(delivery_tag=method.delivery_tag)
        return

    close_old_connections()

    try:
        process_password_reset_request(email)

    except Exception:
        print("Password reset processing failed. Retrying...")

        ch.basic_nack(
            delivery_tag=method.delivery_tag,
            requeue=True,
        )

        time.sleep(RECONNECT_DELAY_SECONDS)

    else:
        ch.basic_ack(delivery_tag=method.delivery_tag)

    finally:
        close_old_connections()


def start_consuming():
    while True:
        connection = None

        try:
            connection = pika.BlockingConnection(
                pika.ConnectionParameters(host="localhost")
            )

            channel = connection.channel()

            channel.queue_declare(
                queue=QUEUE_NAME,
                durable=True,
            )

            channel.basic_qos(prefetch_count=1)

            channel.basic_consume(
                queue=QUEUE_NAME,
                on_message_callback=callback,
                auto_ack=False,
            )

            print("Waiting for password reset requests...")

            channel.start_consuming()

        except Exception:
            print("Password reset consumer disconnected. Reconnecting...")

        finally:
            if connection and connection.is_open:
                try:
                    connection.close()
                except Exception:
                    pass

        time.sleep(RECONNECT_DELAY_SECONDS)