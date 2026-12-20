from rest_framework.exceptions import AuthenticationFailed, PermissionDenied

from .jwt_utils import get_user_from_token
from .models import User, AdminAuditLog
from .audit_utils import create_audit_log


def _deny_permission(
    user, reason, audit_action, target_type, target_id
):
    if audit_action is not None:
        create_audit_log(
            actor=user,
            action=audit_action,
            status=AdminAuditLog.Status.FAILED,
            target_type=target_type,
            target_id=target_id,
            reason=reason,
        )

    raise PermissionDenied(reason)


def require_admin_permission(
    request,
    permission_code,
    *,
    audit_action=None,
    target_type=None,
    target_id=None,
):
    user = get_user_from_token(request)

    if user is None:
        raise AuthenticationFailed("Authentication required")

    if user.role not in (User.Role.ADMIN, User.Role.MAIN_ADMIN):
        _deny_permission(
            user, "Admin access required",
            audit_action, target_type, target_id,
        )

    if user.must_change_password:
        raise PermissionDenied("Password change required")

    if user.role == User.Role.MAIN_ADMIN:
        return user

    if not user.admin_permissions.filter(code=permission_code).exists():
        _deny_permission(
            user, "Insufficient permissions",
            audit_action, target_type, target_id,
        )

    return user


def require_main_admin(
    request,
    *,
    audit_action=None,
    target_type=None,
    target_id=None,
):
    user = get_user_from_token(request)

    if user is None:
        raise AuthenticationFailed("Authentication required")

    if user.role != User.Role.MAIN_ADMIN:
        _deny_permission(
            user, "Main Admin access required",
            audit_action, target_type, target_id,
        )

    if user.must_change_password:
        raise PermissionDenied("Password change required")

    return user