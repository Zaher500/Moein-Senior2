import io
import json
import multiprocessing
import tempfile
from datetime import timedelta
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch
from uuid import uuid4

import anthropic
import httpx2
import pika
from django.core.exceptions import ImproperlyConfigured
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import SimpleTestCase, TestCase, override_settings
from django.utils import timezone
from pika.exceptions import AMQPConnectionError, NackError, UnroutableError
from pypdf import PdfWriter

from ChatBot.management.commands.process_chat_attachments import Command as WorkerCommand
from ChatBot.management.commands.process_chat_attachments import parse_message
from ChatBot.management.commands.reconcile_chat_attachments import update_if_unchanged
from ChatBot.models import ChatAttachment
from ChatBot.services.attachment_processor import process_attachment
from ChatBot.services.attachment_queue import publish_attachment
from ChatBot.services.claude_files import (
    attachment_id_from_filename,
    get_client,
    provider_filename,
    upload_file,
)
from ChatBot.test_attachments import (
    GATEWAY_SECRET,
    PDF_BYTES,
    PNG_BYTES,
    AttachmentTestMixin,
)
from ChatBot.utils.file_signature import EXTENSIONS, PDF, PNG
from ChatBot.utils.pdf_inspector import PdfRejected, inspect_pdf, read_page_count


def make_pdf_bytes(pages=1, user_password=None, owner_password=None) -> bytes:
    writer = PdfWriter()
    for _ in range(pages):
        writer.add_blank_page(width=200, height=200)
    if owner_password is not None:
        writer.encrypt(user_password=user_password or "", owner_password=owner_password)
    buffer = io.BytesIO()
    writer.write(buffer)
    return buffer.getvalue()


class TempDirMixin:
    def setUp(self):
        super().setUp()
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.tmp_dir = Path(tmp.name)

    def write_file(self, name, data: bytes) -> Path:
        path = self.tmp_dir / name
        path.write_bytes(data)
        return path


# ---------------------------------------------------------------------------
# Publisher
# ---------------------------------------------------------------------------


@override_settings(
    RABBITMQ_URL="amqp://guest:guest@127.0.0.1:5672/%2F",
    CHAT_ATTACHMENT_QUEUE="test_queue",
)
class PublishAttachmentTests(SimpleTestCase):
    def setUp(self):
        connection_patch = patch("ChatBot.services.attachment_queue.pika.BlockingConnection")
        self.connection_class = connection_patch.start()
        self.addCleanup(connection_patch.stop)
        self.connection = self.connection_class.return_value
        self.connection.is_open = True
        self.channel = self.connection.channel.return_value

    def test_publishes_persistent_message_on_durable_queue_with_confirms(self):
        attachment_id = uuid4()

        publish_attachment(attachment_id)

        self.channel.queue_declare.assert_called_once_with(queue="test_queue", durable=True)
        self.channel.confirm_delivery.assert_called_once()
        kwargs = self.channel.basic_publish.call_args.kwargs
        self.assertEqual(kwargs["exchange"], "")
        self.assertEqual(kwargs["routing_key"], "test_queue")
        self.assertTrue(kwargs["mandatory"])
        self.assertEqual(json.loads(kwargs["body"]), {"attachment_id": str(attachment_id)})
        self.assertEqual(kwargs["properties"].delivery_mode, 2)
        self.assertEqual(kwargs["properties"].message_id, str(attachment_id))
        self.connection.close.assert_called_once()

    def test_closes_connection_when_publish_is_refused(self):
        self.channel.basic_publish.side_effect = NackError([])

        with self.assertRaises(NackError):
            publish_attachment(uuid4())

        self.connection.close.assert_called_once()

    def test_uses_short_connection_timeouts(self):
        publish_attachment(uuid4())

        parameters = self.connection_class.call_args.args[0]
        self.assertIsInstance(parameters, pika.URLParameters)
        self.assertEqual(parameters.socket_timeout, 5)
        self.assertEqual(parameters.blocked_connection_timeout, 10)


