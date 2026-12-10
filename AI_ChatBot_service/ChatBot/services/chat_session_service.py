from django.db import transaction

from ChatBot.models import ChatSession
from ChatBot.selectors.chat_session_selector import lock_student_session_or_404
from ChatBot.services.attachment_service import remove_attachment_files


class ChatSessionService:
    @staticmethod
    def create_session(student_id, title: str | None = None) -> ChatSession:
        title = title or "New Chat"
        return ChatSession.objects.create(
            student_id=student_id,
            title=title,
        )

    # Delete the student's session with its messages and attachment records
    # (CASCADE), then remove the attachment files. Raises Http404 when the session
    # is missing or not the student's. File cleanup runs only after the commit
    # and never raises, so it cannot change the result.
    @staticmethod
    def delete_session(session_id, student_id) -> None:
        with transaction.atomic():
            session = lock_student_session_or_404(session_id, student_id)
            attachments = list(session.attachments.all())
            session.delete()

        for attachment in attachments:
            remove_attachment_files(attachment)
