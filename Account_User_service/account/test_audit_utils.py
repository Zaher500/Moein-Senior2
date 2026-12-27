from uuid import uuid4

from django.test import TestCase

from .audit_utils import get_changes, create_audit_log
from .models import AdminAuditLog, User


class AuditUtilsTests(TestCase):

    def setUp(self):
        self.actor = User.objects.create(
            username="audit_admin",
            email="audit_admin@example.com",
            role=User.Role.MAIN_ADMIN,
        )

        self.audit_data = {
            "actor": self.actor,
            "action": AdminAuditLog.Action.EDIT_STUDENT,
            "target_type": AdminAuditLog.TargetType.STUDENT,
            "target_id": uuid4(),
            "target_username": "student",
        }

    def test_get_changes(self):
        changes = get_changes(
            before={
                "username": "student",
                "email": "old@example.com",
                "password": "old-value",
            },
            after={
                "username": "student",
                "email": "new@example.com",
                "password": "new-value",
            },
        )

        self.assertEqual(changes, {
            "email": {
                "before": "old@example.com",
                "after": "new@example.com",
            }
        })

    def test_create_success_log(self):
        create_audit_log(
            **self.audit_data,
            status=AdminAuditLog.Status.SUCCESS,
            before={"username": "student"},
            after={"username": "updated_student"},
        )

        self.assertEqual(AdminAuditLog.objects.count(), 1)

    def test_no_log_when_nothing_changed(self):
        create_audit_log(
            **self.audit_data,
            status=AdminAuditLog.Status.SUCCESS,
            before={"username": "student"},
            after={"username": "student"},
        )

        self.assertEqual(AdminAuditLog.objects.count(), 0)

    def test_create_failed_log(self):
        create_audit_log(
            **self.audit_data,
            status=AdminAuditLog.Status.FAILED,
            reason="Insufficient permissions",
        )

        log = AdminAuditLog.objects.get()

        self.assertEqual(log.status, AdminAuditLog.Status.FAILED)
        self.assertEqual(log.reason, "Insufficient permissions")
        self.assertEqual(log.changes, {})