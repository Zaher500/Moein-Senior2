import secrets
import requests

from django.conf import settings
from rest_framework.response import Response


def require_admin_permission(request, permission, *, audit_action, target_id):
    gateway_secret = settings.GATEWAY_SECRET

    provided_secret = request.headers.get(
        "X-GATEWAY-SECRET", ""
    )

    if not gateway_secret:
        return None, Response(
            {"error": "Gateway authorization not configured"},
            status=503,
        )

    if not provided_secret or not secrets.compare_digest(
        provided_secret.encode(),
        gateway_secret.encode(),
    ):
        return None, Response(
            {"error": "Direct access forbidden"},
            status=403,
        )

    auth_header = request.headers.get("Authorization", "")
    parts = auth_header.split()

    if len(parts) != 2 or parts[0].lower() != "bearer":
        return None, Response(
            {"error": "Authentication required"},
            status=401,
        )

    account_url = settings.SERVICES.get(
        "account", ""
    ).rstrip("/")

    internal_secret = settings.INTERNAL_SERVICE_SECRET

    if not account_url or not internal_secret:
        return None, Response(
            {"error": "Authorization service not configured"},
            status=503,
        )

    try:
        response = requests.post(
            f"{account_url}/api/internal/admin/authorize/",
            headers={
                "Authorization": auth_header,
                "X-INTERNAL-SERVICE-SECRET": internal_secret,
            },
            json={
                "permission": permission,
                "audit_action": audit_action,
                "target_id": str(target_id),
            },
            timeout=5,
            allow_redirects=False,
        )
    except requests.RequestException:
        return None, Response(
            {"error": "Authorization service unavailable"},
            status=503,
        )

    if response.status_code == 401:
        return None, Response(
            {"error": "Invalid or revoked token"},
            status=401,
        )

    if response.status_code == 403:
        return None, Response(
            {"error": "Insufficient permissions"},
            status=403,
        )

    if response.status_code != 200:
        return None, Response(
            {"error": "Authorization unavailable"},
            status=503,
        )

    try:
        data = response.json()
    except ValueError:
        data = None

    if (
        not isinstance(data, dict)
        or data.get("authorized") is not True
        or data.get("permission") != permission
        or not isinstance(data.get("user_id"), str)
        or not data["user_id"]
    ):
        return None, Response(
            {"error": "Invalid authorization response"},
            status=503,
        )

    return data["user_id"], None