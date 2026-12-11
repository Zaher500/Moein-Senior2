"""RAG chunk deletion: client, delete views, ingestion race and orphan command.

The ORM, RAG and the file system are mocked, so no database or service is needed.
"""
import io
import tempfile
import uuid
from contextlib import ExitStack
from unittest.mock import MagicMock, call, patch

import requests
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management import CommandError, call_command
from django.test import SimpleTestCase, override_settings
from rest_framework.test import APIRequestFactory

from Course import views
from Course.management.commands.cleanup_rag_orphans import find_orphans
from Course.services.rag_client import (
    RAGClientError,
    delete_lecture_chunks,
    list_rag_lectures,
)

STUDENT = str(uuid.uuid4())
COURSE = str(uuid.uuid4())
LECTURE = str(uuid.uuid4())
RAG_SETTINGS = {"RAG_SERVICE_URL": "http://rag:8008/", "RAG_INTERNAL_API_KEY": "test-key"}
CLIENT = "Course.services.rag_client.requests"
COMMAND = "Course.management.commands.cleanup_rag_orphans"


def ok_response(payload):
    response = MagicMock()
    response.json.return_value = payload
    return response


@override_settings(**RAG_SETTINGS)
class DeleteClientTests(SimpleTestCase):

    @patch(f"{CLIENT}.post", return_value=ok_response({"deleted_count": 3}))
    def test_sends_expected_request_and_returns_count(self, post):
        count = delete_lecture_chunks(uuid.UUID(STUDENT), [uuid.UUID(LECTURE)])

        self.assertEqual(count, 3)
        post.assert_called_once_with(
            "http://rag:8008/api/rag/lectures/delete/",
            json={"student_id": STUDENT, "lecture_ids": [LECTURE]},
            headers={"X-Internal-Service-Key": "test-key"},
            timeout=10,
        )

    @override_settings(RAG_DELETE_TIMEOUT=4)
    @patch(f"{CLIENT}.post", return_value=ok_response({"deleted_count": 0}))
    def test_timeout_can_be_configured(self, post):
        delete_lecture_chunks(STUDENT, [LECTURE])

        self.assertEqual(post.call_args.kwargs["timeout"], 4)

    @patch(f"{CLIENT}.post", return_value=ok_response({"deleted_count": 2}))
    def test_sends_more_than_500_ids_in_batches(self, post):
        ids = [str(uuid.uuid4()) for _ in range(501)]

        self.assertEqual(delete_lecture_chunks(STUDENT, ids), 4)
        batches = [c.kwargs["json"]["lecture_ids"] for c in post.call_args_list]
        self.assertEqual(batches, [ids[:500], ids[500:]])

    @patch(f"{CLIENT}.post")
    def test_wraps_connection_and_http_errors(self, post):
        http_error = MagicMock()
        http_error.raise_for_status.side_effect = requests.HTTPError("503")
        post.side_effect = [requests.ConnectionError("down"), http_error]

        for _ in range(2):
            with self.assertRaises(RAGClientError):
                delete_lecture_chunks(STUDENT, [LECTURE])

    @override_settings(RAG_INTERNAL_API_KEY=None)
    @patch(f"{CLIENT}.post")
    def test_missing_key_raises_without_request(self, post):
        with self.assertRaises(RAGClientError):
            delete_lecture_chunks(STUDENT, [LECTURE])
        post.assert_not_called()

    @patch(f"{CLIENT}.get", return_value=ok_response({"lectures": [{"lecture_id": LECTURE}]}))
    def test_list_returns_lectures(self, get):
        self.assertEqual(list_rag_lectures(), [{"lecture_id": LECTURE}])
        get.assert_called_once_with(
            "http://rag:8008/api/rag/lectures/",
            headers={"X-Internal-Service-Key": "test-key"},
            timeout=60,
        )

    @patch(f"{CLIENT}.get", side_effect=requests.Timeout("slow"))
    def test_list_wraps_errors(self, get):
        with self.assertRaises(RAGClientError):
            list_rag_lectures()


