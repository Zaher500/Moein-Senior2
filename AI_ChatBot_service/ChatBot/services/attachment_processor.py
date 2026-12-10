"""Processes one chat attachment: check it, then upload it to the Claude Files API.

The database row is the source of truth. Every state change is a conditional
UPDATE, so a duplicate message or a stale worker can never overwrite newer state.
"""
import logging
from pathlib import Path

import anthropic
from django.conf import settings
from django.db import transaction
from django.db.models import F, Sum
from django.utils import timezone

from ChatBot.models import ChatAttachment, ChatSession
from ChatBot.services.chat_metrics import AttachmentJobMetrics
from ChatBot.services.attachment_store import LocalAttachmentStore
from ChatBot.services.claude_files import delete_file, provider_filename, upload_file
from ChatBot.utils.file_signature import EXTENSIONS, PDF
from ChatBot.utils.pdf_inspector import PdfRejected, inspect_pdf

logger = logging.getLogger(__name__)

# processing_step values while working.
STEP_VALIDATING = "validating"
STEP_UPLOADING = "uploading"
STEP_RETRY_WAIT = "retry_wait"

# Values of "outcome" in the attachment_job metrics line ("failed:<reason>" too).
OUTCOME_READY = "ready"
OUTCOME_RETRY = "retry"
OUTCOME_IGNORED = "ignored"
OUTCOME_SUPERSEDED = "superseded"

# processing_step values for a failed attachment (short fixed codes only).
# encrypted, corrupted and check_timeout come from pdf_inspector.
REASON_PAGE_LIMIT = "page_limit"
REASON_FILE_MISSING = "file_missing"
REASON_PROVIDER_REJECTED = "provider_rejected"
REASON_MAX_ATTEMPTS = "max_attempts"

# Statuses whose pages count toward the session page limit.
PAGE_COUNTED_STATUSES = (ChatAttachment.STATUS_PROCESSING, ChatAttachment.STATUS_READY)


class PermanentError(Exception):
    """The file itself is unacceptable; retrying cannot help."""

    def __init__(self, reason: str):
        super().__init__(reason)
        self.reason = reason


# Entry point used by the worker. Claims the attachment, checks it, uploads it,
# and records the result. Permanent problems fail at once; others are retried.
# `job` collects the metrics the worker logs; the outcome is also returned.
def process_attachment(attachment_id, job: AttachmentJobMetrics = None) -> str:
    job = job or AttachmentJobMetrics()
    attachment = claim_attachment(attachment_id)
    if attachment is None:
        logger.info("Attachment %s is not pending; message ignored", attachment_id)
        job.outcome = OUTCOME_IGNORED
        return job.outcome

    job.describe(attachment)
    try:
        with job.timer("check_ms"):
            job.pages = count_pages(attachment)
        reserve_pages(attachment, job.pages)
        with job.timer("upload_ms"):
            file_id = upload_to_provider(attachment)
    except PermanentError as exc:
        logger.warning("Attachment %s rejected: %s", attachment_id, exc.reason)
        fail_attachment(attachment, exc.reason)
        job.outcome = f"failed:{exc.reason}"
        return job.outcome
    except Exception:
        logger.exception("Attachment %s processing error", attachment_id)
        job.outcome = retry_or_fail(attachment)
        return job.outcome

    job.outcome = OUTCOME_READY
    if not mark_ready(attachment, file_id):
        # Another run took over this attachment; our upload is not needed.
        logger.warning("Attachment %s changed during upload; removing upload", attachment_id)
        delete_provider_file_quietly(file_id)
        job.outcome = OUTCOME_SUPERSEDED
    return job.outcome


# pending -> processing, only if still pending and attempts are left.
# attempts is incremented here so a crashed run still counts as an attempt.
# Returns the claimed row, or None for a duplicate or unknown message.
def claim_attachment(attachment_id):
    claimed = ChatAttachment.objects.filter(
        attachment_id=attachment_id,
        status=ChatAttachment.STATUS_PENDING,
        attempts__lt=settings.CHAT_ATTACHMENT_MAX_ATTEMPTS,
    ).update(
        status=ChatAttachment.STATUS_PROCESSING,
        attempts=F("attempts") + 1,
        processing_step=STEP_VALIDATING,
        updated_at=timezone.now(),
    )
    if claimed == 0:
        return None
    return ChatAttachment.objects.get(attachment_id=attachment_id)


