import json
import os
import time

import pika
from django.conf import settings
from faster_whisper import WhisperModel
from functools import partial
from concurrent.futures import ThreadPoolExecutor
from stt.mongo_store import (
    update_job_status,
    save_job_result,
    mark_job_failed,
    update_summary_status,
    get_job_by_id,
   
)

from stt.summary_producer import send_summary_job_to_queue

from stt.ai_cleanup import clean_long_transcript_with_qwen_client
from stt.notification_producer import send_notification


# ==============================
# Environment setup
# ==============================
os.environ["HF_HUB_DISABLE_XET"] = "1"
os.environ["HF_HUB_DISABLE_SYMLINKS_WARNING"] = "1"


# ==============================
# STT Settings
# ==============================

LANGUAGE = "ar"

BEAM_SIZE = 3

DEVICE = "cuda"
COMPUTE_TYPE = "int8_float16"

VAD_MIN_SILENCE_MS = 500


# مؤقتاً للتأكد من الـ STT لحاله
ENABLE_QWEN_CLEANUP = True


# ==============================
# Load Whisper model once
# ==============================

print("==========================================")
print("Loading faster-whisper model...")
print("Model: large-v3")
print(f"Device: {DEVICE}")
print(f"Compute type: {COMPUTE_TYPE}")
print(f"Beam size: {BEAM_SIZE}")
print(f"Language: {LANGUAGE}")
print(f"VAD silence: {VAD_MIN_SILENCE_MS} ms")
print("==========================================")


model_load_start = time.time()

model = WhisperModel(
    "large-v3",
    device=DEVICE,
    compute_type=COMPUTE_TYPE,
    download_root="models",
)

model_load_time = time.time() - model_load_start

print(
    f"faster-whisper model loaded "
    f"in {model_load_time:.2f} seconds"
)


# ==============================
# Speech-to-text
# ==============================

def transcribe_audio(local_file_path: str) -> str:

    print("==========================================")
    print("Starting transcription...")
    print(f"Audio: {local_file_path}")
    print("==========================================")

    transcription_start = time.time()

    # نعطي Whisper الملف الأصلي مباشرة
    # بدون preprocessing
    segments, info = model.transcribe(
        local_file_path,

        language=LANGUAGE,

        beam_size=BEAM_SIZE,

        vad_filter=True,

        vad_parameters=dict(
            min_silence_duration_ms=VAD_MIN_SILENCE_MS
        ),

        word_timestamps=False,
    )

    texts = []
    segment_count = 0

    # مهم:
    # faster-whisper بيرجع generator
    # والمعالجة الفعلية بتصير أثناء iteration
    for segment in segments:

        text = (segment.text or "").strip()

        if not text:
            continue

        texts.append(text)
        segment_count += 1

    raw_transcript = " ".join(texts).strip()

    transcription_time = (
        time.time() - transcription_start
    )

    print("==========================================")
    print("Transcription finished")
    print(f"Language: {info.language}")
    print(
        f"Language probability: "
        f"{info.language_probability:.4f}"
    )
    print(f"Segments: {segment_count}")
    print(
        f"Transcription time: "
        f"{transcription_time:.2f} seconds"
    )
    print("==========================================")

    return raw_transcript


# ==============================
# Full processing pipeline
# ==============================

def process_audio_job(local_file_path: str) -> dict:

    # 1. Whisper
    raw_transcript = transcribe_audio(
        local_file_path
    )

    # 2. Qwen
    #
    # مؤقتاً موقفينه حتى نتأكد أن
    # Whisper + RabbitMQ + Mongo شغالين صح.
    #
    if ENABLE_QWEN_CLEANUP:

        print("Starting Qwen cleanup...")

        cleaned_transcript = (
            clean_long_transcript_with_qwen_client(
                raw_transcript
            )
        )

        print("Qwen cleanup completed")

    else:

        print(
            "Qwen cleanup disabled "
            "- using raw transcript"
        )

        cleaned_transcript = raw_transcript

    return {
        "raw_transcript": raw_transcript,
        "cleaned_transcript": cleaned_transcript,
    }


