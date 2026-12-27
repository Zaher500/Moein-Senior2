from rest_framework import serializers
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny
from rest_framework.pagination import PageNumberPagination
from rest_framework.response import Response

from .authorization import require_main_admin
from .models import AdminAuditLog


class AdminAuditLogSerializer(serializers.ModelSerializer):

    class Meta:
        model = AdminAuditLog
        fields = [
            "id",
            "action",
            "status",
            "actor_id",
            "actor_username",
            "actor_role",
            "target_type",
            "target_id",
            "target_username",
            "changes",
            "reason",
            "created_at",
        ]


@api_view(["GET"])
@permission_classes([AllowAny])
def list_audit_logs(request):
    require_main_admin(request)

    logs = AdminAuditLog.objects.all()

    action = request.query_params.get("action")
    status = request.query_params.get("status")

    if action:
        if action not in AdminAuditLog.Action.values:
            return Response(
                {"error": "Invalid action filter"},
                status=400,
            )

        logs = logs.filter(action=action)

    if status:
        if status not in AdminAuditLog.Status.values:
            return Response(
                {"error": "Invalid status filter"},
                status=400,
            )

        logs = logs.filter(status=status)

    paginator = PageNumberPagination()
    paginator.page_size = 20

    page = paginator.paginate_queryset(logs, request)

    serializer = AdminAuditLogSerializer(page, many=True)

    response = paginator.get_paginated_response(serializer.data)
    response["Cache-Control"] = "no-store"

    return response