# Number of pages for the session limit: an image is one page,
# a PDF is checked with pypdf in a child process with a timeout.
def count_pages(attachment) -> int:
    path = local_path(attachment)
    if not path.is_file():
        raise PermanentError(REASON_FILE_MISSING)
    if attachment.detected_type != PDF:
        return 1
    try:
        return inspect_pdf(path, settings.CHAT_ATTACHMENT_PDF_CHECK_TIMEOUT_SECONDS)
    except PdfRejected as exc:
        raise PermanentError(exc.reason)


# Check the session page limit and save page_count in one transaction.
# Locking the session row stops two workers from passing the limit together.
def reserve_pages(attachment, page_count: int) -> None:
    with transaction.atomic():
        ChatSession.objects.select_for_update().get(session_id=attachment.session_id)
        used = ChatAttachment.objects.filter(
            session_id=attachment.session_id,
            status__in=PAGE_COUNTED_STATUSES,
        ).exclude(
            attachment_id=attachment.attachment_id,
        ).aggregate(total=Sum("page_count"))["total"] or 0

        if used + page_count > settings.CHAT_ATTACHMENT_MAX_SESSION_PAGES:
            raise PermanentError(REASON_PAGE_LIMIT)

        update_if_owned(attachment, page_count=page_count, processing_step=STEP_UPLOADING)


# Upload to Claude. A 400 or 422 means Claude refuses this file: permanent.
# Anything else (timeout, network, 429, 5xx) is left to the retry logic.
def upload_to_provider(attachment) -> str:
    filename = provider_filename(attachment.attachment_id, EXTENSIONS[attachment.detected_type])
    try:
        return upload_file(local_path(attachment), filename, attachment.detected_type)
    except (anthropic.BadRequestError, anthropic.UnprocessableEntityError):
        raise PermanentError(REASON_PROVIDER_REJECTED)


# processing -> ready, saving Claude's file id. False if this run no longer owns the row.
def mark_ready(attachment, file_id: str) -> bool:
    return update_if_owned(
        attachment,
        status=ChatAttachment.STATUS_READY,
        provider_file_id=file_id,
        processing_step=None,
    )


# processing -> failed with a short reason code, then delete the original file.
def fail_attachment(attachment, reason: str) -> None:
    if update_if_owned(attachment, status=ChatAttachment.STATUS_FAILED, processing_step=reason):
        delete_local_file(attachment)


# After a temporary error: back to pending (the reconciler republishes it later),
# or failed once all attempts are used. Returns the metrics outcome.
def retry_or_fail(attachment) -> str:
    if attachment.attempts >= settings.CHAT_ATTACHMENT_MAX_ATTEMPTS:
        fail_attachment(attachment, REASON_MAX_ATTEMPTS)
        return f"failed:{REASON_MAX_ATTEMPTS}"
    update_if_owned(
        attachment,
        status=ChatAttachment.STATUS_PENDING,
        processing_step=STEP_RETRY_WAIT,
    )
    return OUTCOME_RETRY


# Update the row only while this run still owns it: status is processing and
# attempts is unchanged since the claim. attempts works as the claim token.
def update_if_owned(attachment, **fields) -> bool:
    updated = ChatAttachment.objects.filter(
        attachment_id=attachment.attachment_id,
        status=ChatAttachment.STATUS_PROCESSING,
        attempts=attachment.attempts,
    ).update(updated_at=timezone.now(), **fields)
    return updated == 1


# Full path of the original file inside the private attachment store.
def local_path(attachment) -> Path:
    return Path(settings.CHAT_ATTACHMENTS_STORAGE_ROOT) / attachment.storage_path


# Remove the original file from local storage (no error if already gone).
def delete_local_file(attachment) -> None:
    LocalAttachmentStore(settings.CHAT_ATTACHMENTS_STORAGE_ROOT).delete(attachment.storage_path)


# Best-effort delete of an unneeded Claude file; the reconciler catches any leftover.
def delete_provider_file_quietly(file_id: str) -> None:
    try:
        delete_file(file_id)
    except Exception:
        logger.exception("Could not delete provider file %s", file_id)
