import json
import unittest
from unittest.mock import patch

from quiz.services.exam_generator import generate_exam_questions


def question(text):
    return {
        "question_type": "MCQ",
        "question_text": text,
    }


class ExamDeduplicationTests(unittest.TestCase):

    @patch("quiz.services.question_deduplicator.encode_questions")
    @patch("quiz.services.quiz_generator._generate_quiz_batch")
    def test_cross_lecture_semantic_duplicate(self, batch, encoder):
        batch.side_effect = [
            ("raw-A", [question("What is API?")]),
            ("raw-B", [question("Define API.")]),
            ("raw-retry", [question("What is unit testing?")]),
        ]

        encoder.side_effect = [
            [[1.0, 0.0]],
            [[0.96, 0.28]],
            [[0.0, 1.0]],
        ]

        raw, questions = generate_exam_questions(
            {"A": "Lecture A", "B": "Lecture B"},
            num_questions=2,
            question_mode="mcq",
            difficulty=4,
        )

        self.assertEqual(len(questions), 2)
        self.assertEqual(batch.call_count, 3)

        self.assertEqual(
            [q["source_lecture_id"] for q in questions],
            ["A", "B"],
        )

        self.assertEqual(
            questions[1]["question_text"],
            "What is unit testing?",
        )

        self.assertEqual(
            json.loads(raw["B"]),
            ["raw-B", "raw-retry"],
        )

        retry = batch.call_args.kwargs

        self.assertEqual(retry["text"], "Lecture B")
        self.assertEqual(retry["difficulty"], 4)
        self.assertEqual(retry["num_questions"], 1)
        self.assertIn(
            "What is API?",
            retry["excluded_questions"],
        )

    @patch("quiz.services.question_deduplicator.encode_questions")
    @patch("quiz.services.quiz_generator._generate_quiz_batch")
    def test_exam_fails_when_unique_quota_unreachable(
        self, batch, encoder
    ):
        batch.return_value = (
            "raw",
            [question("What is API?")],
        )

        encoder.return_value = [[1.0, 0.0]]

        with self.assertRaisesRegex(
            ValueError, "unique questions"
        ):
            generate_exam_questions(
                {"A": "Lecture A", "B": "Lecture B"},
                num_questions=2,
                question_mode="mcq",
            )

        self.assertEqual(batch.call_count, 4)
        encoder.assert_called_once()
