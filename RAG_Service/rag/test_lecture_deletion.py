import uuid
from unittest.mock import MagicMock, patch

from django.test import SimpleTestCase, override_settings
from django.urls import reverse
from pymilvus import MilvusException
from rest_framework import status
from rest_framework.test import APIClient

from rag.services.vector_store_service import VectorStoreService

KEY = "test-internal-key"
DELETE_PATH = "rag.views.VectorStoreService.delete_lecture_chunks"
LIST_PATH = "rag.views.VectorStoreService.list_lectures"


class VectorStoreDeletionTests(SimpleTestCase):
    def test_filter_scopes_by_student_and_lists_lecture_ids(self):
        expr = VectorStoreService.build_lecture_filter("s-1", ["l-1", "l-2"])

        self.assertEqual(
            expr,
            'student_id == "s-1" and lecture_id in ["l-1", "l-2"]',
        )

    @override_settings(MILVUS_TIMEOUT=7)
    @patch.object(VectorStoreService, "get_collection")
    def test_delete_uses_filter_and_returns_delete_count(self, get_collection):
        collection = get_collection.return_value
        collection.delete.return_value = MagicMock(delete_count=4)

        count = VectorStoreService.delete_lecture_chunks("s-1", ["l-1"])

        self.assertEqual(count, 4)
        collection.delete.assert_called_once_with(
            expr='student_id == "s-1" and lecture_id in ["l-1"]',
            timeout=7,
        )
        collection.flush.assert_not_called()

    @override_settings(MILVUS_TIMEOUT=7)
    @patch.object(VectorStoreService, "get_collection")
    def test_list_lectures_counts_chunks_per_lecture(self, get_collection):
        iterator = get_collection.return_value.query_iterator.return_value
        iterator.next.side_effect = [
            [
                {"student_id": "s-1", "lecture_id": "l-1"},
                {"student_id": "s-1", "lecture_id": "l-1"},
            ],
            [{"student_id": "s-2", "lecture_id": "l-9"}],
            [],
        ]

        lectures = VectorStoreService.list_lectures()

        self.assertEqual(lectures, [
            {"student_id": "s-1", "lecture_id": "l-1", "chunk_count": 2},
            {"student_id": "s-2", "lecture_id": "l-9", "chunk_count": 1},
        ])
        get_collection.return_value.query_iterator.assert_called_once_with(
            batch_size=1000,
            expr='chunk_id != ""',
            output_fields=["student_id", "lecture_id"],
            timeout=7,
        )
        iterator.close.assert_called_once()

    @patch.object(VectorStoreService, "get_collection")
    def test_list_lectures_closes_iterator_on_error(self, get_collection):
        iterator = get_collection.return_value.query_iterator.return_value
        iterator.next.side_effect = MilvusException(message="down")

        with self.assertRaises(MilvusException):
            VectorStoreService.list_lectures()

        iterator.close.assert_called_once()


