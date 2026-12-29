# import pika
# import json
# from django.conf import settings


# def send_job_to_queue(job_payload):
#     connection = pika.BlockingConnection(
#         pika.ConnectionParameters(host=settings.RABBITMQ_HOST)
#     )
#     channel = connection.channel()

#     channel.queue_declare(queue=settings.RABBITMQ_QUEUE, durable=True)

#     channel.basic_publish(
#         exchange='',
#         routing_key=settings.RABBITMQ_QUEUE,
#         body=json.dumps(job_payload),
#         properties=pika.BasicProperties(
#             delivery_mode=2
#         )
#     )

#     connection.close()




import pika
import json
from django.conf import settings


def send_job_to_queue(job_payload):
    connection = pika.BlockingConnection(
        pika.ConnectionParameters(
            host=settings.RABBITMQ_HOST
        )
    )

    try:
        channel = connection.channel()

        channel.queue_declare(
            queue=settings.RABBITMQ_QUEUE,
            durable=True
        )

        channel.confirm_delivery()

        channel.basic_publish(
            exchange='',
            routing_key=settings.RABBITMQ_QUEUE,
            body=json.dumps(job_payload),
            mandatory=True,
            properties=pika.BasicProperties(
                delivery_mode=2
            )
        )

    finally:
        if connection.is_open:
            try:
                connection.close()
            except Exception as e:
                print(f"RabbitMQ close error: {e}")