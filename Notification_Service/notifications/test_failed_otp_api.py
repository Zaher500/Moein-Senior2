from unittest.mock import patch

from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from .models import FailedOTP


@override_settings(
    ACCOUNT_SERVICE_URL="http://account.test",
    INTERNAL_SERVICE_SECRET="test-secret",
)
class FailedOTPAPITests(TestCase):

    url = "/api/notifications/failed-otps/"

    def setUp(self):
        self.client = APIClient()
        self.client.credentials(
            HTTP_AUTHORIZATION="Bearer test-token"
        )

    def mock_validation(self, post, role):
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

    @patch("notifications.auth_utils.requests.post")
    def test_main_admin_can_list_latest_50_records(self, post):
        self.mock_validation(post, "MAIN_ADMIN")

        for i in range(51):
            FailedOTP.objects.create(
                email=f"student{i}@example.com",
                retry_count=3,
                failure_reason="EMAIL_SEND_FAILED",
            )

        response = self.client.get(self.url)

        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(response.data), 50)

        self.assertEqual(
            response.data[0]["email"],
            "student50@example.com",
        )
        self.assertEqual(
            response.data[-1]["email"],
            "student1@example.com",
        )

        self.assertEqual(
            set(response.data[0].keys()),
            {
                "id",
                "email",
                "purpose",
                "retry_count",
                "failure_reason",
                "failed_at",
            },
        )

    @patch("notifications.auth_utils.requests.post")
    def test_admin_and_student_cannot_access(self, post):
        for role in ("ADMIN", "STUDENT"):
            with self.subTest(role=role):
                self.mock_validation(post, role)

                response = self.client.get(self.url)

                self.assertEqual(response.status_code, 403)

    def test_unauthenticated_request_is_denied(self):
        self.client.credentials()

        response = self.client.get(self.url)

        self.assertEqual(response.status_code, 401)