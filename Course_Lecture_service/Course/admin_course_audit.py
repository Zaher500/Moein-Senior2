import logging
import requests

from django.conf import settings
from django.db import transaction


logger = logging.getLogger(__name__)


def course_snapshot(course):
    return {
        "course_id": str(course.course_id),
        "student_id": str(course.student_id),
        "course_name": course.course_name,
        "course_teacher": course.course_teacher,
    }


def lecture_snapshot(lecture):
    return {
        "lecture_id": str(lecture.lecture_id),
        "course_id": str(lecture.course_id.course_id),
        "student_id": str(lecture.student_id),
        "lecture_name": lecture.lecture_name,
    }


def send_admin_audit_log(
    request,
    action,
    target_id,
    before=None,
    after=None,
):
    before = before or {}
    after = after or {}

    if before == after:
        return

    account_url = settings.SERVICES.get(
        "account", ""
    ).rstrip("/")

    internal_secret = settings.INTERNAL_SERVICE_SECRET
    auth_header = request.headers.get("Authorization", "")

    if not account_url or not internal_secret or not auth_header:
        logger.warning("Admin audit service not configured")
        return

    payload = {
        "action": action,
        "target_id": str(target_id),
        "before": before,
        "after": after,
    }

    def send():
        try:
            response = requests.post(
                f"{account_url}/api/internal/admin/course-audit-logs/",
                headers={
                    "Authorization": auth_header,
                    "X-INTERNAL-SERVICE-SECRET": internal_secret,
                },
                json=payload,
                timeout=5,
                allow_redirects=False,
            )

            if response.status_code not in (200, 201):
                logger.warning(
                    "Admin audit failed: HTTP %s",
                    response.status_code,
                )

        except requests.RequestException:
            logger.warning("Admin audit service unavailable")

    transaction.on_commit(send)