@override_settings(RAG_INTERNAL_API_KEY=KEY)
class DeleteLectureChunksAPITests(SimpleTestCase):
    def setUp(self):
        self.client = APIClient()
        self.student_id = uuid.uuid4()
        self.lecture_id = uuid.uuid4()

    def post(self, payload, key=KEY):
        headers = {"HTTP_X_INTERNAL_SERVICE_KEY": key} if key else {}
        return self.client.post(
            reverse("rag-delete-lecture-chunks"),
            payload,
            format="json",
            **headers,
        )

    def valid_payload(self):
        return {
            "student_id": str(self.student_id),
            "lecture_ids": [str(self.lecture_id)],
        }

    @patch(DELETE_PATH)
    def test_rejects_missing_or_invalid_key(self, delete):
        for key in (None, "wrong-key"):
            with self.subTest(key=key):
                response = self.post(self.valid_payload(), key=key)
                self.assertEqual(response.status_code, status.HTTP_403_FORBIDDEN)

        delete.assert_not_called()

    @patch(DELETE_PATH)
    def test_rejects_invalid_payloads(self, delete):
        too_many = [str(uuid.uuid4()) for _ in range(501)]
        payloads = {
            "missing student": {"lecture_ids": [str(self.lecture_id)]},
            "student not uuid": {"student_id": "student-1", "lecture_ids": [str(self.lecture_id)]},
            "missing lecture_ids": {"student_id": str(self.student_id)},
            "empty lecture_ids": {"student_id": str(self.student_id), "lecture_ids": []},
            "lecture not uuid": {"student_id": str(self.student_id), "lecture_ids": ['x" or 1==1']},
            "too many ids": {"student_id": str(self.student_id), "lecture_ids": too_many},
        }

        for name, payload in payloads.items():
            with self.subTest(name):
                response = self.post(payload)
                self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)

        delete.assert_not_called()

    @patch(DELETE_PATH, return_value=3)
    def test_deletes_and_returns_count(self, delete):
        response = self.post(self.valid_payload())

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.json(), {
            "deleted_count": 3,
            "lecture_ids": [str(self.lecture_id)],
        })
        delete.assert_called_once_with(
            student_id=str(self.student_id),
            lecture_ids=[str(self.lecture_id)],
        )

    @patch(DELETE_PATH, return_value=0)
    def test_lecture_without_chunks_returns_zero(self, delete):
        response = self.post(self.valid_payload())

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.json()["deleted_count"], 0)

    @patch(DELETE_PATH, return_value=1)
    def test_ids_are_normalized_to_the_form_stored_at_ingestion(self, delete):
        # Course ingests str(uuid): lowercase with hyphens. Other spellings
        # of the same UUID must build a filter with that exact form.
        stored_lecture_id = str(self.lecture_id)
        payload = {
            "student_id": str(self.student_id).upper(),
            "lecture_ids": [self.lecture_id.hex.upper(), stored_lecture_id],
        }

        response = self.post(payload)

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        delete.assert_called_once_with(
            student_id=str(self.student_id),
            lecture_ids=[stored_lecture_id],
        )
        self.assertIn(
            f'lecture_id in ["{stored_lecture_id}"]',
            VectorStoreService.build_lecture_filter(
                str(self.student_id), [stored_lecture_id],
            ),
        )

    @patch(DELETE_PATH, side_effect=MilvusException(message="down"))
    def test_returns_503_when_milvus_is_down(self, delete):
        response = self.post(self.valid_payload())

        self.assertEqual(response.status_code, status.HTTP_503_SERVICE_UNAVAILABLE)
        self.assertEqual(response.json(), {"error": "vector_store_unavailable"})

    @patch.object(VectorStoreService, "get_collection")
    def test_milvus_timeout_returns_503(self, get_collection):
        # What pymilvus raises when timeout= expires while Milvus is down.
        get_collection.return_value.delete.side_effect = MilvusException(
            message="Retry timeout: 5s",
        )

        response = self.post(self.valid_payload())

        self.assertEqual(response.status_code, status.HTTP_503_SERVICE_UNAVAILABLE)
        self.assertEqual(response.json(), {"error": "vector_store_unavailable"})
        self.assertEqual(get_collection.return_value.delete.call_args.kwargs["timeout"], 5)


@override_settings(RAG_INTERNAL_API_KEY=KEY)
class ListLecturesAPITests(SimpleTestCase):
    def setUp(self):
        self.client = APIClient()

    def get(self, key=KEY):
        headers = {"HTTP_X_INTERNAL_SERVICE_KEY": key} if key else {}
        return self.client.get(reverse("rag-list-lectures"), **headers)

    @patch(LIST_PATH, return_value=[
        {"student_id": "s-1", "lecture_id": "l-1", "chunk_count": 2},
    ])
    def test_lists_lectures(self, list_lectures):
        response = self.get()

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertEqual(response.json(), {"lectures": [
            {"student_id": "s-1", "lecture_id": "l-1", "chunk_count": 2},
        ]})

    @patch(LIST_PATH)
    def test_rejects_missing_key(self, list_lectures):
        self.assertEqual(self.get(key=None).status_code, status.HTTP_403_FORBIDDEN)
        list_lectures.assert_not_called()

    @patch(LIST_PATH, side_effect=MilvusException(message="down"))
    def test_returns_503_when_milvus_is_down(self, list_lectures):
        response = self.get()

        self.assertEqual(response.status_code, status.HTTP_503_SERVICE_UNAVAILABLE)

    @patch.object(VectorStoreService, "get_collection")
    def test_milvus_timeout_returns_503(self, get_collection):
        get_collection.return_value.query_iterator.side_effect = MilvusException(
            message="Retry timeout: 5s",
        )

        response = self.get()

        self.assertEqual(response.status_code, status.HTTP_503_SERVICE_UNAVAILABLE)
        self.assertEqual(response.json(), {"error": "vector_store_unavailable"})


class InternalRoutesTests(SimpleTestCase):
    def test_routes(self):
        self.assertEqual(reverse("rag-list-lectures"), "/api/rag/lectures/")
        self.assertEqual(
            reverse("rag-delete-lecture-chunks"),
            "/api/rag/lectures/delete/",
        )
