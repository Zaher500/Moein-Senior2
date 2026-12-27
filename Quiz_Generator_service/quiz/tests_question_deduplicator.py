import unittest
from unittest.mock import Mock

import numpy as np

from quiz.services.question_deduplicator import (
    QuestionDeduplicator,
    similarity_threshold,
)


def question(text):
    return {"question_text": text}


class QuestionDeduplicatorTests(unittest.TestCase):

    def test_exact_duplicates(self):
        encoder = Mock(return_value=[[1.0, 0.0]])
        dedup = QuestionDeduplicator(encoder=encoder)

        result = dedup.filter_questions([
            question("What is API?"),
            question("  WHAT IS API?  "),
        ])

        self.assertEqual(len(result), 1)
        encoder.assert_called_once_with(["What is API?"])

    def test_semantic_duplicates(self):
        encoder = Mock(return_value=[
            [1.0, 0.0],
            [0.96, 0.28],
            [0.0, 1.0],
        ])

        dedup = QuestionDeduplicator(encoder=encoder)

        result = dedup.filter_questions([
            question("What is an API?"),
            question("Define an API."),
            question("What is unit testing?"),
        ])

        self.assertEqual(len(result), 2)
        self.assertEqual(
            result[1]["question_text"],
            "What is unit testing?",
        )

    def test_duplicates_across_batches(self):
        encoder = Mock(side_effect=[
            [[1.0, 0.0]],
            [[0.96, 0.28]],
        ])

        dedup = QuestionDeduplicator(encoder=encoder)

        first = dedup.filter_questions([
            question("What is an API?")
        ])

        second = dedup.filter_questions([
            question("Define an API.")
        ])

        self.assertEqual(len(first), 1)
        self.assertEqual(len(second), 0)

    def test_language_thresholds(self):
        self.assertEqual(
            similarity_threshold("API purpose", "Define API"),
            0.80,
        )

        self.assertEqual(
            similarity_threshold(
                "\u0645\u0627 \u0647\u064a \u0627\u0644\u0628\u0631\u0645\u062c\u0629",
                "\u0639\u0631\u0641 \u0627\u0644\u0628\u0631\u0645\u062c\u0629",
            ),
            0.67,
        )

    def test_empty_and_invalid_questions(self):
        encoder = Mock()
        dedup = QuestionDeduplicator(encoder=encoder)

        result = dedup.filter_questions([
            question(""),
            question("   "),
            question(None),
            {},
            None,
        ])

        self.assertEqual(result, [])
        encoder.assert_not_called()

    def test_invalid_embeddings(self):
        encoder = Mock(return_value=[[np.nan, 0.0]])
        dedup = QuestionDeduplicator(encoder=encoder)

        with self.assertRaises(ValueError):
            dedup.filter_questions([question("Test")])

    def test_independent_quizzes(self):
        encoder = Mock(return_value=[[1.0, 0.0]])

        first = QuestionDeduplicator(encoder=encoder)
        second = QuestionDeduplicator(encoder=encoder)

        questions = [question("What is an API?")]

        self.assertEqual(len(first.filter_questions(questions)), 1)
        self.assertEqual(len(second.filter_questions(questions)), 1)


if __name__ == "__main__":
    unittest.main()
