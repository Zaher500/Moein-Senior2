from django.core import mail
from django.test import SimpleTestCase, override_settings

from .utils import send_email_otp


@override_settings(
    EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend",
    DEFAULT_FROM_EMAIL="test@example.com",
)
class OTPEmailTests(SimpleTestCase):

    def test_otp_email_purposes(self):
        send_email_otp("student@example.com", "123456")

        send_email_otp(
            "student@example.com",
            "123456",
            purpose="PASSWORD_RESET",
        )

        self.assertEqual(len(mail.outbox), 2)

        self.assertEqual(
            mail.outbox[0].subject,
            "Your OTP Code",
        )

        self.assertEqual(
            mail.outbox[1].subject,
            "Your Password Reset Code",
        )