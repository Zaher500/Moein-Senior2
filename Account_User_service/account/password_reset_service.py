import secrets
from datetime import timedelta

from django.contrib.auth.hashers import make_password, check_password
from django.db import transaction
from django.utils import timezone

from .models import User, Student, PasswordResetOTP
from .services import send_otp

from .services import generate_otp, send_otp

def process_password_reset_request(email):
    with transaction.atomic():
        try:
            user = User.objects.select_for_update().get(
                email__iexact=email,
            )
        except (User.DoesNotExist, User.MultipleObjectsReturned):
            return

        if user.role != User.Role.STUDENT or not user.is_active:
            return

        if not Student.objects.filter(user_id=user).exists():
            return

        reset = PasswordResetOTP.objects.filter(user=user).first()
        now = timezone.now()

        window_started_at = now
        send_count = 1

        if reset:
            # Resend cooldown
            if now < reset.otp_sent_at + timedelta(seconds=30):
                return

            # Maximum 3 sends within a 15-minute window
            if now < reset.send_window_started_at + timedelta(minutes=15):
                if reset.send_count >= 3:
                    return

                window_started_at = reset.send_window_started_at
                send_count = reset.send_count + 1

        # Generate a secure six-digit OTP
        otp = generate_otp()

        while reset and reset.otp_hash and check_password(
            otp, reset.otp_hash
        ):
            otp = generate_otp()

        PasswordResetOTP.objects.update_or_create(
            user=user,
            defaults={
                "otp_hash": make_password(otp),
                "otp_expires_at": now + timedelta(minutes=10),
                "otp_sent_at": now,
                "otp_attempts": 0,
                "account_updated_at": user.updated_at,
                "send_window_started_at": window_started_at,
                "send_count": send_count,
                "used_at": None,
            },
        )

    send_otp(
        user.email,
        otp,
        user.username,
        purpose="PASSWORD_RESET",
    )