from io import BytesIO
from unittest.mock import Mock
from zipfile import ZipFile

from django.core.files.uploadedfile import SimpleUploadedFile
from django.http import HttpResponse
from django.test import RequestFactory, SimpleTestCase

from gateway.middleware.file_validation import FileValidationMiddleware

from unittest.mock import patch
from uuid import uuid4
from django.test import override_settings
from gateway.middleware.student_upload_audit import StudentUploadAuditMiddleware

def make_office_file(main_part):
    buffer = BytesIO()

    with ZipFile(buffer, "w") as archive:
        archive.writestr("[Content_Types].xml", "<Types/>")
        archive.writestr(main_part, "<xml/>")

    return buffer.getvalue()


class FileValidationTests(SimpleTestCase):

    def setUp(self):
        self.factory = RequestFactory()
        self.get_response = Mock(return_value=HttpResponse(status=202))
        self.middleware = FileValidationMiddleware(self.get_response)

    def test_valid_file_is_forwarded(self):
        file = SimpleUploadedFile(
            "lecture.pdf",
            b"%PDF-1.4\n",
            content_type="application/pdf",
        )

        request = self.factory.post(
            "/api/quiz/generate/file/",
            {"file": file},
        )

        response = self.middleware(request)

        self.assertEqual(response.status_code, 202)
        self.get_response.assert_called_once_with(request)

    def test_invalid_file_is_rejected(self):
        file = SimpleUploadedFile(
            "lecture.pdf",
            b"invalid-content",
            content_type="application/pdf",
        )

        request = self.factory.post(
            "/api/quiz/generate/file/",
            {"file": file},
        )

        response = self.middleware(request)

        self.assertEqual(response.status_code, 415)
        self.assertEqual(
            request.upload_rejection_reason,
            "INVALID_FILE_TYPE",
        )
        self.get_response.assert_not_called()

    def test_valid_pptx_for_quiz_is_forwarded(self):
        request = self.factory.post(
            "/api/quiz/generate/file/",
            {
                "file": SimpleUploadedFile(
                    "lecture.pptx",
                    make_office_file("ppt/presentation.xml"),
                )
            },
        )

        response = self.middleware(request)

        self.assertEqual(response.status_code, 202)
        self.get_response.assert_called_once_with(request)

    def test_fake_pptx_for_quiz_is_rejected(self):
        for name, content in [
            ("renamed text", b"just some text"),
            ("renamed docx", make_office_file("word/document.xml")),
        ]:
            with self.subTest(name):
                request = self.factory.post(
                    "/api/quiz/generate/file/",
                    {"file": SimpleUploadedFile("lecture.pptx", content)},
                )

                response = self.middleware(request)

                self.assertEqual(response.status_code, 415)
                self.assertEqual(
                    request.upload_rejection_reason,
                    "INVALID_FILE_TYPE",
                )
                self.get_response.assert_not_called()

    @override_settings(UPLOAD_MAX_FILE_SIZES={"QUIZ": 8})
    @patch("gateway.middleware.student_upload_audit.send_upload_audit")
    def test_oversized_file_rejection_is_audited(self, mock_audit):
        file = SimpleUploadedFile(
            "lecture.pdf",
            b"%PDF-1.4\n",
            content_type="application/pdf",
        )

        request = self.factory.post(
            "/api/quiz/generate/file/",
            {"file": file},
        )

        request.user_id = str(uuid4())
        request.student_id = str(uuid4())
        request.role = "STUDENT"

        middleware = StudentUploadAuditMiddleware(self.middleware)
        response = middleware(request)

        self.assertEqual(response.status_code, 413)
        self.get_response.assert_not_called()

        mock_audit.assert_called_once()

        payload = mock_audit.call_args.args[0]

        self.assertEqual(payload["status"], "FAILED")
        self.assertEqual(payload["reason"], "FILE_TOO_LARGE")