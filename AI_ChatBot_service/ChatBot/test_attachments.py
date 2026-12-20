import tempfile
from pathlib import Path
from unittest.mock import MagicMock, patch
from uuid import uuid4

from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import DatabaseError
from django.test import SimpleTestCase, TestCase, override_settings

from ChatBot.models import ChatAttachment, ChatSession
from ChatBot.selectors.attachment_selector import count_attachments_toward_limit
from ChatBot.services.attachment_service import AttachmentError, ChatAttachmentService
from ChatBot.services.attachment_store import LocalAttachmentStore
from ChatBot.utils.file_signature import detect_file_type

GATEWAY_SECRET = "test-gateway-secret"

PDF_BYTES = b"%PDF-1.4\n%test\n" + b"0" * 100
PNG_BYTES = b"\x89PNG\r\n\x1a\n" + b"\x00" * 100
JPEG_BYTES = b"\xff\xd8\xff\xe0" + b"\x00" * 100
EXE_BYTES = b"MZ\x90\x00" + b"\x00" * 100

PUBLIC_FIELDS = {
    "attachment_id",
    "session_id",
    "original_name",
    "detected_type",
    "size_bytes",
    "status",
    "processing_step",
    "attempts",
    "created_at",
    "updated_at",
}


def files_under(root: Path):
    return sorted(p for p in Path(root).rglob("*") if p.is_file())


# ---------------------------------------------------------------------------
# Unit tests (no database)
# ---------------------------------------------------------------------------


class FileSignatureTests(SimpleTestCase):
    def test_detects_supported_types(self):
        self.assertEqual(detect_file_type(PDF_BYTES[:8]), "application/pdf")
        self.assertEqual(detect_file_type(PNG_BYTES[:8]), "image/png")
        self.assertEqual(detect_file_type(JPEG_BYTES[:8]), "image/jpeg")

    def test_rejects_unsupported_or_malformed_headers(self):
        rejected = [
            b"GIF89a\x00\x00",           # GIF
            b"PK\x03\x04\x14\x00\x06\x00",  # ZIP / DOCX
            b"hello wo",                 # plain text
            b"",                         # empty
            b"\x89PNG\r\n",              # truncated PNG signature
            b" %PDF-1.4",                # PDF signature not at offset 0
            EXE_BYTES[:8],               # executable
        ]
        for header in rejected:
            with self.subTest(header=header):
                self.assertIsNone(detect_file_type(header))