# ==============================
# Helper for notifications
# ==============================

def safe_send_notification(
    user_id,
    message,
    notif_type,
):

    try:

        send_notification(
            user_id,
            message,
            notif_type,
        )

    except Exception as e:

        print(
            f"Notification failed: {e}"
        )


# ==============================
# Queue summarization
# ==============================

def queue_summary_if_needed(job_id, student_id):
    job = get_job_by_id(job_id, student_id)

    if not job or job.get("deletion_pending"):
        return

    if job.get("status") != "completed":
        raise RuntimeError(
            f"Transcript is not completed: {job_id}"
        )

    summary_status = job.get(
        "summary_status",
        "not_started",
    )

    if summary_status not in ("not_started", "queued"):
        return

    if not update_summary_status(job_id, "queued"):
     return

    send_summary_job_to_queue(job_id)

    print(f"Summary job queued for: {job_id}")


# ==============================
# Process STT job
# ==============================

def process_stt_message(body):

    try:
        message = json.loads(body)

        job_id = message["job_id"]
        student_id = message["student_id"]

        if not job_id or not student_id:
            raise ValueError("Missing job identity")

    except (ValueError, KeyError, TypeError) as e:
        print(f"Invalid message: {e}")
        return "reject"

    job = get_job_by_id(job_id, student_id)

    if not job:
        print(f"Job not found: {job_id}")
        return "reject"
    
    if job.get("deletion_pending"):
        print(f"Job marked for deletion: {job_id}")
        return "ack"

    user_id = job.get("user_id")

    # Skip completed transcription
    if job.get("status") == "completed":

        print(f"Job already completed: {job_id}")

        queue_summary_if_needed(
            job_id,
            student_id,
        )

        return "ack"

    if not update_job_status(job_id, "processing"):

        current_job = get_job_by_id(job_id, student_id)

        if not current_job or current_job.get("deletion_pending"):

            print(f"Job deleted or marked for deletion: {job_id}")

            return "ack"

        if current_job.get("status") == "completed":

            queue_summary_if_needed(job_id, student_id)

            return "ack"

        raise RuntimeError(
            f"Could not update job status: {job_id}"
        )

    if user_id:
        safe_send_notification(
            user_id,
            "the audio is processing",
            "transcribe",
        )

    # Process audio
    try:
        local_file_path = job["local_file_path"]

        if not os.path.exists(local_file_path):
            raise FileNotFoundError(
                f"Audio file not found: {local_file_path}"
            )

        result = process_audio_job(
            local_file_path
        )

        raw_transcript = result["raw_transcript"]
        cleaned_transcript = result["cleaned_transcript"]

    except Exception as e:

        mark_job_failed(
            job_id,
            str(e),
        )

        if user_id:
            safe_send_notification(
                user_id,
                "the audio failed to process",
                "transcribe",
            )

        print(f"Processing error: {e}")

        return "reject"

    # Save result
    save_job_result(
        job_id=job_id,
        raw_transcript=raw_transcript,
        cleaned_transcript=cleaned_transcript,
    )

    if user_id:
        safe_send_notification(
            user_id,
            "the audio is completed",
            "transcribe",
        )

    # Queue summary
    queue_summary_if_needed(
        job_id,
        student_id,
    )

    print(f"DONE Job: {job_id}")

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
        result = process_stt_message(body)

    except Exception as e:
        print(f"Worker error: {e}")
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
            "Message may be redelivered."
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
# Start consumer
# ==============================

def start_consumer():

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
                queue=settings.RABBITMQ_QUEUE,
                durable=True,
            )

            channel.basic_qos(
                prefetch_count=1
            )

            with ThreadPoolExecutor(
                max_workers=1
            ) as executor:

                channel.basic_consume(
                    queue=settings.RABBITMQ_QUEUE,
                    on_message_callback=partial(
                        callback,
                        connection=connection,
                        executor=executor,
                    ),
                    auto_ack=False,
                )

                print("Waiting for STT jobs...")

                channel.start_consuming()

        except KeyboardInterrupt:

            print("Consumer stopped")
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
    start_consumer()