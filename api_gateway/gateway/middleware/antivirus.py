from django.conf import settings

from gateway.antivirus import scan_file

from .file_validation import reject_upload
from .student_upload_audit import get_upload_service


ERROR_RESPONSES = {
    "MALICIOUS_FILE": ("Malicious file detected", 422),
    "SUSPICIOUS_FILE": ("Suspicious file detected", 422),
    "ANTIVIRUS_TIMEOUT": ("Antivirus scan timed out", 504),
    "ANTIVIRUS_UNAVAILABLE": ("Antivirus service unavailable", 503),
}


class AntivirusMiddleware:

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        if request.method != "POST" or not get_upload_service(request.path, include_admin=True):
            return self.get_response(request)

        file = next(iter(request.FILES.values()), None)

        if file is None:
            return reject_upload(
                request, "FILE_REQUIRED", "File is required", 400
            )

        if not settings.ANTIVIRUS_ENABLED:
            return self.get_response(request)

        reason = scan_file(file)

        if reason is None:
            return self.get_response(request)

        if reason not in ERROR_RESPONSES:
            reason = "ANTIVIRUS_UNAVAILABLE"

        message, status = ERROR_RESPONSES[reason]

        return reject_upload(request, reason, message, status)