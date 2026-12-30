from django.test import TestCase

from .models import FailedOTP
from .serializers import FailedOTPSerializer


class FailedOTPPurposeTests(TestCase):

    def test_default_purpose_is_registration(self):
        record = FailedOTP.objects.create(
            email="student@example.com",
            retry_count=3,
            failure_reason="EMAIL_SEND_TIMEOUT",
        )

        self.assertEqual(record.purpose, "REGISTRATION")

    def test_password_reset_purpose_is_serialized(self):
        record = FailedOTP.objects.create(
            email="student@example.com",
            purpose="PASSWORD_RESET",
            retry_count=3,
            failure_reason="EMAIL_SEND_TIMEOUT",
        )

        data = FailedOTPSerializer(record).data

        self.assertEqual(data["purpose"], "PASSWORD_RESET")