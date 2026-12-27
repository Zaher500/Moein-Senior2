from uuid import uuid4

from django.test import TestCase

from .models import AdminAuditLog, User


class AdminAuditLogTests(TestCase):

    def test_create_audit_log(self):
        actor_id = uuid4()
        target_id = uuid4()

        changes = {
            "username": {
                "before": "old_student",
                "after": "new_student",
            }
        }

        log = AdminAuditLog.objects.create(
            action="EDIT_STUDENT",
            status="SUCCESS",
            actor_id=actor_id,
            actor_username="main_admin",
            actor_role=User.Role.MAIN_ADMIN,
            target_type="STUDENT",
            target_id=target_id,
            target_username="old_student",
            changes=changes,
        )

        log.refresh_from_db()

        self.assertEqual(log.actor_id, actor_id)
        self.assertEqual(log.target_id, target_id)
        self.assertEqual(log.status, "SUCCESS")
        self.assertEqual(log.changes, changes)
        self.assertIsNotNone(log.created_at)