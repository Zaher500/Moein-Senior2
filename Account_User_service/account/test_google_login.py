from unittest.mock import patch

from django.contrib.auth.hashers import is_password_usable
from django.test import override_settings
from rest_framework.test import APITestCase

from account.models import User, Student
from account.auth import decode_jwt


@override_settings(
    GATEWAY_SECRET="test-gateway-secret",
    GOOGLE_CLIENT_ID="test-google-client-id",
    JWT_SECRET="test-jwt-secret",
    JWT_ALGORITHM="HS256",
    JWT_EXP_DELTA_SECONDS=3600,
)
class GoogleLoginTests(APITestCase):

    @patch("google.oauth2.id_token.verify_oauth2_token")
    def test_google_login_creates_student_without_duplicates(
        self, mock_verify
    ):
        mock_verify.return_value = {
            "sub": "123456789012345678901",
            "email": "student@gmail.com",
            "email_verified": True,
            "name": "Ahmad Student",
            "aud": "test-google-client-id",
            "iss": "https://accounts.google.com",
        }

        def login():
            return self.client.post(
                "/api/google-login/",
                {"id_token": "fake-google-token"},
                format="json",
                HTTP_X_GATEWAY_SECRET="test-gateway-secret",
            )

        response = login()
        self.assertEqual(response.status_code, 200)

        user = User.objects.get(email="student@gmail.com")
        student = Student.objects.get(user_id=user)

        self.assertEqual(user.role, User.Role.STUDENT)
        self.assertEqual(user.google_sub, "123456789012345678901")
        self.assertFalse(is_password_usable(user.password))

        payload = decode_jwt(response.data["token"])

        self.assertEqual(payload["sub"], str(user.user_id))
        self.assertEqual(payload["student_id"], str(student.student_id))

        response = login()

        self.assertEqual(response.status_code, 200)
        self.assertEqual(User.objects.filter(email=user.email).count(), 1)
        self.assertEqual(Student.objects.filter(user_id=user).count(), 1)
        self.assertEqual(
            response.data["student"]["student_id"],
            str(student.student_id),
        )

    @patch("google.oauth2.id_token.verify_oauth2_token")
    def test_links_existing_student(self, mock_verify):
        user = User(
            username="existing_student",
            email="existing@gmail.com",
        )
        user.set_password("LocalPassword123!")
        user.save()

        student = Student.objects.create(user_id=user)

        mock_verify.return_value = {
            "sub": "existing-google-sub",
            "email": user.email,
            "email_verified": True,
        }

        response = self.client.post(
            "/api/google-login/",
            {"id_token": "fake-token"},
            format="json",
            HTTP_X_GATEWAY_SECRET="test-gateway-secret",
        )

        self.assertEqual(response.status_code, 200)

        user.refresh_from_db()

        self.assertEqual(user.google_sub, "existing-google-sub")
        self.assertTrue(user.check_password("LocalPassword123!"))
        self.assertEqual(
            response.data["student"]["student_id"],
            str(student.student_id),
        )

    @patch("google.oauth2.id_token.verify_oauth2_token")
    def test_rejects_ineligible_accounts(self, mock_verify):
        cases = [
            (User.Role.STUDENT, False, None, 401),
            (User.Role.ADMIN, True, None, 403),
            (User.Role.MAIN_ADMIN, True, None, 403),
            (User.Role.STUDENT, True, "other-google-sub", 409),
        ]

        for index, (role, active, google_sub, expected) in enumerate(cases):
            with self.subTest(role=role, active=active):
                user = User.objects.create(
                    username=f"user_{index}",
                    email=f"user_{index}@gmail.com",
                    role=role,
                    is_active=active,
                    google_sub=google_sub,
                    password="!",
                )

                if role == User.Role.STUDENT:
                    Student.objects.create(user_id=user)

                mock_verify.return_value = {
                    "sub": f"google-sub-{index}",
                    "email": user.email,
                    "email_verified": True,
                }

                response = self.client.post(
                    "/api/google-login/",
                    {"id_token": "fake-token"},
                    format="json",
                    HTTP_X_GATEWAY_SECRET="test-gateway-secret",
                )

                self.assertEqual(response.status_code, expected)

                user.refresh_from_db()
                self.assertEqual(user.google_sub, google_sub)

    @patch("google.oauth2.id_token.verify_oauth2_token")
    def test_rejects_invalid_google_token(self, mock_verify):
        mock_verify.side_effect = ValueError("Invalid token")

        response = self.client.post(
            "/api/google-login/",
            {"id_token": "invalid-token"},
            format="json",
            HTTP_X_GATEWAY_SECRET="test-gateway-secret",
        )

        self.assertEqual(response.status_code, 401)