import logging
from datetime import timedelta

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.utils import timezone

from ChatBot.models import ChatAttachment
from ChatBot.services.attachment_processor import (
    REASON_MAX_ATTEMPTS,
    STEP_RETRY_WAIT,
    delete_local_file,
)
from ChatBot.services.attachment_queue import publish_attachment
from ChatBot.services.claude_files import attachment_id_from_filename, delete_file, list_files

logger = logging.getLogger(__name__)


# Seconds-based setting -> the time before which a row or file counts as old.
def older_than(seconds: int):
    return timezone.now() - timedelta(seconds=seconds)


# Change the row only if nobody touched it since we read it (same status,
# attempts and updated_at), so a live worker's progress is never overwritten.
def update_if_unchanged(attachment, **fields) -> bool:
    updated = ChatAttachment.objects.filter(
        attachment_id=attachment.attachment_id,
        status=attachment.status,
        attempts=attachment.attempts,
        updated_at=attachment.updated_at,
    ).update(updated_at=timezone.now(), **fields)
    return updated == 1


class Command(BaseCommand):
    help = (
        "Republish stuck chat attachments and delete orphaned files from the Claude Files API. "
        "Runs once; schedule it externally."
    )

    def add_arguments(self, parser):
        parser.add_argument(
            "--dry-run",
            action="store_true",
            help="Only report what would change; change nothing.",
        )

    # Run the three recovery steps once.
    def handle(self, *args, **options):
        if not settings.ANTHROPIC_API_KEY:
            raise CommandError("ANTHROPIC_API_KEY is not set")
        self.dry_run = options["dry_run"]

        self.republish_stale_pending()
        self.recover_stale_processing()
        self.delete_orphan_provider_files()
        self.report("Reconcile finished")

    # Print one line, marked when nothing is really changed.
    def report(self, message: str):
        prefix = "[dry-run] " if self.dry_run else ""
        self.stdout.write(prefix + message)

    # 1. pending for too long: the publish failed or a retry is due. Republish it,
    # or fail it if it has no attempts left.
    def republish_stale_pending(self):
        stale = ChatAttachment.objects.filter(
            status=ChatAttachment.STATUS_PENDING,
            updated_at__lt=older_than(settings.CHAT_ATTACHMENT_RETRY_AFTER_SECONDS),
        )
        for attachment in stale:
            if attachment.attempts >= settings.CHAT_ATTACHMENT_MAX_ATTEMPTS:
                self.fail(attachment)
            else:
                self.republish(attachment)

    # 2. processing for too long: the worker probably died. Send it back to
    # pending and republish it, or fail it if it has no attempts left.
    def recover_stale_processing(self):
        stale = ChatAttachment.objects.filter(
            status=ChatAttachment.STATUS_PROCESSING,
            updated_at__lt=older_than(settings.CHAT_ATTACHMENT_PROCESSING_STALE_SECONDS),
        )
        for attachment in stale:
            if attachment.attempts >= settings.CHAT_ATTACHMENT_MAX_ATTEMPTS:
                self.fail(attachment)
            else:
                self.reset_and_republish(attachment)

    # 3. Delete our files at Claude that no attachment uses. Only files named
    # with our prefix are considered, and only after a grace period, so an
    # upload whose result is still being saved is never touched.
    def delete_orphan_provider_files(self):
        cutoff = older_than(settings.CHAT_ATTACHMENT_ORPHAN_GRACE_SECONDS)
        # Read the whole list first, then delete, so paging is not affected.
        for provider_file in list(list_files()):
            attachment_id = attachment_id_from_filename(provider_file.filename)
            if attachment_id is None or provider_file.created_at >= cutoff:
                continue
            if self.is_orphan(provider_file.id, attachment_id):
                self.delete_provider_file(provider_file.id, attachment_id)

    # A Claude file is an orphan when its attachment is gone, failed or deleted,
    # or when the attachment points to a different Claude file (a duplicate upload).
    def is_orphan(self, file_id: str, attachment_id) -> bool:
        attachment = ChatAttachment.objects.filter(attachment_id=attachment_id).first()
        if attachment is None:
            return True
        if attachment.status in (ChatAttachment.STATUS_FAILED, ChatAttachment.STATUS_DELETED):
            return True
        return attachment.provider_file_id != file_id

    # Publish again, then refresh updated_at so the next run waits another period.
    def republish(self, attachment):
        self.report(f"Republish pending attachment {attachment.attachment_id}")
        if self.dry_run:
            return
        if self.publish(attachment):
            update_if_unchanged(attachment)

    # processing -> pending, then publish. If the publish fails, step 1 retries it later.
    def reset_and_republish(self, attachment):
        self.report(f"Reset stuck attachment {attachment.attachment_id} to pending")
        if self.dry_run:
            return
        if update_if_unchanged(
            attachment,
            status=ChatAttachment.STATUS_PENDING,
            processing_step=STEP_RETRY_WAIT,
        ):
            self.publish(attachment)

    # -> failed (max_attempts), then delete the original file.
    def fail(self, attachment):
        self.report(f"Fail attachment {attachment.attachment_id}: no attempts left")
        if self.dry_run:
            return
        if update_if_unchanged(
            attachment,
            status=ChatAttachment.STATUS_FAILED,
            processing_step=REASON_MAX_ATTEMPTS,
        ):
            delete_local_file(attachment)

    # Publish one attachment; on error log it and go on with the others.
    def publish(self, attachment) -> bool:
        try:
            publish_attachment(attachment.attachment_id)
            return True
        except Exception:
            logger.exception("Could not republish attachment %s", attachment.attachment_id)
            return False

    # Delete one Claude file; on error log it and go on with the others.
    def delete_provider_file(self, file_id: str, attachment_id):
        self.report(f"Delete orphaned provider file {file_id} (attachment {attachment_id})")
        if self.dry_run:
            return
        try:
            delete_file(file_id)
        except Exception:
            logger.exception("Could not delete provider file %s", file_id)
