import secrets
from uuid import UUID

from django.conf import settings

from rest_framework.decorators import (
    api_view,
    authentication_classes,
    permission_classes,
)
from rest_framework.exceptions import AuthenticationFailed
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from .models import AdminAuditLog
from .authorization import require_admin_permission
from .audit_utils import create_audit_log
from .course_audit_config import COURSE_AUDIT_SUCCESS_RULES


def valid_snapshot(snapshot, target_type, target_id):
    if not isinstance(snapshot, dict):
        return False

    if not snapshot:
        return True

    if target_type == AdminAuditLog.TargetType.COURSE:
        allowed_fields = {
            "course_id",
            "student_id",
            "course_name",
            "course_teacher",
        }
        target_field = "course_id"
    else:
        allowed_fields = {
            "lecture_id",
            "course_id",
            "student_id",
            "lecture_name",
        }
        target_field = "lecture_id"

    if set(snapshot) != allowed_fields:
        return False

    for field, value in snapshot.items():
        if field.endswith("_id"):
            try:
                if not isinstance(value, str):
                    return False

                parsed = UUID(value)

                if field == target_field and parsed != target_id:
                    return False

            except ValueError:
                return False

        elif field == "course_teacher":
            if value is not None and (
                not isinstance(value, str) or len(value) > 100
            ):
                return False

        elif not isinstance(value, str) or not value.strip() or len(value) > 200:
            return False

    return True


@api_view(["POST"])
@authentication_classes([])
@permission_classes([AllowAny])
def create_internal_course_audit_log(request):
    expected_secret = settings.INTERNAL_SERVICE_SECRET

    provided_secret = request.headers.get(
        "X-INTERNAL-SERVICE-SECRET", ""
    )

    if not expected_secret:
        return Response(
            {"detail": "Internal auditing not configured"},
            status=503,
        )

    if not provided_secret or not secrets.compare_digest(
        provided_secret.encode(),
        expected_secret.encode(),
    ):
        return Response(
            {"detail": "Forbidden"},
            status=403,
        )

    if not isinstance(request.data, dict):
        return Response(
            {"detail": "Invalid request body"},
            status=400,
        )

    action = request.data.get("action")

    rule = (
        COURSE_AUDIT_SUCCESS_RULES.get(action)
        if isinstance(action, str)
        else None
    )

    if rule is None:
        return Response(
            {"detail": "Invalid audit action"},
            status=400,
        )

    permission, target_type = rule

    try:
        target_id = UUID(str(request.data.get("target_id")))
    except ValueError:
        return Response(
            {"detail": "Invalid target ID"},
            status=400,
        )

    before = request.data.get("before")
    after = request.data.get("after")

    if (
        not valid_snapshot(before, target_type, target_id)
        or not valid_snapshot(after, target_type, target_id)
    ):
        return Response(
            {"detail": "Invalid audit data"},
            status=400,
        )

    if action.startswith("CREATE_"):
        valid_operation = not before and bool(after)

    elif action.startswith("DELETE_"):
        valid_operation = bool(before) and not after

    else:
        valid_operation = bool(before) and bool(after)

    if not valid_operation:
        return Response(
            {"detail": "Invalid audit operation"},
            status=400,
        )

    try:
        actor = require_admin_permission(
            request,
            permission,
        )
    except AuthenticationFailed as exc:
        return Response(
            {"detail": str(exc.detail)},
            status=401,
            headers={"WWW-Authenticate": "Bearer"},
        )

    log = create_audit_log(
        actor=actor,
        action=action,
        status=AdminAuditLog.Status.SUCCESS,
        target_type=target_type,
        target_id=target_id,
        before=before,
        after=after,
    )

    if log is None:
        return Response({"logged": False})

    return Response(
        {"logged": True, "id": log.id},
        status=201,
    )