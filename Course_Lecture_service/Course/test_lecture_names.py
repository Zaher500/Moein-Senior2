import uuid
from unittest.mock import patch

from django.test import SimpleTestCase
from django.urls import resolve
from rest_framework.test import APIRequestFactory

from Course import views

OBJECTS_PATH = "Course.views.Lecture.objects"


class LectureNamesTests(SimpleTestCase):
    """GET /api/lectures/names/: the ORM is mocked, so no database is needed."""

    def setUp(self):
        self.factory = APIRequestFactory()
        self.student_id = str(uuid.uuid4())
        self.lecture_id = uuid.uuid4()
        self.course_id = uuid.uuid4()

    def get(self, ids=None, student_id="default"):
        headers = {}
        if student_id == "default":
            student_id = self.student_id
        if student_id is not None:
            headers["HTTP_X_STUDENT_ID"] = student_id
        params = {} if ids is None else {"ids": ids}
        request = self.factory.get("/api/lectures/names/", params, **headers)
        return views.get_lecture_names(request)

    def row(self, lecture_id=None, name="Network Basics"):
        return {
            "lecture_id": lecture_id or self.lecture_id,
            "lecture_name": name,
            "course_id": self.course_id,
            "course_id__course_name": "Computer Networks",
        }

    def test_route_is_not_taken_by_the_lecture_detail_route(self):
        self.assertIs(resolve("/api/lectures/names/").func, views.get_lecture_names)

    @patch(OBJECTS_PATH)
    def test_returns_names_of_the_students_own_lectures(self, objects):
        objects.filter.return_value.values.return_value = [self.row()]
        other_id = uuid.uuid4()

        response = self.get(f"{self.lecture_id}, {other_id},{self.lecture_id}")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data, {
            "lectures": [{
                "lecture_id": str(self.lecture_id),
                "lecture_name": "Network Basics",
                "course_id": str(self.course_id),
                "course_name": "Computer Networks",
            }],
        })
        objects.filter.assert_called_once_with(
            lecture_id__in={self.lecture_id, other_id},
            student_id=uuid.UUID(self.student_id),
        )
        objects.filter.return_value.values.assert_called_once_with(
            "lecture_id", "lecture_name", "course_id", "course_id__course_name"
        )

    @patch(OBJECTS_PATH)
    def test_unknown_or_foreign_ids_are_left_out(self, objects):
        objects.filter.return_value.values.return_value = []

        response = self.get(str(uuid.uuid4()))

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data, {"lectures": []})

    @patch(OBJECTS_PATH)
    def test_missing_student_returns_401(self, objects):
        response = self.get(str(self.lecture_id), student_id=None)

        self.assertEqual(response.status_code, 401)
        objects.filter.assert_not_called()

    @patch(OBJECTS_PATH)
    def test_invalid_student_id_returns_401(self, objects):
        response = self.get(str(self.lecture_id), student_id="not-a-uuid")

        self.assertEqual(response.status_code, 401)
        objects.filter.assert_not_called()

    @patch(OBJECTS_PATH)
    def test_missing_or_empty_ids_return_400(self, objects):
        for ids in (None, "", " , "):
            with self.subTest(ids=ids):
                self.assertEqual(self.get(ids).status_code, 400)
        objects.filter.assert_not_called()

    @patch(OBJECTS_PATH)
    def test_invalid_id_returns_400(self, objects):
        response = self.get(f"{self.lecture_id},not-a-uuid")

        self.assertEqual(response.status_code, 400)
        objects.filter.assert_not_called()

    @patch(OBJECTS_PATH)
    def test_more_than_the_maximum_ids_returns_400(self, objects):
        ids = ",".join(str(uuid.uuid4()) for _ in range(views.LECTURE_NAMES_MAX_IDS + 1))

        response = self.get(ids)

        self.assertEqual(response.status_code, 400)
        objects.filter.assert_not_called()

    @patch(OBJECTS_PATH)
    def test_the_maximum_number_of_ids_is_accepted(self, objects):
        objects.filter.return_value.values.return_value = []
        ids = ",".join(str(uuid.uuid4()) for _ in range(views.LECTURE_NAMES_MAX_IDS))

        self.assertEqual(self.get(ids).status_code, 200)
