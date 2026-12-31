from django.test import override_settings
from rest_framework.test import APIClient


TEST_GATEWAY_SECRET = "quiz-test-gateway-secret"


class GatewayAPIClient(APIClient):
    def __init__(self, *args, **kwargs):
        kwargs.setdefault(
            "HTTP_X_GATEWAY_SECRET",
            TEST_GATEWAY_SECRET,
        )
        super().__init__(*args, **kwargs)


gateway_test_settings = override_settings(
    GATEWAY_SECRET=TEST_GATEWAY_SECRET,
)