class LocalAttachmentStoreTests(SimpleTestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.store = LocalAttachmentStore(self.root)
        self.student_id = uuid4()
        self.session_id = uuid4()
        self.attachment_id = uuid4()

    def _save(self, uploaded_file, extension="pdf"):
        return self.store.save(
            student_id=self.student_id,
            session_id=self.session_id,
            attachment_id=self.attachment_id,
            extension=extension,
            uploaded_file=uploaded_file,
        )

    def test_save_uses_student_session_attachment_layout(self):
        storage_path = self._save(
            SimpleUploadedFile("evil/../../lecture.pdf", PDF_BYTES)
        )

        self.assertEqual(
            storage_path,
            f"{self.student_id}/{self.session_id}/{self.attachment_id}.pdf",
        )
        self.assertNotIn("lecture", storage_path)
        self.assertNotIn("evil", storage_path)

        stored = files_under(self.root)
        self.assertEqual(stored, [self.root / storage_path])
        self.assertEqual(stored[0].read_bytes(), PDF_BYTES)

    def test_failed_write_removes_the_file(self):
        def failing_chunks():
            yield b"%PDF-1.4"
            raise OSError("disk failure")

        uploaded_file = MagicMock()
        uploaded_file.chunks.side_effect = failing_chunks

        with self.assertRaises(OSError):
            self._save(uploaded_file)

        self.assertEqual(files_under(self.root), [])

    def test_delete_removes_file_and_ignores_missing_file(self):
        storage_path = self._save(SimpleUploadedFile("a.pdf", PDF_BYTES))

        self.store.delete(storage_path)
        self.assertEqual(files_under(self.root), [])

        self.store.delete(storage_path)  # already gone: no error


class TooLargeMessageTests(SimpleTestCase):
    @override_settings(CHAT_ATTACHMENT_MAX_SIZE_BYTES=15728640)
    def test_message_reports_default_limit_in_mb(self):
        uploaded_file = SimpleUploadedFile("big.pdf", b"")
        uploaded_file.size = 15728640 + 1

        with self.assertRaises(AttachmentError) as ctx:
            ChatAttachmentService.upload(session=MagicMock(), uploaded_file=uploaded_file)

        self.assertEqual(ctx.exception.status_code, 413)
        self.assertEqual(
            ctx.exception.message, "File exceeds the maximum size of 15 MB"
        )


# ---------------------------------------------------------------------------
# Database-backed tests (MySQL test database)
# ---------------------------------------------------------------------------


class AttachmentTestMixin:
    max_size = 1024
    max_per_session = 3

    def setUp(self):
        super().setUp()
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.storage_root = Path(tmp.name)

        overrides = override_settings(
            GATEWAY_SECRET=GATEWAY_SECRET,
            CHAT_ATTACHMENTS_STORAGE_ROOT=self.storage_root,
            CHAT_ATTACHMENT_MAX_SIZE_BYTES=self.max_size,
            CHAT_ATTACHMENT_MAX_PER_SESSION=self.max_per_session,
        )
        overrides.enable()
        self.addCleanup(overrides.disable)

        # Uploads publish to RabbitMQ; keep these tests independent of the broker.
        publisher = patch("ChatBot.services.attachment_service.publish_attachment")
        self.publish_mock = publisher.start()
        self.addCleanup(publisher.stop)

        self.student_id = uuid4()
        self.other_student_id = uuid4()
        self.session = ChatSession.objects.create(
            student_id=self.student_id, title="Session"
        )

    def make_attachment_record(self, session, status):
        return ChatAttachment.objects.create(
            session=session,
            student_id=session.student_id,
            original_name="old.pdf",
            detected_type="application/pdf",
            size_bytes=10,
            storage_path=f"{uuid4()}.pdf",
            status=status,
        )


class AttachmentUploadAPITests(AttachmentTestMixin, TestCase):
    def headers(self, student_id=None):
        return {
            "HTTP_X_GATEWAY_SECRET": GATEWAY_SECRET,
            "HTTP_X_STUDENT_ID": str(student_id or self.student_id),
        }

    def upload_url(self, session_id=None):
        return (
            f"/api/chat/sessions/{session_id or self.session.session_id}"
            "/attachments/upload/"
        )

    def upload(self, data, student_id=None, session_id=None):
        return self.client.post(
            self.upload_url(session_id),
            data,
            **self.headers(student_id),
        )

    def assert_nothing_stored(self):
        self.assertEqual(ChatAttachment.objects.count(), 0)
        self.assertEqual(files_under(self.storage_root), [])

    # --- success -------------------------------------------------------

    def test_upload_supported_types_returns_202_and_persists(self):
        cases = [
            ("lecture.pdf", PDF_BYTES, "application/pdf", "pdf"),
            ("diagram.png", PNG_BYTES, "image/png", "png"),
            ("photo.jpg", JPEG_BYTES, "image/jpeg", "jpg"),
        ]
        for name, content, mime_type, extension in cases:
            with self.subTest(name=name):
                response = self.upload(
                    {"file": SimpleUploadedFile(name, content, "text/plain")}
                )

                self.assertEqual(response.status_code, 202)
                body = response.json()
                self.assertEqual(set(body), PUBLIC_FIELDS)
                self.assertEqual(body["session_id"], str(self.session.session_id))
                self.assertEqual(body["original_name"], name)
                self.assertEqual(body["detected_type"], mime_type)
                self.assertEqual(body["size_bytes"], len(content))
                self.assertEqual(body["status"], "pending")
                self.assertIsNone(body["processing_step"])
                self.assertEqual(body["attempts"], 0)

                attachment = ChatAttachment.objects.get(
                    attachment_id=body["attachment_id"]
                )
                self.assertEqual(attachment.student_id, self.student_id)
                self.assertIsNone(attachment.provider_file_id)
                expected_path = (
                    f"{self.student_id}/{self.session.session_id}/"
                    f"{attachment.attachment_id}.{extension}"
                )
                self.assertEqual(attachment.storage_path, expected_path)
                self.assertEqual(
                    (self.storage_root / expected_path).read_bytes(), content
                )

    def test_type_comes_from_content_not_name_or_declared_type(self):
        response = self.upload(
            {"file": SimpleUploadedFile("notes.pdf", PNG_BYTES, "application/pdf")}
        )

        self.assertEqual(response.status_code, 202)
        self.assertEqual(response.json()["detected_type"], "image/png")
        self.assertEqual(response.json()["original_name"], "notes.pdf")
        attachment = ChatAttachment.objects.get()
        self.assertTrue(attachment.storage_path.endswith(".png"))

    def test_file_exactly_at_size_limit_is_accepted(self):
        content = PDF_BYTES[:8] + b"0" * (self.max_size - 8)

        response = self.upload({"file": SimpleUploadedFile("a.pdf", content)})

        self.assertEqual(response.status_code, 202)
        self.assertEqual(response.json()["size_bytes"], self.max_size)

    # --- identity and ownership ------------------------------------------

    def test_missing_gateway_secret_is_forbidden(self):
        response = self.client.post(
            self.upload_url(),
            {"file": SimpleUploadedFile("a.pdf", PDF_BYTES)},
            HTTP_X_STUDENT_ID=str(self.student_id),
        )

        self.assertEqual(response.status_code, 403)
        self.assertEqual(
            response.json(), {"error": "Direct access forbidden, use API Gateway"}
        )
        self.assert_nothing_stored()

    def test_missing_student_header_returns_400(self):
        response = self.client.post(
            self.upload_url(),
            {"file": SimpleUploadedFile("a.pdf", PDF_BYTES)},
            HTTP_X_GATEWAY_SECRET=GATEWAY_SECRET,
        )

        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json(), {"error": "Student ID not found in headers"})
        self.assert_nothing_stored()

    def test_invalid_student_header_returns_400(self):
        response = self.upload(
            {"file": SimpleUploadedFile("a.pdf", PDF_BYTES)},
            student_id="not-a-uuid",
        )

        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json(), {"error": "Invalid student ID"})
        self.assert_nothing_stored()

    def test_other_students_session_returns_404(self):
        response = self.upload(
            {"file": SimpleUploadedFile("a.pdf", PDF_BYTES)},
            student_id=self.other_student_id,
        )

        self.assertEqual(response.status_code, 404)
        self.assertEqual(response.json(), {"detail": "Not found."})
        self.assert_nothing_stored()

    def test_unknown_session_returns_404(self):
        response = self.upload(
            {"file": SimpleUploadedFile("a.pdf", PDF_BYTES)},
            session_id=uuid4(),
        )

        self.assertEqual(response.status_code, 404)
        self.assertEqual(response.json(), {"detail": "Not found."})
        self.assert_nothing_stored()

    # --- request shape ---------------------------------------------------

    def test_requests_without_exactly_one_file_field_return_400(self):
        cases = {
            "no file": {"note": "hello"},
            "two files": {
                "file": [
                    SimpleUploadedFile("a.pdf", PDF_BYTES),
                    SimpleUploadedFile("b.pdf", PDF_BYTES),
                ]
            },
            "wrong field": {"document": SimpleUploadedFile("a.pdf", PDF_BYTES)},
            "extra file field": {
                "file": SimpleUploadedFile("a.pdf", PDF_BYTES),
                "other": SimpleUploadedFile("b.pdf", PDF_BYTES),
            },
        }
        for label, data in cases.items():
            with self.subTest(label):
                response = self.upload(data)

                self.assertEqual(response.status_code, 400)
                self.assertEqual(
                    response.json(),
                    {"error": "Exactly one file must be uploaded in the 'file' field"},
                )
                self.assert_nothing_stored()

    def test_json_request_returns_415(self):
        response = self.client.post(
            self.upload_url(),
            {"file": "abc"},
            content_type="application/json",
            **self.headers(),
        )

        self.assertEqual(response.status_code, 415)
        self.assertIn("detail", response.json())
        self.assert_nothing_stored()

    # --- size and type ---------------------------------------------------

    def test_file_over_size_limit_returns_413(self):
        content = PDF_BYTES[:8] + b"0" * (self.max_size - 7)

        response = self.upload({"file": SimpleUploadedFile("a.pdf", content)})

        self.assertEqual(response.status_code, 413)
        self.assertTrue(
            response.json()["error"].startswith("File exceeds the maximum size of")
        )
        self.assert_nothing_stored()

    def test_empty_file_returns_400(self):
        response = self.upload({"file": SimpleUploadedFile("a.pdf", b"")})

        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json(), {"error": "Uploaded file is empty"})
        self.assert_nothing_stored()

    def test_unsupported_type_returns_415(self):
        response = self.upload(
            {"file": SimpleUploadedFile("lecture.pdf", EXE_BYTES, "application/pdf")}
        )

        self.assertEqual(response.status_code, 415)
        self.assertEqual(
            response.json(),
            {"error": "Unsupported file type. Allowed types: PDF, PNG, JPEG"},
        )
        self.assert_nothing_stored()

    # --- per-session limit -----------------------------------------------

    def test_fourth_upload_returns_409(self):
        for index in range(self.max_per_session):
            response = self.upload(
                {"file": SimpleUploadedFile(f"{index}.pdf", PDF_BYTES)}
            )
            self.assertEqual(response.status_code, 202)

        response = self.upload({"file": SimpleUploadedFile("4.pdf", PDF_BYTES)})

        self.assertEqual(response.status_code, 409)
        self.assertEqual(
            response.json(),
            {"error": "Attachment limit reached for this session (max 3)"},
        )
        self.assertEqual(ChatAttachment.objects.count(), self.max_per_session)
        self.assertEqual(len(files_under(self.storage_root)), self.max_per_session)

    def test_deleted_attachments_do_not_count_toward_limit(self):
        for _ in range(self.max_per_session):
            self.make_attachment_record(self.session, ChatAttachment.STATUS_DELETED)

        response = self.upload({"file": SimpleUploadedFile("a.pdf", PDF_BYTES)})

        self.assertEqual(response.status_code, 202)

    def test_failed_attachments_do_not_count_toward_limit(self):
        for _ in range(self.max_per_session):
            self.make_attachment_record(self.session, ChatAttachment.STATUS_FAILED)

        response = self.upload({"file": SimpleUploadedFile("a.pdf", PDF_BYTES)})

        self.assertEqual(response.status_code, 202)

    def test_limit_counts_only_pending_processing_and_ready(self):
        for status_value, _ in ChatAttachment.STATUS_CHOICES:
            self.make_attachment_record(self.session, status_value)

        self.assertEqual(count_attachments_toward_limit(self.session), 3)

    def test_other_sessions_do_not_count_toward_limit(self):
        other_session = ChatSession.objects.create(student_id=self.student_id)
        for _ in range(self.max_per_session):
            self.make_attachment_record(other_session, ChatAttachment.STATUS_READY)

        response = self.upload({"file": SimpleUploadedFile("a.pdf", PDF_BYTES)})

        self.assertEqual(response.status_code, 202)

    # --- failure handling ------------------------------------------------

    def test_storage_failure_returns_generic_500_without_record(self):
        with patch.object(
            LocalAttachmentStore,
            "save",
            side_effect=OSError("disk full at /secret/path"),
        ), self.assertLogs("ChatBot.services.attachment_service", level="ERROR"):
            response = self.upload({"file": SimpleUploadedFile("a.pdf", PDF_BYTES)})

        self.assertEqual(response.status_code, 500)
        self.assertEqual(response.json(), {"error": "Failed to store attachment"})
        self.assertNotIn(b"secret", response.content)
        self.assert_nothing_stored()

    def test_record_failure_removes_saved_file(self):
        with patch.object(
            ChatAttachment.objects,
            "create",
            side_effect=DatabaseError("insert failed"),
        ), self.assertLogs("ChatBot.services.attachment_service", level="ERROR"):
            response = self.upload({"file": SimpleUploadedFile("a.pdf", PDF_BYTES)})

        self.assertEqual(response.status_code, 500)
        self.assertEqual(response.json(), {"error": "Failed to store attachment"})
        self.assertNotIn(b"insert failed", response.content)
        self.assert_nothing_stored()


