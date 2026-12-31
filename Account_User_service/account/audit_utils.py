from .models import AdminAuditLog


AUDIT_FIELDS = (
    "username",
    "email",
    "phone",
    "role",
    "is_active",
    "must_change_password",
    "permissions",
    "student_id",
    "course_id",
    "lecture_id",
    "course_name",
    "course_teacher",
    "lecture_name",
)


def get_changes(before, after):
    changes = {}

    for field in AUDIT_FIELDS:
        old_value = before.get(field)
        new_value = after.get(field)

        if old_value != new_value:
            changes[field] = {
                "before": old_value,
                "after": new_value,
            }

    return changes


def create_audit_log(
    *,
    actor,
    action,
    status,
    target_type,
    target_id=None,
    target_username=None,
    before=None,
    after=None,
    reason="",
):
    changes = {}

    if status == AdminAuditLog.Status.SUCCESS:
        changes = get_changes(before or {}, after or {})

        if not changes:
            return None

        reason = ""

    elif status != AdminAuditLog.Status.FAILED:
        raise ValueError("Invalid audit status")

    return AdminAuditLog.objects.create(
        action=action,
        status=status,
        actor_id=actor.user_id,
        actor_username=actor.username,
        actor_role=actor.role,
        target_type=target_type,
        target_id=target_id,
        target_username=target_username,
        changes=changes,
        reason=reason,
    )