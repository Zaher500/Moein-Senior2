from unittest.mock import patch

from django.test import override_settings
from rest_framework.test import APITestCase

from .models import User, AdminAuditLog


@override_settings(GATEWAY_SECRET="test-gateway-secret")
class AuditLogsAPITests(APITestCase):

    def setUp(self):
        self.main_admin = User.objects.create(
            username="main_admin",
            email="main_admin@example.com",
            role=User.Role.MAIN_ADMIN,
        )

        self.admin = User.objects.create(
            username="regular_admin",
            email="regular_admin@example.com",
            role=User.Role.ADMIN,
        )

        self.url = "/api/admin/audit-logs/"

        self.first_log = self.create_log(
            "EDIT_STUDENT", "SUCCESS"
        )

        self.second_log = self.create_log(
            "LIST_STUDENTS", "FAILED"
        )

    def create_log(self, action, status):
        return AdminAuditLog.objects.create(
            action=action,
            status=status,
            actor_id=self.admin.user_id,
            actor_username=self.admin.username,
            actor_role=self.admin.role,
            target_type=AdminAuditLog.TargetType.STUDENT,
        )

    @patch("account.authorization.get_user_from_token")
    def test_main_admin_can_list_audit_logs(self, mock_get_user):
        mock_get_user.return_value = self.main_admin

        for _ in range(19):
            latest_log = self.create_log(
                "EDIT_STUDENT", "SUCCESS"
            )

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
    def test_filter_audit_logs(self, mock_get_user):
        mock_get_user.return_value = self.main_admin

        response = self.client.get(
            self.url,
            {
                "action": "LIST_STUDENTS",
                "status": "FAILED",
            },
            HTTP_X_GATEWAY_SECRET="test-gateway-secret",
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["count"], 1)
        self.assertEqual(
            response.data["results"][0]["id"],
            self.second_log.id,
        )

    @patch("account.authorization.get_user_from_token")
    def test_regular_admin_cannot_view_audit_logs(self, mock_get_user):
        mock_get_user.return_value = self.admin

        response = self.client.get(
            self.url,
            HTTP_X_GATEWAY_SECRET="test-gateway-secret",
        )

        self.assertEqual(response.status_code, 403)