class AttachmentStatusAPITests(AttachmentTestMixin, TestCase):
    def status_url(self, attachment_id, session_id=None):
        return (
            f"/api/chat/sessions/{session_id or self.session.session_id}"
            f"/attachments/{attachment_id}/"
        )

    def get_status(self, attachment_id, student_id=None, session_id=None):
        return self.client.get(
            self.status_url(attachment_id, session_id),
            HTTP_X_GATEWAY_SECRET=GATEWAY_SECRET,
            HTTP_X_STUDENT_ID=str(student_id or self.student_id),
        )

    def setUp(self):
        super().setUp()
        self.attachment = self.make_attachment_record(
            self.session, ChatAttachment.STATUS_PENDING
        )
        self.attachment.provider_file_id = "provider-secret-id"
        self.attachment.save()

    def test_owner_gets_status_without_private_fields(self):
        response = self.get_status(self.attachment.attachment_id)

        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual(set(body), PUBLIC_FIELDS)
        self.assertEqual(body["attachment_id"], str(self.attachment.attachment_id))
        self.assertEqual(body["status"], "pending")
        self.assertNotIn(b"provider-secret-id", response.content)
        self.assertNotIn(self.attachment.storage_path.encode(), response.content)

    def test_failed_attachment_is_visible_to_owner(self):
        self.attachment.status = ChatAttachment.STATUS_FAILED
        self.attachment.save()

        response = self.get_status(self.attachment.attachment_id)

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["status"], "failed")

    def test_not_found_cases_return_identical_404(self):
        other_session = ChatSession.objects.create(student_id=self.student_id)
        deleted = self.make_attachment_record(
            self.session, ChatAttachment.STATUS_DELETED
        )

        cases = {
            "other student": dict(
                attachment_id=self.attachment.attachment_id,
                student_id=self.other_student_id,
            ),
            "wrong session of same student": dict(
                attachment_id=self.attachment.attachment_id,
                session_id=other_session.session_id,
            ),
            "unknown attachment": dict(attachment_id=uuid4()),
            "deleted attachment": dict(attachment_id=deleted.attachment_id),
        }
        for label, kwargs in cases.items():
            with self.subTest(label):
                response = self.get_status(**kwargs)

                self.assertEqual(response.status_code, 404)
                self.assertEqual(response.json(), {"detail": "Not found."})

    def test_missing_gateway_secret_is_forbidden(self):
        response = self.client.get(
            self.status_url(self.attachment.attachment_id),
            HTTP_X_STUDENT_ID=str(self.student_id),
        )

        self.assertEqual(response.status_code, 403)

    def test_invalid_student_header_returns_400(self):
        response = self.get_status(
            self.attachment.attachment_id, student_id="not-a-uuid"
        )

        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json(), {"error": "Invalid student ID"})
