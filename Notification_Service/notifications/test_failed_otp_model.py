from django.test import TestCase

from .models import FailedOTP


class FailedOTPModelTests(TestCase):

    def test_create_failed_otp(self):
        record = FailedOTP.objects.create(
            email="student@example.com",
            retry_count=3,
            failure_reason="EMAIL_SEND_FAILED",
        )

        record.refresh_from_db()

        self.assertEqual(record.email, "student@example.com")
        self.assertEqual(record.retry_count, 3)
        self.assertEqual(record.failure_reason, "EMAIL_SEND_FAILED")
        self.assertIsNotNone(record.failed_at)