class UploadPublishesAttachmentTests(AttachmentTestMixin, TestCase):
    max_size = 10 * 1024

    def upload_pdf(self):
        return self.client.post(
            f"/api/chat/sessions/{self.session.session_id}/attachments/upload/",
            {"file": SimpleUploadedFile("lecture.pdf", PDF_BYTES)},
            HTTP_X_GATEWAY_SECRET=GATEWAY_SECRET,
            HTTP_X_STUDENT_ID=str(self.student_id),
        )

    def test_successful_upload_publishes_attachment_id(self):
        response = self.upload_pdf()

        self.assertEqual(response.status_code, 202)
        self.publish_mock.assert_called_once()
        published_id = self.publish_mock.call_args.args[0]
        self.assertEqual(str(published_id), response.json()["attachment_id"])

    def test_publish_failure_still_returns_202_and_stays_pending(self):
        for error in (AMQPConnectionError(), NackError([]), UnroutableError([])):
            with self.subTest(error=type(error).__name__):
                self.publish_mock.reset_mock()
                self.publish_mock.side_effect = error

                with self.assertLogs("ChatBot.services.attachment_service", level="ERROR"):
                    response = self.upload_pdf()

                self.assertEqual(response.status_code, 202)
                attachment = ChatAttachment.objects.get(
                    attachment_id=response.json()["attachment_id"]
                )
                self.assertEqual(attachment.status, ChatAttachment.STATUS_PENDING)
                self.assertEqual(attachment.attempts, 0)

    def test_rejected_upload_publishes_nothing(self):
        response = self.client.post(
            f"/api/chat/sessions/{self.session.session_id}/attachments/upload/",
            {"file": SimpleUploadedFile("bad.exe", b"MZ" + b"\x00" * 50)},
            HTTP_X_GATEWAY_SECRET=GATEWAY_SECRET,
            HTTP_X_STUDENT_ID=str(self.student_id),
        )

        self.assertEqual(response.status_code, 415)
        self.publish_mock.assert_not_called()


# ---------------------------------------------------------------------------
# PDF inspector (real pypdf files, no network)
# ---------------------------------------------------------------------------


