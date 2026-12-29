import requests

from django.conf import settings
from rest_framework.response import Response


def get_user_from_headers(request):
    user_id = request.META.get("HTTP_X_USER_ID")

    if not user_id:
        return None

    return {
        "user_id": user_id
    }


def require_main_admin(request):
    auth_header = request.headers.get("Authorization", "")
    parts = auth_header.split()

    if len(parts) != 2 or parts[0].lower() != "bearer":
        return Response(
            {"error": "Authentication required"},
            status=401,
        )

    account_url = settings.ACCOUNT_SERVICE_URL.rstrip("/")
    internal_secret = settings.INTERNAL_SERVICE_SECRET

    if not account_url or not internal_secret:
        return Response(
            {"error": "Authorization service not configured"},
            status=503,
        )

    try:
        response = requests.post(
            f"{account_url}/api/internal/token/validate/",
            headers={
                "Authorization": auth_header,
                "X-INTERNAL-SERVICE-SECRET": internal_secret,
            },
            timeout=5,
            allow_redirects=False,
        )

    except requests.RequestException:
        return Response(
            {"error": "Authorization service unavailable"},
            status=503,
        )

    if response.status_code == 401:
        return Response(
            {"error": "Invalid or revoked token"},
            status=401,
        )

    if response.status_code != 200:
        return Response(
            {"error": "Token validation unavailable"},
            status=503,
        )

    try:
        data = response.json()
    except ValueError:
        return Response(
            {"error": "Invalid validation response"},
            status=503,
        )

    if (
        not isinstance(data, dict)
        or data.get("valid") is not True
        or not isinstance(data.get("user_id"), str)
        or not data.get("user_id")
        or data.get("role") not in ("STUDENT", "ADMIN", "MAIN_ADMIN")
        or not isinstance(data.get("must_change_password"), bool)
    ):
        return Response(
            {"error": "Token validation failed"},
            status=503,
        )

    if data["role"] != "MAIN_ADMIN":
        return Response(
            {"error": "Main Admin access required"},
            status=403,
        )

    if data["must_change_password"]:
        return Response(
            {"error": "Password change required"},
            status=403,
        )

    return None