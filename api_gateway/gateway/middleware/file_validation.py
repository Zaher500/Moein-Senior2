from pathlib import Path
from zipfile import ZipFile, BadZipFile

from django.conf import settings
from django.core.exceptions import (
    RequestDataTooBig,
    TooManyFieldsSent,
    TooManyFilesSent,
)
from django.http import JsonResponse
from django.http.multipartparser import MultiPartParserError

from .student_upload_audit import get_upload_service


MB = 1024 * 1024

UPLOAD_RULES = {
    "COURSE": {
        "field": "file",
        "extensions": {".pdf", ".docx", ".pptx"},
        "max_size": 50 * MB,
    },
    "CHATBOT": {
        "field": "file",
        "extensions": {".pdf", ".png", ".jpg", ".jpeg"},
        "max_size": 15 * MB,
    },
    "QUIZ": {
        "field": "file",
        "extensions": {".pdf", ".docx", ".pptx"},
        "max_size": 20 * MB,
    },
    "STT": {
        "field": "audio",
        "extensions": {
            ".mp3", ".wav", ".m4a",
            ".ogg", ".webm", ".flac",
        },
        "max_size": 100 * MB,
    },
}


def has_valid_signature(file, extension):
    try:
        file.seek(0)
        header = file.read(4096)

        if extension in {".docx", ".pptx"}:
            if not header.startswith(b"PK\x03\x04"):
                return False

            with ZipFile(file) as archive:
                names = set(archive.namelist())

                required = (
                    "word/document.xml"
                    if extension == ".docx"
                    else "ppt/presentation.xml"
                )

                return (
                    "[Content_Types].xml" in names
                    and required in names
                )

        if extension == ".pdf":
            return header.startswith(b"%PDF-")

        if extension == ".png":
            return header.startswith(b"\x89PNG\r\n\x1a\n")

        if extension in {".jpg", ".jpeg"}:
            return header.startswith(b"\xff\xd8\xff")

        if extension == ".mp3":
            return header.startswith(b"ID3") or (
                len(header) >= 4
                and header[0] == 0xFF
                and header[1] & 0xE0 == 0xE0
                and header[1] & 0x06 == 0x02
            )

        if extension == ".wav":
            return (
                header.startswith(b"RIFF")
                and header[8:12] == b"WAVE"
            )

        if extension == ".m4a":
            return header[4:8] == b"ftyp"

        if extension == ".ogg":
            return header.startswith(b"OggS")

        if extension == ".webm":
            return (
                header.startswith(b"\x1a\x45\xdf\xa3")
                and b"\x42\x82\x84webm" in header
            )

        if extension == ".flac":
            return header.startswith(b"fLaC")

        return False

    except (BadZipFile, OSError, ValueError):
        return False

    finally:
        file.seek(0)


def reject_upload(request, reason, message, status):
    request.upload_rejection_reason = reason

    return JsonResponse(
        {"error": message, "reason": reason},
        status=status,
    )


class FileValidationMiddleware:

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):

        service = get_upload_service(
            request.path, include_admin=True
        )

        if request.method != "POST" or not service:
            return self.get_response(request)

        rule = UPLOAD_RULES[service]

        if request.content_type != "multipart/form-data":
            return reject_upload(
                request, "INVALID_MULTIPART",
                "Invalid multipart request", 400,
            )

        try:
            files = request.FILES

        except TooManyFilesSent:
            return reject_upload(
                request, "INVALID_FILE_COUNT",
                "Exactly one file is required", 400,
            )

        except (
            MultiPartParserError,
            RequestDataTooBig,
            TooManyFieldsSent,
        ):
            return reject_upload(
                request, "INVALID_MULTIPART",
                "Invalid multipart request", 400,
            )

        file_count = sum(
            len(items) for _, items in files.lists()
        )

        if file_count == 0:
            return reject_upload(
                request, "FILE_REQUIRED",
                "File is required", 400,
            )

        if file_count != 1:
            return reject_upload(
                request, "INVALID_FILE_COUNT",
                "Exactly one file is required", 400,
            )

        if rule["field"] not in files:
            return reject_upload(
                request, "INVALID_FILE_FIELD",
                "Invalid file field", 400,
            )

        file = files[rule["field"]]

        if file.size == 0:
            return reject_upload(
                request, "EMPTY_FILE",
                "Uploaded file is empty", 400,
            )

        max_size = getattr(
            settings, "UPLOAD_MAX_FILE_SIZES", {}
        ).get(service, rule["max_size"])

        if file.size > max_size:
            return reject_upload(
                request, "FILE_TOO_LARGE",
                "File exceeds maximum allowed size", 413,
            )

        extension = Path(file.name).suffix.lower()

        if (
            extension not in rule["extensions"]
            or not has_valid_signature(file, extension)
        ):
            return reject_upload(
                request, "INVALID_FILE_TYPE",
                "Unsupported or invalid file type", 415,
            )

        return self.get_response(request)