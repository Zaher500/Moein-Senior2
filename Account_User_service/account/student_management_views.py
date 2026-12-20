from django.db.models import Q
from rest_framework.decorators import api_view, permission_classes
from rest_framework.pagination import PageNumberPagination
from rest_framework.permissions import AllowAny

from .authorization import require_admin_permission

from .models import AdminPermission, Student, User, AdminAuditLog
from .audit_utils import create_audit_log

from django.shortcuts import get_object_or_404
from rest_framework.response import Response

from django.db import IntegrityError, transaction
from .serializers import EditStudentSerializer

def _student_data(student):
    user = student.user_id
    return {
        "student_id": str(student.student_id),
        "user_id": str(user.user_id),
        "username": user.username,
        "email": user.email,
        "phone": user.phone,
        "is_active": user.is_active,
        "created_at": user.created_at,
    }


@api_view(["GET"])
@permission_classes([AllowAny])
def list_students(request):
    require_admin_permission(
        request,
        AdminPermission.Code.VIEW_STUDENTS,
        audit_action=AdminAuditLog.Action.LIST_STUDENTS,
        target_type=AdminAuditLog.TargetType.STUDENT,
    )

    students = (
        Student.objects.select_related("user_id")
        .filter(user_id__role=User.Role.STUDENT)
        .order_by("user_id__created_at", "student_id")
    )

    search = request.query_params.get("search", "").strip()
    if search:
        students = students.filter(
            Q(user_id__username__icontains=search)
            | Q(user_id__email__icontains=search)
        )

    paginator = PageNumberPagination()
    paginator.page_size = 20
    page = paginator.paginate_queryset(students, request)

    response = paginator.get_paginated_response(
        [_student_data(student) for student in page]
    )

    response["Cache-Control"] = "no-store"
    return response

@api_view(["GET", "PATCH"])
@permission_classes([AllowAny])
def get_student_details(request, student_id):
    permission = (
        AdminPermission.Code.VIEW_STUDENTS
        if request.method == "GET"
        else AdminPermission.Code.EDIT_STUDENTS
    )

    actor = require_admin_permission(
        request,
        permission,
        audit_action=(
            AdminAuditLog.Action.VIEW_STUDENT_DETAILS
            if request.method == "GET"
            else AdminAuditLog.Action.EDIT_STUDENT
        ),
        target_type=AdminAuditLog.TargetType.STUDENT,
        target_id=student_id,
    )

    students = Student.objects.select_related("user_id").filter(
        user_id__role=User.Role.STUDENT
    )

    if request.method == "GET":
        student = get_object_or_404(
            students,
            student_id=student_id,
        )
        return Response(_student_data(student))

    try:
        with transaction.atomic():

            student = get_object_or_404(
                students.select_for_update(),
                student_id=student_id,
            )

            user = student.user_id

            if not user.is_active:
                return Response(
                    {"error": "Cannot edit an inactive student"},
                    status=409,
                )

            serializer = EditStudentSerializer(
                data=request.data,
                context={"student": user},
            )
            serializer.is_valid(raise_exception=True)

            data = serializer.validated_data

            before = {
                "username": user.username,
                "email": user.email,
                "phone": user.phone,
            }

            for field, value in data.items():
                setattr(user, field, value)

            user.save(
                update_fields=[*data.keys(), "updated_at"]
            )

            create_audit_log(
                actor=actor,
                action=AdminAuditLog.Action.EDIT_STUDENT,
                status=AdminAuditLog.Status.SUCCESS,
                target_type=AdminAuditLog.TargetType.STUDENT,
                target_id=student.student_id,
                target_username=before["username"],
                before=before,
                after={
                    "username": user.username,
                    "email": user.email,
                    "phone": user.phone,
                },
            )

    except IntegrityError:
        return Response(
            {"error": "Username or email already exists"},
            status=400,
        )

    return Response(
        _student_data(student),
        status=200,
        headers={"Cache-Control": "no-store"},
    )

@api_view(["PATCH"])
@permission_classes([AllowAny])
def deactivate_student(request, student_id):
    actor = require_admin_permission(
        request,
        AdminPermission.Code.DELETE_STUDENTS,
        audit_action=AdminAuditLog.Action.DEACTIVATE_STUDENT,
        target_type=AdminAuditLog.TargetType.STUDENT,
        target_id=student_id,
    )

    with transaction.atomic():
        student = get_object_or_404(
            Student.objects.select_related("user_id").select_for_update(),
            student_id=student_id,
            user_id__role=User.Role.STUDENT,
        )

        user = student.user_id

        if user.is_active:
            user.is_active = False
            user.token_version += 1

            user.save(
                update_fields=[
                    "is_active",
                    "token_version",
                    "updated_at",
                ]
            )

            create_audit_log(
                actor=actor,
                action=AdminAuditLog.Action.DEACTIVATE_STUDENT,
                status=AdminAuditLog.Status.SUCCESS,
                target_type=AdminAuditLog.TargetType.STUDENT,
                target_id=student.student_id,
                target_username=user.username,
                before={"is_active": True},
                after={"is_active": False},
            )

    return Response(
        {
            "message": "Student deactivated successfully",
            "student_id": str(student.student_id),
        },
        status=200,
        headers={"Cache-Control": "no-store"},
    )

@api_view(["PATCH"])
@permission_classes([AllowAny])
def reactivate_student(request, student_id):
    actor = require_admin_permission(
        request,
        AdminPermission.Code.DELETE_STUDENTS,
        audit_action=AdminAuditLog.Action.REACTIVATE_STUDENT,
        target_type=AdminAuditLog.TargetType.STUDENT,
        target_id=student_id,
    )

    with transaction.atomic():
        student = get_object_or_404(
            Student.objects.select_related("user_id").select_for_update(),
            student_id=student_id,
            user_id__role=User.Role.STUDENT,
        )

        user = student.user_id

        if not user.is_active:
            user.is_active = True
            user.save(update_fields=["is_active", "updated_at"])

            create_audit_log(
                actor=actor,
                action=AdminAuditLog.Action.REACTIVATE_STUDENT,
                status=AdminAuditLog.Status.SUCCESS,
                target_type=AdminAuditLog.TargetType.STUDENT,
                target_id=student.student_id,
                target_username=user.username,
                before={"is_active": False},
                after={"is_active": True},
            )

    return Response(
        {
            "message": "Student reactivated successfully",
            "student_id": str(student.student_id),
        },
        status=200,
        headers={"Cache-Control": "no-store"},
    )