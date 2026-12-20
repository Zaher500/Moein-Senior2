"""Evidence sufficiency: setting, cosine score, decision and response shape."""
import os
import subprocess
import sys
from pathlib import Path
from unittest.mock import MagicMock, patch

from django.core.exceptions import ImproperlyConfigured
from django.test import SimpleTestCase, override_settings
from django.urls import reverse
from rest_framework import status
from rest_framework.test import APIClient

from core.settings import read_min_dense_score
from rag.services.evidence import assess_evidence
from rag.services.rag_service import RAGService
from rag.services.vector_store_service import VectorStoreService, cosine_similarity

KEY = "test-internal-key"
SEARCH_PATH = "rag.services.rag_service.VectorStoreService.search_chunks"
EMBED_PATH = "rag.services.rag_service.EmbeddingService.embed_text"


def chunk(index: int, dense_score) -> dict:
    return {
        "chunk_id": f"chunk-{index}",
        "chunk_text": f"Chunk text {index}",
        "lecture_id": "lecture-1",
        "course_id": "course-1",
        "chunk_index": index,
        "source_type": "lecture",
        "student_id": "student-1",
        "score": round(1 / (60 + index), 6),
        "dense_score": dense_score,
    }


class MinDenseScoreSettingTests(SimpleTestCase):
    def read(self, raw):
        env = {key: value for key, value in os.environ.items() if key != "RAG_TEST_MIN"}
        if raw is not None:
            env["RAG_TEST_MIN"] = raw
        with patch.dict(os.environ, env, clear=True):
            return read_min_dense_score("RAG_TEST_MIN")

    def test_unset_or_blank_turns_the_check_off(self):
        self.assertIsNone(self.read(None))
        self.assertIsNone(self.read(""))
        self.assertIsNone(self.read("   "))

    def test_parses_values_from_zero_to_one(self):
        self.assertEqual(self.read(" 0.47 "), 0.47)
        self.assertEqual(self.read("0"), 0.0)
        self.assertEqual(self.read("1"), 1.0)

    def test_rejects_non_numbers(self):
        with self.assertRaisesMessage(ImproperlyConfigured, "RAG_TEST_MIN must be a number."):
            self.read("high")

    def test_rejects_values_outside_zero_to_one(self):
        for raw in ("-0.1", "1.01", "47"):
            with self.subTest(raw=raw):
                with self.assertRaisesMessage(
                    ImproperlyConfigured, "RAG_TEST_MIN must be between 0 and 1."
                ):
                    self.read(raw)

    def test_startup_fails_on_an_invalid_value(self):
        env = os.environ.copy()
        env["SECRET_KEY"] = "test-only-secret-key"
        env["RAG_MIN_DENSE_SCORE"] = "1.5"
        result = subprocess.run(
            [sys.executable, "-c", "import core.settings"],
            cwd=Path(__file__).resolve().parent.parent,
            env=env,
            capture_output=True,
            text=True,
            timeout=60,
        )

        self.assertNotEqual(result.returncode, 0)
        self.assertIn("RAG_MIN_DENSE_SCORE must be between 0 and 1", result.stderr)


class CosineSimilarityTests(SimpleTestCase):
    def test_cosine_of_vectors(self):
        self.assertAlmostEqual(cosine_similarity([1.0, 0.0], [1.0, 0.0]), 1.0)
        self.assertAlmostEqual(cosine_similarity([1.0, 0.0], [0.0, 1.0]), 0.0)
        # Not normalized: still a cosine.
        self.assertAlmostEqual(cosine_similarity([2.0, 0.0], [3.0, 3.0]), 0.70710678)

    def test_missing_or_zero_vector_has_no_score(self):
        self.assertIsNone(cosine_similarity([1.0, 0.0], None))
        self.assertIsNone(cosine_similarity([1.0, 0.0], []))
        self.assertIsNone(cosine_similarity([1.0, 0.0], [0.0, 0.0]))


class AssessEvidenceTests(SimpleTestCase):
    @override_settings(RAG_MIN_DENSE_SCORE=0.47)
    def test_boundary_is_inclusive(self):
        self.assertTrue(assess_evidence([chunk(0, 0.47)])["sufficient"])
        self.assertFalse(assess_evidence([chunk(0, 0.4699)])["sufficient"])

    @override_settings(RAG_MIN_DENSE_SCORE=0.47)
    def test_uses_the_best_chunk_not_the_first(self):
        evidence = assess_evidence([chunk(0, 0.30), chunk(1, 0.512345), chunk(2, 0.41)])

        self.assertEqual(
            evidence,
            {"sufficient": True, "top_dense_score": 0.5123, "min_dense_score": 0.47},
        )

    @override_settings(RAG_MIN_DENSE_SCORE=0.47)
    def test_no_chunks_is_never_sufficient(self):
        self.assertEqual(
            assess_evidence([]),
            {"sufficient": False, "top_dense_score": None, "min_dense_score": 0.47},
        )

    @override_settings(RAG_MIN_DENSE_SCORE=None)
    def test_check_off_is_sufficient_whenever_there_are_chunks(self):
        self.assertEqual(
            assess_evidence([chunk(0, 0.10)]),
            {"sufficient": True, "top_dense_score": 0.1, "min_dense_score": None},
        )
        self.assertFalse(assess_evidence([])["sufficient"])

    @override_settings(RAG_MIN_DENSE_SCORE=0.47)
    def test_chunks_without_dense_scores_are_sufficient_with_a_warning(self):
        with self.assertLogs("rag.services.evidence", level="WARNING"):
            evidence = assess_evidence([chunk(0, None)])

        self.assertTrue(evidence["sufficient"])
        self.assertIsNone(evidence["top_dense_score"])


