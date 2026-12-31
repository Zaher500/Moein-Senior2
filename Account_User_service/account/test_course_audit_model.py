from django.test import SimpleTestCase

from .models import AdminAuditLog
from .audit_utils import get_changes


class CourseAuditDefinitionTests(SimpleTestCase):

    def test_course_and_lecture_choices(self):
        actions = {
            "LIST_STUDENT_COURSES",
            "VIEW_COURSE_DETAILS",
            "CREATE_COURSE",
            "EDIT_COURSE",
            "DELETE_COURSE",
            "LIST_COURSE_LECTURES",
            "VIEW_LECTURE_DETAILS",
            "CREATE_LECTURE",
            "EDIT_LECTURE",
            "DELETE_LECTURE",
            "VIEW_LECTURE_FILE",
        }

        self.assertTrue(
            actions.issubset(AdminAuditLog.Action.values)
        )

        self.assertIn(
            "COURSE", AdminAuditLog.TargetType.values
        )

        self.assertIn(
            "LECTURE", AdminAuditLog.TargetType.values
        )

    def test_course_changes(self):
        changes = get_changes(
            before={"course_name": "Old Name"},
            after={"course_name": "New Name"},
        )

        self.assertEqual(changes, {
            "course_name": {
                "before": "Old Name",
                "after": "New Name",
            }
        })

    def test_lecture_changes(self):
        changes = get_changes(
            before={"lecture_name": "Old Name"},
            after={
                "lecture_name": "New Name",
                "file_content": "private content",
            },
        )

        self.assertEqual(changes, {
            "lecture_name": {
                "before": "Old Name",
                "after": "New Name",
            }
        })