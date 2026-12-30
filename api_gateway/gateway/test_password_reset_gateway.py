from unittest.mock import patch

from django.conf import settings
from django.http import JsonResponse
from django.test import RequestFactory, SimpleTestCase, override_settings

from gateway.middleware.jwt_auth import JWTAuthMiddleware
from gateway.middleware.request_router import RequestRouterMiddleware


@override_settings(
    SERVICES={**settings.SERVICES, "account": "http://account.test"},
    GATEWAY_SECRET="test-gateway-secret",
)
class PasswordResetGatewayTests(SimpleTestCase):

    @patch("gateway.middleware.request_router.requests.request")
    def test_password_reset_endpoints_are_public_and_forwarded(
        self, mock_request
    ):
        cases = [
            (
                "/api/forgot-password/",
                {"email": "student@example.com"},
                202,
            ),
            (
                "/api/reset-password/",
                {
                    "email": "student@example.com",
                    "otp": "123456",
                    "new_password": "FreshRiver!6398",
                    "confirm_password": "FreshRiver!6398",
                },
                200,
            ),
        ]

        for path, payload, status_code in cases:
            with self.subTest(path=path):
                mock_request.reset_mock()

                mock_request.return_value.status_code = status_code
                mock_request.return_value.content = b'{"message": "Success"}'
                mock_request.return_value.headers = {
                    "Content-Type": "application/json"
                }

                request = RequestFactory().post(
                    path,
                    data=payload,
                    content_type="application/json",
                )

                router = RequestRouterMiddleware(
                    lambda request: JsonResponse({}, status=404)
                )

                middleware = JWTAuthMiddleware(router)
                response = middleware(request)

                self.assertEqual(response.status_code, status_code)

                mock_request.assert_called_once()

                arguments = mock_request.call_args.kwargs

                self.assertEqual(
                    arguments["url"],
                    f"http://account.test{path}",
                )

                self.assertEqual(arguments["json"], payload)