
from unittest.mock import patch

from django.test import override_settings
from rest_framework.test import APITestCase

from account.models import User, Student, AdminPermission, AdminAuditLog

from django.test import RequestFactory
from rest_framework.exceptions import AuthenticationFailed
from account.jwt_utils import get_user_from_token


@override_settings(GATEWAY_SECRET="test-gateway-secret")
class StudentListTests(APITestCase):

    def setUp(self):
        self.main_admin = User(
            username="main_admin_student_test",
            email="main_student_test@example.com",
            role=User.Role.MAIN_ADMIN,
        )
        self.main_admin.set_password("StrongPassword123!")
        self.main_admin.save()

        for username, is_active in [
            ("active_student_test", True),
            ("inactive_student_test", False),
        ]:
            user = User(
                username=username,
                email=f"{username}@example.com",
                role=User.Role.STUDENT,
                is_active=is_active,
            )
            user.set_password("StrongPassword123!")
            user.save()

            Student.objects.create(user_id=user)

    @patch("account.authorization.get_user_from_token")
    def test_main_admin_can_list_active_and_inactive_students(
        self, mock_get_user
    ):
        mock_get_user.return_value = self.main_admin

        response = self.client.get(
            "/api/admin/students/",
            HTTP_X_GATEWAY_SECRET="test-gateway-secret",
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["count"], 2)

        students = {
            student["username"]: student
            for student in response.data["results"]
        }

        self.assertTrue(
            students["active_student_test"]["is_active"]
        )
        self.assertFalse(
            students["inactive_student_test"]["is_active"]
        )

        expected_fields = {
            "student_id",
            "user_id",
            "username",
            "email",
            "phone",
            "is_active",
            "created_at",
        }

        for student in students.values():
            self.assertEqual(set(student.keys()), expected_fields)
            self.assertNotIn("password", student)

    @patch("account.authorization.get_user_from_token")
    def test_student_cannot_list_students(self, mock_get_user):
        mock_get_user.return_value = User.objects.get(
            username="active_student_test"
        )

        response = self.client.get(
            "/api/admin/students/",
            HTTP_X_GATEWAY_SECRET="test-gateway-secret",
        )

        self.assertEqual(response.status_code, 403)

    @patch("account.authorization.get_user_from_token")
    def test_admin_with_permission_can_list_students(self, mock_get_user):
        admin = User(
            username="allowed_admin",
            email="allowed_admin@example.com",
            role=User.Role.ADMIN,
        )
        admin.set_password("StrongPassword123!")
        admin.save()

        permission, _ = AdminPermission.objects.get_or_create(
            code=AdminPermission.Code.VIEW_STUDENTS
        )
        admin.admin_permissions.add(permission)

        mock_get_user.return_value = admin

        response = self.client.get(
            "/api/admin/students/",
            HTTP_X_GATEWAY_SECRET="test-gateway-secret",
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["count"], 2)

    @patch("account.authorization.get_user_from_token")
    def test_admin_without_permission_cannot_list_students(self, mock_get_user):
        admin = User(
            username="denied_admin",
            email="denied_admin@example.com",
            role=User.Role.ADMIN,
        )
        admin.set_password("StrongPassword123!")
        admin.save()

        mock_get_user.return_value = admin

        response = self.client.get(
            "/api/admin/students/",
            HTTP_X_GATEWAY_SECRET="test-gateway-secret",
        )

        self.assertEqual(response.status_code, 403)

        log = AdminAuditLog.objects.get()

        self.assertEqual(log.action, AdminAuditLog.Action.LIST_STUDENTS)
        self.assertEqual(log.status, AdminAuditLog.Status.FAILED)
        self.assertEqual(log.actor_id, admin.user_id)
        self.assertEqual(log.actor_role, User.Role.ADMIN)
        self.assertEqual(log.target_type, AdminAuditLog.TargetType.STUDENT)
        self.assertEqual(log.reason, "Insufficient permissions")

        self.assertIsNone(log.target_id)
        self.assertEqual(log.changes, {})

    @patch("account.authorization.get_user_from_token")
    def test_search_students_by_username_or_email(self, mock_get_user):
        mock_get_user.return_value = self.main_admin

        for search in [
            "INACTIVE_STUDENT",
            "inactive_student_test@EXAMPLE.COM",
        ]:
            with self.subTest(search=search):
                response = self.client.get(
                    "/api/admin/students/",
                    {"search": search},
                    HTTP_X_GATEWAY_SECRET="test-gateway-secret",
                )

                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.data["count"], 1)
                self.assertEqual(
                    response.data["results"][0]["username"],
                    "inactive_student_test",
                )

    @patch("account.authorization.get_user_from_token")
    def test_students_pagination(self, mock_get_user):
        mock_get_user.return_value = self.main_admin

        for i in range(19):
            user = User.objects.create(
                username=f"pagination_student_{i}",
                email=f"pagination_student_{i}@example.com",
                role=User.Role.STUDENT,
                password="unused",
            )
            Student.objects.create(user_id=user)

        response = self.client.get(
            "/api/admin/students/",
            HTTP_X_GATEWAY_SECRET="test-gateway-secret",
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["count"], 21)
        self.assertEqual(len(response.data["results"]), 20)
        self.assertIsNotNone(response.data["next"])
        self.assertIsNone(response.data["previous"])

        self.assertEqual(
            response.data["results"][0]["username"],
            "active_student_test",
        )

        response = self.client.get(
            "/api/admin/students/",
            {"page": 2},
            HTTP_X_GATEWAY_SECRET="test-gateway-secret",
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(response.data["results"]), 1)
        self.assertIsNone(response.data["next"])
        self.assertIsNotNone(response.data["previous"])

        self.assertEqual(
            response.data["results"][0]["username"],
            "pagination_student_18",
        )

