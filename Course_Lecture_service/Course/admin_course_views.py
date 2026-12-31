import requests

from django.conf import settings
from django.db import transaction
from django.shortcuts import get_object_or_404

from rest_framework import serializers
from rest_framework.decorators import (
    api_view,
    authentication_classes,
    permission_classes,
)
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from .models import Course
from .admin_authorization import require_admin_permission
from .services.rag_client import (
    RAGClientError,
    delete_lecture_chunks,
)
from .views import (
    _delete_course_files,
    _rag_unavailable_response,
)

from .admin_course_audit import (
    course_snapshot,
    send_admin_audit_log,
)

class AdminCourseSerializer(serializers.ModelSerializer):
    lecture_count = serializers.SerializerMethodField()

    class Meta:
        model = Course
        fields = [
            "course_id",
            "student_id",
            "course_name",
            "course_teacher",
            "lecture_count",
            "created_at",
            "updated_at",
        ]
        read_only_fields = [
            "course_id",
            "student_id",
            "created_at",
            "updated_at",
        ]

    def get_lecture_count(self, obj):
        return obj.lectures.count()


def get_student_info(student_id):
    account_url = settings.SERVICES.get(
        "account", ""
    ).rstrip("/")

    if not account_url:
        return None, Response(
            {"error": "Account service not configured"},
            status=503,
        )

    try:
        response = requests.get(
            f"{account_url}/api/check-student/{student_id}/",
            headers={
                "X-GATEWAY-SECRET": settings.GATEWAY_SECRET,
            },
            timeout=5,
            allow_redirects=False,
        )
    except requests.RequestException:
        return None, Response(
            {"error": "Account service unavailable"},
            status=503,
        )

    if response.status_code == 404:
        return None, Response(
            {"error": "Student not found"},
            status=404,
        )

    if response.status_code != 200:
        return None, Response(
            {"error": "Student verification unavailable"},
            status=503,
        )

    try:
        data = response.json()
    except ValueError:
        data = None

    if (
        not isinstance(data, dict)
        or data.get("exists") is not True
        or data.get("student_id") != str(student_id)
        or not isinstance(data.get("user_id"), str)
        or not data["user_id"]
        or not isinstance(data.get("username"), str)
        or not data["username"]
    ):
        return None, Response(
            {"error": "Invalid student verification response"},
            status=503,
        )

    return data, None


@api_view(["GET", "POST"])
@authentication_classes([])
@permission_classes([AllowAny])
def admin_student_courses(request, student_id):
    permission = (
        "VIEW_COURSES"
        if request.method == "GET"
        else "CREATE_COURSES"
    )

    _, error = require_admin_permission(
        request,
        permission,
        audit_action=(
            "LIST_STUDENT_COURSES"
            if request.method == "GET"
            else "CREATE_COURSE"
        ),
        target_id=student_id,
    )

    if error is not None:
        return error

    _, error = get_student_info(student_id)

    if error is not None:
        return error

    if request.method == "GET":
        courses = Course.objects.filter(
            student_id=student_id
        ).order_by("-created_at")

        return Response({
            "count": courses.count(),
            "courses": AdminCourseSerializer(
                courses, many=True
            ).data,
        })

    serializer = AdminCourseSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)
    course = serializer.save(student_id=student_id)

    send_admin_audit_log(
        request,
        "CREATE_COURSE",
        course.course_id,
        after=course_snapshot(course),
    )

    return Response(serializer.data, status=201)


@api_view(["GET", "PATCH", "DELETE"])
@authentication_classes([])
@permission_classes([AllowAny])
def admin_course_detail(request, course_id):
    permissions = {
        "GET": "VIEW_COURSES",
        "PATCH": "EDIT_COURSES",
        "DELETE": "DELETE_COURSES",
    }

    actions = {
        "GET": "VIEW_COURSE_DETAILS",
        "PATCH": "EDIT_COURSE",
        "DELETE": "DELETE_COURSE",
    }

    _, error = require_admin_permission(
        request,
        permissions[request.method],
        audit_action=actions[request.method],
        target_id=course_id,
    )

    if error is not None:
        return error

    course = get_object_or_404(
        Course,
        course_id=course_id,
    )

    if request.method == "GET":
        return Response(
            AdminCourseSerializer(course).data
        )

    if request.method == "PATCH":
        before = course_snapshot(course)

        serializer = AdminCourseSerializer(
            course,
            data=request.data,
            partial=True,
        )

        serializer.is_valid(raise_exception=True)
        course = serializer.save()

        send_admin_audit_log(
            request,
            "EDIT_COURSE",
            course_id,
            before=before,
            after=course_snapshot(course),
        )

        return Response(serializer.data)

    student_id = str(course.student_id)
    course_name = course.course_name
    before = course_snapshot(course)

    lecture_ids = list(
        course.lectures.values_list(
            "lecture_id", flat=True
        )
    )

    try:
        with transaction.atomic():
            course.delete()

            if lecture_ids:
                delete_lecture_chunks(
                    student_id,
                    lecture_ids,
                )

    except RAGClientError:
        return _rag_unavailable_response()

    files_deleted, folder_deleted = _delete_course_files(
        student_id,
        course_id,
    )

    send_admin_audit_log(
        request,
        "DELETE_COURSE",
        course_id,
        before=before,
    )

    return Response({
        "message": "Course and all lectures deleted",
        "deleted_course": course_name,
        "files_deleted": files_deleted,
        "files_count": len(files_deleted),
        "folder_deleted": folder_deleted,
    })