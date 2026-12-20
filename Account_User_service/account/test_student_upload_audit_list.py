from uuid import uuid4
from unittest.mock import patch

from django.test import override_settings
from rest_framework.test import APITestCase

from .models import User, StudentUploadAuditLog


@override_settings(GATEWAY_SECRET="test-gateway-secret")
class StudentUploadAuditListTests(APITestCase):

    def setUp(self):
        self.url = "/api/admin/student-upload-audit-logs/"

        self.main_admin = User.objects.create(
            username="main_admin",
            email="main_admin@example.com",
            role=User.Role.MAIN_ADMIN,
        )

        self.admin = User.objects.create(
            username="regular_admin",
            email="admin@example.com",
            role=User.Role.ADMIN,
        )

        self.student_id = uuid4()

    def create_log(self, service="COURSE", status="SUCCESS", student_id=None):
        return StudentUploadAuditLog.objects.create(
            user_id=uuid4(),
            student_id=student_id or self.student_id,
            service=service,
            status=status,
            status_code=201 if status == "SUCCESS" else 400,
            reason="" if status == "SUCCESS" else "UPLOAD_REJECTED",
        )

    @patch("account.authorization.get_user_from_token")
    def test_main_admin_can_list_logs(self, mock_get_user):
        mock_get_user.return_value = self.main_admin

        for _ in range(21):
            latest_log = self.create_log()

        response = self.client.get(
            self.url,
            HTTP_X_GATEWAY_SECRET="test-gateway-secret",
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["count"], 21)
        self.assertEqual(len(response.data["results"]), 20)
        self.assertEqual(
            response.data["results"][0]["id"],
            latest_log.id,
        )

    @patch("account.authorization.get_user_from_token")
    def test_filter_logs(self, mock_get_user):
        mock_get_user.return_value = self.main_admin

        expected = self.create_log("STT", "FAILED")

        self.create_log("STT", "SUCCESS")
        self.create_log("COURSE", "FAILED")
        self.create_log("STT", "FAILED", uuid4())

        response = self.client.get(
            self.url,
            {
                "student_id": str(self.student_id),
                "service": "STT",
                "status": "FAILED",
            },
            HTTP_X_GATEWAY_SECRET="test-gateway-secret",
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["count"], 1)
        self.assertEqual(response.data["results"][0]["id"], expected.id)

    @patch("account.authorization.get_user_from_token")
    def test_regular_admin_cannot_list_logs(self, mock_get_user):
        mock_get_user.return_value = self.admin

        response = self.client.get(
            self.url,
            HTTP_X_GATEWAY_SECRET="test-gateway-secret",
        )

        self.assertEqual(response.status_code, 403)