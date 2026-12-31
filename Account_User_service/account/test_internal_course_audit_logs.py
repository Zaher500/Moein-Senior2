import json
from uuid import uuid4

from django.test import TestCase, override_settings

from .auth import create_jwt_for_user
from .models import AdminAuditLog, User


@override_settings(
    INTERNAL_SERVICE_SECRET="test-internal-secret"
)
class InternalCourseAuditLogTests(TestCase):

    def setUp(self):
        self.admin = User.objects.create(
            username="main_audit_admin",
            email="main_audit_admin@example.com",
            role=User.Role.MAIN_ADMIN,
        )

        self.course_id = uuid4()

        self.snapshot = {
            "course_id": str(self.course_id),
            "student_id": str(uuid4()),
            "course_name": "Mathematics",
            "course_teacher": "Teacher",
        }

    def send_request(
        self,
        action="CREATE_COURSE",
        before=None,
        after=None,
        user=None,
    ):
        return self.client.post(
            "/api/internal/admin/course-audit-logs/",
            data=json.dumps({
                "action": action,
                "target_id": str(self.course_id),
                "before": before if before is not None else {},
                "after": after if after is not None else self.snapshot,
            }),
            content_type="application/json",
            HTTP_AUTHORIZATION=(
                f"Bearer {create_jwt_for_user(user or self.admin)}"
            ),
            HTTP_X_INTERNAL_SERVICE_SECRET="test-internal-secret",
        )

    def test_create_success_log(self):
        response = self.send_request()

        self.assertEqual(response.status_code, 201)

        log = AdminAuditLog.objects.get()

        self.assertEqual(log.action, "CREATE_COURSE")
        self.assertEqual(log.status, "SUCCESS")
        self.assertEqual(log.target_type, "COURSE")
        self.assertEqual(log.actor_id, self.admin.user_id)
        self.assertEqual(log.target_id, self.course_id)

        self.assertEqual(
            log.changes["course_name"],
            {"before": None, "after": "Mathematics"},
        )

    def test_no_changes_does_not_create_log(self):
        response = self.send_request(
            action="EDIT_COURSE",
            before=self.snapshot,
            after=self.snapshot,
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(AdminAuditLog.objects.count(), 0)

    def test_read_action_is_rejected(self):
        response = self.send_request(
            action="VIEW_COURSE_DETAILS"
        )

        self.assertEqual(response.status_code, 400)
        self.assertEqual(AdminAuditLog.objects.count(), 0)

    def test_unexpected_audit_fields_are_rejected(self):
        response = self.send_request(
            after={
                **self.snapshot,
                "password": "private-value",
            }
        )

        self.assertEqual(response.status_code, 400)
        self.assertEqual(AdminAuditLog.objects.count(), 0)

    def test_admin_without_permission_is_rejected(self):
        admin = User.objects.create(
            username="no_permission_admin",
            email="no_permission_admin@example.com",
            role=User.Role.ADMIN,
        )

        response = self.send_request(user=admin)

        self.assertEqual(response.status_code, 403)
        self.assertEqual(AdminAuditLog.objects.count(), 0)