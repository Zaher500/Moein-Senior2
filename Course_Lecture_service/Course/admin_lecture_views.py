from django.db import transaction
from django.shortcuts import get_object_or_404

from rest_framework.decorators import (
    api_view,
    authentication_classes,
    permission_classes,
)
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from .models import Course, Lecture
from .serializers import (
    LectureSerializer,
    LectureCreateSerializer,
)
from .admin_authorization import require_admin_permission
from .services.rag_client import (
    RAGClientError,
    delete_lecture_chunks,
)
from .views import (
    _delete_lecture_file,
    _rag_unavailable_response,
    refresh_lecture_summary_status,
)

from pathlib import Path
from django.conf import settings
from django.http import FileResponse

from .admin_lecture_upload import create_admin_lecture
from .admin_course_views import get_student_info

from .admin_course_audit import (
    lecture_snapshot,
    send_admin_audit_log,
)

def get_lecture_file_path(lecture):
    filename = lecture.file_name

    if not filename or "/" in filename or "\\" in filename:
        return None

    media_root = Path(settings.MEDIA_ROOT).resolve()

    folder = (
        media_root
        / str(lecture.student_id)
        / str(lecture.course_id.course_id)
    ).resolve()

    file_path = (folder / filename).resolve()

    if (
        media_root not in folder.parents
        or file_path.parent != folder
        or not file_path.is_file()
    ):
        return None

    return file_path


def serialize_lecture(lecture):
    data = LectureSerializer(lecture).data

    has_file = get_lecture_file_path(lecture) is not None

    data["has_file"] = has_file
    data["file_url"] = (
        f"/api/courses/admin/{lecture.course_id.course_id}"
        f"/lectures/{lecture.lecture_id}/file/"
        if has_file else None
    )

    return data


@api_view(["GET", "POST"])
@authentication_classes([])
@permission_classes([AllowAny])
def admin_course_lectures(request, course_id):
    permission = (
        "VIEW_COURSES"
        if request.method == "GET"
        else "CREATE_COURSES"
    )

    _, error = require_admin_permission(
        request,
        permission,
        audit_action=(
            "LIST_COURSE_LECTURES"
            if request.method == "GET"
            else "CREATE_LECTURE"
        ),
        target_id=course_id,
    )

    if error is not None:
        return error

    course = get_object_or_404(
        Course,
        course_id=course_id,
    )

    if request.method == "POST":
        student_info, error = get_student_info(
            course.student_id
        )

        if error is not None:
            return error

        lecture, error = create_admin_lecture(
            request,
            course,
            student_info,
        )

        if error is not None:
            return error

        send_admin_audit_log(
            request,
            "CREATE_LECTURE",
            lecture.lecture_id,
            after=lecture_snapshot(lecture),
        )

        return Response({
            "message": "Lecture uploaded successfully",
            "lecture": serialize_lecture(lecture),
        }, status=201)

    lectures = Lecture.objects.filter(
        course_id=course,
        student_id=course.student_id,
    ).order_by("created_at")

    return Response({
        "count": lectures.count(),
        "lectures": [
            serialize_lecture(lecture)
            for lecture in lectures
        ],
    })


@api_view(["GET", "PATCH", "DELETE"])
@authentication_classes([])
@permission_classes([AllowAny])
def admin_lecture_detail(
    request, course_id, lecture_id
):
    permissions = {
        "GET": "VIEW_COURSES",
        "PATCH": "EDIT_COURSES",
        "DELETE": "DELETE_COURSES",
    }

    actions = {
        "GET": "VIEW_LECTURE_DETAILS",
        "PATCH": "EDIT_LECTURE",
        "DELETE": "DELETE_LECTURE",
    }

    _, error = require_admin_permission(
        request,
        permissions[request.method],
        audit_action=actions[request.method],
        target_id=lecture_id,
    )

    if error is not None:
        return error

    course = get_object_or_404(
        Course,
        course_id=course_id,
    )

    lecture = get_object_or_404(
        Lecture,
        lecture_id=lecture_id,
        course_id=course,
        student_id=course.student_id,
    )

    if request.method == "GET":
        refresh_lecture_summary_status(lecture)
        return Response(serialize_lecture(lecture))

    if request.method == "PATCH":
        serializer = LectureCreateSerializer(
            data=request.data
        )

        serializer.is_valid(raise_exception=True)

        new_name = serializer.validated_data[
            "lecture_name"
        ]

        if new_name == lecture.lecture_name:
            return Response(
                {"error": "New name is identical to current name"},
                status=400,
            )

        if Lecture.objects.filter(
            course_id=course,
            student_id=course.student_id,
            lecture_name__iexact=new_name,
        ).exclude(lecture_id=lecture_id).exists():
            return Response(
                {"error": "Lecture name already exists"},
                status=400,
            )

        before = lecture_snapshot(lecture)

        lecture.lecture_name = new_name
        lecture.save()

        send_admin_audit_log(
            request,
            "EDIT_LECTURE",
            lecture_id,
            before=before,
            after=lecture_snapshot(lecture),
        )

        return Response(serialize_lecture(lecture))

    student_id = str(course.student_id)
    lecture_name = lecture.lecture_name
    file_name = lecture.file_name
    before = lecture_snapshot(lecture)

    try:
        with transaction.atomic():
            lecture.delete()
            delete_lecture_chunks(
                student_id,
                [lecture_id],
            )

    except RAGClientError:
        return _rag_unavailable_response()

    file_deleted, folder_deleted = _delete_lecture_file(
        student_id,
        course_id,
        file_name,
    )

    send_admin_audit_log(
        request,
        "DELETE_LECTURE",
        lecture_id,
        before=before,
    )

    return Response({
        "message": "Lecture deleted successfully",
        "deleted_lecture": lecture_name,
        "file_deleted": file_deleted,
        "folder_deleted": folder_deleted,
    })

@api_view(["GET"])
@authentication_classes([])
@permission_classes([AllowAny])
def admin_lecture_file(request, course_id, lecture_id):
    _, error = require_admin_permission(
        request,
        "VIEW_COURSES",
        audit_action="VIEW_LECTURE_FILE",
        target_id=lecture_id,
    )

    if error is not None:
        return error

    course = get_object_or_404(
        Course,
        course_id=course_id,
    )

    lecture = get_object_or_404(
        Lecture,
        lecture_id=lecture_id,
        course_id=course,
        student_id=course.student_id,
    )

    file_path = get_lecture_file_path(lecture)

    if file_path is None:
        return Response(
            {"error": "Lecture file not found"},
            status=404,
        )

    try:
        file = file_path.open("rb")
    except OSError:
        return Response(
            {"error": "Lecture file unavailable"},
            status=404,
        )

    return FileResponse(
        file,
        as_attachment=(
            request.query_params.get("download") == "1"
        ),
        filename=file_path.name,
    )