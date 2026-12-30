from unittest.mock import patch

from django.contrib.auth.hashers import check_password
from django.test import TestCase

from .models import User, Student, PasswordResetOTP
from .password_reset_service import process_password_reset_request

from datetime import timedelta
from django.utils import timezone

class PasswordResetServiceTests(TestCase):

    def setUp(self):
        self.user = User(
            username="test_student",
            email="student@example.com",
            role=User.Role.STUDENT,
        )
        self.user.set_password("TestPassword123")
        self.user.save()

        Student.objects.create(user_id=self.user)

    @patch("account.password_reset_service.send_otp")
    def test_creates_password_reset_otp(self, send_otp):
        process_password_reset_request(self.user.email)

        reset = PasswordResetOTP.objects.get(user=self.user)

        send_otp.assert_called_once()

        otp = send_otp.call_args.args[1]

        self.assertRegex(otp, r"^\d{6}$")
        self.assertTrue(check_password(otp, reset.otp_hash))

        self.assertEqual(
            send_otp.call_args.kwargs["purpose"],
            "PASSWORD_RESET",
        )

    @patch("account.password_reset_service.send_otp")
    def test_unknown_email_does_not_receive_otp(self, send_otp):
        process_password_reset_request("unknown@example.com")

        send_otp.assert_not_called()
        self.assertEqual(PasswordResetOTP.objects.count(), 0)

    @patch("account.password_reset_service.send_otp")
    def test_resend_cooldown(self, send_otp):
        process_password_reset_request(self.user.email)
        process_password_reset_request(self.user.email)

        send_otp.assert_called_once()

    @patch("account.password_reset_service.send_otp")
    def test_maximum_send_requests(self, send_otp):
        for _ in range(4):
            process_password_reset_request(self.user.email)

            reset = PasswordResetOTP.objects.get(user=self.user)

            reset.otp_sent_at = timezone.now() - timedelta(seconds=31)
            reset.save(update_fields=["otp_sent_at"])

        self.assertEqual(send_otp.call_count, 3)


    @patch("account.password_reset_service.send_otp")
    def test_ineligible_accounts_do_not_receive_otp(self, send_otp):
        cases = [
            (User.Role.STUDENT, False),
            (User.Role.ADMIN, True),
            (User.Role.MAIN_ADMIN, True),
        ]

        for role, is_active in cases:
            with self.subTest(role=role, is_active=is_active):
                self.user.role = role
                self.user.is_active = is_active
                self.user.save()

                process_password_reset_request(self.user.email)

        send_otp.assert_not_called()
        self.assertEqual(PasswordResetOTP.objects.count(), 0)