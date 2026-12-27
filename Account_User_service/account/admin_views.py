import secrets

from django.db import IntegrityError, transaction
from rest_framework import serializers
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from .authorization import require_main_admin
from .models import User, AdminPermission
from .models import User, AdminPermission, AdminAuditLog
from .audit_utils import create_audit_log
from django.shortcuts import get_object_or_404  #We want to allow the MAIN_ADMIN to modify the permissions of any regular ADMIN, while preventing any changes to the permissions of the MAIN_ADMIN themselves.

class CreateAdminSerializer(serializers.Serializer):
    username = serializers.CharField(max_length=150)
    email = serializers.EmailField()
    permissions = serializers.ListField(
        child=serializers.ChoiceField(
            choices=AdminPermission.Code.choices
        ),
        allow_empty=True,
    )

    def validate_username(self, value):
        if User.objects.filter(username__iexact=value).exists():
            raise serializers.ValidationError(
                "Username already exists"
            )
        return value

    def validate_email(self, value):
        value = value.lower()

        if User.objects.filter(email__iexact=value).exists():
            raise serializers.ValidationError(
                "Email already exists"
            )
        return value

    def validate_permissions(self, values):
        if len(values) != len(set(values)):
            raise serializers.ValidationError(
                "Duplicate permissions are not allowed"
            )
        return values


@api_view(["POST"])
@permission_classes([AllowAny])
def create_admin(request):
    # Only MAIN_ADMIN can create another admin.
    actor = require_main_admin(
        request,
        audit_action=AdminAuditLog.Action.CREATE_ADMIN,
        target_type=AdminAuditLog.TargetType.ADMIN,)#    لنعرف مين نفذ العمليةactor 

    serializer = CreateAdminSerializer(data=request.data)

    if not serializer.is_valid():
        return Response(serializer.errors, status=400)

    data = serializer.validated_data
    permission_codes = data["permissions"]

    permissions = list(
        AdminPermission.objects.filter(
            code__in=permission_codes
        )
    )

    # Ensure every requested permission exists in the DB.
    if len(permissions) != len(permission_codes):
        return Response(
            {"error": "One or more permissions are unavailable"},
            status=400,
        )

    # Generate a cryptographically secure temporary password.
    temporary_password = secrets.token_urlsafe(24)

    try:
        with transaction.atomic():
            admin = User(
                username=data["username"],
                email=data["email"],
                role=User.Role.ADMIN,
                must_change_password=True,
            )

            admin.set_password(temporary_password)
            admin.save()

            admin.admin_permissions.set(permissions)


            create_audit_log(
            actor=actor,
            action=AdminAuditLog.Action.CREATE_ADMIN,
            status=AdminAuditLog.Status.SUCCESS,
            target_type=AdminAuditLog.TargetType.ADMIN,
            target_id=admin.user_id,
            target_username=admin.username,
            after={
                "username": admin.username,
                "email": admin.email,
                "role": admin.role,
                "is_active": admin.is_active,
                "must_change_password": admin.must_change_password,
                "permissions": sorted(permission_codes),
            },
        )

    except IntegrityError:
        return Response(
            {"error": "Username or email already exists"},
            status=400,
        )

    return Response(
        {
            "message": "Admin created successfully",
            "user_id": str(admin.user_id),
            "username": admin.username,
            "email": admin.email,
            "role": admin.role,
            "permissions": permission_codes,
            "must_change_password": True,
            "temporary_password": temporary_password,
        },
        status=201,
        headers={"Cache-Control": "no-store"},
    )