class RecordingAtomic:
    """Stands in for transaction.atomic: records commit or rollback."""

    def __init__(self, events):
        self.events = events

    def __call__(self):
        return self

    def __enter__(self):
        self.events.append("begin")

    def __exit__(self, exc_type, exc, tb):
        self.events.append("rollback" if exc_type else "commit")
        return False


class DeleteViewTestCase(SimpleTestCase):
    def setUp(self):
        self.events = []
        self.patch("Course.views.transaction.atomic", RecordingAtomic(self.events))
        self.rag_delete = self.patch("Course.views.delete_lecture_chunks")
        self.rag_delete.side_effect = lambda *a: self.events.append("rag_delete")
        self.course = MagicMock(course_name="Networks")
        self.course.delete.side_effect = lambda: self.events.append("delete_rows")
        self.patch("Course.views.Course.objects.get", return_value=self.course)

    def patch(self, target, *args, **kwargs):
        patcher = patch(target, *args, **kwargs)
        self.addCleanup(patcher.stop)
        return patcher.start()

    def fail_rag(self):
        def fail(*args):
            self.events.append("rag_delete")
            raise RAGClientError("down")
        self.rag_delete.side_effect = fail

    def delete_request(self):
        return APIRequestFactory().delete("/", HTTP_X_STUDENT_ID=STUDENT)


class DeleteLectureViewTests(DeleteViewTestCase):
    def setUp(self):
        super().setUp()
        self.lecture = MagicMock(lecture_name="Lecture 1", file_name="l1.pdf")
        self.lecture.delete.side_effect = lambda: self.events.append("delete_rows")
        self.patch("Course.views.Lecture.objects.get", return_value=self.lecture)
        self.delete_file = self.patch("Course.views._delete_lecture_file")
        self.delete_file.side_effect = lambda *a: self.events.append("files") or (True, False)

    def call_view(self):
        return views.delete_lecture(self.delete_request(), course_id=COURSE, lecture_id=LECTURE)

    def test_deletes_row_then_chunks_then_file(self):
        response = self.call_view()

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["file_deleted"], True)
        self.assertEqual(self.events, ["begin", "delete_rows", "rag_delete", "commit", "files"])
        self.rag_delete.assert_called_once_with(STUDENT, [LECTURE])
        self.delete_file.assert_called_once_with(STUDENT, COURSE, "l1.pdf")

    def test_rag_failure_rolls_back_and_keeps_file(self):
        self.fail_rag()

        response = self.call_view()

        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.data, {"error": views.RAG_DELETE_FAILED_MESSAGE})
        self.assertEqual(self.events, ["begin", "delete_rows", "rag_delete", "rollback"])
        self.delete_file.assert_not_called()


class DeleteCourseViewTests(DeleteViewTestCase):
    def setUp(self):
        super().setUp()
        self.lecture_ids = [uuid.uuid4(), uuid.uuid4()]
        self.course.lectures.values_list.return_value = self.lecture_ids
        self.delete_files = self.patch("Course.views._delete_course_files")
        self.delete_files.side_effect = lambda *a: self.events.append("files") or (["a.pdf"], True)

    def call_view(self):
        return views.delete_course(self.delete_request(), course_id=COURSE)

    def test_one_rag_call_with_all_lecture_ids_then_files(self):
        response = self.call_view()

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["files_deleted"], ["a.pdf"])
        self.assertEqual(self.events, ["begin", "delete_rows", "rag_delete", "commit", "files"])
        self.rag_delete.assert_called_once_with(STUDENT, self.lecture_ids)

    def test_course_without_lectures_does_not_call_rag(self):
        self.course.lectures.values_list.return_value = []

        self.assertEqual(self.call_view().status_code, 200)
        self.rag_delete.assert_not_called()

    def test_rag_failure_rolls_back_and_keeps_files(self):
        self.fail_rag()

        response = self.call_view()

        self.assertEqual(response.status_code, 503)
        self.assertEqual(self.events, ["begin", "delete_rows", "rag_delete", "rollback"])
        self.delete_files.assert_not_called()


