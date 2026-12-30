from datetime import timedelta

from django.contrib.auth.hashers import make_password
from django.test import TestCase
from django.utils import timezone

from .models import User, PasswordResetOTP


class PasswordResetOTPModelTests(TestCase):

    def test_create_password_reset_otp(self):
        user = User.objects.create(
            username="reset_student",
            email="student@example.com",
            password=make_password("TestPassword123"),
            role=User.Role.STUDENT,
        )

        now = timezone.now()

        reset = PasswordResetOTP.objects.create(
            user=user,
            otp_hash=make_password("123456"),
            otp_expires_at=now + timedelta(minutes=10),
            otp_sent_at=now,
            account_updated_at=user.updated_at,
            send_window_started_at=now,
        )

        self.assertEqual(reset.user, user)
        self.assertEqual(reset.otp_attempts, 0)
        self.assertEqual(reset.send_count, 1)
        self.assertIsNone(reset.used_at)
        self.assertEqual(reset.account_updated_at, user.updated_at)