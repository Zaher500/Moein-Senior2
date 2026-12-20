from unittest.mock import patch

from django.test import override_settings, RequestFactory
from rest_framework.test import APITestCase
from rest_framework.exceptions import AuthenticationFailed

from .models import User, AdminAuditLog, AdminPermission
from .jwt_utils import get_user_from_token


@override_settings(GATEWAY_SECRET="test-gateway-secret")
class ReactivateAdminTests(APITestCase):

    def setUp(self):
        self.main_admin = User.objects.create(
            username="main_admin",
            email="main_admin@example.com",
            role=User.Role.MAIN_ADMIN,
        )

        self.admin = User.objects.create(
            username="inactive_admin",
            email="inactive_admin@example.com",
            role=User.Role.ADMIN,
            is_active=False,
            token_version=1,
        )

        self.permission, _ = AdminPermission.objects.get_or_create(
            code=AdminPermission.Code.VIEW_STUDENTS
        )

        self.admin.admin_permissions.add(self.permission)

        self.url = f"/api/admin/{self.admin.user_id}/reactivate/"

    @patch("account.authorization.get_user_from_token")
    def test_main_admin_can_reactivate_admin(self, mock_get_user):
        mock_get_user.return_value = self.main_admin

        response = self.client.patch(
            self.url,
            HTTP_X_GATEWAY_SECRET="test-gateway-secret",
        )

        self.assertEqual(response.status_code, 200)

        self.admin.refresh_from_db()

        self.assertTrue(self.admin.is_active)
        self.assertEqual(self.admin.token_version, 2)
        self.assertTrue(
            self.admin.admin_permissions.filter(
                code=self.permission.code
            ).exists()
        )

        log = AdminAuditLog.objects.get()

        self.assertEqual(log.action, AdminAuditLog.Action.REACTIVATE_ADMIN)
        self.assertEqual(log.status, AdminAuditLog.Status.SUCCESS)
        self.assertEqual(log.target_id, self.admin.user_id)

        updated_at = self.admin.updated_at

        # Repeated reactivation must not change anything.
        response = self.client.patch(
            self.url,
            HTTP_X_GATEWAY_SECRET="test-gateway-secret",
        )

        self.assertEqual(response.status_code, 200)

        self.admin.refresh_from_db()

        self.assertEqual(self.admin.token_version, 2)
        self.assertEqual(self.admin.updated_at, updated_at)
        self.assertEqual(AdminAuditLog.objects.count(), 1)

        # Old tokens must remain invalid.
        request = RequestFactory().get(
            "/",
            HTTP_AUTHORIZATION="Bearer test-token",
        )

        with patch(
            "account.jwt_utils.decode_jwt",
            return_value={
                "sub": str(self.admin.user_id),
                "token_version": 1,
            },
        ):
            with self.assertRaises(AuthenticationFailed):
                get_user_from_token(request)

    @patch("account.authorization.get_user_from_token")
    def test_regular_admin_cannot_reactivate_admin(self, mock_get_user):
        actor = User.objects.create(
            username="regular_admin",
            email="regular_admin@example.com",
            role=User.Role.ADMIN,
        )

        mock_get_user.return_value = actor

        response = self.client.patch(
            self.url,
            HTTP_X_GATEWAY_SECRET="test-gateway-secret",
        )

        self.assertEqual(response.status_code, 403)

        self.admin.refresh_from_db()
        self.assertFalse(self.admin.is_active)

        log = AdminAuditLog.objects.get()
        self.assertEqual(log.status, AdminAuditLog.Status.FAILED)
        self.assertEqual(log.action, AdminAuditLog.Action.REACTIVATE_ADMIN)

    @patch("account.authorization.get_user_from_token")
    def test_main_admin_is_not_a_valid_target(self, mock_get_user):
        mock_get_user.return_value = self.main_admin

        response = self.client.patch(
            f"/api/admin/{self.main_admin.user_id}/reactivate/",
            HTTP_X_GATEWAY_SECRET="test-gateway-secret",
        )

        self.assertEqual(response.status_code, 404)
        self.assertEqual(AdminAuditLog.objects.count(), 0)