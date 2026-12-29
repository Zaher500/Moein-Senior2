from unittest.mock import patch

import requests

from django.test import SimpleTestCase, override_settings
from rest_framework.test import APIRequestFactory

from .auth_utils import require_main_admin


@override_settings(
    ACCOUNT_SERVICE_URL="http://account.test",
    INTERNAL_SERVICE_SECRET="test-secret",
)
class FailedOTPAuthorizationTests(SimpleTestCase):

    def setUp(self):
        self.factory = APIRequestFactory()

    def request(self):
        return self.factory.get(
            "/api/notifications/failed-otps/",
            HTTP_AUTHORIZATION="Bearer test-token",
        )

    @patch("notifications.auth_utils.requests.post")
    def test_main_admin_allowed(self, post):
        post.return_value.status_code = 200
        post.return_value.json.return_value = {
            "valid": True,
            "user_id": "test-user",
            "role": "MAIN_ADMIN",
            "student_id": None,
            "must_change_password": False,
        }

        self.assertIsNone(require_main_admin(self.request()))

    @patch("notifications.auth_utils.requests.post")
    def test_unauthorized_roles_are_denied(self, post):
        for role in ("ADMIN", "STUDENT"):
            with self.subTest(role=role):
                post.return_value.status_code = 200
                post.return_value.json.return_value = {
                    "valid": True,
                    "user_id": "test-user",
                    "role": role,
                    "student_id": (
                        "test-student" if role == "STUDENT" else None
                    ),
                    "must_change_password": False,
                }

                response = require_main_admin(self.request())

                self.assertEqual(response.status_code, 403)

    @patch("notifications.auth_utils.requests.post")
    def test_invalid_token(self, post):
        post.return_value.status_code = 401

        response = require_main_admin(self.request())

        self.assertEqual(response.status_code, 401)

    @patch("notifications.auth_utils.requests.post")
    def test_account_service_unavailable(self, post):
        post.side_effect = requests.ConnectionError()

        response = require_main_admin(self.request())

        self.assertEqual(response.status_code, 503)