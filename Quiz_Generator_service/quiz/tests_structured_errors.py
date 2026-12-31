from quiz.gateway_test_helpers import (
    GatewayAPIClient,
    gateway_test_settings,
)

import uuid
from unittest.mock import patch

from django.test import TestCase
from django.core.files.uploadedfile import SimpleUploadedFile
from rest_framework.test import APIClient

from quiz.models import Quiz
from quiz.services.public_error_service import PUBLIC_ERRORS


@gateway_test_settings
class StructuredErrorTests(TestCase):
    client_class = GatewayAPIClient

    def setUp(self):
        self.client = GatewayAPIClient()
        self.student_id = uuid.uuid4()
        self.lecture_id = uuid.uuid4()
        self.course_id = uuid.uuid4()

        self.client.credentials(
            HTTP_X_STUDENT_ID=str(self.student_id)
        )

        self.quiz = Quiz.objects.create(
            student_id=self.student_id,
            lecture_id=self.lecture_id,
            course_id=self.course_id,
            title="Error test quiz",
            source="EXISTING",
            status="FAILED",
            num_questions=5,
            difficulty=3,
        )

        self.secret = "INTERNAL_SECRET_TEST_VALUE"

    def status_data(self):
        response = self.client.get(
            f"/quiz/{self.quiz.quiz_id}/status/"
        )
        self.assertEqual(response.status_code, 200)
        return response.json()["data"]

    def test_all_supported_error_codes(self):
        for code, message in PUBLIC_ERRORS.items():
            with self.subTest(error_code=code):
                Quiz.objects.filter(pk=self.quiz.pk).update(
                    error_code=code,
                    error=self.secret,
                )

                data = self.status_data()

                self.assertEqual(data["error_code"], code)
                self.assertEqual(data["error"], message)
                self.assertNotIn(self.secret, str(data))

    def test_legacy_error_is_sanitized(self):
        Quiz.objects.filter(pk=self.quiz.pk).update(
            error=self.secret,
            error_code=None,
        )

        data = self.status_data()

        self.assertEqual(
            data["error_code"], "generation_failed"
        )
        self.assertNotIn(self.secret, str(data))

        self.quiz.refresh_from_db()
        self.assertEqual(self.quiz.error, self.secret)

    def test_unknown_error_code_is_sanitized(self):
        Quiz.objects.filter(pk=self.quiz.pk).update(
            error=self.secret,
            error_code="unknown_internal_error",
        )

        data = self.status_data()

        self.assertEqual(
            data["error_code"], "generation_failed"
        )
        self.assertNotIn(self.secret, str(data))

    def test_non_failed_statuses_return_null_errors(self):
        for status in ("PENDING", "PROCESSING", "READY"):
            with self.subTest(status=status):
                from django.utils import timezone

                Quiz.objects.filter(pk=self.quiz.pk).update(
                    status=status,
                    updated_at=timezone.now(),
                    error=self.secret,
                    error_code="generation_failed",
                )

                data = self.status_data()

                self.assertIsNone(data["error"])
                self.assertIsNone(data["error_code"])

    def test_detail_error_fields(self):
        Quiz.objects.filter(pk=self.quiz.pk).update(
            error_code="timed_out",
            error=self.secret,
        )

        response = self.client.get(
            f"/quiz/{self.quiz.quiz_id}/"
        )

        self.assertEqual(response.status_code, 200)
        data = response.json()["data"]

        self.assertEqual(data["error_code"], "timed_out")
        self.assertNotIn(self.secret, str(data))

    def test_mine_error_fields(self):
        Quiz.objects.filter(pk=self.quiz.pk).update(
            error_code="timed_out",
            error=self.secret,
        )

        response = self.client.get("/quiz/mine/")

        self.assertEqual(response.status_code, 200)
        data = response.json()["data"]["quizzes"][0]

        self.assertEqual(data["error_code"], "timed_out")
        self.assertNotIn(self.secret, str(data))

    def test_by_lecture_error_fields(self):
        Quiz.objects.filter(pk=self.quiz.pk).update(
            error_code="timed_out",
            error=self.secret,
        )

        response = self.client.get(
            f"/quiz/lecture/{self.lecture_id}/"
        )

        self.assertEqual(response.status_code, 200)
        self.assertNotIn(self.secret, str(response.json()))
        self.assertIn("timed_out", str(response.json()))

    def test_unsupported_upload(self):
        file = SimpleUploadedFile(
            "lecture.txt", b"test content"
        )

        response = self.client.post(
            "/quiz/generate/file/",
            {"file": file},
            format="multipart",
        )

        self.assertEqual(response.status_code, 400)
        self.assertEqual(
            response.json()["data"]["error_code"],
            "unsupported_file",
        )

    @patch("quiz.views.publish_quiz_job")
    @patch("quiz.views.extract_text_from_file")
    def test_empty_extracted_text(self, extract, publish):
        extract.return_value = "   "

        response = self.client.post(
            "/quiz/generate/file/",
            {
                "file": SimpleUploadedFile(
                    "lecture.pdf", b"test content"
                )
            },
            format="multipart",
        )

        self.assertEqual(response.status_code, 400)
        self.assertEqual(
            response.json()["data"]["error_code"],
            "no_text_found",
        )
        publish.assert_not_called()
        self.assertEqual(Quiz.objects.count(), 1)

    @patch("quiz.views.extract_text_from_file")
    def test_extraction_exception_is_sanitized(self, extract):
        extract.side_effect = RuntimeError(self.secret)

        response = self.client.post(
            "/quiz/generate/file/",
            {
                "file": SimpleUploadedFile(
                    "lecture.pdf", b"test content"
                )
            },
            format="multipart",
        )

        self.assertEqual(response.status_code, 500)
        self.assertEqual(
            response.json()["data"]["error_code"],
            "extraction_failed",
        )
        self.assertNotIn(self.secret, str(response.json()))

    @patch("quiz.views.fetch_lecture_file")
    def test_course_exception_is_sanitized(self, fetch):
        fetch.side_effect = RuntimeError(self.secret)

        for source in ("existing", "scope"):
            with self.subTest(source=source):
                response = self.client.post(
                    f"/quiz/generate/{source}/",
                    {
                        "lecture_id": str(self.lecture_id),
                        "course_id": str(self.course_id),
                        "scope": "Database",
                    },
                    format="json",
                )

                self.assertEqual(response.status_code, 500)
                self.assertEqual(
                    response.json()["data"]["error_code"],
                    "course_unavailable",
                )
                self.assertNotIn(
                    self.secret, str(response.json())
                )

    @patch("quiz.views.publish_quiz_job")
    @patch("quiz.views.extract_text_from_file")
    def test_queue_failure_is_persisted(self, extract, publish):
        extract.return_value = "Database lecture content"
        publish.side_effect = RuntimeError(self.secret)

        response = self.client.post(
            "/quiz/generate/file/",
            {
                "file": SimpleUploadedFile(
                    "lecture.pdf", b"test content"
                )
            },
            format="multipart",
        )

        self.assertEqual(response.status_code, 500)
        self.assertEqual(
            response.json()["data"]["error_code"],
            "queue_unavailable",
        )

        quiz = Quiz.objects.exclude(
            pk=self.quiz.pk
        ).get()

        self.assertEqual(quiz.status, "FAILED")
        self.assertEqual(quiz.error_code, "queue_unavailable")
        self.assertNotIn(self.secret, quiz.error)
        self.assertNotIn(self.secret, str(response.json()))
