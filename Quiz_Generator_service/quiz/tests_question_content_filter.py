import json
import unittest
from unittest.mock import patch

from quiz.services.question_content_filter import (
    is_educational_question,
)
from quiz.services.quiz_generator import generate_quiz


class QuestionContentFilterTests(unittest.TestCase):

    def test_english_metadata_rejected(self):
        questions = [
            "Who is the author of this lecture?",
            "Who prepared this presentation?",
            "On which page is the definition mentioned?",
            "What is the slide number?",
            "Which reference is listed in the bibliography?",
            "This lecture was written by John.",
        ]

        for text in questions:
            with self.subTest(text=text):
                self.assertFalse(
                    is_educational_question(
                        {"question_text": text}
                    )
                )

    def test_arabic_metadata_rejected(self):
        questions = [
            "من مؤلف هذه المحاضرة؟",
            "من أعد هذه المحاضرة؟",
            "ما رقم الصفحة التي ورد فيها التعريف؟",
            "في أي شريحة ورد التعريف؟",
            "أي مرجع ورد في قائمة المراجع؟",
            "هذه المحاضرة من إعداد أحمد.",
        ]

        for text in questions:
            with self.subTest(text=text):
                self.assertFalse(
                    is_educational_question(
                        {"question_text": text}
                    )
                )

    def test_educational_questions_preserved(self):
        questions = [
            "What is the purpose of unit testing?",
            "What is a reference variable in Java?",
            "Who developed Dijkstra's algorithm?",
            "What is an author attribute in HTML?",
            "ما وظيفة خوارزمية البحث الثنائي؟",
            "ما الفرق بين Scrum وKanban؟",
            "من طور خوارزمية ديكسترا؟",
            "ما مفهوم المراجع في لغة جافا؟",
        ]

        for text in questions:
            with self.subTest(text=text):
                self.assertTrue(
                    is_educational_question(
                        {"question_text": text}
                    )
                )

    def test_invalid_questions(self):
        for question in [
            None, {}, {"question_text": ""},
            {"question_text": None},
        ]:
            with self.subTest(question=question):
                self.assertFalse(
                    is_educational_question(question)
                )

    @patch("quiz.services.quiz_generator.call_hf_llm")
    def test_educational_prompt(self, llm):
        llm.return_value = json.dumps([{
            "question_type": "TRUE_FALSE",
            "question_text": "Unit testing tests individual units.",
            "options": "",
            "correct_answer": "True",
            "explanation": "Unit testing focuses on units.",
            "topic": "Unit Testing",
        }])

        _, questions = generate_quiz(
            text="Unit testing tests individual units.",
            num_questions=1,
            question_mode="true_false",
        )

        self.assertEqual(len(questions), 1)

        prompt = llm.call_args.args[0]

        self.assertIn(
            "EDUCATIONAL CONTENT REQUIREMENT",
            prompt,
        )

    @patch("quiz.services.quiz_generator._generate_quiz_batch")
    def test_rejected_question_is_replaced(self, batch):
        batch.side_effect = [
            ("raw1", [{
                "question_type": "MCQ",
                "question_text": "Who wrote this lecture?",
            }]),
            ("raw2", [{
                "question_type": "MCQ",
                "question_text": "What is unit testing?",
            }]),
        ]

        _, questions = generate_quiz(
            text="Software engineering",
            num_questions=1,
            question_mode="mcq",
        )

        self.assertEqual(batch.call_count, 2)
        self.assertEqual(len(questions), 1)
        self.assertEqual(
            questions[0]["question_text"],
            "What is unit testing?",
        )

    @patch("quiz.services.quiz_generator._generate_quiz_batch")
    def test_metadata_never_accepted_after_retries(self, batch):
        batch.return_value = (
            "raw",
            [{
                "question_type": "MCQ",
                "question_text": "Who wrote this lecture?",
            }],
        )

        _, questions = generate_quiz(
            text="Software engineering",
            num_questions=1,
            question_mode="mcq",
        )

        self.assertEqual(batch.call_count, 3)
        self.assertEqual(questions, [])
