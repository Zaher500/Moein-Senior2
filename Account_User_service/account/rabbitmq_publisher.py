import pika
import json


def publish_otp(email, otp, purpose="REGISTRATION"):
    try:
        connection = pika.BlockingConnection(
            pika.ConnectionParameters(host='localhost')
        )
        channel = connection.channel()

        # create queue if not exists
        channel.queue_declare(queue='send_otp_queue')

        message = {
            "email": email,
            "otp": otp,
            "purpose": purpose,
            "retry_count": 0,
        }

        channel.basic_publish(
            exchange='',
            routing_key='send_otp_queue',
            body=json.dumps(message)
        )

        print("OTP sent to RabbitMQ")

        connection.close()

    except Exception as e:
        print("RabbitMQ Error:", str(e))
        raise

def publish_password_reset_request(email):
    connection = pika.BlockingConnection(
        pika.ConnectionParameters(
            host="localhost",
            socket_timeout=5,
            blocked_connection_timeout=5,
        )
    )

    try:
        channel = connection.channel()

        channel.queue_declare(
            queue="password_reset_requests_queue",
            durable=True,
        )

        channel.confirm_delivery()

        channel.basic_publish(
            exchange="",
            routing_key="password_reset_requests_queue",
            body=json.dumps({"email": email}),
            properties=pika.BasicProperties(
                delivery_mode=2,
            ),
            mandatory=True,
        )

    finally:
        if connection.is_open:
            connection.close()