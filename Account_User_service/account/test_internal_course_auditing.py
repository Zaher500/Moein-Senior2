import json
from uuid import uuid4

from django.test import TestCase, override_settings

from .auth import create_jwt_for_user
from .models import AdminAuditLog, AdminPermission, User


@override_settings(
    INTERNAL_SERVICE_SECRET="test-internal-secret"
)
class InternalCourseAuditingTests(TestCase):

    def setUp(self):
        self.admin = User.objects.create(
            username="course_admin",
            email="course_admin@example.com",
            role=User.Role.ADMIN,
        )

        self.course_id = uuid4()

    def send_request(
        self,
        permission="DELETE_COURSES",
        action="DELETE_COURSE",
        target_id=None,
    ):
        return self.client.post(
            "/api/internal/admin/authorize/",
            data=json.dumps({
                "permission": permission,
                "audit_action": action,
                "target_id": (
                    str(self.course_id)
                    if target_id is None
                    else target_id
                ),
            }),
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {create_jwt_for_user(self.admin)}",
            HTTP_X_INTERNAL_SERVICE_SECRET="test-internal-secret",
        )

    def test_denied_permission_creates_failed_log(self):
        response = self.send_request()

        self.assertEqual(response.status_code, 403)
        self.assertEqual(AdminAuditLog.objects.count(), 1)

        log = AdminAuditLog.objects.get()

        self.assertEqual(log.action, "DELETE_COURSE")
        self.assertEqual(log.status, "FAILED")
        self.assertEqual(log.target_type, "COURSE")
        self.assertEqual(log.target_id, self.course_id)
        self.assertEqual(log.actor_id, self.admin.user_id)

    def test_authorized_request_does_not_create_log(self):
        permission, _ = AdminPermission.objects.get_or_create(
            code="DELETE_COURSES"
        )

        self.admin.admin_permissions.add(permission)

        response = self.send_request()

        self.assertEqual(response.status_code, 200)
        self.assertEqual(AdminAuditLog.objects.count(), 0)

    def test_mismatched_action_is_rejected(self):
        response = self.send_request(
            permission="VIEW_COURSES",
            action="DELETE_COURSE",
        )

        self.assertEqual(response.status_code, 400)
        self.assertEqual(AdminAuditLog.objects.count(), 0)

    def test_invalid_target_is_rejected(self):
        response = self.send_request(
            target_id="invalid-uuid"
        )

        self.assertEqual(response.status_code, 400)
        self.assertEqual(AdminAuditLog.objects.count(), 0)