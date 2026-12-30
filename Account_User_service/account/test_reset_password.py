from datetime import timedelta

from django.contrib.auth.hashers import make_password
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIRequestFactory

from .models import User, Student, PasswordResetOTP
from .password_reset_views import reset_password


class ResetPasswordTests(TestCase):

    def setUp(self):
        self.factory = APIRequestFactory()

        self.user = User(
            username="test_student",
            email="student@example.com",
            role=User.Role.STUDENT,
        )

        self.user.set_password("OldPassword123!")
        self.user.save()

        Student.objects.create(user_id=self.user)

        now = timezone.now()

        self.reset = PasswordResetOTP.objects.create(
            user=self.user,
            otp_hash=make_password("123456"),
            otp_expires_at=now + timedelta(minutes=10),
            otp_sent_at=now,
            account_updated_at=self.user.updated_at,
            send_window_started_at=now,
        )

    def submit_reset(self, otp="123456"):
        request = self.factory.post(
            "/api/reset-password/",
            {
                "email": self.user.email,
                "otp": otp,
                "new_password": "FreshRiver!6398",
                "confirm_password": "FreshRiver!6398",
            },
            format="json",
        )

        return reset_password(request)

    def test_successful_password_reset(self):
        response = self.submit_reset()

        self.assertEqual(response.status_code, 200)

        self.user.refresh_from_db()
        self.reset.refresh_from_db()

        self.assertTrue(
            self.user.check_password("FreshRiver!6398")
        )
        self.assertEqual(self.user.token_version, 2)
        self.assertIsNotNone(self.reset.used_at)

        # The OTP cannot be reused
        self.assertEqual(self.submit_reset().status_code, 400)

    def test_maximum_otp_attempts(self):
        self.reset.otp_attempts = 4
        self.reset.save()

        self.assertEqual(
            self.submit_reset("654321").status_code,
            400,
        )

        self.reset.refresh_from_db()

        self.assertEqual(self.reset.otp_attempts, 5)
        self.assertEqual(self.submit_reset().status_code, 400)

    def test_expired_otp_is_rejected(self):
        self.reset.otp_expires_at = timezone.now() - timedelta(seconds=1)
        self.reset.save()

        self.assertEqual(self.submit_reset().status_code, 400)

    def test_account_change_invalidates_otp(self):
        self.user.username = "updated_student"
        self.user.save()

        self.assertEqual(self.submit_reset().status_code, 400)

    def test_google_only_student_can_set_password(self):
        self.user.google_sub = "test-google-sub"
        self.user.set_password(None)
        self.user.save()

        self.reset.account_updated_at = self.user.updated_at
        self.reset.save()

        response = self.submit_reset()

        self.assertEqual(response.status_code, 200)

        self.user.refresh_from_db()

        self.assertTrue(
            self.user.check_password("FreshRiver!6398")
        )

        self.assertEqual(self.user.google_sub, "test-google-sub")