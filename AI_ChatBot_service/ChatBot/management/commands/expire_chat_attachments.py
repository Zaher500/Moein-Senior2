import logging
import shutil
import uuid
from datetime import timedelta
from pathlib import Path

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.utils import timezone

from ChatBot.models import ChatAttachment, ChatSession
from ChatBot.services.attachment_service import remove_attachment_files

logger = logging.getLogger(__name__)


# True only for the exact form the store writes (lowercase, with hyphens).
def is_uuid_name(name: str) -> bool:
    try:
        return str(uuid.UUID(name)) == name
    except ValueError:
        return False


# Ready attachments of sessions with no session, message or attachment
# created since the cutoff. Sessions and messages themselves are kept.
def inactive_ready_attachments(cutoff):
    return (
        ChatAttachment.objects
        .filter(status=ChatAttachment.STATUS_READY, session__created_at__lt=cutoff)
        .exclude(session__messages__created_at__gte=cutoff)
        .exclude(session__attachments__created_at__gte=cutoff)
    )


# ready -> deleted, only if still ready. False if another run changed it first.
def mark_deleted(attachment) -> bool:
    updated = ChatAttachment.objects.filter(
        attachment_id=attachment.attachment_id,
        status=ChatAttachment.STATUS_READY,
    ).update(status=ChatAttachment.STATUS_DELETED, updated_at=timezone.now())
    return updated == 1


class Command(BaseCommand):
    help = (
        "Delete the attachment files of inactive chat sessions and remove local "
        "folders of deleted sessions. Runs once; schedule it externally."
    )

    def add_arguments(self, parser):
        parser.add_argument(
            "--dry-run",
            action="store_true",
            help="Only report what would change; change nothing.",
        )
        parser.add_argument(
            "--days",
            type=int,
            default=None,
            help="Days without activity (default: CHAT_ATTACHMENT_INACTIVE_DAYS).",
        )

    def handle(self, *args, **options):
        days = options["days"]
        if days is None:
            days = settings.CHAT_ATTACHMENT_INACTIVE_DAYS
        if days < 1:
            raise CommandError("--days must be at least 1")
        self.dry_run = options["dry_run"]
        if not self.dry_run and not settings.ANTHROPIC_API_KEY:
            raise CommandError("ANTHROPIC_API_KEY is not set")

        self.expire_attachments(timezone.now() - timedelta(days=days))
        self.remove_orphan_folders()
        self.report("Expire finished")

    # Print one line, marked when nothing is really changed.
    def report(self, message: str):
        prefix = "[dry-run] " if self.dry_run else ""
        self.stdout.write(prefix + message)

    # Mark each attachment deleted first, then remove its files (best effort;
    # a Claude file left behind is deleted by reconcile_chat_attachments).
    def expire_attachments(self, cutoff):
        for attachment in inactive_ready_attachments(cutoff):
            self.report(f"Expire attachment {attachment.attachment_id} (session {attachment.session_id})")
            if self.dry_run:
                continue
            if mark_deleted(attachment):
                remove_attachment_files(attachment)

    # Remove <root>/<student_id>/<session_id>/ folders whose session row is gone
    # (a deleted session whose files could not be removed at the time).
    def remove_orphan_folders(self):
        root = Path(settings.CHAT_ATTACHMENTS_STORAGE_ROOT)
        if not root.is_dir():
            return
        for folder in root.glob("*/*"):
            if not self.is_orphan_folder(folder):
                continue
            self.report(f"Remove folder of deleted session {folder.name}")
            if self.dry_run:
                continue
            try:
                shutil.rmtree(folder)
            except OSError:
                logger.exception("Could not remove folder of deleted session %s", folder.name)

    # A session folder (both names valid UUIDs) with no session row.
    def is_orphan_folder(self, folder: Path) -> bool:
        if not folder.is_dir():
            return False
        if not (is_uuid_name(folder.parent.name) and is_uuid_name(folder.name)):
            return False
        return not ChatSession.objects.filter(session_id=folder.name).exists()
