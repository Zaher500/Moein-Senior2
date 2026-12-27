from uuid import uuid4
from unittest.mock import patch

import requests

from django.core.files.uploadedfile import SimpleUploadedFile
from django.http import HttpResponse
from django.test import RequestFactory, SimpleTestCase, override_settings

from gateway.middleware.student_upload_audit import StudentUploadAuditMiddleware


@override_settings(
    SERVICES={"account": "http://account.test"},
    INTERNAL_SERVICE_SECRET="test-internal-secret",
)
class StudentUploadAuditTests(SimpleTestCase):

    def setUp(self):
        self.factory = RequestFactory()
        self.user_id = str(uuid4())
        self.student_id = str(uuid4())

    def make_request(
        self, path, field="file", with_file=True, role="STUDENT"
    ):
        data = {}

        if with_file:
            data[field] = SimpleUploadedFile(
                "lecture.pdf",
                b"test-content",
                content_type="application/pdf",
            )

        request = self.factory.post(path, data)

        request.user_id = self.user_id
        request.student_id = self.student_id
        request.role = role

        return request

    @patch("gateway.middleware.student_upload_audit.requests.post")
    def test_successful_uploads_are_logged(self, mock_post):
        mock_post.return_value.status_code = 201

        routes = [
            (f"/api/courses/{uuid4()}/lectures/upload/", "COURSE", "file"),
            (f"/api/chat/sessions/{uuid4()}/attachments/upload/", "CHATBOT", "file"),
            ("/api/quiz/generate/file/", "QUIZ", "file"),
            ("/stt/upload/", "STT", "audio"),
        ]

        middleware = StudentUploadAuditMiddleware(
            lambda request: HttpResponse(status=202)
        )

        for path, service, field in routes:
            with self.subTest(service=service):
                request = self.make_request(path, field)

                response = middleware(request)
                payload = mock_post.call_args.kwargs["json"]

                self.assertEqual(response.status_code, 202)
                self.assertEqual(payload["service"], service)
                self.assertEqual(payload["status"], "SUCCESS")
                self.assertEqual(payload["status_code"], 202)
                self.assertEqual(payload["student_id"], self.student_id)
                self.assertEqual(payload["files"][0]["name"], "lecture.pdf")

        self.assertEqual(mock_post.call_count, 4)

    @patch("gateway.middleware.student_upload_audit.requests.post")
    def test_failed_upload_is_logged(self, mock_post):
        mock_post.return_value.status_code = 201

        middleware = StudentUploadAuditMiddleware(
            lambda request: HttpResponse(status=400)
        )

        request = self.make_request(
            "/stt/upload/",
            with_file=False,
        )

        response = middleware(request)
        payload = mock_post.call_args.kwargs["json"]

        self.assertEqual(response.status_code, 400)
        self.assertEqual(payload["status"], "FAILED")
        self.assertEqual(payload["files"], [])
        self.assertTrue(payload["reason"])

    @patch("gateway.middleware.student_upload_audit.requests.post")
    def test_unrelated_requests_are_not_logged(self, mock_post):
        middleware = StudentUploadAuditMiddleware(
            lambda request: HttpResponse(status=200)
        )

        middleware(self.make_request("/api/me/"))
        middleware(self.make_request("/stt/upload/", role="ADMIN"))

        mock_post.assert_not_called()

    @patch("gateway.middleware.student_upload_audit.requests.post")
    def test_audit_failure_preserves_original_response(self, mock_post):
        mock_post.side_effect = requests.exceptions.ConnectionError()

        middleware = StudentUploadAuditMiddleware(
            lambda request: HttpResponse(status=202)
        )

        request = self.make_request("/stt/upload/", field="audio")
        response = middleware(request)

        self.assertEqual(response.status_code, 202)