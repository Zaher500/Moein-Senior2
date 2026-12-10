from uuid import UUID

from rest_framework.decorators import api_view, parser_classes
from rest_framework.parsers import MultiPartParser
from rest_framework.response import Response
from rest_framework import status

from .serializers import (
    ChatSessionSerializer,
    ChatMessageSerializer,
    CreateChatSessionSerializer,
    SendMessageSerializer,
    ChatAttachmentSerializer,
)
from ChatBot.utils.user_headers import get_user_from_headers

from .selectors.chat_session_selector import (
    get_student_sessions,
    get_student_session_or_404,
)
from .selectors.chat_message_selector import get_session_messages
from .selectors.attachment_selector import get_student_attachment_or_404
from .services.chat_session_service import ChatSessionService
from .services.chat_orchestrator import ChatOrchestrator
from .services.claude_chat import AttachmentsNotReady, ClaudeBusy, ClaudeUnavailable
from .services.attachment_service import AttachmentError, ChatAttachmentService
from .services.rate_limit import RateLimited, check_upload_rate
from .services.token_quota import DailyQuotaExceeded

# Errors of a Claude session message, mapped to responses by claude_error_response.
CLAUDE_MESSAGE_ERRORS = (
    AttachmentsNotReady, ClaudeUnavailable, ClaudeBusy, RateLimited, DailyQuotaExceeded,
)

RATE_LIMITED_TEXT = "Too many requests. Please wait before trying again."
BUSY_TEXT = "The assistant is busy. Please try again in a few seconds."
QUOTA_TEXT = "You have reached today's assistant limit. It resets at midnight (Syria time)."


# 429 or 503 with retry_after_seconds in the body: the gateway passes on only
# Content-Type and Content-Disposition, so clients cannot rely on Retry-After.
def retry_later_response(error, code, retry_after_seconds, status_code):
    response = Response({
        "error": error,
        "code": code,
        "retry_after_seconds": retry_after_seconds,
    }, status=status_code)
    response["Retry-After"] = str(retry_after_seconds)
    return response


def claude_error_response(exc):
    if isinstance(exc, AttachmentsNotReady):
        return Response({
            "error": "Some attachments are still being processed",
            "code": "attachments_not_ready",
            "attachment_ids": [str(attachment_id) for attachment_id in exc.attachment_ids],
        }, status=status.HTTP_409_CONFLICT)
    if isinstance(exc, RateLimited):
        return retry_later_response(
            RATE_LIMITED_TEXT, "rate_limited", exc.retry_after_seconds,
            status.HTTP_429_TOO_MANY_REQUESTS,
        )
    if isinstance(exc, DailyQuotaExceeded):
        # Same status as rate_limited: clients tell them apart by "code".
        response = retry_later_response(
            QUOTA_TEXT, "daily_quota_exceeded", exc.retry_after_seconds,
            status.HTTP_429_TOO_MANY_REQUESTS,
        )
        response.data["quota"] = exc.quota
        return response
    if isinstance(exc, ClaudeBusy):
        return retry_later_response(
            BUSY_TEXT, "llm_busy", exc.retry_after_seconds, status.HTTP_503_SERVICE_UNAVAILABLE
        )
    return Response({
        "error": "The assistant is temporarily unavailable. Please try again.",
        "code": "llm_unavailable",
    }, status=status.HTTP_502_BAD_GATEWAY)


def extract_student_id(request):
    user = get_user_from_headers(request)
    student_id = user.get("student_id")
    return user, student_id


@api_view(["GET"])
def test_chatbot(request):
    user = get_user_from_headers(request)
    return Response({
        "message": "ChatBot service is working",
        "user": user
    })


@api_view(["POST"])
def create_chat_session(request):
    user, student_id = extract_student_id(request)

    if not student_id:
        return Response(
            {"error": "Student ID not found in headers"},
            status=status.HTTP_400_BAD_REQUEST
        )

    serializer = CreateChatSessionSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)

    session = ChatSessionService.create_session(
        student_id=student_id,
        title=serializer.validated_data.get("title")
    )

    return Response(
        ChatSessionSerializer(session).data,
        status=status.HTTP_201_CREATED
    )


