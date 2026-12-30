# import json
# import os
# import time
# os.environ.setdefault(
#     "DJANGO_SETTINGS_MODULE",
#     "stt_service.settings",
# )

# import django

# django.setup()

# import pika
# from django.conf import settings
# from stt.summarizer import summarize_transcript
# from stt.mongo_store import (
#     get_job_for_summary,
#     update_summary_status,
#     mark_summary_failed,
#     save_summary_result,
# )


# def callback(
#     ch,
#     method,
#     properties,
#     body,
# ):

#     job_id = None

#     try:

#         message = json.loads(body)

#         job_id = message["job_id"]

#         print("==========================================")
#         print("Received summary job")
#         print(f"Job ID: {job_id}")
#         print("==========================================")

#         # ----------------------------------
#         # Mark summary processing
#         # ----------------------------------

#         update_summary_status(
#             job_id,
#             "processing",
#         )

#         # ----------------------------------
#         # Load cleaned transcript from Mongo
#         # ----------------------------------

#         job = get_job_for_summary(
#             job_id
#         )

#         if not job:

#             raise ValueError(
#                 f"STT job not found: {job_id}"
#             )

#         cleaned_transcript = (
#             job.get(
#                 "cleaned_transcript",
#                 ""
#             )
#             or ""
#         ).strip()

#         if not cleaned_transcript:

#             raise ValueError(
#                 "Cleaned transcript is empty"
#             )

#         # ----------------------------------
#         # Temporary test only
#         # ----------------------------------

#         print("==========================================")
#         print("Cleaned transcript loaded successfully")
#         print(
#             f"Transcript chars: "
#             f"{len(cleaned_transcript)}"
#         )
#         print("==========================================")


#         # ----------------------------------
#         # Summarize transcript
#         # ----------------------------------

#         summary = summarize_transcript(
#             cleaned_transcript
#         )


#         # ----------------------------------
#         # Save summary to MongoDB
#         # ----------------------------------

#         save_summary_result(
#             job_id=job_id,
#             summary=summary,
#         )


#         print("==========================================")
#         print(
#             f"Summary completed for: "
#             f"{job_id}"
#         )
#         print(
#             f"Summary chars: "
#             f"{len(summary)}"
#         )
#         print("==========================================")


#         ch.basic_ack(
#             delivery_tag=method.delivery_tag
#         )

#     except Exception as e:

#         print("==========================================")
#         print(
#             f"Summary consumer error: {e}"
#         )
#         print("==========================================")

#         if job_id:

#             try:

#                 mark_summary_failed(
#                     job_id,
#                     str(e),
#                 )

#             except Exception as mongo_error:

#                 print(
#                     f"Failed to update summary "
#                     f"status: {mongo_error}"
#                 )

#         ch.basic_nack(
#             delivery_tag=method.delivery_tag,
#             requeue=False,
#         )


# def start_summary_consumer():

#     while True:

#         try:

#             connection = (
#                 pika.BlockingConnection(
#                     pika.ConnectionParameters(
#                         host=settings.RABBITMQ_HOST,
#                         heartbeat=600,
#                         blocked_connection_timeout=300,
#                     )
#                 )
#             )

#             channel = (
#                 connection.channel()
#             )

#             channel.queue_declare(
#                 queue=(
#                     settings
#                     .RABBITMQ_SUMMARY_QUEUE
#                 ),
#                 durable=True,
#             )

#             channel.basic_qos(
#                 prefetch_count=1
#             )

#             channel.basic_consume(
#                 queue=(
#                     settings
#                     .RABBITMQ_SUMMARY_QUEUE
#                 ),
#                 on_message_callback=callback,
#                 auto_ack=False,
#             )

#             print(
#                 "Waiting for summary jobs..."
#             )

#             channel.start_consuming()

#         except AttributeError as e:

#             print(
#                 f"Settings error: {e}"
#             )

#             break

#         except Exception as e:

#             print(
#                 f"RabbitMQ / runtime error: {e}"
#             )

#             print(
#                 "Reconnecting in 5 seconds..."
#             )

#             time.sleep(5)


# if __name__ == "__main__":
#     start_summary_consumer()

import json
import os
import time

from functools import partial
from concurrent.futures import ThreadPoolExecutor

os.environ.setdefault(
    "DJANGO_SETTINGS_MODULE",
    "stt_service.settings",
)

import django

django.setup()

import pika
from django.conf import settings

from stt.summarizer import summarize_transcript

from stt.mongo_store import (
    get_job_for_summary,
    update_summary_status,
    mark_summary_failed,
    save_summary_result,
)


