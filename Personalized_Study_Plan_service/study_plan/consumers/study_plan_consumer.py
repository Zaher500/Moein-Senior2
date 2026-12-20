
import os
import json
import logging
import threading
from concurrent.futures import ThreadPoolExecutor
from functools import partial
from uuid import UUID

import django
import pika

os.environ.setdefault(
    "DJANGO_SETTINGS_MODULE",
    "core.settings"
)

django.setup()

from django.conf import settings

from study_plan.db.mongo import (
    study_plan_jobs_collection,
    claim_study_plan_job,
    renew_study_plan_job_lease,
    save_study_plan,
    mark_study_plan_job_completed,
    mark_study_plan_job_failed,
    mark_study_plan_job_insufficient_time,
)

from study_plan.services.job_processor import (
    generate_schedule_from_job
)


logger = logging.getLogger(__name__)

QUEUE_NAME = "study_plan_generation"

LEASE_MINUTES = 30
RENEW_INTERVAL_SECONDS = 300


def finalize_failed_job(job_id, claim_token, error_code):
    """
    Store a final failure only if this consumer
    still owns the active job lease.
    """

    try:
        updated = mark_study_plan_job_failed(
            job_id=job_id,
            error_code=error_code,
            claim_token=claim_token
        )

        return updated is not None

    except Exception:
        logger.exception(
            "Unable to mark job failed: %s",
            job_id
        )
        return False


def process_study_plan_job(job_id):
    """
    Process one study plan generation job.

    Return True when the RabbitMQ message
    can be acknowledged.
    """

    job = claim_study_plan_job(
        job_id,
        lease_minutes=LEASE_MINUTES
    )

    if job is None:
        existing = study_plan_jobs_collection.find_one(
            {"job_id": job_id},
            {"status": 1}
        )

        if existing is None:
            logger.warning("Unknown job: %s", job_id)
            return True

        if existing.get("status") in (
            "processing",
            "completed",
            "failed",
            "insufficient_time"
        ):
            logger.info(
                "Duplicate or already claimed job: %s",
                job_id
            )
            return True

        return False

    student_id = job["student_id"]
    claim_token = job["claim_token"]

    stop_renewal = threading.Event()
    lease_lost = threading.Event()

    def renew_lease():
        while not stop_renewal.wait(
            RENEW_INTERVAL_SECONDS
        ):
            try:
                renewed = renew_study_plan_job_lease(
                    job_id=job_id,
                    claim_token=claim_token,
                    lease_minutes=LEASE_MINUTES
                )

                if renewed is None:
                    lease_lost.set()
                    logger.error(
                        "Job lease lost: %s",
                        job_id
                    )
                    return

            except Exception:
                lease_lost.set()
                logger.exception(
                    "Lease renewal failed: %s",
                    job_id
                )
                return

    renewal_thread = threading.Thread(
        target=renew_lease,
        daemon=True
    )

    renewal_thread.start()

    try:
        logger.info(
            "Generating study plan: %s",
            job_id
        )

        result = generate_schedule_from_job(job)

        if lease_lost.is_set():
            logger.error(
                "Cannot finalize job after lease loss: %s",
                job_id
            )
            return False

        if result.get("status") == "insufficient_time":

            updated_job = mark_study_plan_job_insufficient_time(
                job_id=job_id,
                claim_token=claim_token,
                deadline_checks=result.get("deadline_checks", [])
            )

            if updated_job is None:
                logger.error(
                    "Unable to finalize insufficient_time job: %s",
                    job_id
                )
                return False

            logger.info(
                "Job finished with insufficient_time: %s",
                job_id
            )

            return True

        if result.get("status") != "ready":
            raise ValueError(
                "Schedule is not ready"
            )

        # Confirm current ownership before saving.
        renewed = renew_study_plan_job_lease(
            job_id=job_id,
            claim_token=claim_token,
            lease_minutes=LEASE_MINUTES
        )

        if renewed is None or lease_lost.is_set():
            logger.error(
                "Job no longer owned: %s",
                job_id
            )
            return False

        saved_plan = save_study_plan(
            student_id=student_id,
            schedule=result,
            generation_parameters=job[
                "generation_parameters"
            ],
            generation_job_id=job_id
        )

        completed_job = mark_study_plan_job_completed(
            job_id=job_id,
            student_id=student_id,
            plan_id=saved_plan["plan_id"],
            claim_token=claim_token
        )

        if completed_job is None:
            logger.error(
                "Unable to complete job: %s",
                job_id
            )
            return False

        logger.info(
            "Job completed: %s | Plan: %s",
            job_id,
            saved_plan["plan_id"]
        )

        return True

    except Exception:
        logger.exception(
            "Study plan generation failed: %s",
            job_id
        )

        return finalize_failed_job(
            job_id,
            claim_token,
            "generation_failed"
        )

    finally:
        stop_renewal.set()
        renewal_thread.join(timeout=2)


def main():
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(message)s"
    )

    parameters = pika.URLParameters(
        settings.RABBITMQ_URL
    )

    connection = pika.BlockingConnection(
        parameters
    )

    channel = connection.channel()

    # Process one job at a time.
    channel.basic_qos(
        prefetch_count=1
    )

    channel.queue_declare(
        queue=QUEUE_NAME,
        durable=True
    )

    def finish_message(delivery_tag, job_id, future):
        if not channel.is_open:
            return

        try:
            processed = future.result()
        except Exception:
            logger.exception(
                "Unhandled job processing error: %s",
                job_id
            )
            processed = False

        if processed:
            channel.basic_ack(
                delivery_tag=delivery_tag
            )
        else:
            logger.warning(
                "Requeuing message for job: %s",
                job_id
            )

            connection.sleep(2)

            channel.basic_nack(
                delivery_tag=delivery_tag,
                requeue=True
            )

    with ThreadPoolExecutor(max_workers=1) as executor:

        def on_message(ch, method, properties, body):
            try:
                message = json.loads(body)

                if not isinstance(message, dict):
                    raise ValueError("Invalid message")

                job_id = str(
                    UUID(message["job_id"])
                )

            except (ValueError, KeyError, TypeError, AttributeError):
                logger.warning(
                    "Invalid RabbitMQ message"
                )

                ch.basic_reject(
                    delivery_tag=method.delivery_tag,
                    requeue=False
                )
                return

            logger.info(
                "Received job: %s",
                job_id
            )

            future = executor.submit(
                process_study_plan_job,
                job_id
            )

            def schedule_ack(completed_future):
                try:
                    connection.add_callback_threadsafe(
                        partial(
                            finish_message,
                            method.delivery_tag,
                            job_id,
                            completed_future
                        )
                    )
                except Exception:
                    logger.exception(
                        "RabbitMQ connection lost before ACK"
                    )

            future.add_done_callback(
                schedule_ack
            )

        channel.basic_consume(
            queue=QUEUE_NAME,
            on_message_callback=on_message,
            auto_ack=False
        )

        logger.info(
            "Study Plan Consumer started. Queue: %s",
            QUEUE_NAME
        )

        try:
            channel.start_consuming()

        except KeyboardInterrupt:
            logger.info(
                "Stopping Study Plan Consumer"
            )

            if channel.is_open:
                channel.stop_consuming()

        finally:
            if connection.is_open:
                connection.close()


if __name__ == "__main__":
    main()