@api_view(["GET"])
def list_chat_sessions(request):
    user, student_id = extract_student_id(request)

    if not student_id:
        return Response(
            {"error": "Student ID not found in headers"},
            status=status.HTTP_400_BAD_REQUEST
        )

    sessions = get_student_sessions(student_id)
    serializer = ChatSessionSerializer(sessions, many=True)

    return Response(serializer.data, status=status.HTTP_200_OK)


@api_view(["GET"])
def get_chat_session(request, session_id):
    user, student_id = extract_student_id(request)

    if not student_id:
        return Response(
            {"error": "Student ID not found in headers"},
            status=status.HTTP_400_BAD_REQUEST
        )

    session = get_student_session_or_404(session_id, student_id)
    messages = get_session_messages(session)

    return Response({
        "session": ChatSessionSerializer(session).data,
        "messages": ChatMessageSerializer(messages, many=True).data
    }, status=status.HTTP_200_OK)


@api_view(["POST"])
def send_message(request, session_id):
    user, student_id = extract_student_id(request)

    if not student_id:
        return Response(
            {"error": "Student ID not found in headers"},
            status=status.HTTP_400_BAD_REQUEST
        )

    serializer = SendMessageSerializer(data=request.data)
    serializer.is_valid(raise_exception=True)

    try:
        result = ChatOrchestrator.send_message(
            student_id=student_id,
            session_id=session_id,
            message_text=serializer.validated_data["content"]
        )
    except CLAUDE_MESSAGE_ERRORS as exc:
        return claude_error_response(exc)

    body = {
        "user_message": ChatMessageSerializer(result["user_message"]).data,
        "assistant_message": ChatMessageSerializer(result["assistant_message"]).data,
    }
    # Only Claude sessions return sources and quota; the text-only response is unchanged.
    if "sources" in result:
        body["sources"] = result["sources"]
        body["warnings"] = result["warnings"]
        body["quota"] = result["quota"]

    return Response(body, status=status.HTTP_201_CREATED)


def _student_uuid_or_error(request):
    """Return (student_uuid, None) or (None, error Response)."""
    _, student_id = extract_student_id(request)

    if not student_id:
        return None, Response(
            {"error": "Student ID not found in headers"},
            status=status.HTTP_400_BAD_REQUEST
        )

    try:
        return UUID(str(student_id)), None
    except ValueError:
        return None, Response(
            {"error": "Invalid student ID"},
            status=status.HTTP_400_BAD_REQUEST
        )


@api_view(["DELETE"])
def delete_chat_session(request, session_id):
    student_id, error_response = _student_uuid_or_error(request)
    if error_response:
        return error_response

    # 404 for a missing session, another student's session, or a second delete.
    ChatSessionService.delete_session(session_id, student_id)
    return Response(status=status.HTTP_204_NO_CONTENT)


@api_view(["POST"])
@parser_classes([MultiPartParser])
def upload_chat_attachment(request, session_id):
    student_id, error_response = _student_uuid_or_error(request)
    if error_response:
        return error_response

    session = get_student_session_or_404(session_id, student_id)

    # Counted before the file checks, so rejected files count too.
    try:
        check_upload_rate(student_id)
    except RateLimited as exc:
        return retry_later_response(
            RATE_LIMITED_TEXT, "rate_limited", exc.retry_after_seconds,
            status.HTTP_429_TOO_MANY_REQUESTS,
        )

    files = request.FILES
    if list(files.keys()) != ["file"] or len(files.getlist("file")) != 1:
        return Response(
            {"error": "Exactly one file must be uploaded in the 'file' field"},
            status=status.HTTP_400_BAD_REQUEST
        )

    try:
        attachment = ChatAttachmentService.upload(
            session=session,
            uploaded_file=files["file"],
        )
    except AttachmentError as exc:
        return Response({"error": exc.message}, status=exc.status_code)

    return Response(
        ChatAttachmentSerializer(attachment).data,
        status=status.HTTP_202_ACCEPTED
    )


@api_view(["GET"])
def get_chat_attachment(request, session_id, attachment_id):
    student_id, error_response = _student_uuid_or_error(request)
    if error_response:
        return error_response

    session = get_student_session_or_404(session_id, student_id)
    attachment = get_student_attachment_or_404(session, attachment_id)

    return Response(
        ChatAttachmentSerializer(attachment).data,
        status=status.HTTP_200_OK
    )