# ==============================
# Process summary
# ==============================

def process_summary_message(body):

    try:

        message = json.loads(body)
        job_id = message["job_id"]

        if not job_id:
            raise ValueError("Missing job ID")

    except (ValueError, KeyError, TypeError) as e:

        print(f"Invalid summary message: {e}")

        return "reject"

    job = get_job_for_summary(job_id)

    if not job:

        print(f"STT job not found: {job_id}")

        return "reject"

    if job.get("deletion_pending"):

        print(f"Job marked for deletion: {job_id}")

        return "ack"

    # Prevent repeated summarization
    if job.get("summary_status") == "completed":

        print(f"Summary already completed: {job_id}")

        return "ack"

    if not update_summary_status(job_id, "processing"):

        current_job = get_job_for_summary(job_id)

        if not current_job or current_job.get("deletion_pending"):

            print(f"Job deleted or marked for deletion: {job_id}")

            return "ack"

        if current_job.get("summary_status") == "completed":

            print(f"Summary already completed: {job_id}")

            return "ack"

        raise RuntimeError(
            f"Could not update summary status: {job_id}"
        )

    # Generate summary
    try:

        cleaned_transcript = (
            job.get("cleaned_transcript", "")
            or ""
        ).strip()

        if not cleaned_transcript:

            raise ValueError(
                "Cleaned transcript is empty"
            )

        print("==========================================")
        print(f"Received summary job: {job_id}")
        print(
            f"Transcript chars: {len(cleaned_transcript)}"
        )
        print("==========================================")

        summary = summarize_transcript(
            cleaned_transcript
        )

    except Exception as e:

        mark_summary_failed(
            job_id,
            str(e),
        )

        print(f"Summary processing failed: {e}")

        return "reject"

    # Save summary
    save_summary_result(
        job_id=job_id,
        summary=summary,
    )

    print("==========================================")
    print(f"Summary completed for: {job_id}")
    print(f"Summary chars: {len(summary)}")
    print("==========================================")

    return "ack"


# ==============================
# ACK / NACK
# ==============================

def finish_delivery(channel, delivery_tag, result):

    if not channel.is_open:
        return

    if result == "ack":

        channel.basic_ack(
            delivery_tag=delivery_tag
        )

    else:

        channel.basic_nack(
            delivery_tag=delivery_tag,
            requeue=(result == "retry"),
        )


# ==============================
# Worker thread
# ==============================

def process_in_worker(
    connection,
    channel,
    delivery_tag,
    body,
):

    try:

        result = process_summary_message(body)

    except Exception as e:

        print(f"Summary worker error: {e}")

        result = "retry"

        time.sleep(5)

    try:

        connection.add_callback_threadsafe(
            partial(
                finish_delivery,
                channel,
                delivery_tag,
                result,
            )
        )

    except pika.exceptions.ConnectionWrongStateError:

        print(
            "RabbitMQ connection closed. "
            "Summary message may be redelivered."
        )


# ==============================
# RabbitMQ callback
# ==============================

def callback(
    ch,
    method,
    properties,
    body,
    *,
    connection,
    executor,
):

    executor.submit(
        process_in_worker,
        connection,
        ch,
        method.delivery_tag,
        body,
    )


# ==============================
# Start summary consumer
# ==============================

def start_summary_consumer():

    while True:

        connection = None

        try:

            connection = pika.BlockingConnection(
                pika.ConnectionParameters(
                    host=settings.RABBITMQ_HOST,
                    heartbeat=600,
                    blocked_connection_timeout=300,
                )
            )

            channel = connection.channel()

            channel.queue_declare(
                queue=settings.RABBITMQ_SUMMARY_QUEUE,
                durable=True,
            )

            channel.basic_qos(
                prefetch_count=1
            )

            with ThreadPoolExecutor(
                max_workers=1
            ) as executor:

                channel.basic_consume(
                    queue=settings.RABBITMQ_SUMMARY_QUEUE,
                    on_message_callback=partial(
                        callback,
                        connection=connection,
                        executor=executor,
                    ),
                    auto_ack=False,
                )

                print("Waiting for summary jobs...")

                channel.start_consuming()

        except KeyboardInterrupt:

            print("Summary consumer stopped")
            return

        except Exception as e:

            print(f"RabbitMQ / runtime error: {e}")

        finally:

            if connection and connection.is_open:

                try:
                    connection.close()

                except Exception as e:
                    print(f"Connection close error: {e}")

        print("Reconnecting in 5 seconds...")

        time.sleep(5)


if __name__ == "__main__":
    start_summary_consumer()