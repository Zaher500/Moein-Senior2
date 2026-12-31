from datetime import datetime, timedelta, timezone
from unittest.mock import Mock, patch
from uuid import uuid4

import jwt

from django.conf import settings
from django.http import JsonResponse
from django.test import (
    RequestFactory,
    SimpleTestCase,
    override_settings,
)

from gateway.middleware.jwt_auth import JWTAuthMiddleware


@override_settings(
    JWT_SECRET="test-jwt-secret",
    JWT_ALGORITHM="HS256",
    INTERNAL_SERVICE_SECRET="test-internal-secret",
    SERVICES={"account": "http://account.test"},
)
class CourseAdminAuditingTests(SimpleTestCase):

    def setUp(self):
        self.factory = RequestFactory()
        self.course_id = str(uuid4())
        self.user_id = str(uuid4())

        self.downstream = Mock(
            return_value=JsonResponse({"ok": True})
        )

        self.middleware = JWTAuthMiddleware(
            self.downstream
        )

    def make_request(self, method, path):
        now = datetime.now(timezone.utc)

        token = jwt.encode(
            {
                "sub": self.user_id,
                "username": "test_user",
                "iat": now,
                "exp": now + timedelta(hours=1),
            },
            settings.JWT_SECRET,
            algorithm=settings.JWT_ALGORITHM,
        )

        return self.factory.generic(
            method,
            path,
            HTTP_AUTHORIZATION=f"Bearer {token}",
        )

    def validation_response(
        self, role, must_change_password=False
    ):
        response = Mock(status_code=200)

        response.json.return_value = {
            "valid": True,
            "user_id": self.user_id,
            "role": role,
            "student_id": (
                str(uuid4()) if role == "STUDENT" else None
            ),
            "must_change_password": must_change_password,
        }

        return response

    @patch("gateway.middleware.jwt_auth.requests.post")
    def test_student_denial_sends_audit_context(self, mock_post):
        mock_post.side_effect = [
            self.validation_response("STUDENT"),
            Mock(status_code=403),
        ]

        response = self.middleware(
            self.make_request(
                "DELETE",
                f"/api/courses/admin/{self.course_id}/",
            )
        )

        self.assertEqual(response.status_code, 403)
        self.assertEqual(mock_post.call_count, 2)

        self.assertEqual(
            mock_post.call_args.kwargs["json"],
            {
                "permission": "DELETE_COURSES",
                "audit_action": "DELETE_COURSE",
                "target_id": self.course_id,
            },
        )

        self.downstream.assert_not_called()

    @patch("gateway.middleware.jwt_auth.requests.post")
    def test_upload_denial_sends_audit_context(self, mock_post):
        mock_post.side_effect = [
            self.validation_response("ADMIN"),
            Mock(status_code=403),
        ]

        response = self.middleware(
            self.make_request(
                "POST",
                f"/api/courses/admin/{self.course_id}/lectures/",
            )
        )

        self.assertEqual(response.status_code, 403)

        self.assertEqual(
            mock_post.call_args.kwargs["json"],
            {
                "permission": "CREATE_COURSES",
                "audit_action": "CREATE_LECTURE",
                "target_id": self.course_id,
            },
        )

        self.downstream.assert_not_called()

    @patch("gateway.middleware.jwt_auth.requests.post")
    def test_password_change_required_is_not_audited(self, mock_post):
        mock_post.return_value = self.validation_response(
            "ADMIN",
            must_change_password=True,
        )

        response = self.middleware(
            self.make_request(
                "GET",
                f"/api/courses/admin/{self.course_id}/",
            )
        )

        self.assertEqual(response.status_code, 403)
        mock_post.assert_called_once()
        self.downstream.assert_not_called()