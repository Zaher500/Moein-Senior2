from django.core.exceptions import ValidationError
from django.core.validators import validate_email

from rest_framework.decorators import (
    api_view,
    authentication_classes,
    permission_classes,
    parser_classes,
)
from rest_framework.parsers import JSONParser
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from .rabbitmq_publisher import publish_password_reset_request

import re

from django.contrib.auth.hashers import check_password, make_password
from django.contrib.auth.password_validation import validate_password
from django.db import transaction
from django.utils import timezone

from .models import User, Student, PasswordResetOTP

@api_view(["POST"])
@authentication_classes([])
@permission_classes([AllowAny])
@parser_classes([JSONParser])
def forgot_password(request):
    if not isinstance(request.data, dict):
        return Response(
            {"error": "Invalid request body"},
            status=400,
        )

    email = request.data.get("email")

    if not isinstance(email, str):
        return Response(
            {"error": "Invalid email"},
            status=400,
        )

    email = email.strip().lower()

    try:
        validate_email(email)
    except ValidationError:
        return Response(
            {"error": "Invalid email"},
            status=400,
        )

    try:
        publish_password_reset_request(email)
    except Exception:
        return Response(
            {"error": "Password reset service unavailable"},
            status=503,
        )

    return Response(
        {
            "message": (
                "If an eligible student account exists, "
                "a password reset code will be sent."
            )
        },
        status=202,
    )

def invalid_reset_code(otp=None):
    if otp is not None:
        make_password(otp)

    return Response(
        {"error": "Invalid or expired password reset code"},
        status=400,
    )


@api_view(["POST"])
@authentication_classes([])
@permission_classes([AllowAny])
@parser_classes([JSONParser])
def reset_password(request):
    if not isinstance(request.data, dict):
        return Response(
            {"error": "Invalid request body"},
            status=400,
        )

    email = request.data.get("email")
    otp = request.data.get("otp")
    new_password = request.data.get("new_password")
    confirm_password = request.data.get("confirm_password")

    if not all(
        isinstance(value, str) and value
        for value in (email, otp, new_password, confirm_password)
    ):
        return Response(
            {"error": "All fields are required"},
            status=400,
        )

    email = email.strip().lower()

    try:
        validate_email(email)
    except ValidationError:
        return Response({"error": "Invalid email"}, status=400)

    if not re.fullmatch(r"[0-9]{6}", otp):
        return invalid_reset_code()

    if new_password != confirm_password:
        return Response(
            {"error": "Passwords do not match"},
            status=400,
        )

    if len(new_password) > 128:
        return Response(
            {"error": "Password is too long"},
            status=400,
        )

    with transaction.atomic():
        try:
            user = User.objects.select_for_update().get(
                email__iexact=email,
            )
        except (User.DoesNotExist, User.MultipleObjectsReturned):
            return invalid_reset_code(otp)

        if user.role != User.Role.STUDENT or not user.is_active:
            return invalid_reset_code(otp)

        if not Student.objects.filter(user_id=user).exists():
            return invalid_reset_code(otp)

        reset = PasswordResetOTP.objects.select_for_update().filter(
            user=user,
        ).first()

        if (
            reset is None
            or reset.used_at is not None
            or not reset.otp_hash
            or reset.otp_expires_at <= timezone.now()
            or reset.otp_attempts >= 5
            or reset.account_updated_at != user.updated_at
        ):
            return invalid_reset_code(otp)

        if not check_password(otp, reset.otp_hash):
            reset.otp_attempts += 1
            reset.save(update_fields=["otp_attempts"])

            return invalid_reset_code()

        try:
            validate_password(new_password, user=user)
        except ValidationError as exc:
            return Response(
                {"errors": exc.messages},
                status=400,
            )

        user.set_password(new_password)
        user.token_version += 1

        user.save(update_fields=[
            "password",
            "token_version",
            "updated_at",
        ])

        reset.used_at = timezone.now()
        reset.otp_hash = ""

        reset.save(update_fields=[
            "used_at",
            "otp_hash",
        ])

    return Response(
        {"message": "Password reset successfully"},
        status=200,
    )