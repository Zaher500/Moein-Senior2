
import json
import pika

from django.conf import settings


RABBITMQ_QUEUE = "study_plan_generation"


def publish_study_plan_job(
    job_id: str,
    queue_name: str = RABBITMQ_QUEUE
):
    """
    Publish a study plan generation job to RabbitMQ.
    Only the job_id is sent.
    """

    if not job_id:
        raise ValueError("Job ID is required")

    parameters = pika.URLParameters(
        settings.RABBITMQ_URL
    )

    parameters.socket_timeout = 5
    parameters.blocked_connection_timeout = 10

    connection = pika.BlockingConnection(
        parameters
    )

    try:
        channel = connection.channel()

        channel.queue_declare(
            queue=queue_name,
            durable=True
        )

        # Wait for RabbitMQ to confirm publication.
        channel.confirm_delivery()

        message = {
            "job_id": str(job_id)
        }

        channel.basic_publish(
            exchange="",
            routing_key=queue_name,
            body=json.dumps(message).encode("utf-8"),
            properties=pika.BasicProperties(
                content_type="application/json",
                delivery_mode=2,
                message_id=str(job_id)
            ),
            mandatory=True
        )

        return True

    finally:
        if connection.is_open:
            connection.close()
