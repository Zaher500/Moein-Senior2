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
class GoogleLoginGatewayTests(SimpleTestCase):

    @patch("gateway.middleware.request_router.requests.request")
    def test_google_login_is_public_and_forwarded(self, mock_request):
        mock_request.return_value.status_code = 200
        mock_request.return_value.content = b'{"token": "moein-token"}'
        mock_request.return_value.headers = {
            "Content-Type": "application/json"
        }

        request = RequestFactory().post(
            "/api/google-login/",
            data={"id_token": "fake-google-token"},
            content_type="application/json",
        )

        router = RequestRouterMiddleware(
            lambda request: JsonResponse({}, status=404)
        )

        middleware = JWTAuthMiddleware(router)

        response = middleware(request)

        self.assertEqual(response.status_code, 200)

        mock_request.assert_called_once()

        arguments = mock_request.call_args.kwargs

        self.assertEqual(
            arguments["url"],
            "http://account.test/api/google-login/",
        )
        self.assertEqual(
            arguments["json"],
            {"id_token": "fake-google-token"},
        )