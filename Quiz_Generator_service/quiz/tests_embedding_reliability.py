from unittest.mock import Mock, patch

import numpy as np

from django.test import SimpleTestCase

from quiz.services.generation_errors import (
    EmbeddingGenerationError,
    QuizGenerationError,
)
from quiz.services.question_deduplicator import (
    QuestionDeduplicator,
    encode_questions,
)


MODULE = "quiz.services.question_deduplicator"


class EmbeddingReliabilityTests(SimpleTestCase):
    def setUp(self):
        self.question = {
            "question_type": "TRUE_FALSE",
            "question_text": "An API connects software components.",
            "correct_answer": "true",
        }

    def test_public_error_contract_preserved(self):
        error = EmbeddingGenerationError("Internal model failure")

        self.assertIsInstance(error, QuizGenerationError)
        self.assertEqual(error.error_code, "generation_failed")
        self.assertEqual(
            error.public_message,
            QuizGenerationError.public_message,
        )

    def test_model_loading_failure(self):
        with patch(f"{MODULE}._model", None):
            with patch(
                "sentence_transformers.SentenceTransformer",
                side_effect=OSError("Model unavailable"),
            ):
                with self.assertRaises(EmbeddingGenerationError) as context:
                    encode_questions(["Test question"])

        self.assertIsInstance(context.exception.__cause__, OSError)

    def test_model_encoding_failure(self):
        model = Mock()
        model.encode.side_effect = RuntimeError("Encoding failed")

        with patch(f"{MODULE}._model", model):
            with self.assertRaises(EmbeddingGenerationError) as context:
                encode_questions(["Test question"])

        self.assertIsInstance(
            context.exception.__cause__,
            RuntimeError,
        )

    def test_encoder_failure(self):
        encoder = Mock(side_effect=RuntimeError("Encoder unavailable"))

        deduplicator = QuestionDeduplicator(encoder=encoder)

        with self.assertRaises(EmbeddingGenerationError):
            deduplicator.filter_questions([self.question])

        self.assertEqual(deduplicator.accepted_questions, [])
        self.assertEqual(deduplicator.seen, set())

    def test_invalid_embeddings_rejected(self):
        invalid_vectors = {
            "wrong_shape": np.array([1.0, 0.0]),
            "wrong_count": np.array([[1.0, 0.0], [0.0, 1.0]]),
            "empty_dimension": np.empty((1, 0)),
            "nan": np.array([[np.nan, 1.0]]),
            "infinity": np.array([[np.inf, 1.0]]),
            "zero_vector": np.array([[0.0, 0.0]]),
            "non_numeric": np.array([["invalid", "vector"]]),
        }

        for name, vectors in invalid_vectors.items():
            with self.subTest(case=name):
                deduplicator = QuestionDeduplicator(encoder=Mock(return_value=vectors))

                with self.assertRaises(EmbeddingGenerationError):
                    deduplicator.filter_questions([self.question])

                self.assertEqual(
                    deduplicator.accepted_questions,
                    [],
                )
                self.assertEqual(deduplicator.seen, set())

    def test_dimension_mismatch_across_batches(self):
        encoder = Mock(
            side_effect=[
                np.array([[1.0, 0.0]]),
                np.array([[0.0, 1.0, 0.0]]),
            ]
        )

        deduplicator = QuestionDeduplicator(encoder=encoder)

        deduplicator.filter_questions([self.question])

        second_question = {
            **self.question,
            "question_text": "Unit testing verifies individual units.",
        }

        with self.assertRaises(EmbeddingGenerationError):
            deduplicator.filter_questions([second_question])

        self.assertEqual(
            deduplicator.accepted_questions,
            [self.question],
        )

    def test_failed_model_load_can_be_retried(self):
        model = Mock()
        model.encode.return_value = np.array([[1.0, 0.0]])

        with patch(f"{MODULE}._model", None):
            with patch(
                "sentence_transformers.SentenceTransformer",
                side_effect=[
                    OSError("Model unavailable"),
                    model,
                ],
            ) as constructor:
                with self.assertRaises(EmbeddingGenerationError):
                    encode_questions(["Test question"])

                vectors = encode_questions(["Test question"])

                self.assertEqual(constructor.call_count, 2)

                np.testing.assert_array_equal(
                    vectors,
                    np.array([[1.0, 0.0]]),
                )
