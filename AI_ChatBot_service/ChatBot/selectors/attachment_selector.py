from uuid import UUID

from django.shortcuts import get_object_or_404

from ChatBot.models import ChatAttachment, ChatSession

# Statuses that occupy one of the session's attachment slots.
# failed and deleted attachments do not count toward the limit.
LIMIT_COUNTED_STATUSES = (
    ChatAttachment.STATUS_PENDING,
    ChatAttachment.STATUS_PROCESSING,
    ChatAttachment.STATUS_READY,
)


def count_attachments_toward_limit(session: ChatSession) -> int:
    return ChatAttachment.objects.filter(
        session=session,
        status__in=LIMIT_COUNTED_STATUSES,
    ).count()


def get_student_attachment_or_404(
    session: ChatSession,
    attachment_id: UUID,
) -> ChatAttachment:
    return get_object_or_404(
        ChatAttachment.objects.exclude(status=ChatAttachment.STATUS_DELETED),
        attachment_id=attachment_id,
        session=session,
        student_id=session.student_id,
    )