class DeleteStudentCoursesTests(SimpleTestCase):
    def setUp(self):
        # The view prints an emoji, which fails on a non-UTF-8 console.
        patcher = patch("builtins.print")
        patcher.start()
        self.addCleanup(patcher.stop)

    @patch("Course.views.delete_lecture_chunks", side_effect=RAGClientError("down"))
    @patch("Course.views.Course.objects.filter")
    @patch("Course.views.Lecture.objects.filter")
    def test_rag_failure_is_best_effort(self, lecture_filter, course_filter, rag_delete):
        lecture_filter.return_value.values_list.return_value = [uuid.UUID(LECTURE)]

        response = views.delete_student_courses(APIRequestFactory().delete("/"), student_id=STUDENT)

        self.assertEqual(response.status_code, 200)
        course_filter.return_value.delete.assert_called_once()
        rag_delete.assert_called_once_with(STUDENT, [uuid.UUID(LECTURE)])

    @patch("Course.views.delete_lecture_chunks")
    @patch("Course.views.Course.objects.filter")
    @patch("Course.views.Lecture.objects.filter")
    def test_student_without_lectures_does_not_call_rag(self, lecture_filter, course_filter, rag_delete):
        lecture_filter.return_value.values_list.return_value = []

        views.delete_student_courses(APIRequestFactory().delete("/"), student_id=STUDENT)

        rag_delete.assert_not_called()


class ImmediateThread:
    def __init__(self, target=None, daemon=None, **kwargs):
        self.target = target

    def start(self):
        self.target()


class UploadDeleteRaceTests(SimpleTestCase):
    """The lecture is deleted while its upload is still being processed."""

    PATCHED = (
        "get_student_id_from_token",
        "Course.objects.get",
        "Lecture.objects.create",
        "process_document_for_summarization",
        "send_for_rag_ingestion",
        "send_for_summarization",
        "LectureSerializer",
        "delete_lecture_chunks",
    )

    def run_upload(self, lecture_exists, ingestion_error=None):
        with ExitStack() as stack:
            mocks = {n: stack.enter_context(patch(f"Course.views.{n}")) for n in self.PATCHED}
            stack.enter_context(patch("Course.views._lecture_exists", side_effect=lecture_exists))
            stack.enter_context(patch("Course.views.threading.Thread", ImmediateThread))
            stack.enter_context(override_settings(MEDIA_ROOT=stack.enter_context(tempfile.TemporaryDirectory())))
            mocks["get_student_id_from_token"].return_value = STUDENT
            mocks["Course.objects.get"].return_value = MagicMock(course_id=COURSE)
            mocks["Lecture.objects.create"].return_value = MagicMock(lecture_id=LECTURE)
            mocks["process_document_for_summarization"].return_value = "Extracted text"
            mocks["send_for_rag_ingestion"].side_effect = ingestion_error
            upload = SimpleUploadedFile("l.pdf", b"x", content_type="application/pdf")
            request = APIRequestFactory().post("/", {"lecture_name": "L1", "file": upload}, format="multipart")
            response = views.upload_lecture(request, course_id=COURSE)
        self.assertEqual(response.status_code, 201)
        return mocks

    def test_lecture_still_exists_runs_ingestion_and_summarization(self):
        mocks = self.run_upload([True, True])

        mocks["send_for_rag_ingestion"].assert_called_once()
        mocks["send_for_summarization"].assert_called_once()
        mocks["delete_lecture_chunks"].assert_not_called()

    def test_deleted_before_ingestion_skips_rag_and_summarization(self):
        mocks = self.run_upload([False])

        mocks["send_for_rag_ingestion"].assert_not_called()
        mocks["send_for_summarization"].assert_not_called()
        mocks["delete_lecture_chunks"].assert_not_called()

    def test_deleted_during_ingestion_removes_inserted_chunks(self):
        mocks = self.run_upload([True, False])

        mocks["send_for_rag_ingestion"].assert_called_once()
        mocks["delete_lecture_chunks"].assert_called_once_with(STUDENT, [LECTURE])
        mocks["send_for_summarization"].assert_not_called()

    def test_failed_ingestion_still_cleans_up_when_deleted(self):
        mocks = self.run_upload([True, False], ingestion_error=RAGClientError("timeout"))

        mocks["delete_lecture_chunks"].assert_called_once_with(STUDENT, [LECTURE])