@override_settings(GATEWAY_SECRET="test-gateway-secret")
class StudentDetailsTests(APITestCase):

        @patch("account.authorization.get_user_from_token")
        def test_main_admin_can_get_student_details(self, mock_get_user):
            admin = User.objects.create(
                username="main_admin",
                email="admin@example.com",
                role=User.Role.MAIN_ADMIN,
            )

            user = User.objects.create(
                username="test_student",
                email="student@example.com",
                role=User.Role.STUDENT,
                is_active=False,
            )

            student = Student.objects.create(user_id=user)

            mock_get_user.return_value = admin

            response = self.client.get(
                f"/api/admin/students/{student.student_id}/",
                HTTP_X_GATEWAY_SECRET="test-gateway-secret",
            )

            self.assertEqual(response.status_code, 200)
            self.assertEqual(
                response.data["student_id"], str(student.student_id)
            )
            self.assertEqual(response.data["username"], user.username)
            self.assertFalse(response.data["is_active"])

@override_settings(GATEWAY_SECRET="test-gateway-secret")
class StudentEditTests(APITestCase):

    @patch("account.authorization.get_user_from_token")
    def test_main_admin_can_edit_student(self, mock_get_user):
        admin = User.objects.create(
            username="main_admin",
            email="admin@example.com",
            role=User.Role.MAIN_ADMIN,
        )

        user = User.objects.create(
            username="test_student",
            email="student@example.com",
            role=User.Role.STUDENT,
        )

        student = Student.objects.create(user_id=user)
        mock_get_user.return_value = admin

        response = self.client.patch(
            f"/api/admin/students/{student.student_id}/",
            {
                "username": "updated_student",
                "email": "updated@example.com",
                "phone": "0912345678",
            },
            format="json",
            HTTP_X_GATEWAY_SECRET="test-gateway-secret",
        )

        self.assertEqual(response.status_code, 200)

        user.refresh_from_db()

        self.assertEqual(user.username, "updated_student")
        self.assertEqual(user.email, "updated@example.com")
        self.assertEqual(user.phone, "0912345678")

        log = AdminAuditLog.objects.get()

        self.assertEqual(log.action, AdminAuditLog.Action.EDIT_STUDENT)
        self.assertEqual(log.status, AdminAuditLog.Status.SUCCESS)
        self.assertEqual(log.actor_id, admin.user_id)
        self.assertEqual(log.target_id, student.student_id)

        self.assertEqual(log.changes, {
            "username": {
                "before": "test_student",
                "after": "updated_student",
            },
            "email": {
                "before": "student@example.com",
                "after": "updated@example.com",
            },
            "phone": {
                "before": None,
                "after": "0912345678",
            },
        })

