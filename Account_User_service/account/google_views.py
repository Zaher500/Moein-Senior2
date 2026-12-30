from functools import partial
from urllib import request
from uuid import uuid4

from django.conf import settings
from django.core.exceptions import ValidationError
from django.core.validators import validate_email
from django.db import IntegrityError, transaction

from google.auth.exceptions import GoogleAuthError, TransportError
from google.auth.transport.requests import Request as GoogleRequest
from google.oauth2 import id_token

from rest_framework.decorators import (
    api_view,
    authentication_classes,
    permission_classes,
    parser_classes,
)
from rest_framework.parsers import JSONParser
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from .models import User, Student
from .auth import create_jwt_for_user


def generate_username(email):
    base = email.rsplit("@", 1)[0][:120]

    if not User.objects.filter(username__iexact=base).exists():
        return base

    return f"{base}_{uuid4().hex[:12]}"


@api_view(["POST"])
@authentication_classes([])
@permission_classes([AllowAny])
@parser_classes([JSONParser])
def google_login(request):

    if not isinstance(request.data, dict):
        return Response({"error": "Invalid request body"}, status=400)

    google_token = request.data.get("id_token")

    if not isinstance(google_token, str) or not google_token.strip():
        return Response({"error": "Google ID token is required"}, status=400)

    if not settings.GOOGLE_CLIENT_ID:
        return Response({"error": "Google login is not configured"}, status=503)

    try:
        google_data = id_token.verify_oauth2_token(
            google_token,
            partial(GoogleRequest(), timeout=5),
            settings.GOOGLE_CLIENT_ID,
        )
    except TransportError:
        return Response({"error": "Google verification unavailable"}, status=503)
    except (ValueError, GoogleAuthError):
        return Response({"error": "Invalid Google ID token"}, status=401)

    google_sub = google_data.get("sub")
    email = google_data.get("email")
    hosted_domain = google_data.get("hd")

    if (
        not isinstance(google_sub, str)
        or not google_sub
        or len(google_sub) > 255
        or not isinstance(email, str)
        or len(email) > 254
        or google_data.get("email_verified") is not True
    ):
        return Response({"error": "Invalid Google identity"}, status=401)

    email = email.strip().lower()

    try:
        validate_email(email)
    except ValidationError:
        return Response({"error": "Invalid Google email"}, status=401)

    if not (
        email.endswith("@gmail.com")
        or (isinstance(hosted_domain, str) and hosted_domain.strip())
    ):
        return Response({"error": "Unsupported Google account"}, status=403)

    try:
        with transaction.atomic():

            user = User.objects.select_for_update().filter(
                google_sub=google_sub
            ).first()

            if user is None:
                try:
                    user = User.objects.select_for_update().get(
                        email__iexact=email
                    )
                except User.DoesNotExist:
                    user = None

            if user is not None:
                if user.role != User.Role.STUDENT:
                    return Response(
                        {"error": "Google login is only available for students"},
                        status=403,
                    )

                if not user.is_active:
                    return Response(
                        {"error": "Account is deactivated"},
                        status=401,
                    )

                if user.google_sub and user.google_sub != google_sub:
                    return Response(
                        {"error": "Account is linked to another Google identity"},
                        status=409,
                    )

                student = Student.objects.filter(user_id=user).first()

                if student is None:
                    return Response(
                        {"error": "Student profile not found"},
                        status=409,
                    )

                if not user.google_sub:
                    user.google_sub = google_sub
                    user.save(update_fields=["google_sub", "updated_at"])

            else:
                user = User(
                    username=generate_username(email),
                    email=email,
                    google_sub=google_sub,
                    role=User.Role.STUDENT,
                )

                user.set_password(None)
                user.save()

                student = Student.objects.create(user_id=user)

            token = create_jwt_for_user(user, student=student)

    except (IntegrityError, User.MultipleObjectsReturned):
        return Response(
            {"error": "Account conflict. Please try again"},
            status=409,
        )

    return Response({
        "message": "Login successful",
        "token": token,
        "user": {
            "user_id": str(user.user_id),
            "username": user.username,
            "email": user.email,
            "phone": user.phone,
            "role": user.role,
            "must_change_password": user.must_change_password,
        },
        "student": {
            "student_id": str(student.student_id),
        },
    }, status=200)