class FindOrphansTests(SimpleTestCase):
    def test_splits_orphans_and_non_uuid_entries(self):
        orphan_id = str(uuid.uuid4())
        rag_lectures = [
            {"student_id": STUDENT, "lecture_id": LECTURE.upper(), "chunk_count": 2},
            {"student_id": STUDENT.upper(), "lecture_id": orphan_id, "chunk_count": 5},
            {"student_id": "student-1", "lecture_id": "lecture-1", "chunk_count": 1},
        ]

        orphans, skipped = find_orphans(rag_lectures, {LECTURE})

        self.assertEqual(orphans, [{"student_id": STUDENT, "lecture_id": orphan_id, "chunk_count": 5}])
        self.assertEqual(skipped, [rag_lectures[2]])


@patch(f"{COMMAND}.delete_lecture_chunks", return_value=4)
@patch(f"{COMMAND}.list_rag_lectures")
@patch(f"{COMMAND}.Lecture.objects.values_list", return_value=[uuid.UUID(LECTURE)])
class CleanupCommandTests(SimpleTestCase):
    other_student = str(uuid.uuid4())
    orphans = [
        {"student_id": STUDENT, "lecture_id": str(uuid.uuid4()), "chunk_count": 2},
        {"student_id": STUDENT, "lecture_id": str(uuid.uuid4()), "chunk_count": 1},
        {"student_id": other_student, "lecture_id": str(uuid.uuid4()), "chunk_count": 3},
    ]

    def run_command(self, *args):
        out = io.StringIO()
        call_command("cleanup_rag_orphans", *args, stdout=out, stderr=io.StringIO())
        return out.getvalue()

    def test_default_run_prints_database_lists_orphans_and_deletes_nothing(
        self, values_list, list_rag, rag_delete,
    ):
        list_rag.return_value = self.orphans

        output = self.run_command()

        self.assertTrue(output.startswith("Course database: django.db.backends."))
        self.assertIn("3 orphan lecture(s), 6 chunk(s); 0 skipped.", output)
        self.assertIn("Dry run: nothing deleted.", output)
        rag_delete.assert_not_called()

    def test_delete_refuses_more_orphans_than_max_delete(self, values_list, list_rag, rag_delete):
        list_rag.return_value = self.orphans

        with self.assertRaisesMessage(CommandError, "3 orphan lectures exceed --max-delete 2"):
            self.run_command("--delete", "--max-delete", "2")
        rag_delete.assert_not_called()

    def test_default_max_delete_is_5(self, values_list, list_rag, rag_delete):
        list_rag.return_value = [
            {"student_id": STUDENT, "lecture_id": str(uuid.uuid4()), "chunk_count": 1}
            for _ in range(6)
        ]

        with self.assertRaisesMessage(CommandError, "exceed --max-delete 5"):
            self.run_command("--delete")
        rag_delete.assert_not_called()

    def test_delete_deletes_orphans_grouped_by_student(self, values_list, list_rag, rag_delete):
        list_rag.return_value = self.orphans

        self.run_command("--delete")

        rag_delete.assert_has_calls([
            call(STUDENT, [self.orphans[0]["lecture_id"], self.orphans[1]["lecture_id"]]),
            call(self.other_student, [self.orphans[2]["lecture_id"]]),
        ])

    def test_refuses_to_run_when_course_has_no_lectures(self, values_list, list_rag, rag_delete):
        values_list.return_value = []

        with self.assertRaises(CommandError):
            self.run_command()
        list_rag.assert_not_called()

    def test_rag_list_failure_is_a_command_error(self, values_list, list_rag, rag_delete):
        list_rag.side_effect = RAGClientError("down")

        with self.assertRaises(CommandError):
            self.run_command()

    def test_delete_failure_continues_then_errors(self, values_list, list_rag, rag_delete):
        list_rag.return_value = self.orphans
        rag_delete.side_effect = RAGClientError("down")

        with self.assertRaises(CommandError):
            self.run_command("--delete")
        self.assertEqual(rag_delete.call_count, 2)
