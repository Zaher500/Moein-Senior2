from ..models import Answer


def build_attempt_result(attempt):
    """
    Build a complete result for a submitted quiz attempt.

    Uses stored grading results without regrading.
    Includes unanswered questions without creating Answer records.
    """
    if attempt.status != "SUBMITTED":
        raise ValueError(
            "Results are only available for submitted attempts"
        )

    quiz = attempt.quiz

    questions = quiz.questions.order_by(
        "order",
        "question_id",
    )

    answers_by_question = {
        answer.question_id: answer
        for answer in Answer.objects.filter(
            attempt=attempt,
            question__quiz_id=quiz.quiz_id,
        )
    }

    results = []

    for question in questions:
        answer = answers_by_question.get(
            question.question_id
        )

        results.append({
            "question_id": str(question.question_id),
            "question_type": question.question_type,
            "question_text": question.question_text,
            "options": (
                question.options.split("|")
                if question.options
                else []
            ),
            "selected_answer": (
                answer.selected_answer.strip()
                if answer is not None
                else None
            ),
            "correct_answer": question.correct_answer,
            "is_correct": (
                bool(answer.is_correct)
                if answer is not None
                else False
            ),
            "explanation": question.explanation,
            "order": question.order,
        })

    percentage = (
        round(attempt.score / attempt.total * 100, 2)
        if attempt.total > 0
        else 0.0
    )

    return {
        "attempt_id": str(attempt.attempt_id),
        "quiz_id": str(quiz.quiz_id),
        "title": quiz.title,
        "score": attempt.score,
        "total": attempt.total,
        "percentage": percentage,
        "submitted_at": attempt.submitted_at,
        "results": results,
    }
