import uuid

import anthropic
from django.conf import settings
from django.core.exceptions import ImproperlyConfigured

from ChatBot.services.fake_provider import fake_client, fake_provider_enabled

# Every file this service uploads is named "<prefix><attachment_id>.<ext>".
# The reconciler relies on this prefix to find our files among all files of the
# Anthropic organization, so it must never change.
PROVIDER_FILENAME_PREFIX = "moein-chat-"


# Claude client for the Files API. The key is passed explicitly so the SDK never
# falls back to another credential. SDK retries are off: ChatAttachment.attempts
# counts retries instead, and the timeout stays the real limit.
def get_client() -> anthropic.Anthropic:
    if fake_provider_enabled():
        return fake_client(timeout=settings.CHAT_ATTACHMENT_UPLOAD_TIMEOUT_SECONDS)
    if not settings.ANTHROPIC_API_KEY:
        raise ImproperlyConfigured("ANTHROPIC_API_KEY is not set")
    return anthropic.Anthropic(
        api_key=settings.ANTHROPIC_API_KEY,
        timeout=settings.CHAT_ATTACHMENT_UPLOAD_TIMEOUT_SECONDS,
        max_retries=0,
    )


# Name sent to Claude. It carries only the attachment id, never the student's file name.
def provider_filename(attachment_id, extension: str) -> str:
    return f"{PROVIDER_FILENAME_PREFIX}{attachment_id}.{extension}"


# Reverse of provider_filename: the attachment id, or None for a file that is not ours.
def attachment_id_from_filename(filename: str):
    if not filename.startswith(PROVIDER_FILENAME_PREFIX):
        return None
    stem = filename[len(PROVIDER_FILENAME_PREFIX):].split(".", 1)[0]
    try:
        attachment_id = uuid.UUID(stem)
    except ValueError:
        return None
    # Accept only the exact form we write (lowercase, with hyphens).
    return attachment_id if str(attachment_id) == stem else None


# Upload one local file and return Claude's file id.
def upload_file(path, filename: str, mime_type: str) -> str:
    with open(path, "rb") as file:
        uploaded = get_client().files.upload(file=(filename, file, mime_type))
    return uploaded.id


# All files of the organization (the SDK pages through them automatically).
def list_files():
    return get_client().files.list()


# Delete one file from Claude, with its own short timeout (deletes run inside requests).
def delete_file(file_id: str) -> None:
    get_client().files.delete(file_id, timeout=settings.CHAT_ATTACHMENT_DELETE_TIMEOUT_SECONDS)
