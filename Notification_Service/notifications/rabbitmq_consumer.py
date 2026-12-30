import json
import time
from smtplib import (
    SMTPAuthenticationError,
    SMTPConnectError,
    SMTPRecipientsRefused,
    SMTPServerDisconnected,
)

import pika

from .models import FailedOTP
from .utils import send_email_otp


MAX_RETRIES = 3
RECONNECT_DELAY_SECONDS = 5


def get_failure_reason(error):
    if isinstance(error, SMTPAuthenticationError):
        return "SMTP_AUTHENTICATION_FAILED"

    if isinstance(error, SMTPRecipientsRefused):
        return "SMTP_RECIPIENT_REFUSED"

    if isinstance(error, TimeoutError):
        return "EMAIL_SEND_TIMEOUT"

    if isinstance(error, (
        SMTPConnectError,
        SMTPServerDisconnected,
        ConnectionError,
    )):
        return "SMTP_CONNECTION_FAILED"

    return "EMAIL_SEND_FAILED"


def record_failed_otp(data, error):
    try:
        FailedOTP.objects.create(
            email=data["email"],
            retry_count=data.get("retry_count", 0),
            failure_reason=get_failure_reason(error),
            purpose=data.get("purpose", FailedOTP.Purpose.REGISTRATION),
        )

    except Exception:
        print("Failed to save OTP failure record.")


def callback(ch, method, properties, body):
    data = None
    email_send_error = None

    try:
        data = json.loads(body)

        email = data.get("email")
        otp = data.get("otp")
        retry_count = data.get("retry_count", 0)
        purpose = data.get(
            "purpose", FailedOTP.Purpose.REGISTRATION
        )

        if purpose not in FailedOTP.Purpose.values:
            ch.basic_ack(delivery_tag=method.delivery_tag)
            return

        print(f"Received OTP for {email} | Retry: {retry_count}")

        try:
            send_email_otp(email, otp, purpose=purpose)
        except Exception as error:
            email_send_error = error
            raise

        ch.basic_ack(delivery_tag=method.delivery_tag)

    except Exception as e:
        print("OTP processing failed.")

        if not isinstance(data, dict):
            print("OTP processing failed.")
            ch.basic_ack(delivery_tag=method.delivery_tag)
            return

        retry_count = data.get("retry_count", 0)

        if retry_count < MAX_RETRIES:
            data["retry_count"] = retry_count + 1

            ch.basic_publish(
                exchange="",
                routing_key="send_otp_queue",
                body=json.dumps(data),
            )

            print(f"Retrying... ({retry_count + 1})")

        else:
            failed_data = data

            if data.get("purpose") == FailedOTP.Purpose.PASSWORD_RESET:
                failed_data = {
                    "email": data.get("email"),
                    "purpose": FailedOTP.Purpose.PASSWORD_RESET,
                    "retry_count": retry_count,
                }

            ch.basic_publish(
                exchange="",
                routing_key="send_otp_failed_queue",
                body=json.dumps(failed_data),
            )

            print("Sent to Dead Letter Queue")

            if email_send_error is not None:
                record_failed_otp(data, email_send_error)

        ch.basic_ack(delivery_tag=method.delivery_tag)


def start_consuming():
    while True:
        connection = None

        try:
            connection = pika.BlockingConnection(
                pika.ConnectionParameters(host="localhost")
            )
            channel = connection.channel()

            channel.queue_declare(queue="send_otp_queue")
            channel.queue_declare(queue="send_otp_failed_queue")

            channel.basic_consume(
                queue="send_otp_queue",
                on_message_callback=callback,
                auto_ack=False,
            )

            print("Waiting for OTP messages...")
            channel.start_consuming()

        except pika.exceptions.AMQPError as e:
            print("OTP RabbitMQ connection lost:", str(e))
            print(
                f"Retrying OTP RabbitMQ in "
                f"{RECONNECT_DELAY_SECONDS} seconds..."
            )
            time.sleep(RECONNECT_DELAY_SECONDS)

        except Exception as e:
            print("Unexpected OTP RabbitMQ error:", str(e))
            time.sleep(RECONNECT_DELAY_SECONDS)

        finally:
            if connection and connection.is_open:
                try:
                    connection.close()
                except Exception:
                    pass