class ReadPageCountTests(TempDirMixin, SimpleTestCase):
    def assert_rejected(self, path, reason):
        with self.assertRaises(PdfRejected) as caught:
            read_page_count(str(path))
        self.assertEqual(caught.exception.reason, reason)

    def test_counts_pages_of_valid_pdf(self):
        path = self.write_file("ok.pdf", make_pdf_bytes(pages=3))
        self.assertEqual(read_page_count(str(path)), 3)

    def test_accepts_pdf_protected_only_by_owner_password(self):
        data = make_pdf_bytes(pages=2, owner_password="owner-secret")
        path = self.write_file("owner_only.pdf", data)
        self.assertEqual(read_page_count(str(path)), 2)

    def test_rejects_pdf_that_needs_a_password_to_open(self):
        data = make_pdf_bytes(pages=2, user_password="open-me", owner_password="owner-secret")
        path = self.write_file("user_password.pdf", data)
        self.assert_rejected(path, "encrypted")

    def test_rejects_corrupted_pdf(self):
        path = self.write_file("broken.pdf", b"%PDF-1.4\n" + b"\x00garbage" * 50)
        self.assert_rejected(path, "corrupted")

    def test_rejects_truncated_pdf(self):
        data = make_pdf_bytes(pages=2)
        path = self.write_file("truncated.pdf", data[: len(data) // 3])
        self.assert_rejected(path, "corrupted")


class InspectPdfTests(TempDirMixin, SimpleTestCase):
    def test_runs_check_in_child_process(self):
        # Real spawn: proves the check works outside the worker process on Windows.
        path = self.write_file("ok.pdf", make_pdf_bytes(pages=4))
        self.assertEqual(inspect_pdf(path, timeout_seconds=60), 4)

    def test_child_rejection_reaches_the_caller(self):
        path = self.write_file("broken.pdf", b"%PDF-1.4\n" + b"\x00garbage" * 50)
        with self.assertRaises(PdfRejected) as caught:
            inspect_pdf(path, timeout_seconds=60)
        self.assertEqual(caught.exception.reason, "corrupted")

    @patch("ChatBot.utils.pdf_inspector.multiprocessing.get_context")
    def test_timeout_is_rejected_and_child_is_killed(self, get_context):
        pool = get_context.return_value.Pool.return_value
        pool.apply_async.return_value.get.side_effect = multiprocessing.TimeoutError()

        with self.assertRaises(PdfRejected) as caught:
            inspect_pdf("any.pdf", timeout_seconds=1)

        self.assertEqual(caught.exception.reason, "check_timeout")
        pool.apply_async.return_value.get.assert_called_once_with(timeout=1)
        pool.terminate.assert_called_once()


# ---------------------------------------------------------------------------
# Claude Files API wrapper (SDK mocked)
# ---------------------------------------------------------------------------


def api_status_error(error_class, status_code):
    request = httpx2.Request("POST", "https://api.anthropic.com/v1/files")
    response = httpx2.Response(status_code, request=request)
    return error_class("provider error", response=response, body=None)


def api_connection_error(error_class=anthropic.APIConnectionError):
    return error_class(request=httpx2.Request("POST", "https://api.anthropic.com/v1/files"))


class ProviderFilenameTests(SimpleTestCase):
    def test_round_trip(self):
        attachment_id = uuid4()
        name = provider_filename(attachment_id, "pdf")
        self.assertEqual(name, f"moein-chat-{attachment_id}.pdf")
        self.assertEqual(attachment_id_from_filename(name), attachment_id)

    def test_ignores_files_that_are_not_ours(self):
        attachment_id = uuid4()
        for name in (
            f"{attachment_id}.pdf",                         # no prefix
            "report.pdf",                                   # foreign file
            "moein-chat-not-a-uuid.pdf",                    # bad id
            f"moein-chat-{str(attachment_id).upper()}.pdf",  # not the form we write
            f"moein-chat-{attachment_id.hex}.pdf",           # not the form we write
        ):
            with self.subTest(name=name):
                self.assertIsNone(attachment_id_from_filename(name))


class ClaudeClientTests(TempDirMixin, SimpleTestCase):
    @override_settings(ANTHROPIC_API_KEY=None)
    def test_missing_key_fails_fast(self):
        with self.assertRaises(ImproperlyConfigured):
            get_client()

    @override_settings(ANTHROPIC_API_KEY="test-key", CHAT_ATTACHMENT_UPLOAD_TIMEOUT_SECONDS=300)
    @patch("ChatBot.services.claude_files.anthropic.Anthropic")
    def test_client_uses_timeout_and_no_sdk_retries(self, anthropic_class):
        get_client()
        anthropic_class.assert_called_once_with(api_key="test-key", timeout=300, max_retries=0)

    @override_settings(ANTHROPIC_API_KEY="test-key")
    @patch("ChatBot.services.claude_files.anthropic.Anthropic")
    def test_upload_sends_name_file_and_type(self, anthropic_class):
        files = anthropic_class.return_value.files
        files.upload.return_value.id = "file_123"
        path = self.write_file("local.pdf", b"%PDF-1.4 data")

        file_id = upload_file(path, "moein-chat-x.pdf", "application/pdf")

        self.assertEqual(file_id, "file_123")
        name, file_object, mime_type = files.upload.call_args.kwargs["file"]
        self.assertEqual((name, mime_type), ("moein-chat-x.pdf", "application/pdf"))
        self.assertEqual(file_object.name, str(path))


# ---------------------------------------------------------------------------
# Attachment processor (database; Claude mocked; real pypdf without a child process)
# ---------------------------------------------------------------------------


class ProcessorTestMixin(AttachmentTestMixin):
    def setUp(self):
        super().setUp()
        overrides = override_settings(
            CHAT_ATTACHMENT_MAX_ATTEMPTS=3,
            CHAT_ATTACHMENT_MAX_SESSION_PAGES=30,
            CHAT_ATTACHMENT_PDF_CHECK_TIMEOUT_SECONDS=30,
        )
        overrides.enable()
        self.addCleanup(overrides.disable)

        self.upload_mock = self.start_patch("upload_file", return_value="file_new")
        self.delete_mock = self.start_patch("delete_file")
        # Same pypdf check, run in-process so tests stay fast.
        self.inspect_mock = self.start_patch(
            "inspect_pdf",
            side_effect=lambda path, timeout_seconds: read_page_count(str(path)),
        )

    def start_patch(self, name, **kwargs):
        patcher = patch(f"ChatBot.services.attachment_processor.{name}", **kwargs)
        mock = patcher.start()
        self.addCleanup(patcher.stop)
        return mock

    def make_attachment(self, data=None, detected_type=PDF, status=ChatAttachment.STATUS_PENDING,
                        attempts=0, page_count=None, write_file=True):
        if data is None:
            data = make_pdf_bytes(pages=1)
        attachment_id = uuid4()
        storage_path = (
            f"{self.session.student_id}/{self.session.session_id}/"
            f"{attachment_id}.{EXTENSIONS[detected_type]}"
        )
        if write_file:
            full_path = self.storage_root / storage_path
            full_path.parent.mkdir(parents=True, exist_ok=True)
            full_path.write_bytes(data)
        return ChatAttachment.objects.create(
            attachment_id=attachment_id,
            session=self.session,
            student_id=self.session.student_id,
            original_name="lecture",
            detected_type=detected_type,
            size_bytes=len(data),
            storage_path=storage_path,
            status=status,
            attempts=attempts,
            page_count=page_count,
        )

    def local_file(self, attachment):
        return self.storage_root / attachment.storage_path


class ProcessAttachmentSuccessTests(ProcessorTestMixin, TestCase):
    def test_pdf_becomes_ready_with_provider_file_id(self):
        attachment = self.make_attachment(make_pdf_bytes(pages=3))

        process_attachment(attachment.attachment_id)

        attachment.refresh_from_db()
        self.assertEqual(attachment.status, ChatAttachment.STATUS_READY)
        self.assertEqual(attachment.provider_file_id, "file_new")
        self.assertEqual(attachment.page_count, 3)
        self.assertEqual(attachment.attempts, 1)
        self.assertIsNone(attachment.processing_step)
        self.assertTrue(self.local_file(attachment).exists())

        path, filename, mime_type = self.upload_mock.call_args.args
        self.assertEqual(Path(path), self.local_file(attachment))
        self.assertEqual(filename, f"moein-chat-{attachment.attachment_id}.pdf")
        self.assertEqual(mime_type, "application/pdf")
        self.inspect_mock.assert_called_once()
        self.assertEqual(self.inspect_mock.call_args.args[1], 30)

    def test_image_counts_as_one_page_without_pdf_check(self):
        attachment = self.make_attachment(PNG_BYTES, detected_type=PNG)

        process_attachment(attachment.attachment_id)

        attachment.refresh_from_db()
        self.assertEqual(attachment.status, ChatAttachment.STATUS_READY)
        self.assertEqual(attachment.page_count, 1)
        self.inspect_mock.assert_not_called()
        self.assertEqual(
            self.upload_mock.call_args.args[1], f"moein-chat-{attachment.attachment_id}.png"
        )

    def test_owner_password_only_pdf_is_accepted(self):
        attachment = self.make_attachment(make_pdf_bytes(pages=2, owner_password="owner"))

        process_attachment(attachment.attachment_id)

        attachment.refresh_from_db()
        self.assertEqual(attachment.status, ChatAttachment.STATUS_READY)
        self.assertEqual(attachment.page_count, 2)


class ProcessAttachmentDuplicateTests(ProcessorTestMixin, TestCase):
    def test_only_pending_attachments_are_claimed(self):
        for status in (
            ChatAttachment.STATUS_PROCESSING,
            ChatAttachment.STATUS_READY,
            ChatAttachment.STATUS_FAILED,
            ChatAttachment.STATUS_DELETED,
        ):
            with self.subTest(status=status):
                attachment = self.make_attachment(status=status, attempts=1)

                process_attachment(attachment.attachment_id)

                attachment.refresh_from_db()
                self.assertEqual(attachment.status, status)
                self.assertEqual(attachment.attempts, 1)
        self.upload_mock.assert_not_called()

    def test_unknown_attachment_is_ignored(self):
        process_attachment(uuid4())
        self.upload_mock.assert_not_called()

    def test_pending_without_attempts_left_is_not_claimed(self):
        attachment = self.make_attachment(attempts=3)

        process_attachment(attachment.attachment_id)

        attachment.refresh_from_db()
        self.assertEqual(attachment.status, ChatAttachment.STATUS_PENDING)
        self.assertEqual(attachment.attempts, 3)
        self.upload_mock.assert_not_called()


class ProcessAttachmentPermanentFailureTests(ProcessorTestMixin, TestCase):
    def assert_failed(self, attachment, reason):
        attachment.refresh_from_db()
        self.assertEqual(attachment.status, ChatAttachment.STATUS_FAILED)
        self.assertEqual(attachment.processing_step, reason)
        self.assertEqual(attachment.attempts, 1)
        self.assertIsNone(attachment.provider_file_id)
        self.assertFalse(self.local_file(attachment).exists())

    def run_rejected(self, attachment):
        with self.assertLogs("ChatBot.services.attachment_processor", level="WARNING"):
            process_attachment(attachment.attachment_id)

    def test_pdf_that_needs_a_password_fails_as_encrypted(self):
        data = make_pdf_bytes(pages=2, user_password="open-me", owner_password="owner")
        attachment = self.make_attachment(data)
        self.run_rejected(attachment)
        self.assert_failed(attachment, "encrypted")
        self.upload_mock.assert_not_called()

    def test_corrupted_pdf_fails(self):
        attachment = self.make_attachment(b"%PDF-1.4\n" + b"\x00garbage" * 50)
        self.run_rejected(attachment)
        self.assert_failed(attachment, "corrupted")
        self.upload_mock.assert_not_called()

    def test_check_timeout_fails(self):
        self.inspect_mock.side_effect = PdfRejected("check_timeout")
        attachment = self.make_attachment()
        self.run_rejected(attachment)
        self.assert_failed(attachment, "check_timeout")

    def test_missing_local_file_fails(self):
        attachment = self.make_attachment(write_file=False)
        self.run_rejected(attachment)
        self.assert_failed(attachment, "file_missing")
        self.upload_mock.assert_not_called()

    def test_session_page_limit(self):
        self.make_attachment(status=ChatAttachment.STATUS_READY, attempts=1, page_count=25)
        attachment = self.make_attachment(make_pdf_bytes(pages=6))

        self.run_rejected(attachment)

        self.assert_failed(attachment, "page_limit")
        self.upload_mock.assert_not_called()

    def test_provider_rejection_fails_without_retry(self):
        for error in (
            api_status_error(anthropic.BadRequestError, 400),
            api_status_error(anthropic.UnprocessableEntityError, 422),
        ):
            with self.subTest(status=error.status_code):
                self.upload_mock.side_effect = error
                attachment = self.make_attachment()
                self.run_rejected(attachment)
                self.assert_failed(attachment, "provider_rejected")

    def test_failure_reason_is_a_short_code_only(self):
        self.upload_mock.side_effect = api_status_error(anthropic.BadRequestError, 400)
        attachment = self.make_attachment()
        self.run_rejected(attachment)
        attachment.refresh_from_db()
        self.assertNotIn("provider error", attachment.processing_step)


class SessionPageLimitTests(ProcessorTestMixin, TestCase):
    def test_exactly_at_limit_is_accepted(self):
        self.make_attachment(status=ChatAttachment.STATUS_READY, attempts=1, page_count=24)
        attachment = self.make_attachment(make_pdf_bytes(pages=6))

        process_attachment(attachment.attachment_id)

        attachment.refresh_from_db()
        self.assertEqual(attachment.status, ChatAttachment.STATUS_READY)

    def test_failed_and_pending_attachments_do_not_count(self):
        self.make_attachment(status=ChatAttachment.STATUS_FAILED, attempts=1, page_count=30)
        self.make_attachment(status=ChatAttachment.STATUS_PENDING, attempts=1, page_count=30)
        attachment = self.make_attachment(make_pdf_bytes(pages=6))

        process_attachment(attachment.attachment_id)

        attachment.refresh_from_db()
        self.assertEqual(attachment.status, ChatAttachment.STATUS_READY)


class ProcessAttachmentRetryTests(ProcessorTestMixin, TestCase):
    temporary_errors = (
        api_status_error(anthropic.InternalServerError, 500),
        api_status_error(anthropic.RateLimitError, 429),
        api_connection_error(),
        api_connection_error(anthropic.APITimeoutError),
    )

    def test_temporary_error_returns_to_pending(self):
        for error in self.temporary_errors:
            with self.subTest(error=type(error).__name__):
                self.upload_mock.side_effect = error
                attachment = self.make_attachment()

                with self.assertLogs("ChatBot.services.attachment_processor", level="ERROR"):
                    process_attachment(attachment.attachment_id)

                attachment.refresh_from_db()
                self.assertEqual(attachment.status, ChatAttachment.STATUS_PENDING)
                self.assertEqual(attachment.processing_step, "retry_wait")
                self.assertEqual(attachment.attempts, 1)
                self.assertTrue(self.local_file(attachment).exists())

    def test_last_attempt_fails_and_deletes_original(self):
        self.upload_mock.side_effect = api_status_error(anthropic.InternalServerError, 500)
        attachment = self.make_attachment(attempts=2)

        with self.assertLogs("ChatBot.services.attachment_processor", level="ERROR"):
            process_attachment(attachment.attachment_id)

        attachment.refresh_from_db()
        self.assertEqual(attachment.status, ChatAttachment.STATUS_FAILED)
        self.assertEqual(attachment.processing_step, "max_attempts")
        self.assertEqual(attachment.attempts, 3)
        self.assertFalse(self.local_file(attachment).exists())

    def test_three_temporary_errors_in_a_row(self):
        self.upload_mock.side_effect = api_connection_error()
        attachment = self.make_attachment()

        for _ in range(3):
            with self.assertLogs("ChatBot.services.attachment_processor", level="ERROR"):
                process_attachment(attachment.attachment_id)

        attachment.refresh_from_db()
        self.assertEqual(attachment.status, ChatAttachment.STATUS_FAILED)
        self.assertEqual(attachment.processing_step, "max_attempts")
        self.assertEqual(self.upload_mock.call_count, 3)


class ProcessAttachmentOwnershipTests(ProcessorTestMixin, TestCase):
    def test_stale_run_does_not_overwrite_and_removes_its_upload(self):
        attachment = self.make_attachment()

        # While uploading, the reconciler resets the row and a new run claims it.
        def take_over(*args):
            ChatAttachment.objects.filter(pk=attachment.pk).update(attempts=2)
            return "file_stale"

        self.upload_mock.side_effect = take_over

        with self.assertLogs("ChatBot.services.attachment_processor", level="WARNING"):
            process_attachment(attachment.attachment_id)

        attachment.refresh_from_db()
        self.assertEqual(attachment.status, ChatAttachment.STATUS_PROCESSING)
        self.assertIsNone(attachment.provider_file_id)
        self.delete_mock.assert_called_once_with("file_stale")


# ---------------------------------------------------------------------------
# Worker command (RabbitMQ and processor mocked)
# ---------------------------------------------------------------------------


WORKER = "ChatBot.management.commands.process_chat_attachments"

WORKER_SETTINGS = dict(
    ANTHROPIC_API_KEY="test-key",
    RABBITMQ_URL="amqp://guest:guest@127.0.0.1:5672/%2F",
    CHAT_ATTACHMENT_QUEUE="test_queue",
    CHAT_ATTACHMENT_UPLOAD_TIMEOUT_SECONDS=300,
    CHAT_ATTACHMENT_PDF_CHECK_TIMEOUT_SECONDS=30,
    CHAT_ATTACHMENT_PROCESSING_STALE_SECONDS=900,
)


class ParseMessageTests(SimpleTestCase):
    def test_valid_message(self):
        attachment_id = uuid4()
        body = json.dumps({"attachment_id": str(attachment_id)}).encode()
        self.assertEqual(parse_message(body), attachment_id)

    def test_malformed_messages(self):
        for body in (
            b"not json",
            b"\xff\xfe",
            b"[]",
            b"{}",
            b'{"attachment_id": "nope"}',
            b'{"attachment_id": 5}',
            b'{"attachment_id": null}',
        ):
            with self.subTest(body=body):
                self.assertIsNone(parse_message(body))


@override_settings(**WORKER_SETTINGS)
class WorkerMessageTests(SimpleTestCase):
    def setUp(self):
        processor = patch(f"{WORKER}.process_attachment")
        self.process_mock = processor.start()
        self.addCleanup(processor.stop)
        connections = patch(f"{WORKER}.close_old_connections")
        connections.start()
        self.addCleanup(connections.stop)

        self.command = WorkerCommand()
        self.channel = MagicMock()
        self.method = MagicMock(delivery_tag=7)

    def deliver(self, body):
        self.command.on_message(self.channel, self.method, None, body)

    def test_valid_message_is_processed_then_acked(self):
        attachment_id = uuid4()
        self.deliver(json.dumps({"attachment_id": str(attachment_id)}).encode())

        self.process_mock.assert_called_once()
        called_id, job = self.process_mock.call_args.args
        self.assertEqual(called_id, attachment_id)
        self.assertEqual(job.attachment_id, str(attachment_id))
        self.channel.basic_ack.assert_called_once_with(delivery_tag=7)
        self.channel.basic_reject.assert_not_called()

    def test_malformed_message_is_rejected_without_requeue(self):
        with self.assertLogs(WORKER, level="WARNING"):
            self.deliver(b"not json")

        self.channel.basic_reject.assert_called_once_with(delivery_tag=7, requeue=False)
        self.channel.basic_ack.assert_not_called()
        self.process_mock.assert_not_called()

    def test_unexpected_error_is_logged_and_message_acked(self):
        self.process_mock.side_effect = RuntimeError("database down")

        with self.assertLogs(WORKER, level="ERROR"):
            self.deliver(json.dumps({"attachment_id": str(uuid4())}).encode())

        self.channel.basic_ack.assert_called_once_with(delivery_tag=7)


@override_settings(**WORKER_SETTINGS)
class WorkerConnectionTests(SimpleTestCase):
    @patch(f"{WORKER}.pika.BlockingConnection")
    def test_consumer_setup(self, connection_class):
        connection = connection_class.return_value
        connection.is_open = True
        channel = connection.channel.return_value
        command = WorkerCommand()

        command.consume()

        parameters = connection_class.call_args.args[0]
        self.assertEqual(parameters.heartbeat, 600)
        channel.queue_declare.assert_called_once_with(queue="test_queue", durable=True)
        channel.basic_qos.assert_called_once_with(prefetch_count=1)
        kwargs = channel.basic_consume.call_args.kwargs
        self.assertEqual(kwargs["queue"], "test_queue")
        self.assertFalse(kwargs["auto_ack"])
        self.assertEqual(kwargs["on_message_callback"], command.on_message)
        channel.start_consuming.assert_called_once()
        connection.close.assert_called_once()

    @patch(f"{WORKER}.time.sleep")
    @patch(f"{WORKER}.Command.consume")
    def test_reconnects_after_connection_loss(self, consume, sleep):
        consume.side_effect = [AMQPConnectionError(), KeyboardInterrupt()]

        with self.assertLogs(WORKER, level="ERROR"):
            call_command("process_chat_attachments")

        self.assertEqual(consume.call_count, 2)
        sleep.assert_called_once_with(5)

    @patch(f"{WORKER}.Command.consume")
    def test_refuses_to_start_with_bad_configuration(self, consume):
        cases = (
            {"ANTHROPIC_API_KEY": None},
            {"CHAT_ATTACHMENT_UPLOAD_TIMEOUT_SECONDS": 600},
            {"CHAT_ATTACHMENT_PROCESSING_STALE_SECONDS": 300},
        )
        for overrides in cases:
            with self.subTest(**overrides), override_settings(**overrides):
                with self.assertRaises(CommandError):
                    call_command("process_chat_attachments")
        consume.assert_not_called()


# ---------------------------------------------------------------------------
# Reconciler command (database; RabbitMQ and Claude mocked)
# ---------------------------------------------------------------------------


RECONCILER = "ChatBot.management.commands.reconcile_chat_attachments"


def provider_file(file_id, filename, age_seconds):
    return SimpleNamespace(
        id=file_id,
        filename=filename,
        created_at=timezone.now() - timedelta(seconds=age_seconds),
    )


class ReconcilerTestMixin(ProcessorTestMixin):
    def setUp(self):
        super().setUp()
        overrides = override_settings(
            ANTHROPIC_API_KEY="test-key",
            CHAT_ATTACHMENT_RETRY_AFTER_SECONDS=300,
            CHAT_ATTACHMENT_PROCESSING_STALE_SECONDS=900,
            CHAT_ATTACHMENT_ORPHAN_GRACE_SECONDS=3600,
        )
        overrides.enable()
        self.addCleanup(overrides.disable)

        self.republish_mock = self.start_reconciler_patch("publish_attachment")
        self.list_mock = self.start_reconciler_patch("list_files", return_value=[])
        self.provider_delete_mock = self.start_reconciler_patch("delete_file")

    def start_reconciler_patch(self, name, **kwargs):
        patcher = patch(f"{RECONCILER}.{name}", **kwargs)
        mock = patcher.start()
        self.addCleanup(patcher.stop)
        return mock

    def age(self, attachment, seconds):
        old = timezone.now() - timedelta(seconds=seconds)
        ChatAttachment.objects.filter(pk=attachment.pk).update(updated_at=old)
        attachment.refresh_from_db()
        return attachment

    def reconcile(self, *args):
        output = io.StringIO()
        call_command("reconcile_chat_attachments", *args, stdout=output)
        return output.getvalue()


class ReconcilePendingTests(ReconcilerTestMixin, TestCase):
    def test_stale_pending_is_republished_and_touched(self):
        attachment = self.age(self.make_attachment(), 600)
        old_updated_at = attachment.updated_at

        self.reconcile()

        self.republish_mock.assert_called_once_with(attachment.attachment_id)
        attachment.refresh_from_db()
        self.assertEqual(attachment.status, ChatAttachment.STATUS_PENDING)
        self.assertGreater(attachment.updated_at, old_updated_at)

    def test_recent_pending_is_left_alone(self):
        self.age(self.make_attachment(), 60)
        self.reconcile()
        self.republish_mock.assert_not_called()

    def test_failed_republish_is_retried_next_run(self):
        self.republish_mock.side_effect = AMQPConnectionError()
        attachment = self.age(self.make_attachment(), 600)
        old_updated_at = attachment.updated_at

        with self.assertLogs(RECONCILER, level="ERROR"):
            self.reconcile()

        attachment.refresh_from_db()
        self.assertEqual(attachment.updated_at, old_updated_at)

    def test_pending_without_attempts_left_fails(self):
        attachment = self.age(self.make_attachment(attempts=3), 600)

        self.reconcile()

        attachment.refresh_from_db()
        self.assertEqual(attachment.status, ChatAttachment.STATUS_FAILED)
        self.assertEqual(attachment.processing_step, "max_attempts")
        self.assertFalse(self.local_file(attachment).exists())
        self.republish_mock.assert_not_called()

    def test_ready_and_failed_rows_are_never_touched(self):
        ready = self.age(self.make_attachment(status=ChatAttachment.STATUS_READY, attempts=1), 99999)
        failed = self.age(self.make_attachment(status=ChatAttachment.STATUS_FAILED, attempts=1), 99999)

        self.reconcile()

        for attachment in (ready, failed):
            before = attachment.updated_at
            attachment.refresh_from_db()
            self.assertEqual(attachment.updated_at, before)
        self.republish_mock.assert_not_called()


class ReconcileProcessingTests(ReconcilerTestMixin, TestCase):
    def test_stuck_processing_returns_to_pending_and_is_republished(self):
        attachment = self.age(
            self.make_attachment(status=ChatAttachment.STATUS_PROCESSING, attempts=1), 1000
        )

        self.reconcile()

        attachment.refresh_from_db()
        self.assertEqual(attachment.status, ChatAttachment.STATUS_PENDING)
        self.assertEqual(attachment.processing_step, "retry_wait")
        self.assertEqual(attachment.attempts, 1)
        self.republish_mock.assert_called_once_with(attachment.attachment_id)

    def test_recent_processing_is_left_alone(self):
        attachment = self.age(
            self.make_attachment(status=ChatAttachment.STATUS_PROCESSING, attempts=1), 600
        )

        self.reconcile()

        attachment.refresh_from_db()
        self.assertEqual(attachment.status, ChatAttachment.STATUS_PROCESSING)
        self.republish_mock.assert_not_called()

    def test_stuck_processing_on_last_attempt_fails(self):
        attachment = self.age(
            self.make_attachment(status=ChatAttachment.STATUS_PROCESSING, attempts=3), 1000
        )

        self.reconcile()

        attachment.refresh_from_db()
        self.assertEqual(attachment.status, ChatAttachment.STATUS_FAILED)
        self.assertEqual(attachment.processing_step, "max_attempts")
        self.assertFalse(self.local_file(attachment).exists())
        self.republish_mock.assert_not_called()

    def test_row_changed_after_reading_is_not_overwritten(self):
        attachment = self.age(
            self.make_attachment(status=ChatAttachment.STATUS_PROCESSING, attempts=1), 1000
        )
        # A live worker writes progress after the reconciler read the row.
        ChatAttachment.objects.filter(pk=attachment.pk).update(updated_at=timezone.now())

        changed = update_if_unchanged(attachment, status=ChatAttachment.STATUS_PENDING)

        self.assertFalse(changed)
        attachment.refresh_from_db()
        self.assertEqual(attachment.status, ChatAttachment.STATUS_PROCESSING)


class ReconcileOrphanFilesTests(ReconcilerTestMixin, TestCase):
    def test_orphan_detection(self):
        ready = self.make_attachment(status=ChatAttachment.STATUS_READY, attempts=1)
        ChatAttachment.objects.filter(pk=ready.pk).update(provider_file_id="file_kept")
        failed = self.make_attachment(status=ChatAttachment.STATUS_FAILED, attempts=3)
        processing = self.make_attachment(status=ChatAttachment.STATUS_PROCESSING, attempts=1)
        old, young = 7200, 600

        self.list_mock.return_value = [
            provider_file("file_kept", provider_filename(ready.attachment_id, "pdf"), old),
            provider_file("file_duplicate", provider_filename(ready.attachment_id, "pdf"), old),
            provider_file("file_failed", provider_filename(failed.attachment_id, "pdf"), old),
            provider_file("file_no_row", provider_filename(uuid4(), "pdf"), old),
            provider_file("file_earlier_try", provider_filename(processing.attachment_id, "pdf"), old),
            provider_file("file_young", provider_filename(uuid4(), "pdf"), young),
            provider_file("file_foreign", "report.pdf", old),
        ]

        self.reconcile()

        deleted = {call.args[0] for call in self.provider_delete_mock.call_args_list}
        self.assertEqual(
            deleted, {"file_duplicate", "file_failed", "file_no_row", "file_earlier_try"}
        )

    def test_delete_error_does_not_stop_the_run(self):
        self.list_mock.return_value = [
            provider_file("file_a", provider_filename(uuid4(), "pdf"), 7200),
            provider_file("file_b", provider_filename(uuid4(), "pdf"), 7200),
        ]
        self.provider_delete_mock.side_effect = [RuntimeError("boom"), None]

        with self.assertLogs(RECONCILER, level="ERROR"):
            self.reconcile()

        self.assertEqual(self.provider_delete_mock.call_count, 2)


class ReconcileDryRunTests(ReconcilerTestMixin, TestCase):
    def test_dry_run_changes_nothing(self):
        pending = self.age(self.make_attachment(), 600)
        stuck = self.age(
            self.make_attachment(status=ChatAttachment.STATUS_PROCESSING, attempts=3), 1000
        )
        self.list_mock.return_value = [
            provider_file("file_orphan", provider_filename(uuid4(), "pdf"), 7200),
        ]

        output = self.reconcile("--dry-run")

        self.republish_mock.assert_not_called()
        self.provider_delete_mock.assert_not_called()
        for attachment in (pending, stuck):
            status, updated_at = attachment.status, attachment.updated_at
            attachment.refresh_from_db()
            self.assertEqual((attachment.status, attachment.updated_at), (status, updated_at))
        self.assertTrue(self.local_file(stuck).exists())
        self.assertIn("[dry-run] Republish pending attachment", output)
        self.assertIn("[dry-run] Fail attachment", output)
        self.assertIn("[dry-run] Delete orphaned provider file file_orphan", output)

    @override_settings(ANTHROPIC_API_KEY=None)
    def test_refuses_to_run_without_key(self):
        with self.assertRaises(CommandError):
            self.reconcile()
