from unittest.mock import Mock, patch

import requests
from django.test import SimpleTestCase, override_settings

from quiz.services.course_client import fetch_lecture_file


@override_settings(
    QUIZ_COURSE_CONNECT_TIMEOUT=5,
    QUIZ_COURSE_READ_TIMEOUT=60,
)
class LectureFileTimeoutTests(SimpleTestCase):

    def setUp(self):
        self.request = Mock()
        self.request.headers = {
            "Authorization": "Bearer test-token",
            "X-Student-ID": "test-student",
        }

        self.lecture_id = "test-lecture"

        patcher = patch(
            "quiz.services.course_client.requests.get"
        )
        self.mock_get = patcher.start()
        self.addCleanup(patcher.stop)

        self.response = self.mock_get.return_value
        self.response.headers = {
            "content-disposition": 'attachment; filename="lecture.pdf"'
        }
        self.response.content = b"test-pdf-content"

    def test_default_timeout_configuration(self):
        fetch_lecture_file(self.request, self.lecture_id)

        self.mock_get.assert_called_once()
        kwargs = self.mock_get.call_args.kwargs

        self.assertEqual(kwargs["timeout"], (5, 60))
        self.assertTrue(kwargs["stream"])

    def test_success_preserves_file_and_headers(self):
        file_obj, filename = fetch_lecture_file(
            self.request,
            self.lecture_id,
        )

        self.assertEqual(filename, "lecture.pdf")
        self.assertEqual(file_obj.name, "lecture.pdf")
        self.assertEqual(file_obj.read(), b"test-pdf-content")

        self.assertEqual(
            self.mock_get.call_args.kwargs["headers"],
            self.request.headers,
        )

    @override_settings(
        QUIZ_COURSE_CONNECT_TIMEOUT=3,
        QUIZ_COURSE_READ_TIMEOUT=20,
    )
    def test_custom_timeout_configuration(self):
        fetch_lecture_file(self.request, self.lecture_id)

        self.assertEqual(
            self.mock_get.call_args.kwargs["timeout"],
            (3, 20),
        )

    def test_connection_timeout(self):
        self.mock_get.side_effect = requests.ConnectTimeout(
            "Simulated connection timeout"
        )

        with self.assertRaises(Exception) as error:
            fetch_lecture_file(self.request, self.lecture_id)

        self.assertIn(
            "Failed to fetch lecture file",
            str(error.exception),
        )
        self.mock_get.assert_called_once()

    def test_read_timeout(self):
        self.mock_get.side_effect = requests.ReadTimeout(
            "Simulated read timeout"
        )

        with self.assertRaises(Exception) as error:
            fetch_lecture_file(self.request, self.lecture_id)

        self.assertIn(
            "Failed to fetch lecture file",
            str(error.exception),
        )
        self.mock_get.assert_called_once()
