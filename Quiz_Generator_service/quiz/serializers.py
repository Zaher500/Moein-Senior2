from rest_framework import serializers
from .models import Quiz, Question, QuizAttempt, Answer
from .services.public_error_service import get_public_quiz_error


class PublicQuizErrorMixin:
    def get_error(self, obj):
        return get_public_quiz_error(obj)["error"]

    def get_error_code(self, obj):
        return get_public_quiz_error(obj)["error_code"]



class QuestionSerializer(serializers.ModelSerializer):
    options = serializers.SerializerMethodField()

    class Meta:
        model = Question
        fields = '__all__'

    def get_options(self, obj):
        if obj.options:
            return [opt.strip() for opt in obj.options.split('|')]
        return []

    def validate(self, data):
        question_type = data.get('question_type')
        options_str = data.get('options')
        correct_answer = data.get('correct_answer')

        if question_type == 'MCQ':
            if not options_str:
                raise serializers.ValidationError({"options": "MCQ questions must have options."})

            options_list = [opt.strip() for opt in options_str.split('|')]

            if len(options_list) != 4:
                raise serializers.ValidationError({"options": "MCQ must have exactly 4 options separated by a pipe (|)."})

            if correct_answer not in options_list:
                raise serializers.ValidationError({"correct_answer": "Correct answer must exactly match one of the options."})

        return data


class StudentQuestionSerializer(QuestionSerializer):
    """Expose only safe question fields to students."""

    class Meta(QuestionSerializer.Meta):
        fields = [
            'question_id',
            'question_type',
            'question_text',
            'options',
            'order',
        ]


class QuizSerializer(
    PublicQuizErrorMixin,
    serializers.ModelSerializer,
):
    error = serializers.SerializerMethodField()
    error_code = serializers.SerializerMethodField()
    questions = StudentQuestionSerializer(many=True, read_only=True)

    class Meta:
        model = Quiz
        fields = [
            'quiz_id',
            'lecture_id',
            'course_id',
            'student_id',
            'title',
            'source',
            'status',
            'error',
            'error_code',
            'num_questions',
            'difficulty',
            'created_at',
            'updated_at',
            'questions',
        ]


class AnswerSerializer(serializers.ModelSerializer):
    class Meta:
        model = Answer
        fields = '__all__'


class QuizAttemptSerializer(serializers.ModelSerializer):
    answers = AnswerSerializer(many=True, read_only=True)

    class Meta:
        model = QuizAttempt
        fields = '__all__'


class StudentQuizListSerializer(
    PublicQuizErrorMixin,
    serializers.ModelSerializer,
):
    error = serializers.SerializerMethodField()
    error_code = serializers.SerializerMethodField()
    attempts_count = serializers.IntegerField(read_only=True)
    in_progress_attempt = serializers.SerializerMethodField()
    last_result = serializers.SerializerMethodField()

    class Meta:
        model = Quiz
        fields = [
            'quiz_id',
            'title',
            'source',
            'lecture_id',
            'course_id',
            'status',
            'error',
            'error_code',
            'num_questions',
            'difficulty',
            'created_at',
            'updated_at',
            'attempts_count',
            'in_progress_attempt',
            'last_result',
        ]

    def get_in_progress_attempt(self, obj):
        attempt = self.context['attempts'].get(
            obj.in_progress_attempt_id
        )

        if attempt is None:
            return None

        return {
            'attempt_id': str(attempt.attempt_id),
            'answered_questions': attempt.answered_questions,
            'total_questions': attempt.total,
            'updated_at': attempt.updated_at,
        }

    def get_last_result(self, obj):
        attempt = self.context['attempts'].get(
            obj.last_result_id
        )

        if attempt is None:
            return None

        percentage = (
            round((attempt.score / attempt.total) * 100, 2)
            if attempt.total > 0
            else 0.0
        )

        return {
            'attempt_id': str(attempt.attempt_id),
            'score': attempt.score,
            'total': attempt.total,
            'percentage': percentage,
            'submitted_at': attempt.submitted_at,
        }
