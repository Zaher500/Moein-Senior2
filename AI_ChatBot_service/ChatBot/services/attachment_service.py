import logging
import uuid

import anthropic
from django.conf import settings
from django.db import transaction

from ChatBot.models import ChatAttachment, ChatSession
from ChatBot.selectors.attachment_selector import count_attachments_toward_limit
from ChatBot.services.attachment_queue import publish_attachment
from ChatBot.services.attachment_store import LocalAttachmentStore
from ChatBot.services.claude_files import delete_file
from ChatBot.utils.file_signature import (
    EXTENSIONS,
    SIGNATURE_READ_BYTES,
    detect_file_type,
)

logger = logging.getLogger(__name__)


class AttachmentError(Exception):
    def __init__(self, message: str, status_code: int):
        super().__init__(message)
        self.message = message
        self.status_code = status_code


# Check size and real file type (from the leading bytes, never the file name).
# Returns the detected MIME type; raises AttachmentError with the HTTP status.
def _validate_file(uploaded_file) -> str:
    max_size = settings.CHAT_ATTACHMENT_MAX_SIZE_BYTES
    if uploaded_file.size > max_size:
        max_mb = max_size // (1024 * 1024)
        raise AttachmentError(f"File exceeds the maximum size of {max_mb} MB", 413)

    if uploaded_file.size == 0:
        raise AttachmentError("Uploaded file is empty", 400)

    header = uploaded_file.read(SIGNATURE_READ_BYTES)
    uploaded_file.seek(0)
    detected_type = detect_file_type(header)
    if detected_type is None:
        raise AttachmentError(
            "Unsupported file type. Allowed types: PDF, PNG, JPEG", 415
        )
    return detected_type


# Refuse the upload when the session already uses all its attachment slots.
def _check_session_limit(session: ChatSession) -> None:
    max_per_session = settings.CHAT_ATTACHMENT_MAX_PER_SESSION
    if count_attachments_toward_limit(session) >= max_per_session:
        raise AttachmentError(
            f"Attachment limit reached for this session (max {max_per_session})",
            409,
        )


# A session with an attachment is answered by Claude from now on. One way only:
# the conditional UPDATE never moves a session back to Groq.
def _pin_session_to_claude(session: ChatSession) -> None:
    ChatSession.objects.filter(
        session_id=session.session_id,
        llm_provider=ChatSession.PROVIDER_GROQ,
    ).update(llm_provider=ChatSession.PROVIDER_CLAUDE)


# Queue the attachment for processing. A publish failure does not fail the
# upload: the record stays pending and the reconciler republishes it.
def _queue_for_processing(attachment: ChatAttachment) -> None:
    try:
        publish_attachment(attachment.attachment_id)
    except Exception:
        logger.exception("Failed to queue chat attachment %s", attachment.attachment_id)


# Best-effort removal of an attachment's original file and its Claude file.
# Never raises, so a caller that already changed the database cannot fail.
# Leftovers are cleaned later: Claude files by reconcile_chat_attachments
# (their row is gone or deleted), local folders by expire_chat_attachments.
def remove_attachment_files(attachment: ChatAttachment) -> None:
    try:
        LocalAttachmentStore(settings.CHAT_ATTACHMENTS_STORAGE_ROOT).delete(attachment.storage_path)
    except Exception:
        logger.exception("Could not delete local file of attachment %s", attachment.attachment_id)

    if attachment.provider_file_id:
        _delete_provider_file(attachment)


# Delete the Claude file. Already gone counts as done. Creating the client
# (for example a missing API key) happens inside the try as well.
def _delete_provider_file(attachment: ChatAttachment) -> None:
    try:
        delete_file(attachment.provider_file_id)
    except anthropic.NotFoundError:
        pass
    except Exception:
        logger.exception("Could not delete provider file of attachment %s", attachment.attachment_id)


class ChatAttachmentService:
    @staticmethod
    def upload(*, session: ChatSession, uploaded_file) -> ChatAttachment:
        # 1. Validate the file.
        detected_type = _validate_file(uploaded_file)

        # 2. Check the per-session limit.
        _check_session_limit(session)

        # 3. Save the file.
        store = LocalAttachmentStore(settings.CHAT_ATTACHMENTS_STORAGE_ROOT)
        attachment_id = uuid.uuid4()
        try:
            storage_path = store.save(
                student_id=session.student_id,
                session_id=session.session_id,
                attachment_id=attachment_id,
                extension=EXTENSIONS[detected_type],
                uploaded_file=uploaded_file,
            )
        except Exception:
            # Logged here because the client only receives a generic message.
            logger.exception("Failed to save chat attachment %s", attachment_id)
            raise AttachmentError("Failed to store attachment", 500)

        # 4. Create the record and pin the session to Claude together;
        #    if that fails, remove the saved file.
        try:
            with transaction.atomic():
                attachment = ChatAttachment.objects.create(
                    attachment_id=attachment_id,
                    session=session,
                    student_id=session.student_id,
                    # Django already strips any path and limits the name to 255 characters.
                    original_name=uploaded_file.name,
                    detected_type=detected_type,
                    size_bytes=uploaded_file.size,
                    storage_path=storage_path,
                )
                _pin_session_to_claude(session)
        except Exception:
            logger.exception("Failed to create record for chat attachment %s", attachment_id)
            store.delete(storage_path)
            raise AttachmentError("Failed to store attachment", 500)

        # 5. Queue the attachment for processing.
        _queue_for_processing(attachment)

        return attachment
