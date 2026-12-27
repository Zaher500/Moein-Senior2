from .generation_errors import (
    QuizGenerationError,
    UnsupportedFileError,
    NoTextFoundError,
    FileExtractionError,
    ModelTimeoutError,
    CourseUnavailableError,
    QueueUnavailableError,
)


PUBLIC_ERRORS = {
    error.error_code: error.public_message
    for error in (
        QuizGenerationError,
        UnsupportedFileError,
        NoTextFoundError,
        FileExtractionError,
        ModelTimeoutError,
        CourseUnavailableError,
        QueueUnavailableError,
    )
}


def get_public_quiz_error(quiz):
    if quiz.status != "FAILED":
        return {
            "error": None,
            "error_code": None,
        }

    error_code = quiz.error_code

    if error_code not in PUBLIC_ERRORS:
        error_code = "generation_failed"

    return {
        "error": PUBLIC_ERRORS[error_code],
        "error_code": error_code,
    }
