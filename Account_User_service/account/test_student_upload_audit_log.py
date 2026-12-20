from uuid import uuid4

from django.test import TestCase

from .models import StudentUploadAuditLog


class StudentUploadAuditLogTests(TestCase):

    def test_create_upload_audit_log(self):
        user_id = uuid4()
        student_id = uuid4()

        files = [
            {
                "name": "lecture.pdf",
                "size": 204800,
                "content_type": "application/pdf",
            }
        ]

        log = StudentUploadAuditLog.objects.create(
            user_id=user_id,
            student_id=student_id,
            service="COURSE",
            files=files,
            status="SUCCESS",
            status_code=201,
        )

        log.refresh_from_db()

        self.assertEqual(log.user_id, user_id)
        self.assertEqual(log.student_id, student_id)
        self.assertEqual(log.service, "COURSE")
        self.assertEqual(log.files, files)
        self.assertEqual(log.status, "SUCCESS")
        self.assertEqual(log.status_code, 201)
        self.assertEqual(log.reason, "")
        self.assertIsNotNone(log.created_at)