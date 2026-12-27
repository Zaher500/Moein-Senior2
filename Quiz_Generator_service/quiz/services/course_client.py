import os
from email.message import Message
from io import BytesIO

import requests
from django.conf import settings

from .generation_errors import CourseUnavailableError


def fetch_lecture_file(request, lecture_id):
    course_service_url = os.getenv(
        'COURSE_SERVICE_URL',
        'http://localhost:8002'
    )
    url = f"{course_service_url}/api/lectures/{lecture_id}/file/"

    headers = {}

    auth_header = request.headers.get('Authorization')
    student_id = request.headers.get('X-Student-ID')

    if auth_header:
        headers['Authorization'] = auth_header

    if student_id:
        headers['X-Student-ID'] = student_id

    try:
        response = requests.get(
            url,
            headers=headers,
            stream=True,
            timeout=(
                settings.QUIZ_COURSE_CONNECT_TIMEOUT,
                settings.QUIZ_COURSE_READ_TIMEOUT,
            ),
        )
        response.raise_for_status()

        disposition = Message()
        disposition["Content-Disposition"] = (
            response.headers.get("content-disposition", "")
        )

        filename = disposition.get_filename()

        if not filename:
            content_type = response.headers.get(
                "content-type", ""
            ).split(";", 1)[0].strip().lower()

            extensions = {
                "application/pdf": ".pdf",
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
                "application/vnd.openxmlformats-officedocument.presentationml.presentation": ".pptx",
                "application/msword": ".doc",
            }

            extension = extensions.get(content_type, ".pdf")
            filename = f"lecture_{lecture_id}{extension}"

        file_obj = BytesIO(response.content)
        file_obj.name = filename

        return file_obj, filename

    except requests.RequestException as e:
        raise CourseUnavailableError(
            "Failed to fetch lecture file from Course Service"
        ) from e


def fetch_course_lectures(request, course_id):
    course_service_url = os.getenv(
        'COURSE_SERVICE_URL',
        'http://localhost:8002'
    ).rstrip('/')

    url = (
        f"{course_service_url}/api/courses/"
        f"{course_id}/lectures/"
    )

    headers = {}

    auth_header = request.headers.get('Authorization')
    student_id = request.headers.get('X-Student-ID')

    if auth_header:
        headers['Authorization'] = auth_header

    if student_id:
        headers['X-Student-ID'] = student_id

    try:
        response = requests.get(
            url,
            headers=headers,
            timeout=(5, 30)
        )
        response.raise_for_status()
        data = response.json()

    except requests.RequestException as e:
        raise CourseUnavailableError(
            "Failed to fetch course lectures from Course Service"
        ) from e

    except ValueError as e:
        raise ValueError(
            "Course Service returned invalid JSON"
        ) from e

    if (
        not isinstance(data, dict)
        or not isinstance(data.get('course'), dict)
        or not isinstance(data.get('lectures'), list)
        or str(data['course'].get('course_id')) != str(course_id)
    ):
        raise ValueError(
            "Course Service returned an invalid lectures response"
        )

    return data['lectures']
