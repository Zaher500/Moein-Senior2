from unittest.mock import patch

from django.test import override_settings
from rest_framework.test import APITestCase

from account.models import User, Student
from account.auth import create_jwt_for_user


@override_settings(
    GATEWAY_SECRET="test-gateway-secret",
    JWT_SECRET="test-jwt-secret",
    JWT_ALGORITHM="HS256",
    JWT_EXP_DELTA_SECONDS=3600,
)
class DeleteAccountTests(APITestCase):

    @patch("account.views.requests.delete")
    def test_students_can_delete_account_without_password(self, mock_delete):
        mock_delete.return_value.status_code = 200

        for google_account in (False, True):
            with self.subTest(google_account=google_account):
                user = User(
                    username=f"delete_test_{google_account}",
                    email=f"delete_{google_account}@gmail.com",
                    google_sub="delete-test-sub" if google_account else None,
                )

                user.set_password(
                    None if google_account else "LocalPassword123!"
                )
                user.save()

                student = Student.objects.create(user_id=user)
                token = create_jwt_for_user(user, student=student)

                response = self.client.delete(
                    "/api/delete/",
                    HTTP_AUTHORIZATION=f"Bearer {token}",
                    HTTP_X_GATEWAY_SECRET="test-gateway-secret",
                )

                self.assertEqual(response.status_code, 200)

                self.assertFalse(
                    User.objects.filter(user_id=user.user_id).exists()
                )
                self.assertFalse(
                    Student.objects.filter(student_id=student.student_id).exists()
                )