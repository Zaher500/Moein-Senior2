import logging
import re
import requests

from django.conf import settings


logger = logging.getLogger(__name__)

UUID_PATTERN = (
    r"[0-9a-fA-F]{8}-"
    r"[0-9a-fA-F]{4}-"
    r"[0-9a-fA-F]{4}-"
    r"[0-9a-fA-F]{4}-"
    r"[0-9a-fA-F]{12}"
)

UPLOAD_ROUTES = {
    rf"/api/courses/{UUID_PATTERN}/lectures/upload/?": "COURSE",
    rf"/api/chat/sessions/{UUID_PATTERN}/attachments/upload/?": "CHATBOT",
    r"/stt/upload/?": "STT",
    r"/api/quiz/generate/file/?": "QUIZ",
}


def get_upload_service(path, *, include_admin=False):
    if include_admin and re.fullmatch(
        rf"/api/courses/admin/{UUID_PATTERN}/lectures/?",
        path,
    ):
        return "COURSE"

    for pattern, service in UPLOAD_ROUTES.items():
        if re.fullmatch(pattern, path):
            return service

    return None


def get_uploaded_files(request):
    files = []

    for _, uploaded_files in request.FILES.lists():
        for uploaded_file in uploaded_files:
            files.append({
                "name": uploaded_file.name[:255],
                "size": uploaded_file.size,
                "content_type": (uploaded_file.content_type or "")[:255],
            })

    return files


def send_upload_audit(payload):
    account_url = settings.SERVICES.get(
        "account", ""
    ).rstrip("/")

    internal_secret = getattr(
        settings, "INTERNAL_SERVICE_SECRET", ""
    )

    if not account_url or not internal_secret:
        logger.warning("Upload audit service not configured")
        return

    response = requests.post(
        f"{account_url}/api/internal/student-upload-audit-logs/",
        json=payload,
        headers={
            "X-INTERNAL-SERVICE-SECRET": internal_secret,
        },
        timeout=3,
        allow_redirects=False,
    )

    if response.status_code != 201:
        logger.warning(
            "Failed to save upload audit log: HTTP %s",
            response.status_code,
        )


class StudentUploadAuditMiddleware:

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):

        if (
            request.method != "POST"
            or getattr(request, "role", None) != "STUDENT"
            or not getattr(request, "user_id", None)
            or not getattr(request, "student_id", None)
        ):
            return self.get_response(request)

        service = get_upload_service(request.path)

        if not service:
            return self.get_response(request)

        response = self.get_response(request)

        try:
            try:
                files = get_uploaded_files(request)
            except Exception:
                logger.warning("Could not read upload file metadata")
                files = []

            status_code = response.status_code
            success = 200 <= status_code < 300

            if success:
                reason = ""
            elif getattr(request, "upload_rejection_reason", None):
                reason = request.upload_rejection_reason
            elif status_code >= 500:
                reason = "SERVICE_ERROR"
            else:
                reason = "UPLOAD_REJECTED"

            payload = {
                "user_id": str(request.user_id),
                "student_id": str(request.student_id),
                "service": service,
                "files": files,
                "status": "SUCCESS" if success else "FAILED",
                "status_code": status_code,
                "reason": reason,
            }

            send_upload_audit(payload)

        except Exception:
            logger.warning("Failed to save student upload audit log")

        return response