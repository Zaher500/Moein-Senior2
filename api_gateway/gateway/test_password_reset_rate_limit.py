from django.core.cache import cache
from django.http import JsonResponse
from django.test import RequestFactory, SimpleTestCase

from gateway.middleware.password_reset_rate_limit import (
    PasswordResetRateLimitMiddleware,
)


class PasswordResetRateLimitTests(SimpleTestCase):

    def setUp(self):
        cache.clear()

        self.factory = RequestFactory()

        self.middleware = PasswordResetRateLimitMiddleware(
            lambda request: JsonResponse({"success": True})
        )

    def tearDown(self):
        cache.clear()

    def send_request(self, path, ip="192.0.2.10"):
        request = self.factory.post(
            path,
            REMOTE_ADDR=ip,
        )

        return self.middleware(request)

    def test_forgot_password_rate_limit(self):
        for _ in range(20):
            response = self.send_request("/api/forgot-password/")
            self.assertEqual(response.status_code, 200)

        response = self.send_request("/api/forgot-password/")
        self.assertEqual(response.status_code, 429)

        # Another IP is not blocked
        response = self.send_request(
            "/api/forgot-password/",
            ip="192.0.2.20",
        )

        self.assertEqual(response.status_code, 200)

    def test_reset_password_rate_limit(self):
        for _ in range(30):
            response = self.send_request("/api/reset-password/")
            self.assertEqual(response.status_code, 200)

        response = self.send_request("/api/reset-password/")
        self.assertEqual(response.status_code, 429)

    def test_other_endpoints_are_not_limited(self):
        for _ in range(40):
            response = self.send_request("/api/login/")
            self.assertEqual(response.status_code, 200)