@api_view(["GET"])
@permission_classes([AllowAny])
def list_admins(request):
    # Only MAIN_ADMIN can view and manage admins.
    require_main_admin(
        request,
        audit_action=AdminAuditLog.Action.LIST_ADMINS,
        target_type=AdminAuditLog.TargetType.ADMIN,
    )

    admins = (
        User.objects
        .filter(role=User.Role.ADMIN)
        .prefetch_related("admin_permissions")
        .order_by("created_at", "user_id")
    )

    admin_data = []

    for admin in admins:
        admin_data.append({
            "user_id": str(admin.user_id),
            "username": admin.username,
            "email": admin.email,
            "phone": admin.phone,
            "role": admin.role,
            "is_active": admin.is_active,
            "must_change_password": admin.must_change_password,
            "permissions": sorted(
                permission.code
                for permission in admin.admin_permissions.all()
            ),
            "created_at": admin.created_at,
        })

    return Response(
        {"admins": admin_data},
        status=200,
        headers={"Cache-Control": "no-store"},
    )


class UpdateAdminPermissionsSerializer(serializers.Serializer):
    permissions = serializers.ListField(
        child=serializers.ChoiceField(
            choices=AdminPermission.Code.choices
        ),
        allow_empty=True,
    )

    def validate_permissions(self, values):
        if len(values) != len(set(values)):
            raise serializers.ValidationError(
                "Duplicate permissions are not allowed"
            )
        return values


@api_view(["PATCH"])
@permission_classes([AllowAny])
def update_admin_permissions(request, admin_id):
    actor = require_main_admin(
        request,
        audit_action=AdminAuditLog.Action.UPDATE_ADMIN_PERMISSIONS,
        target_type=AdminAuditLog.TargetType.ADMIN,
        target_id=admin_id,
    )

    serializer = UpdateAdminPermissionsSerializer(
        data=request.data
    )
    serializer.is_valid(raise_exception=True)

    permission_codes = serializer.validated_data["permissions"]

    with transaction.atomic():

        admin = get_object_or_404(
            User.objects.select_for_update(),
            user_id=admin_id,
            role=User.Role.ADMIN,
        )

        permissions = list(
            AdminPermission.objects.filter(
                code__in=permission_codes
            )
        )

        if len(permissions) != len(permission_codes):
            return Response(
                {"error": "One or more permissions are unavailable"},
                status=400,
            )

        old_permissions = sorted(
            admin.admin_permissions.values_list("code", flat=True)
        )

        new_permissions = sorted(permission_codes)

        admin.admin_permissions.set(permissions)

        create_audit_log(
            actor=actor,
            action=AdminAuditLog.Action.UPDATE_ADMIN_PERMISSIONS,
            status=AdminAuditLog.Status.SUCCESS,
            target_type=AdminAuditLog.TargetType.ADMIN,
            target_id=admin.user_id,
            target_username=admin.username,
            before={"permissions": old_permissions},
            after={"permissions": new_permissions},
        )

    return Response(
        {
            "message": "Admin permissions updated successfully",
            "user_id": str(admin.user_id),
            "username": admin.username,
            "role": admin.role,
            "permissions": new_permissions,
        },
        status=200,
        headers={"Cache-Control": "no-store"},
    )


class EditAdminSerializer(serializers.Serializer):
    username = serializers.CharField(
        max_length=150,
        required=False,
    )
    email = serializers.EmailField(
        required=False,
    )

    def validate(self, attrs):
        admin = self.context["admin"]

        # Only username and email can be modified.
        allowed_fields = {"username", "email"}
        unexpected_fields = set(self.initial_data) - allowed_fields

        if unexpected_fields:
            raise serializers.ValidationError(
                "Unsupported fields"
            )

        if not attrs:
            raise serializers.ValidationError(
                "At least one field is required"
            )

        if "username" in attrs:
            if User.objects.exclude(
                user_id=admin.user_id
            ).filter(
                username__iexact=attrs["username"]
            ).exists():
                raise serializers.ValidationError({
                    "username": "Username already exists"
                })

        if "email" in attrs:
            attrs["email"] = attrs["email"].lower()

            if User.objects.exclude(
                user_id=admin.user_id
            ).filter(
                email__iexact=attrs["email"]
            ).exists():
                raise serializers.ValidationError({
                    "email": "Email already exists"
                })

        return attrs


