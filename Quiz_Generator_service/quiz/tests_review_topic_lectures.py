import uuid

from django.test import TestCase
from django.urls import reverse
from django.utils import timezone

from quiz.models import Quiz, Question, QuizAttempt, Answer
from quiz.services.error_analysis_service import (
    get_student_error_analysis,
)
from quiz.gateway_test_helpers import (
    GatewayAPIClient,
    gateway_test_settings,
)


UNANSWERED = object()


@gateway_test_settings
class ReviewTopicLecturesTests(TestCase):
    client_class = GatewayAPIClient

    def setUp(self):
        self.student_id = uuid.uuid4()
        self.course_id = uuid.uuid4()
        self.lecture_a = uuid.uuid4()
        self.lecture_b = uuid.uuid4()

    def create_quiz(
        self,
        source,
        answers,
        lecture_id=None,
        course_id=None,
        source_lecture_ids=None,
    ):
        quiz = Quiz.objects.create(
            student_id=self.student_id,
            course_id=course_id,
            lecture_id=lecture_id,
            title="Test quiz",
            source=source,
            status="READY",
            num_questions=len(answers),
        )

        attempt = QuizAttempt.objects.create(
            quiz=quiz,
            student_id=self.student_id,
            status="SUBMITTED",
            total=len(answers),
            score=sum(answer is True for answer in answers),
            submitted_at=timezone.now(),
        )

        if source_lecture_ids is None:
            source_lecture_ids = [None] * len(answers)

        for index, result in enumerate(answers):
            question = Question.objects.create(
                quiz=quiz,
                question_type="MCQ",
                question_text=f"Question {index}",
                topic="Software Testing",
                options="A|B|C|D",
                correct_answer="A",
                explanation="Test explanation",
                order=index,
                source_lecture_id=source_lecture_ids[index],
            )

            if result is not UNANSWERED:
                Answer.objects.create(
                    attempt=attempt,
                    question=question,
                    selected_answer="A" if result is True else "B",
                    is_correct=result,
                )

        return quiz

    def get_topic(self):
        result = get_student_error_analysis(self.student_id)
        return result["topic_performance"][0]

    def test_single_lecture_counts_and_api_response(self):
        self.create_quiz(
            source="EXISTING",
            course_id=self.course_id,
            lecture_id=self.lecture_a,
            answers=[True, False, UNANSWERED, None],
        )

        response = self.client.get(
            reverse("review_topics"),
            HTTP_X_STUDENT_ID=str(self.student_id),
        )

        self.assertEqual(response.status_code, 200)

        data = response.json()["data"]
        topic = data["topic_performance"][0]

        self.assertEqual(topic["correct_answers"], 1)
        self.assertEqual(topic["incorrect_answers"], 1)
        self.assertEqual(topic["unanswered_questions"], 1)
        self.assertEqual(topic["ungraded_answers"], 1)

        expected = [{
            "lecture_id": str(self.lecture_a),
            "total_questions": 4,
            "incorrect_answers": 2,
        }]

        self.assertEqual(topic["lectures"], expected)
        self.assertEqual(
            data["review_topics"][0]["lectures"],
            expected,
        )

    def test_exam_lectures_sorted_by_errors(self):
        self.create_quiz(
            source="EXAM",
            course_id=self.course_id,
            answers=[True, False, False, UNANSWERED],
            source_lecture_ids=[
                self.lecture_a,
                self.lecture_a,
                self.lecture_b,
                self.lecture_b,
            ],
        )

        topic = self.get_topic()

        self.assertEqual(topic["lectures"], [
            {
                "lecture_id": str(self.lecture_b),
                "total_questions": 2,
                "incorrect_answers": 2,
            },
            {
                "lecture_id": str(self.lecture_a),
                "total_questions": 2,
                "incorrect_answers": 1,
            },
        ])

    def test_file_quiz_has_no_lectures(self):
        self.create_quiz(
            source="FILE",
            answers=[False],
        )

        self.assertEqual(self.get_topic()["lectures"], [])

    def test_file_with_optional_lecture_does_not_infer_source(self):
        self.create_quiz(
            source="FILE",
            course_id=self.course_id,
            lecture_id=self.lecture_a,
            answers=[False],
        )

        self.assertEqual(self.get_topic()["lectures"], [])

    def test_question_source_takes_priority(self):
        self.create_quiz(
            source="EXAM",
            course_id=self.course_id,
            lecture_id=self.lecture_b,
            answers=[False],
            source_lecture_ids=[self.lecture_a],
        )

        topic = self.get_topic()

        self.assertEqual(
            topic["lectures"][0]["lecture_id"],
            str(self.lecture_a),
        )

    def test_file_errors_do_not_pollute_lecture_statistics(self):
        self.create_quiz(
            source="EXISTING",
            course_id=self.course_id,
            lecture_id=self.lecture_a,
            answers=[False],
        )

        self.create_quiz(
            source="FILE",
            course_id=self.course_id,
            lecture_id=self.lecture_b,
            answers=[False],
        )

        topic = self.get_topic()

        self.assertEqual(topic["total_questions"], 2)
        self.assertEqual(topic["incorrect_answers"], 2)
        self.assertEqual(topic["lectures"], [
            {
                "lecture_id": str(self.lecture_a),
                "total_questions": 1,
                "incorrect_answers": 1,
            }
        ])

    def test_correct_topic_keeps_lecture_statistics(self):
        self.create_quiz(
            source="EXISTING",
            course_id=self.course_id,
            lecture_id=self.lecture_a,
            answers=[True],
        )

        result = get_student_error_analysis(self.student_id)

        self.assertEqual(result["review_topics"], [])
        self.assertEqual(
            result["topic_performance"][0]["lectures"],
            [{
                "lecture_id": str(self.lecture_a),
                "total_questions": 1,
                "incorrect_answers": 0,
            }],
        )