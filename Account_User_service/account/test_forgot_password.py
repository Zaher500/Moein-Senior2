from unittest.mock import patch

from django.test import SimpleTestCase
from rest_framework.test import APIRequestFactory

from .password_reset_views import forgot_password


class ForgotPasswordTests(SimpleTestCase):

    def setUp(self):
        self.factory = APIRequestFactory()

    @patch("account.password_reset_views.publish_password_reset_request")
    def test_valid_email_queues_request(self, publish):
        request = self.factory.post(
            "/api/forgot-password/",
            {"email": "student@example.com"},
            format="json",
        )

        response = forgot_password(request)

        self.assertEqual(response.status_code, 202)
        publish.assert_called_once_with("student@example.com")

    @patch("account.password_reset_views.publish_password_reset_request")
    def test_invalid_email_is_rejected(self, publish):
        request = self.factory.post(
            "/api/forgot-password/",
            {"email": "invalid-email"},
            format="json",
        )

        response = forgot_password(request)

        self.assertEqual(response.status_code, 400)
        publish.assert_not_called()

    @patch("account.password_reset_views.publish_password_reset_request")
    def test_queue_unavailable(self, publish):
        publish.side_effect = ConnectionError()

        request = self.factory.post(
            "/api/forgot-password/",
            {"email": "student@example.com"},
            format="json",
        )

        response = forgot_password(request)

        self.assertEqual(response.status_code, 503)