import unittest

from quiz.services.question_deduplicator import (
    QuestionDeduplicator,
    get_mcq_answer,
)


MCQ = {
    "question_type": "MCQ",
    "question_text": "Question A",
    "correct_answer": "A. Correct concept",
}

TRUE_STATEMENT = {
    "question_type": "TRUE_FALSE",
    "question_text": "Equivalent statement",
    "correct_answer": "True",
}

DIFFERENT = {
    "question_type": "TRUE_FALSE",
    "question_text": "Different statement",
    "correct_answer": "True",
}


def encoder(texts):
    vectors = {
        "Question A": [1.0, 0.0, 0.0],
        "Correct concept": [0.0, 1.0, 0.0],
        "Equivalent statement": [0.0, 1.0, 0.0],
        "Different statement": [0.0, 0.0, 1.0],
        "Question B": [0.0, 0.0, 1.0],
    }

    return [vectors[text] for text in texts]


class AnswerAwareDeduplicationTests(unittest.TestCase):

    def test_cross_type_duplicate(self):
        dedup = QuestionDeduplicator(encoder)

        result = dedup.filter_questions([
            MCQ, TRUE_STATEMENT
        ])

        self.assertEqual(len(result), 1)

    def test_reverse_order(self):
        dedup = QuestionDeduplicator(encoder)

        result = dedup.filter_questions([
            TRUE_STATEMENT, MCQ
        ])

        self.assertEqual(len(result), 1)

    def test_different_knowledge_preserved(self):
        dedup = QuestionDeduplicator(encoder)

        result = dedup.filter_questions([
            MCQ, DIFFERENT
        ])

        self.assertEqual(len(result), 2)

    def test_cross_batch_duplicate(self):
        dedup = QuestionDeduplicator(encoder)

        self.assertEqual(
            len(dedup.filter_questions([MCQ])), 1
        )

        self.assertEqual(
            len(dedup.filter_questions([TRUE_STATEMENT])), 0
        )

    def test_false_statement_not_answer_matched(self):
        dedup = QuestionDeduplicator(encoder)

        statement = {
            **TRUE_STATEMENT,
            "correct_answer": "False",
        }

        result = dedup.filter_questions([
            MCQ, statement
        ])

        self.assertEqual(len(result), 2)

    def test_same_answer_different_mcqs(self):
        dedup = QuestionDeduplicator(encoder)

        another = {
            **MCQ,
            "question_text": "Question B",
        }

        result = dedup.filter_questions([
            MCQ, another
        ])

        self.assertEqual(len(result), 2)

    def test_answer_normalization(self):
        self.assertEqual(
            get_mcq_answer(MCQ),
            "Correct concept",
        )

    def test_generic_answer_ignored(self):
        self.assertIsNone(
            get_mcq_answer({
                **MCQ,
                "correct_answer": "All of the above",
            })
        )


class MCQAnswerAwareRegressionTests(unittest.TestCase):

    def make_questions(self, first_answer, second_answer):
        return [
            {
                "question_type": "MCQ",
                "question_text": "First question",
                "correct_answer": first_answer,
            },
            {
                "question_type": "MCQ",
                "question_text": "Second question",
                "correct_answer": second_answer,
            },
        ]

    def make_encoder(self, similarity):
        def mock_encoder(texts):
            vectors = {
                "First question": [1.0, 0.0, 0.0],
                "Second question": [
                    similarity,
                    (1.0 - similarity ** 2) ** 0.5,
                    0.0,
                ],
            }
            return [
                vectors.get(text, [0.0, 0.0, 1.0])
                for text in texts
            ]

        return mock_encoder

    def test_same_answer_above_lower_threshold(self):
        questions = self.make_questions(
            "System Testing", "System Testing"
        )
        dedup = QuestionDeduplicator(self.make_encoder(0.70))
        self.assertEqual(
            dedup.filter_questions(questions), questions[:1]
        )

    def test_different_answers_high_similarity(self):
        questions = self.make_questions(
            "System Testing", "Integration Testing"
        )
        dedup = QuestionDeduplicator(self.make_encoder(0.95))
        self.assertEqual(
            dedup.filter_questions(questions), questions
        )

    def test_same_answer_below_threshold(self):
        questions = self.make_questions(
            "System Testing", "System Testing"
        )
        dedup = QuestionDeduplicator(self.make_encoder(0.66))
        self.assertEqual(
            dedup.filter_questions(questions), questions
        )

    def test_normalized_answer_match(self):
        questions = self.make_questions(
            "A. System Testing", "B. system   testing"
        )
        dedup = QuestionDeduplicator(self.make_encoder(0.70))
        self.assertEqual(
            dedup.filter_questions(questions), questions[:1]
        )

    def test_mcq_duplicate_across_batches(self):
        questions = self.make_questions(
            "System Testing", "System Testing"
        )
        dedup = QuestionDeduplicator(self.make_encoder(0.70))
        self.assertEqual(
            dedup.filter_questions(questions[:1]), questions[:1]
        )
        self.assertEqual(
            dedup.filter_questions(questions[1:]), []
        )

    def test_generic_answer_preserves_legacy_threshold(self):
        questions = self.make_questions(
            "All of the above", "All of the above"
        )
        lower = QuestionDeduplicator(self.make_encoder(0.70))
        higher = QuestionDeduplicator(self.make_encoder(0.85))
        self.assertEqual(
            lower.filter_questions(questions), questions
        )
        self.assertEqual(
            higher.filter_questions(questions), questions[:1]
        )
