from quiz.gateway_test_helpers import (
    GatewayAPIClient,
    gateway_test_settings,
)

import uuid
from datetime import timedelta

from django.db import connection
from django.test import TestCase
from django.test.utils import CaptureQueriesContext
from django.urls import reverse
from django.utils import timezone
from rest_framework.test import APIClient

from .models import Answer, Question, Quiz, QuizAttempt


@gateway_test_settings
class StudentQuizListAPITests(TestCase):
    client_class = GatewayAPIClient

    def setUp(self):
        self.client = GatewayAPIClient()
        self.student_id = uuid.uuid4()
        self.other_student_id = uuid.uuid4()
        self.headers = {
            'HTTP_X_STUDENT_ID': str(self.student_id),
        }
        self.url = reverse('student_quiz_list')

    def create_quiz(self, **kwargs):
        defaults = {
            'student_id': self.student_id,
            'title': 'Database Quiz',
            'source': 'EXISTING',
            'status': 'READY',
            'num_questions': 5,
            'difficulty': 3,
        }
        defaults.update(kwargs)
        return Quiz.objects.create(**defaults)

    def create_attempt(self, quiz, **kwargs):
        defaults = {
            'quiz': quiz,
            'student_id': self.student_id,
            'status': 'IN_PROGRESS',
            'total': 5,
        }
        defaults.update(kwargs)
        return QuizAttempt.objects.create(**defaults)

    def get_data(self, params=None):
        response = self.client.get(
            self.url,
            params or {},
            **self.headers,
        )
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.data['success'])
        return response.data['data']

    def test_missing_student_header(self):
        response = self.client.get(self.url)
        self.assertEqual(response.status_code, 400)

    def test_invalid_student_header(self):
        response = self.client.get(
            self.url,
            HTTP_X_STUDENT_ID='invalid',
        )
        self.assertEqual(response.status_code, 400)

    def test_empty_quiz_list(self):
        data = self.get_data()
        self.assertEqual(data['count'], 0)
        self.assertEqual(data['quizzes'], [])

    def test_only_student_owned_quizzes(self):
        own = self.create_quiz()
        self.create_quiz(student_id=self.other_student_id)

        data = self.get_data()

        self.assertEqual(data['count'], 1)
        self.assertEqual(
            data['quizzes'][0]['quiz_id'],
            str(own.quiz_id),
        )

    def test_all_quiz_statuses(self):
        statuses = [
            'PENDING', 'PROCESSING', 'READY', 'FAILED',
        ]

        for status in statuses:
            self.create_quiz(status=status)

        data = self.get_data()

        self.assertEqual(
            {quiz['status'] for quiz in data['quizzes']},
            set(statuses),
        )

    def test_all_quiz_sources(self):
        sources = ['EXISTING', 'SCOPE', 'FILE', 'EXAM']

        for source in sources:
            self.create_quiz(source=source)

        data = self.get_data()

        self.assertEqual(
            {quiz['source'] for quiz in data['quizzes']},
            set(sources),
        )

    def test_never_started_quiz(self):
        self.create_quiz()
        quiz = self.get_data()['quizzes'][0]

        self.assertEqual(quiz['attempts_count'], 0)
        self.assertIsNone(quiz['in_progress_attempt'])
        self.assertIsNone(quiz['last_result'])

    def test_newest_quiz_first(self):
        older = self.create_quiz(title='Older')
        newer = self.create_quiz(title='Newer')

        now = timezone.now()

        Quiz.objects.filter(pk=older.pk).update(
            created_at=now - timedelta(minutes=5)
        )
        Quiz.objects.filter(pk=newer.pk).update(
            created_at=now
        )

        quizzes = self.get_data()['quizzes']

        self.assertEqual(
            [quiz['quiz_id'] for quiz in quizzes],
            [str(newer.quiz_id), str(older.quiz_id)],
        )

    def test_default_pagination(self):
        for _ in range(23):
            self.create_quiz()

        data = self.get_data()

        self.assertEqual(data['count'], 23)
        self.assertEqual(data['page'], 1)
        self.assertEqual(data['page_size'], 20)
        self.assertEqual(len(data['quizzes']), 20)

    def test_second_page(self):
        for _ in range(5):
            self.create_quiz()

        first = self.get_data({'page': 1, 'page_size': 3})
        second = self.get_data({'page': 2, 'page_size': 3})

        self.assertEqual(second['count'], 5)
        self.assertEqual(second['page'], 2)
        self.assertEqual(len(second['quizzes']), 2)

        first_ids = {q['quiz_id'] for q in first['quizzes']}
        second_ids = {q['quiz_id'] for q in second['quizzes']}

        self.assertFalse(first_ids & second_ids)

    def test_page_outside_results(self):
        self.create_quiz()

        data = self.get_data({'page': 100})

        self.assertEqual(data['count'], 1)
        self.assertEqual(data['quizzes'], [])

    def test_invalid_pagination(self):
        invalid_params = [
            {'page': 0},
            {'page': -1},
            {'page': 'invalid'},
            {'page_size': 0},
            {'page_size': 51},
            {'page_size': 'invalid'},
        ]

        for params in invalid_params:
            with self.subTest(params=params):
                response = self.client.get(
                    self.url,
                    params,
                    **self.headers,
                )
                self.assertEqual(response.status_code, 400)

    def test_in_progress_attempt_summary(self):
        quiz = self.create_quiz()
        attempt = self.create_attempt(quiz)

        question = Question.objects.create(
            quiz=quiz,
            question_type='TRUE_FALSE',
            question_text='SQL is a query language.',
            correct_answer='True',
            explanation='SQL is used to query databases.',
            order=1,
        )

        Answer.objects.create(
            attempt=attempt,
            question=question,
            selected_answer='True',
        )

        result = self.get_data()['quizzes'][0]

        self.assertEqual(result['attempts_count'], 0)
        self.assertIsNone(result['last_result'])

        progress = result['in_progress_attempt']

        self.assertEqual(
            progress['attempt_id'],
            str(attempt.attempt_id),
        )
        self.assertEqual(progress['answered_questions'], 1)
        self.assertEqual(progress['total_questions'], 5)

        self.assertNotIn('answers', progress)
        self.assertNotIn('questions', result)

    def test_last_result_and_in_progress_together(self):
        quiz = self.create_quiz()

        self.create_attempt(
            quiz,
            status='SUBMITTED',
            score=2,
            submitted_at=timezone.now() - timedelta(minutes=5),
        )

        latest = self.create_attempt(
            quiz,
            status='SUBMITTED',
            score=4,
            submitted_at=timezone.now(),
        )

        active = self.create_attempt(quiz)

        result = self.get_data()['quizzes'][0]

        self.assertEqual(result['attempts_count'], 2)
        self.assertEqual(
            result['last_result']['attempt_id'],
            str(latest.attempt_id),
        )
        self.assertEqual(result['last_result']['score'], 4)
        self.assertEqual(result['last_result']['total'], 5)
        self.assertEqual(
            result['last_result']['percentage'],
            80.0,
        )
        self.assertEqual(
            result['in_progress_attempt']['attempt_id'],
            str(active.attempt_id),
        )

    def test_foreign_attempts_are_excluded(self):
        quiz = self.create_quiz()

        self.create_attempt(
            quiz,
            student_id=self.other_student_id,
        )

        self.create_attempt(
            quiz,
            student_id=self.other_student_id,
            status='SUBMITTED',
            score=5,
            submitted_at=timezone.now(),
        )

        result = self.get_data()['quizzes'][0]

        self.assertEqual(result['attempts_count'], 0)
        self.assertIsNone(result['in_progress_attempt'])
        self.assertIsNone(result['last_result'])

    def test_query_count_does_not_grow_with_quiz_count(self):
        quiz = self.create_quiz()
        self.create_attempt(quiz)

        with CaptureQueriesContext(connection) as single:
            self.get_data({'page_size': 50})

        for _ in range(19):
            quiz = self.create_quiz()
            self.create_attempt(quiz)
            self.create_attempt(
                quiz,
                status='SUBMITTED',
                score=4,
                submitted_at=timezone.now(),
            )

        with CaptureQueriesContext(connection) as multiple:
            data = self.get_data({'page_size': 50})

        self.assertEqual(len(data['quizzes']), 20)
        self.assertEqual(len(single), len(multiple))
        # One additional bulk query for stale quiz recovery.
        self.assertLessEqual(len(multiple), 4)
