import uuid
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import patch

import requests
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import SimpleTestCase
from docx import Document
from PIL import Image
from pptx import Presentation
from pptx.util import Inches
from rest_framework.response import Response
from rest_framework.test import APIRequestFactory

from quiz.services.exam_course_loader import stage_course_lecture_file
from quiz.services.exam_generator import collect_exam_lecture_texts
from quiz.services.exam_staging import (
    stage_exam_lecture_file,
    open_staged_exam_lecture_file,
)
from quiz.services.file_extractor import extract_text_from_file
from quiz.services.generation_errors import (
    NoTextFoundError,
    UnsupportedFileError,
)
from quiz.views import (
    generate_from_file_view,
    generate_from_existing_view,
    generate_from_scope_view,
)


PPTX_MIME = (
    "application/vnd.openxmlformats-officedocument."
    "presentationml.presentation"
)


def make_pptx(image_only=False):
    presentation = Presentation()

    slide = presentation.slides.add_slide(
        presentation.slide_layouts[6]
    )

    if image_only:
        image = BytesIO()
        Image.new("RGB", (20, 20), "white").save(
            image, format="PNG"
        )
        image.seek(0)

        slide.shapes.add_picture(
            image, Inches(1), Inches(1)
        )
    else:
        textbox = slide.shapes.add_textbox(
            Inches(1), Inches(1), Inches(4), Inches(1)
        )
        textbox.text_frame.text = "Software Testing"

    buffer = BytesIO()
    presentation.save(buffer)
    return buffer.getvalue()


def make_course_response(content, headers):
    response = requests.Response()
    response.status_code = 200
    response.headers.update(headers)
    response._content = content
    response._content_consumed = True
    response.raw = BytesIO(content)
    return response


