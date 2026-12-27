import secrets

from django.conf import settings
from rest_framework import serializers
from rest_framework.decorators import (
    api_view,
    authentication_classes,
    permission_classes,
)
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from .models import StudentUploadAuditLog

from uuid import UUID
from rest_framework.pagination import PageNumberPagination

from .authorization import require_main_admin

class UploadFileInfoSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=255)
    size = serializers.IntegerField(min_value=0)
    content_type = serializers.CharField(
        max_length=255,
        allow_blank=True,
    )


class StudentUploadAuditLogSerializer(serializers.ModelSerializer):
    files = UploadFileInfoSerializer(many=True)
    status_code = serializers.IntegerField(
        min_value=100,
        max_value=599,
    )

    class Meta:
        model = StudentUploadAuditLog
        fields = (
            "id",
            "user_id",
            "student_id",
            "service",
            "files",
            "status",
            "status_code",
            "reason",
            "created_at",
        )
        read_only_fields = ("id", "created_at")

    def validate(self, attrs):
        success = 200 <= attrs["status_code"] < 300
        status = attrs["status"]

        if success != (status == StudentUploadAuditLog.Status.SUCCESS):
            raise serializers.ValidationError(
                {"status": "Status does not match HTTP status code"}
            )

        if status == StudentUploadAuditLog.Status.FAILED:
            if not attrs.get("reason"):
                raise serializers.ValidationError(
                    {"reason": "Failure reason is required"}
                )

        return attrs


@api_view(["POST"])
@authentication_classes([])
@permission_classes([AllowAny])
def create_student_upload_audit_log(request):
    expected_secret = getattr(
        settings, "INTERNAL_SERVICE_SECRET", ""
    )

    provided_secret = request.headers.get(
        "X-INTERNAL-SERVICE-SECRET", ""
    )

    if not expected_secret:
        return Response(
            {"detail": "Internal authorization not configured"},
            status=503,
        )

    if not provided_secret or not secrets.compare_digest(
        provided_secret.encode(),
        expected_secret.encode(),
    ):
        return Response(
            {"detail": "Forbidden"},
            status=403,
        )

    serializer = StudentUploadAuditLogSerializer(
        data=request.data
    )

    serializer.is_valid(raise_exception=True)
    serializer.save()

    return Response(serializer.data, status=201)



@api_view(["GET"])
@permission_classes([AllowAny])
def list_student_upload_audit_logs(request):
    require_main_admin(request)

    logs = StudentUploadAuditLog.objects.all()

    student_id = request.query_params.get("student_id")
    service = request.query_params.get("service")
    status = request.query_params.get("status")

    if student_id:
        try:
            student_id = UUID(student_id)
        except ValueError:
            return Response(
                {"error": "Invalid student_id filter"},
                status=400,
            )

        logs = logs.filter(student_id=student_id)

    if service:
        if service not in StudentUploadAuditLog.Service.values:
            return Response(
                {"error": "Invalid service filter"},
                status=400,
            )

        logs = logs.filter(service=service)

    if status:
        if status not in StudentUploadAuditLog.Status.values:
            return Response(
                {"error": "Invalid status filter"},
                status=400,
            )

        logs = logs.filter(status=status)

    paginator = PageNumberPagination()
    paginator.page_size = 20

    page = paginator.paginate_queryset(logs, request)

    serializer = StudentUploadAuditLogSerializer(page, many=True)

    response = paginator.get_paginated_response(serializer.data)
    response["Cache-Control"] = "no-store"

    return response