@override_settings(GATEWAY_SECRET="test-gateway-secret")
class StudentDeactivateTests(APITestCase):

    @patch("account.authorization.get_user_from_token")
    def test_main_admin_can_deactivate_student(self, mock_get_user):
        admin = User.objects.create(
            username="main_admin",
            email="admin@example.com",
            role=User.Role.MAIN_ADMIN,
        )

        user = User.objects.create(
            username="test_student",
            email="student@example.com",
            role=User.Role.STUDENT,
            is_active=True,
            token_version=1,
        )

        student = Student.objects.create(user_id=user)
        mock_get_user.return_value = admin

        response = self.client.patch(
            f"/api/admin/students/{student.student_id}/deactivate/",
            HTTP_X_GATEWAY_SECRET="test-gateway-secret",
        )

        self.assertEqual(response.status_code, 200)

        user.refresh_from_db()

        self.assertFalse(user.is_active)
        self.assertEqual(user.token_version, 2)


        log = AdminAuditLog.objects.get()

        self.assertEqual(log.action, AdminAuditLog.Action.DEACTIVATE_STUDENT)
        self.assertEqual(log.status, AdminAuditLog.Status.SUCCESS)
        self.assertEqual(log.actor_id, admin.user_id)
        self.assertEqual(log.target_id, student.student_id)

        self.assertEqual(log.changes, {
            "is_active": {
                "before": True,
                "after": False,
            }
        })

        # Repeated deactivation must not create another log.
        response = self.client.patch(
            f"/api/admin/students/{student.student_id}/deactivate/",
            HTTP_X_GATEWAY_SECRET="test-gateway-secret",
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(AdminAuditLog.objects.count(), 1)

@override_settings(GATEWAY_SECRET="test-gateway-secret")
class StudentReactivateTests(APITestCase):

    @patch("account.authorization.get_user_from_token")
    def test_reactivate_student_and_reject_old_tokens(self, mock_get_user):
        admin = User.objects.create(
            username="main_admin",
            email="admin@example.com",
            role=User.Role.MAIN_ADMIN,
        )

        user = User.objects.create(
            username="test_student",
            email="student@example.com",
            role=User.Role.STUDENT,
            is_active=False,
            token_version=2,
        )

        student = Student.objects.create(user_id=user)
        mock_get_user.return_value = admin

        response = self.client.patch(
            f"/api/admin/students/{student.student_id}/reactivate/",
            HTTP_X_GATEWAY_SECRET="test-gateway-secret",
        )

        self.assertEqual(response.status_code, 200)

        user.refresh_from_db()

        self.assertTrue(user.is_active)
        self.assertEqual(user.token_version, 2)

        request = RequestFactory().get(
            "/",
            HTTP_AUTHORIZATION="Bearer test-token",
        )

        # Reject legacy and previously issued tokens.
        for payload in [
            {"sub": str(user.user_id)},
            {"sub": str(user.user_id), "token_version": 1},
        ]:
            with patch(
                "account.jwt_utils.decode_jwt",
                return_value=payload,
            ):
                with self.assertRaises(AuthenticationFailed):
                    get_user_from_token(request)

        # Accept a token with the current version.
        with patch(
            "account.jwt_utils.decode_jwt",
            return_value={
                "sub": str(user.user_id),
                "token_version": 2,
            },
        ):
            self.assertEqual(
                get_user_from_token(request).user_id,
                user.user_id,
            )

        log = AdminAuditLog.objects.get()

        self.assertEqual(log.action, AdminAuditLog.Action.REACTIVATE_STUDENT)
        self.assertEqual(log.status, AdminAuditLog.Status.SUCCESS)
        self.assertEqual(log.actor_id, admin.user_id)
        self.assertEqual(log.target_id, student.student_id)

        self.assertEqual(log.changes, {
            "is_active": {
                "before": False,
                "after": True,
            }
        })

        # Repeated reactivation must not create another log.
        response = self.client.patch(
            f"/api/admin/students/{student.student_id}/reactivate/",
            HTTP_X_GATEWAY_SECRET="test-gateway-secret",
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(AdminAuditLog.objects.count(), 1)