class PPTXIntegrationTests(SimpleTestCase):

    def setUp(self):
        self.factory = APIRequestFactory()
        self.student_id = str(uuid.uuid4())
        self.lecture_id = str(uuid.uuid4())
        self.course_id = str(uuid.uuid4())
        self.quiz_id = str(uuid.uuid4())

        self.temp_dir = TemporaryDirectory()
        self.addCleanup(self.temp_dir.cleanup)

        staging_patcher = patch(
            "quiz.services.exam_staging.STAGING_ROOT",
            Path(self.temp_dir.name) / "staging",
        )
        staging_patcher.start()
        self.addCleanup(staging_patcher.stop)

        publisher_patcher = patch(
            "quiz.views._create_pending_quiz_and_publish",
            return_value=Response(
                {"success": True}, status=202
            ),
        )

        self.publisher = publisher_patcher.start()
        self.addCleanup(publisher_patcher.stop)

    def upload_request(self, filename, content):
        return self.factory.post(
            "/api/quiz/generate/file/",
            {
                "file": SimpleUploadedFile(
                    filename, content, content_type=PPTX_MIME
                ),
                "num_questions": 5,
            },
            format="multipart",
            HTTP_X_STUDENT_ID=self.student_id,
        )

    def lecture_request(self, endpoint, **extra):
        return self.factory.post(
            endpoint,
            {
                "lecture_id": self.lecture_id,
                "course_id": self.course_id,
                "num_questions": 5,
                **extra,
            },
            format="json",
            HTTP_X_STUDENT_ID=self.student_id,
        )

    def test_direct_pptx_upload(self):
        response = generate_from_file_view(
            self.upload_request("lecture.pptx", make_pptx())
        )

        self.assertEqual(response.status_code, 202)
        self.publisher.assert_called_once()

        self.assertIn(
            "Software Testing",
            self.publisher.call_args.kwargs["text"],
        )

    def test_direct_image_only_pptx(self):
        response = generate_from_file_view(
            self.upload_request("images.pptx", make_pptx(True))
        )

        self.assertEqual(response.status_code, 400)
        self.assertEqual(
            response.data["data"]["error_code"],
            "no_text_found",
        )
        self.publisher.assert_not_called()

    def test_direct_legacy_doc_rejected(self):
        response = generate_from_file_view(
            self.upload_request("legacy.doc", b"legacy content")
        )

        self.assertEqual(response.status_code, 400)
        self.assertEqual(
            response.data["data"]["error_code"],
            "unsupported_file",
        )
        self.publisher.assert_not_called()

    def test_existing_pptx_with_mime_fallback(self):
        course_response = make_course_response(
            make_pptx(),
            {"Content-Type": PPTX_MIME},
        )

        with patch(
            "quiz.services.course_client.requests.get",
            return_value=course_response,
        ):
            response = generate_from_existing_view(
                self.lecture_request(
                    "/api/quiz/generate/existing/"
                )
            )

        self.assertEqual(response.status_code, 202)
        self.publisher.assert_called_once()

        self.assertIn(
            "Software Testing",
            self.publisher.call_args.kwargs["text"],
        )

    def test_scope_generation_from_pptx(self):
        course_response = make_course_response(
            make_pptx(),
            {
                "Content-Disposition":
                    'attachment; filename="lecture.pptx"'
            },
        )

        with patch(
            "quiz.services.course_client.requests.get",
            return_value=course_response,
        ):
            response = generate_from_scope_view(
                self.lecture_request(
                    "/api/quiz/generate/scope/",
                    scope="Software Testing",
                )
            )

        self.assertEqual(response.status_code, 202)
        self.publisher.assert_called_once()

        self.assertEqual(
            self.publisher.call_args.kwargs["scope"],
            "Software Testing",
        )

    def test_existing_image_only_pptx(self):
        course_response = make_course_response(
            make_pptx(True),
            {"Content-Type": PPTX_MIME},
        )

        with patch(
            "quiz.services.course_client.requests.get",
            return_value=course_response,
        ):
            response = generate_from_existing_view(
                self.lecture_request(
                    "/api/quiz/generate/existing/"
                )
            )

        self.assertEqual(response.status_code, 400)
        self.assertEqual(
            response.data["data"]["error_code"],
            "no_text_found",
        )
        self.publisher.assert_not_called()

    def load_staged_text(self, lecture_id):
        file_obj, filename = open_staged_exam_lecture_file(
            self.quiz_id, lecture_id
        )

        with file_obj:
            return extract_text_from_file(file_obj, filename)

    def test_exam_with_pptx_and_docx(self):
        second_lecture_id = str(uuid.uuid4())

        request = SimpleNamespace(
            headers={"X-Student-ID": self.student_id}
        )

        response = make_course_response(
            make_pptx(),
            {"Content-Type": PPTX_MIME},
        )

        with patch(
            "quiz.services.exam_course_loader.requests.get",
            return_value=response,
        ):
            stage_course_lecture_file(
                request, self.quiz_id, self.lecture_id
            )

        document = Document()
        document.add_paragraph("Word lecture content")

        buffer = BytesIO()
        document.save(buffer)
        buffer.seek(0)

        stage_exam_lecture_file(
            self.quiz_id,
            second_lecture_id,
            buffer,
            "lecture.docx",
        )

        texts = collect_exam_lecture_texts(
            [self.lecture_id, second_lecture_id],
            self.load_staged_text,
        )

        self.assertIn(
            "Software Testing", texts[self.lecture_id]
        )
        self.assertIn(
            "Word lecture content", texts[second_lecture_id]
        )

    def test_exam_image_only_pptx_rejected(self):
        stage_exam_lecture_file(
            self.quiz_id,
            self.lecture_id,
            BytesIO(make_pptx(True)),
            "images.pptx",
        )

        with self.assertRaises(NoTextFoundError):
            collect_exam_lecture_texts(
                [self.lecture_id],
                self.load_staged_text,
            )

    def test_exam_legacy_doc_mime_rejected(self):
        response = make_course_response(
            b"legacy content",
            {"Content-Type": "application/msword"},
        )

        request = SimpleNamespace(
            headers={"X-Student-ID": self.student_id}
        )

        with patch(
            "quiz.services.exam_course_loader.requests.get",
            return_value=response,
        ):
            with self.assertRaises(UnsupportedFileError):
                stage_course_lecture_file(
                    request, self.quiz_id, self.lecture_id
                )
