import json
import logging
from concurrent.futures import ThreadPoolExecutor
from functools import partial
from time import sleep
from collections import Counter
import pika

from django.conf import settings
from django.core.management.base import BaseCommand
from django.db import (
    transaction,
    close_old_connections,
    OperationalError,
    InterfaceError,
)
from django.utils import timezone

from quiz.models import Quiz, Question
from quiz.services.processing_lease_service import (
    claim_quiz,
    lease_timeout,
)
from quiz.services.lease_heartbeat import LeaseHeartbeat
from quiz.services.periodic_recovery import PeriodicQuizRecovery
from quiz.services.generation_errors import (
    QuizGenerationError,
    NoTextFoundError,
    IncompleteQuestionsError,
    InvalidQuestionDistributionError,
    StagedFileError,
)
from quiz.services.quiz_generator import generate_quiz
from quiz.services.exam_generator import (
    generate_exam_questions,
    collect_exam_lecture_texts,
    distribute_questions,
)
from quiz.services.file_extractor import extract_text_from_file
from quiz.services.mongo_store import store_llm_response


def normalize_options(options):
    if options is None:
        return ""

    if isinstance(options, list):
        return " | ".join(
            str(opt).strip()
            for opt in options
        )

    return str(options)


class Command(BaseCommand):
    help = "Run RabbitMQ worker for quiz generation"

    def handle(self, *args, **options):
        credentials = pika.PlainCredentials(
            settings.RABBITMQ_USER,
            settings.RABBITMQ_PASSWORD
        )

        connection = pika.BlockingConnection(
            pika.ConnectionParameters(
                host=settings.RABBITMQ_HOST,
                port=settings.RABBITMQ_PORT,
                credentials=credentials
            )
        )

        channel = connection.channel()

        channel.queue_declare(
            queue=settings.RABBITMQ_QUEUE,
            durable=True
        )

        channel.basic_qos(
            prefetch_count=1
        )

        self.stdout.write(
            self.style.SUCCESS(
                "Quiz worker is running..."
            )
        )

        recovery = None

        try:
            recovery = PeriodicQuizRecovery()
            recovery.start()

            with ThreadPoolExecutor(
                max_workers=1,
                thread_name_prefix="quiz-generation",
            ) as executor:

                def callback(ch, method, properties, body):
                    executor.submit(
                        self.process_delivery,
                        connection,
                        ch,
                        method.delivery_tag,
                        body,
                    )

                channel.basic_consume(
                    queue=settings.RABBITMQ_QUEUE,
                    on_message_callback=callback,
                )

                channel.start_consuming()

        finally:
            try:
                if recovery is not None:
                    recovery.stop()
            finally:
                if connection.is_open:
                    connection.close()

    def process_delivery(
        self, connection, channel, delivery_tag, body
    ):
        logger = logging.getLogger(__name__)
        close_old_connections()

        try:
            self.process_message(body)

        except (OperationalError, InterfaceError):
            logger.exception("Temporary database failure; requeuing delivery")
            sleep(5)
            action = partial(
                channel.basic_nack,
                delivery_tag=delivery_tag,
                requeue=True,
            )

        except Exception:
            logger.exception("Unhandled quiz delivery failure")
            action = partial(
                channel.basic_nack,
                delivery_tag=delivery_tag,
                requeue=False,
            )

        else:
            action = partial(
                channel.basic_ack,
                delivery_tag=delivery_tag,
            )

        finally:
            close_old_connections()

        def settle_delivery():
            if channel.is_open:
                action()

        try:
            connection.add_callback_threadsafe(
                settle_delivery
            )
        except pika.exceptions.ConnectionWrongStateError:
            logger.warning(
                "RabbitMQ connection closed before settlement"
            )

    def process_message(self, body):
        payload = json.loads(body)

        quiz_id = payload.get("quiz_id")
        lecture_id = payload.get("lecture_id")
        student_id = payload.get("student_id")
        text = payload.get("text")

        num_questions = payload.get(
            "num_questions",
            5
        )

        scope = payload.get("scope")

        question_mode = payload.get(
            "question_mode",
            "mixed"
        )

        payload_difficulty = payload.get(
            "difficulty"
        )

        quiz = None
        token = None
        heartbeat = None
        finalized = False

        try:
            quiz = Quiz.objects.get(
                quiz_id=quiz_id
            )

            # The DB value is used as a fallback
            # for older RabbitMQ messages that do not
            # contain the difficulty field.
            difficulty = (
                payload_difficulty
                if payload_difficulty is not None
                else quiz.difficulty
            )

            token = claim_quiz(quiz_id)

            if token is None:
                self.stdout.write(
                    f"Skipping quiz {quiz_id}: "
                    "not pending or already has attempts"
                )
                return

            heartbeat = LeaseHeartbeat(quiz_id, token)
            heartbeat.start()

            if quiz.source == "EXAM":
                from quiz.services.exam_staging import (
                    open_staged_exam_lecture_file,
                )

                difficulty = quiz.difficulty
                student_id = str(quiz.student_id)
                lecture_id = None

                def load_exam_text(selected_lecture_id):
                    file_obj, filename = (
                        open_staged_exam_lecture_file(
                            quiz.quiz_id,
                            selected_lecture_id,
                        )
                    )

                    with file_obj:
                        return extract_text_from_file(
                            file_obj,
                            filename,
                        )

                lecture_texts = collect_exam_lecture_texts(
                    quiz.exam_lecture_ids,
                    load_exam_text,
                )

                raw_response, valid_questions = (
                    generate_exam_questions(
                        lecture_texts=lecture_texts,
                        num_questions=quiz.num_questions,
                        question_mode=question_mode,
                        difficulty=difficulty,
                    )
                )

                if (
                    not isinstance(valid_questions, list)
                    or len(valid_questions) != quiz.num_questions
                ):
                    raise IncompleteQuestionsError(
                        "Exam generation returned an incomplete "
                        "question set"
                    )

                expected_counts = dict(
                    distribute_questions(
                        quiz.exam_lecture_ids,
                        quiz.num_questions,
                    )
                )

                actual_counts = Counter(
                    str(question.get("source_lecture_id"))
                    for question in valid_questions
                    if isinstance(question, dict)
                )

                if actual_counts != expected_counts:
                    raise InvalidQuestionDistributionError(
                        "Exam questions do not match "
                        "lecture distribution"
                    )

            else:
                if not isinstance(text, str) or not text.strip():
                    raise NoTextFoundError(
                        "No text found in RabbitMQ payload"
                    )

                raw_response, valid_questions = generate_quiz(
                    text=text,
                    num_questions=num_questions,
                    scope=scope,
                    question_mode=question_mode,
                    difficulty=difficulty,
                )

            self.stdout.write(
                f"Processing quiz {quiz_id} "
                f"with difficulty {difficulty}/5"
            )

            replacement_blocked = False
            with transaction.atomic():
                # Lock the quiz while checking for newly created attempts.
                locked_quiz = Quiz.objects.select_for_update().get(
                    quiz_id=quiz_id
                )
                if (
                    locked_quiz.status != "PROCESSING"
                    or locked_quiz.processing_token != token
                    or locked_quiz.processing_heartbeat_at is None
                    or locked_quiz.processing_heartbeat_at
                    <= timezone.now() - lease_timeout()
                ):
                    self.stdout.write(
                        f"Skipping stale worker result for {quiz_id}"
                    )
                    return

                quiz = locked_quiz

                if locked_quiz.attempts.exists():
                    # An attempt appeared after this worker claimed the quiz.
                    # Keep its original questions and make it resumable.
                    if not locked_quiz.questions.exists():
                        raise ValueError(
                            "Cannot resume quiz: attempts exist but questions are missing"
                        )
                    locked_quiz.status = "READY"
                    locked_quiz.error = None
                    locked_quiz.error_code = None
                    locked_quiz.processing_token = None
                    locked_quiz.processing_heartbeat_at = None
                    locked_quiz.save(update_fields=[
                        "status",
                        "error",
                        "error_code",
                        "processing_token",
                        "processing_heartbeat_at",
                        "updated_at",
                    ])
                    replacement_blocked = True
                else:
                    quiz.questions.all().delete()

                    for i, q_data in enumerate(
                        valid_questions,
                        start=1
                    ):
                        Question.objects.create(
                            quiz=quiz,
                            question_type=q_data.get(
                                "question_type"
                            ),
                            question_text=q_data.get(
                                "question_text"
                            ),
                            topic=q_data.get(
                                "topic"
                            ),
                            options=normalize_options(
                                q_data.get("options")
                            ),
                            correct_answer=q_data.get(
                                "correct_answer"
                            ),
                            explanation=q_data.get(
                                "explanation",
                                ""
                            ),
                            source_lecture_id=(
                                q_data.get("source_lecture_id")
                                if quiz.source == "EXAM"
                                else None
                            ),
                            order=i
                        )

                    if valid_questions:
                        quiz.status = "READY"
                        quiz.error = None
                    else:
                        quiz.status = "FAILED"
                        quiz.error = (
                            "LLM failed to generate valid "
                            "questions matching the "
                            "requested schema."
                        )

                    quiz.error_code = (
                        None if valid_questions
                        else "generation_failed"
                    )
                    quiz.processing_token = None
                    quiz.processing_heartbeat_at = None

                    quiz.save(update_fields=[
                        "status",
                        "error",
                        "error_code",
                        "processing_token",
                        "processing_heartbeat_at",
                        "updated_at",
                    ])

            finalized = True

            if replacement_blocked:
                self.stdout.write(
                    f"Skipping question replacement for quiz {quiz_id}: "
                    "existing attempts must be preserved"
                )
                return

            try:
                store_llm_response(
                    quiz_id=quiz.quiz_id,
                    lecture_id=lecture_id,
                    student_id=student_id,
                    raw_response=raw_response,
                    parsed_questions=valid_questions
                )

            except Exception:
                pass

            self.stdout.write(
                self.style.SUCCESS(
                    f"Quiz {quiz_id} processed "
                    f"successfully at difficulty "
                    f"{difficulty}/5"
                )
            )

        except (OperationalError, InterfaceError):
            # Do not acknowledge a delivery whose database operation failed.
            # A claimed quiz remains protected by its processing lease.
            raise

        except Exception as e:
            if isinstance(e, (QuizGenerationError, StagedFileError)):
                public_error = e.public_message
                error_code = e.error_code
            else:
                public_error = "Quiz generation failed."
                error_code = "generation_failed"

            # Only a worker that successfully claimed this quiz may
            # mark it FAILED, and only while it is still PROCESSING.
            if token is not None:
                now = timezone.now()
                finalized = Quiz.objects.filter(
                    quiz_id=quiz_id,
                    status="PROCESSING",
                    processing_token=token,
                    processing_heartbeat_at__gt=(
                        now - lease_timeout()
                    ),
                ).update(
                    status="FAILED",
                    error=public_error,
                    error_code=error_code,
                    processing_token=None,
                    processing_heartbeat_at=None,
                    updated_at=now,
                ) == 1

            self.stdout.write(
                self.style.ERROR(
                    f"Quiz {quiz_id} failed: "
                    f"{str(e)}"
                )
            )

        finally:
            if heartbeat is not None:
                heartbeat.stop()

            if (
                finalized
                and quiz is not None
                and quiz.source == "EXAM"
            ):
                try:
                    from quiz.services.exam_staging import (
                        cleanup_exam_staging,
                    )

                    cleanup_exam_staging(quiz.quiz_id)

                except OSError as cleanup_error:
                    self.stdout.write(
                        self.style.ERROR(
                            f"Exam staging cleanup failed "
                            f"for {quiz_id}: {cleanup_error}"
                        )
                    )
