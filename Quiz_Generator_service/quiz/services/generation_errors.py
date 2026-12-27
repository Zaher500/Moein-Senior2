class QuizGenerationError(ValueError):
    error_code = "generation_failed"
    public_message = "Quiz generation failed."


class NoTextFoundError(QuizGenerationError):
    error_code = "no_text_found"
    public_message = "Lecture contains no usable text."


class IncompleteQuestionsError(QuizGenerationError):
    public_message = "Exam generation returned incomplete questions."


class InvalidQuestionDistributionError(QuizGenerationError):
    public_message = "Exam questions do not match lecture distribution."


class StagedFileError(FileNotFoundError):
    error_code = "extraction_failed"
    public_message = "Required staged lecture file is unavailable."


class ModelTimeoutError(QuizGenerationError):
    error_code = "timed_out"
    public_message = "Quiz generation timed out."


class UnsupportedFileError(QuizGenerationError):
    error_code = "unsupported_file"
    public_message = "Unsupported file format."


class FileExtractionError(QuizGenerationError):
    error_code = "extraction_failed"
    public_message = "Failed to extract text from file."


class CourseUnavailableError(RuntimeError):
    error_code = "course_unavailable"
    public_message = "Course Service is unavailable."


class QueueUnavailableError(RuntimeError):
    error_code = "queue_unavailable"
    public_message = "Failed to queue quiz generation."


class EmbeddingGenerationError(QuizGenerationError):
    """Raised when semantic deduplication cannot be completed."""

    pass