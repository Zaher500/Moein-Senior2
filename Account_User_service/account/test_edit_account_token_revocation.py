from unittest.mock import patch

from django.contrib.auth.hashers import make_password
from django.test import TestCase
from rest_framework.test import APIRequestFactory

from .models import User, Student
from .views import edit_account


class EditAccountTokenRevocationTests(TestCase):

    @patch("account.views.get_user_from_token")
    def test_revoked_token_cannot_edit_account(self, get_user):
        user = User.objects.create(
            username="test_student",
            email="student@example.com",
            password=make_password("OldPassword123!"),
            role=User.Role.STUDENT,
        )

        Student.objects.create(user_id=user)

        # Simulate a successful password reset after authentication
        User.objects.filter(user_id=user.user_id).update(
            password=make_password("FreshRiver!6398"),
            token_version=2,
        )

        # The earlier request still has the old User object
        get_user.return_value = user

        request = APIRequestFactory().patch(
            "/api/edit/",
            {"phone": "0912345678"},
            format="json",
        )

        response = edit_account(request)

        self.assertEqual(response.status_code, 401)

        user.refresh_from_db()

        self.assertEqual(user.token_version, 2)
        self.assertTrue(user.check_password("FreshRiver!6398"))