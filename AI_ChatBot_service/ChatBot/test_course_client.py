from unittest.mock import MagicMock, patch

import requests
from django.test import SimpleTestCase, override_settings

from ChatBot.services.course_client import (
    LOOKUP_MAX_IDS,
    CourseClientError,
    clean_name,
    get_lecture_names,
)


@override_settings(
    COURSE_SERVICE_URL="http://course:8001/",
    COURSE_LOOKUP_TIMEOUT=3,
    GATEWAY_SECRET="test-gateway-secret",
)
class CourseClientTests(SimpleTestCase):
    def setUp(self):
        patcher = patch("ChatBot.services.course_client.requests.get")
        self.get = patcher.start()
        self.addCleanup(patcher.stop)
        self.response = MagicMock()
        self.response.json.return_value = {"lectures": [{
            "lecture_id": "lec-1",
            "lecture_name": "Testing\nBasics",
            "course_id": "course-1",
            "course_name": "Software Testing",
        }]}
        self.get.return_value = self.response

    def test_sends_the_identity_headers_and_deduplicated_ids(self):
        names = get_lecture_names("student-1", ["lec-1", "lec-2", "lec-1", None])

        self.get.assert_called_once_with(
            "http://course:8001/api/lectures/names/",
            params={"ids": "lec-1,lec-2"},
            headers={"X-Student-ID": "student-1", "X-GATEWAY-SECRET": "test-gateway-secret"},
            timeout=3,
        )
        self.assertEqual(names, {
            "lec-1": {"lecture_name": "Testing Basics", "course_name": "Software Testing"},
        })

    @override_settings(GATEWAY_SECRET=None)
    def test_no_secret_header_when_the_secret_is_not_set(self):
        get_lecture_names("student-1", ["lec-1"])
        self.assertEqual(self.get.call_args.kwargs["headers"], {"X-Student-ID": "student-1"})

    def test_no_call_without_ids(self):
        self.assertEqual(get_lecture_names("student-1", [None, ""]), {})
        self.get.assert_not_called()

    def test_ids_are_capped(self):
        get_lecture_names("student-1", [f"lec-{n}" for n in range(LOOKUP_MAX_IDS + 5)])
        self.assertEqual(len(self.get.call_args.kwargs["params"]["ids"].split(",")), LOOKUP_MAX_IDS)

    def test_failures_raise_course_client_error(self):
        failures = {
            "timeout": lambda: setattr(self.get, "side_effect", requests.Timeout()),
            "http error": lambda: setattr(
                self.response.raise_for_status, "side_effect", requests.HTTPError("500")
            ),
            "invalid json": lambda: setattr(self.response.json, "side_effect", ValueError()),
            "missing key": lambda: setattr(self.response.json, "return_value", {}),
            "wrong shape": lambda: setattr(self.response.json, "return_value", {"lectures": [1]}),
        }
        for name, arrange in failures.items():
            with self.subTest(name):
                self.setUp()
                arrange()
                with self.assertRaises(CourseClientError):
                    get_lecture_names("student-1", ["lec-1"])

    def test_clean_name(self):
        self.assertEqual(clean_name("  A\tlecture\x00 name  "), "A lecture name")
        self.assertEqual(clean_name("x" * 300), "x" * 100)
        self.assertIsNone(clean_name("   "))
        self.assertIsNone(clean_name(None))
