import json
import unittest
from unittest.mock import Mock, patch

from quiz.services.quiz_generator import generate_quiz
from quiz.services.question_deduplicator import QuestionDeduplicator


def question(text, kind="MCQ"):
    return {
        "question_text": text,
        "question_type": kind,
    }


class QuizDeduplicationTests(unittest.TestCase):

    @patch("quiz.services.quiz_generator._generate_quiz_batch")
    def test_replace_duplicate(self, batch):
        batch.side_effect = [
            ("raw1", [
                question("What is API?"),
                question("Define API."),
            ]),
            ("raw2", [
                question("What is unit testing?"),
            ]),
        ]

        encoder = Mock(side_effect=[
            [[1.0, 0.0], [0.96, 0.28]],
            [[0.0, 1.0]],
        ])

        raw, questions = generate_quiz(
            text="Software engineering",
            num_questions=2,
            question_mode="mcq",
            difficulty=4,
            deduplicator=QuestionDeduplicator(encoder),
        )

        self.assertEqual(len(questions), 2)
        self.assertEqual(batch.call_count, 2)
        self.assertEqual(json.loads(raw), ["raw1", "raw2"])

        retry = batch.call_args.kwargs
        self.assertEqual(retry["num_questions"], 1)
        self.assertEqual(retry["difficulty"], 4)
        self.assertIn(
            "What is API?",
            retry["excluded_questions"],
        )

    @patch("quiz.services.quiz_generator._generate_quiz_batch")
    def test_retry_limit(self, batch):
        batch.return_value = (
            "raw",
            [question("What is API?")],
        )

        encoder = Mock(return_value=[[1.0, 0.0]])

        _, questions = generate_quiz(
            text="API",
            num_questions=3,
            question_mode="mcq",
            deduplicator=QuestionDeduplicator(encoder),
        )

        self.assertEqual(batch.call_count, 3)
        self.assertEqual(len(questions), 1)

    @patch("quiz.services.quiz_generator._generate_quiz_batch")
    def test_mixed_question_quotas(self, batch):
        batch.side_effect = [
            ("raw1", [
                question("API purpose"),
                question("API definition"),
                question("Testing statement", "TRUE_FALSE"),
            ]),
            ("raw2", [
                question("Database statement", "TRUE_FALSE"),
            ]),
        ]

        encoder = Mock(side_effect=[
            [[1.0, 0.0, 0.0],
             [0.96, 0.28, 0.0],
             [0.0, 1.0, 0.0]],
            [[0.0, 0.0, 1.0]],
        ])

        with patch(
            "quiz.services.quiz_generator.random.randint",
            return_value=1,
        ):
            _, questions = generate_quiz(
                text="Software engineering",
                num_questions=3,
                question_mode="mixed",
                deduplicator=QuestionDeduplicator(encoder),
            )

        types = [q["question_type"] for q in questions]

        self.assertEqual(len(questions), 3)
        self.assertEqual(types.count("MCQ"), 1)
        self.assertEqual(types.count("TRUE_FALSE"), 2)
        self.assertEqual(
            batch.call_args.kwargs["question_mode"],
            "true_false",
        )

    @patch(
        "quiz.services.question_deduplicator.encode_questions"
    )
    @patch("quiz.services.quiz_generator._generate_quiz_batch")
    def test_single_question_skips_embeddings(
        self, batch, encoder
    ):
        batch.return_value = (
            "raw",
            [question("What is API?")],
        )

        _, questions = generate_quiz(
            text="API",
            num_questions=1,
            question_mode="mcq",
        )

        self.assertEqual(len(questions), 1)
        encoder.assert_not_called()
        batch.assert_called_once()