class VectorStoreDenseScoreTests(SimpleTestCase):
    @patch.object(VectorStoreService, "get_collection")
    @patch("rag.services.vector_store_service.AnnSearchRequest")
    @patch("rag.services.vector_store_service.RRFRanker")
    def test_hits_get_a_dense_score_from_their_vector(self, _ranker, _request, get_collection):
        def hit(chunk_id, vector):
            item = MagicMock()
            item.id = chunk_id
            item.distance = 0.03
            values = {"chunk_text": "text", "embedding": vector}
            item.entity.get.side_effect = values.get
            return item

        get_collection.return_value.hybrid_search.return_value = [
            [hit("a", [1.0, 0.0]), hit("b", [0.0, 1.0]), hit("c", None)]
        ]

        result = VectorStoreService.search_chunks(
            query_embedding=[1.0, 0.0], query_text="q", limit=3, student_id="s-1"
        )

        self.assertAlmostEqual(result[0]["dense_score"], 1.0)
        self.assertAlmostEqual(result[1]["dense_score"], 0.0)
        self.assertIsNone(result[2]["dense_score"])
        self.assertNotIn("embedding", result[0])
        output_fields = get_collection.return_value.hybrid_search.call_args.kwargs["output_fields"]
        self.assertIn("embedding", output_fields)


@override_settings(RAG_MIN_DENSE_SCORE=0.47)
@patch(EMBED_PATH, return_value=[0.1, 0.2])
class RetrieveEvidenceTests(SimpleTestCase):
    def test_evidence_is_added_and_the_chunk_schema_is_unchanged(self, _embed):
        with patch(SEARCH_PATH, return_value=[chunk(0, 0.61), chunk(1, 0.52)]):
            result = RAGService.retrieve_context(student_id="student-1", query="What is RAG?")

        self.assertEqual(
            result["evidence"],
            {"sufficient": True, "top_dense_score": 0.61, "min_dense_score": 0.47},
        )
        self.assertEqual(
            set(result["chunks"][0]),
            {"chunk_id", "chunk_text", "lecture_id", "course_id", "chunk_index",
             "source_type", "student_id", "score"},
        )
        self.assertEqual(
            set(result["sources"][0]),
            {"chunk_id", "lecture_id", "course_id", "chunk_index", "score"},
        )

    def test_weak_chunks_are_still_returned_but_marked_insufficient(self, _embed):
        with patch(SEARCH_PATH, return_value=[chunk(0, 0.41), chunk(1, 0.33)]):
            result = RAGService.retrieve_context(student_id="student-1", query="Capital of France?")

        self.assertFalse(result["evidence"]["sufficient"])
        self.assertEqual(result["evidence"]["top_dense_score"], 0.41)
        self.assertEqual(len(result["chunks"]), 2)

    def test_no_chunks_is_insufficient(self, _embed):
        with patch(SEARCH_PATH, return_value=[]):
            result = RAGService.retrieve_context(student_id="student-1", query="anything")

        self.assertEqual(
            result["evidence"],
            {"sufficient": False, "top_dense_score": None, "min_dense_score": 0.47},
        )

    def test_one_log_line_with_score_and_decision(self, _embed):
        with patch(SEARCH_PATH, return_value=[chunk(0, 0.41)]):
            with self.assertLogs("rag.services.rag_service", level="INFO") as logs:
                RAGService.retrieve_context(student_id="student-1", query="q")

        self.assertEqual(len(logs.output), 1)
        self.assertIn("top_dense_score=0.41", logs.output[0])
        self.assertIn("min_dense_score=0.47", logs.output[0])
        self.assertIn("sufficient=False", logs.output[0])


@override_settings(RAG_INTERNAL_API_KEY=KEY, RAG_MIN_DENSE_SCORE=0.47)
@patch(EMBED_PATH, return_value=[0.1, 0.2])
class RetrieveEvidenceAPITests(SimpleTestCase):
    def post(self):
        return APIClient().post(
            reverse("rag-retrieve"),
            {"student_id": "student-1", "query": "What is RAG?"},
            format="json",
            HTTP_X_INTERNAL_SERVICE_KEY=KEY,
        )

    def test_response_has_evidence_and_no_vectors_or_dense_scores(self, _embed):
        with patch(SEARCH_PATH, return_value=[chunk(0, 0.55)]):
            response = self.post()

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        body = response.json()
        self.assertEqual(set(body), {"chunks", "context_text", "sources", "evidence"})
        self.assertEqual(
            body["evidence"],
            {"sufficient": True, "top_dense_score": 0.55, "min_dense_score": 0.47},
        )
        self.assertNotIn("embedding", response.content.decode())
        self.assertNotIn("dense_score", body["chunks"][0])
        self.assertNotIn("dense_score", body["sources"][0])

    @override_settings(RAG_MIN_DENSE_SCORE=None)
    def test_check_off_reports_null_minimum(self, _embed):
        with patch(SEARCH_PATH, return_value=[chunk(0, 0.12)]):
            body = self.post().json()

        self.assertEqual(
            body["evidence"],
            {"sufficient": True, "top_dense_score": 0.12, "min_dense_score": None},
        )
