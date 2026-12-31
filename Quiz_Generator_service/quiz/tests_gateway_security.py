import uuid

from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from .gateway_test_helpers import TEST_GATEWAY_SECRET


@override_settings(GATEWAY_SECRET=TEST_GATEWAY_SECRET)
class GatewaySecurityTests(TestCase):


    def test_non_ascii_gateway_secret_is_rejected(self):
        response = self.client.get(
            self.url,
            HTTP_X_GATEWAY_SECRET="invalid-\u00e9",
            HTTP_X_STUDENT_ID=self.student_id,
        )
        self.assertEqual(response.status_code, 403)

    def setUp(self):
        self.client = APIClient()
        self.url = "/quiz/mine/"
        self.student_id = str(uuid.uuid4())

    def test_direct_request_is_rejected(self):
        response = self.client.get(self.url)
        self.assertEqual(response.status_code, 403)

    def test_forged_student_id_is_rejected(self):
        response = self.client.get(
            self.url,
            HTTP_X_STUDENT_ID=self.student_id,
        )
        self.assertEqual(response.status_code, 403)

    def test_invalid_gateway_secret_is_rejected(self):
        response = self.client.get(
            self.url,
            HTTP_X_GATEWAY_SECRET="invalid-secret",
            HTTP_X_STUDENT_ID=self.student_id,
        )
        self.assertEqual(response.status_code, 403)

    @override_settings(GATEWAY_SECRET=None)
    def test_missing_gateway_configuration_is_rejected(self):
        response = self.client.get(
            self.url,
            HTTP_X_GATEWAY_SECRET=TEST_GATEWAY_SECRET,
            HTTP_X_STUDENT_ID=self.student_id,
        )
        self.assertEqual(response.status_code, 403)

    def test_valid_secret_without_student_id(self):
        response = self.client.get(
            self.url,
            HTTP_X_GATEWAY_SECRET=TEST_GATEWAY_SECRET,
        )
        self.assertEqual(response.status_code, 400)

    def test_valid_secret_with_invalid_student_id(self):
        response = self.client.get(
            self.url,
            HTTP_X_GATEWAY_SECRET=TEST_GATEWAY_SECRET,
            HTTP_X_STUDENT_ID="invalid-uuid",
        )
        self.assertEqual(response.status_code, 400)

    def test_valid_gateway_request_is_accepted(self):
        response = self.client.get(
            self.url,
            HTTP_X_GATEWAY_SECRET=TEST_GATEWAY_SECRET,
            HTTP_X_STUDENT_ID=self.student_id,
        )
        self.assertEqual(response.status_code, 200)
