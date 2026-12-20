from uuid import uuid4

from django.test import override_settings
from rest_framework.test import APITestCase

from .models import StudentUploadAuditLog


@override_settings(
    GATEWAY_SECRET="test-gateway-secret",
    INTERNAL_SERVICE_SECRET="test-internal-secret",
)
class StudentUploadAuditAPITests(APITestCase):

    def setUp(self):
        self.url = "/api/internal/student-upload-audit-logs/"

        self.payload = {
            "user_id": str(uuid4()),
            "student_id": str(uuid4()),
            "service": "COURSE",
            "files": [
                {
                    "name": "lecture.pdf",
                    "size": 204800,
                    "content_type": "application/pdf",
                }
            ],
            "status": "SUCCESS",
            "status_code": 201,
            "reason": "",
        }

    def test_create_upload_audit_log(self):
        response = self.client.post(
            self.url,
            self.payload,
            format="json",
            HTTP_X_INTERNAL_SERVICE_SECRET="test-internal-secret",
        )

        self.assertEqual(response.status_code, 201)
        self.assertEqual(StudentUploadAuditLog.objects.count(), 1)

    def test_invalid_internal_secret(self):
        response = self.client.post(
            self.url,
            self.payload,
            format="json",
            HTTP_X_INTERNAL_SERVICE_SECRET="wrong-secret",
        )

        self.assertEqual(response.status_code, 403)
        self.assertEqual(StudentUploadAuditLog.objects.count(), 0)

    def test_invalid_service(self):
        self.payload["service"] = "INVALID"

        response = self.client.post(
            self.url,
            self.payload,
            format="json",
            HTTP_X_INTERNAL_SERVICE_SECRET="test-internal-secret",
        )

        self.assertEqual(response.status_code, 400)
        self.assertEqual(StudentUploadAuditLog.objects.count(), 0)