@api_view(["PATCH"])
@permission_classes([AllowAny])
def edit_admin(request, admin_id):
    actor = require_main_admin(
        request,
        audit_action=AdminAuditLog.Action.EDIT_ADMIN,
        target_type=AdminAuditLog.TargetType.ADMIN,
        target_id=admin_id,
    )

    try:
        with transaction.atomic():

            admin = get_object_or_404(
                User.objects.select_for_update(),
                user_id=admin_id,
                role=User.Role.ADMIN,
            )

            serializer = EditAdminSerializer(
                data=request.data,
                context={"admin": admin},
            )
            serializer.is_valid(raise_exception=True)

            data = serializer.validated_data

            before = {
                "username": admin.username,
                "email": admin.email,
            }

            username_changed = (
                "username" in data
                and data["username"] != admin.username
            )

            update_fields = list(data.keys())

            for field, value in data.items():
                setattr(admin, field, value)

            if username_changed:
                admin.token_version += 1
                update_fields.append("token_version")

            update_fields.append("updated_at")

            admin.save(update_fields=update_fields)

            create_audit_log(
                actor=actor,
                action=AdminAuditLog.Action.EDIT_ADMIN,
                status=AdminAuditLog.Status.SUCCESS,
                target_type=AdminAuditLog.TargetType.ADMIN,
                target_id=admin.user_id,
                target_username=before["username"],
                before=before,
                after={
                    "username": admin.username,
                    "email": admin.email,
                },
            )

    except IntegrityError:
        return Response(
            {"error": "Username or email already exists"},
            status=400,
        )

    return Response(
        {
            "message": "Admin updated successfully",
            "user_id": str(admin.user_id),
            "username": admin.username,
            "email": admin.email,
            "role": admin.role,
        },
        status=200,
        headers={"Cache-Control": "no-store"},
    )


@api_view(["PATCH"])
@permission_classes([AllowAny])
def deactivate_admin(request, admin_id):
    actor = require_main_admin(
        request,
        audit_action=AdminAuditLog.Action.DEACTIVATE_ADMIN,
        target_type=AdminAuditLog.TargetType.ADMIN,
        target_id=admin_id,
    )

    with transaction.atomic():

        admin = get_object_or_404(
            User.objects.select_for_update(),
            user_id=admin_id,
            role=User.Role.ADMIN,
        )

        if admin.is_active:
            admin.is_active = False
            admin.save(update_fields=["is_active", "updated_at"])

            create_audit_log(
                actor=actor,
                action=AdminAuditLog.Action.DEACTIVATE_ADMIN,
                status=AdminAuditLog.Status.SUCCESS,
                target_type=AdminAuditLog.TargetType.ADMIN,
                target_id=admin.user_id,
                target_username=admin.username,
                before={"is_active": True},
                after={"is_active": False},
            )

    return Response(
        {
            "message": "Admin deactivated successfully",
            "user_id": str(admin.user_id),
        },
        status=200,
        headers={"Cache-Control": "no-store"},
    )


@api_view(["PATCH"])
@permission_classes([AllowAny])
def reactivate_admin(request, admin_id):
    actor = require_main_admin(
        request,
        audit_action=AdminAuditLog.Action.REACTIVATE_ADMIN,
        target_type=AdminAuditLog.TargetType.ADMIN,
        target_id=admin_id,
    )

    with transaction.atomic():

        admin = get_object_or_404(
            User.objects.select_for_update(),
            user_id=admin_id,
            role=User.Role.ADMIN,
        )

        if not admin.is_active:
            admin.is_active = True
            admin.token_version += 1

            admin.save(
                update_fields=[
                    "is_active",
                    "token_version",
                    "updated_at",
                ]
            )

            create_audit_log(
                actor=actor,
                action=AdminAuditLog.Action.REACTIVATE_ADMIN,
                status=AdminAuditLog.Status.SUCCESS,
                target_type=AdminAuditLog.TargetType.ADMIN,
                target_id=admin.user_id,
                target_username=admin.username,
                before={"is_active": False},
                after={"is_active": True},
            )

    return Response(
        {
            "message": "Admin reactivated successfully",
            "user_id": str(admin.user_id),
        },
        status=200,
        headers={"Cache-Control": "no-store"},
    )