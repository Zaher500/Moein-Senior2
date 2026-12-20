"""Tests for card 4: session deletion and attachment expiry. Claude is always mocked."""
import io
from datetime import timedelta
from unittest.mock import patch
from uuid import uuid4

import anthropic
import httpx
from django.core.management import call_command
from django.core.management.base import CommandError
from django.db import DatabaseError
from django.test import SimpleTestCase, TestCase, override_settings
from django.utils import timezone

from ChatBot.models import ChatAttachment, ChatMessage, ChatSession
from ChatBot.selectors.attachment_selector import get_ready_attachments, get_unready_attachment_ids
from ChatBot.services import claude_files
from ChatBot.services.attachment_processor import reserve_pages
from ChatBot.services.chat_session_service import ChatSessionService
from ChatBot.services.claude_files import provider_filename
from ChatBot.test_attachment_processing import ReconcilerTestMixin, provider_file
from ChatBot.test_attachments import PDF_BYTES, AttachmentTestMixin
from ChatBot.test_claude_chat import ANTHROPIC_PATH, CLAUDE_SETTINGS, RETRIEVE_PATH, answer, rag_result

GATEWAY_SECRET = "test-gateway-secret"
SERVICE = "ChatBot.services.attachment_service"
EXPIRE = "ChatBot.management.commands.expire_chat_attachments"


def not_found_error():
    request = httpx.Request("DELETE", "https://api.anthropic.com/v1/files/x")
    return anthropic.NotFoundError(
        "not found", response=httpx.Response(404, request=request), body=None
    )


def days_ago(days):
    return timezone.now() - timedelta(days=days)


class LifecycleTestMixin(AttachmentTestMixin):
    def setUp(self):
        super().setUp()
        overrides = override_settings(
            ANTHROPIC_API_KEY="test-key",
            CHAT_ATTACHMENT_DELETE_TIMEOUT_SECONDS=5,
            CHAT_ATTACHMENT_INACTIVE_DAYS=30,
        )
        overrides.enable()
        self.addCleanup(overrides.disable)

        patcher = patch(f"{SERVICE}.delete_file")
        self.provider_delete = patcher.start()
        self.addCleanup(patcher.stop)

    # A record with its original saved in the store layout.
    def make_attachment(self, session=None, status=ChatAttachment.STATUS_READY,
                        file_id=None, write_file=True):
        session = session or self.session
        attachment_id = uuid4()
        storage_path = f"{session.student_id}/{session.session_id}/{attachment_id}.pdf"
        if write_file:
            full_path = self.storage_root / storage_path
            full_path.parent.mkdir(parents=True, exist_ok=True)
            full_path.write_bytes(PDF_BYTES)
        return ChatAttachment.objects.create(
            attachment_id=attachment_id,
            session=session,
            student_id=session.student_id,
            original_name="lecture.pdf",
            detected_type="application/pdf",
            size_bytes=len(PDF_BYTES),
            storage_path=storage_path,
            status=status,
            provider_file_id=file_id,
        )

    def local_file(self, attachment):
        return self.storage_root / attachment.storage_path


# ---------------------------------------------------------------------------
# DELETE /api/chat/sessions/<id>/delete/
# ---------------------------------------------------------------------------


class SessionDeleteAPITests(LifecycleTestMixin, TestCase):
    def url(self, session_id=None):
        return f"/api/chat/sessions/{session_id or self.session.session_id}/delete/"

    def delete(self, session_id=None, student_id=None, **headers):
        headers.setdefault("HTTP_X_GATEWAY_SECRET", GATEWAY_SECRET)
        headers.setdefault("HTTP_X_STUDENT_ID", str(student_id or self.student_id))
        return self.client.delete(self.url(session_id), **headers)

    def test_delete_removes_session_messages_attachments_and_files(self):
        ChatMessage.objects.create(session=self.session, role="user", content="Hi")
        ChatMessage.objects.create(session=self.session, role="assistant", content="Hello")
        ready = self.make_attachment(file_id="file_1")
        failed = self.make_attachment(status=ChatAttachment.STATUS_FAILED, write_file=False)
        other = ChatSession.objects.create(student_id=self.student_id, title="Other")
        kept = self.make_attachment(session=other, file_id="file_other")

        response = self.delete()

        self.assertEqual(response.status_code, 204)
        self.assertEqual(response.content, b"")
        self.assertFalse(ChatSession.objects.filter(pk=self.session.pk).exists())
        self.assertFalse(ChatMessage.objects.filter(session_id=self.session.pk).exists())
        self.assertFalse(
            ChatAttachment.objects.filter(pk__in=[ready.pk, failed.pk]).exists()
        )
        self.assertFalse(self.local_file(ready).exists())
        self.provider_delete.assert_called_once_with("file_1")
        # The student's other session is untouched.
        self.assertTrue(ChatAttachment.objects.filter(pk=kept.pk).exists())
        self.assertTrue(self.local_file(kept).exists())

    def test_second_delete_returns_404(self):
        self.assertEqual(self.delete().status_code, 204)
        self.assertEqual(self.delete().status_code, 404)

    def test_unknown_session_returns_404(self):
        self.assertEqual(self.delete(session_id=uuid4()).status_code, 404)

    def test_other_students_session_returns_404_and_is_kept(self):
        attachment = self.make_attachment(file_id="file_1")

        response = self.delete(student_id=self.other_student_id)

        self.assertEqual(response.status_code, 404)
        self.assertTrue(ChatSession.objects.filter(pk=self.session.pk).exists())
        self.assertTrue(self.local_file(attachment).exists())
        self.provider_delete.assert_not_called()

    def test_missing_gateway_secret_returns_403(self):
        response = self.client.delete(self.url(), HTTP_X_STUDENT_ID=str(self.student_id))

        self.assertEqual(response.status_code, 403)
        self.assertTrue(ChatSession.objects.filter(pk=self.session.pk).exists())

    def test_missing_or_invalid_student_id_returns_400(self):
        for student_id in ("", "not-a-uuid"):
            with self.subTest(student_id=student_id):
                response = self.client.delete(
                    self.url(),
                    HTTP_X_GATEWAY_SECRET=GATEWAY_SECRET,
                    HTTP_X_STUDENT_ID=student_id,
                )
                self.assertEqual(response.status_code, 400)
        self.assertTrue(ChatSession.objects.filter(pk=self.session.pk).exists())

    def test_other_methods_return_405(self):
        headers = {
            "HTTP_X_GATEWAY_SECRET": GATEWAY_SECRET,
            "HTTP_X_STUDENT_ID": str(self.student_id),
        }
        self.assertEqual(self.client.get(self.url(), **headers).status_code, 405)
        self.assertEqual(self.client.post(self.url(), **headers).status_code, 405)
        self.assertTrue(ChatSession.objects.filter(pk=self.session.pk).exists())

    def test_claude_error_does_not_change_204(self):
        first = self.make_attachment(file_id="file_1")
        second = self.make_attachment(file_id="file_2")
        self.provider_delete.side_effect = [RuntimeError("provider down"), None]

        with self.assertLogs(SERVICE, level="ERROR"):
            response = self.delete()

        self.assertEqual(response.status_code, 204)
        self.assertFalse(ChatSession.objects.filter(pk=self.session.pk).exists())
        self.assertEqual(self.provider_delete.call_count, 2)
        self.assertFalse(self.local_file(first).exists())
        self.assertFalse(self.local_file(second).exists())

    def test_file_already_gone_at_claude_is_not_an_error(self):
        self.make_attachment(file_id="file_1")
        self.provider_delete.side_effect = not_found_error()

        with self.assertNoLogs(SERVICE, level="ERROR"):
            response = self.delete()

        self.assertEqual(response.status_code, 204)

    @override_settings(ANTHROPIC_API_KEY=None)
    def test_missing_api_key_does_not_change_204(self):
        self.make_attachment(file_id="file_1")

        # The real delete_file: creating the client fails inside the try.
        with patch(f"{SERVICE}.delete_file", wraps=claude_files.delete_file), \
                self.assertLogs(SERVICE, level="ERROR"):
            response = self.delete()

        self.assertEqual(response.status_code, 204)
        self.assertFalse(ChatSession.objects.filter(pk=self.session.pk).exists())

    def test_local_delete_error_does_not_change_204(self):
        self.make_attachment(file_id="file_1")

        with patch(f"{SERVICE}.LocalAttachmentStore.delete", side_effect=PermissionError("in use")), \
                self.assertLogs(SERVICE, level="ERROR"):
            response = self.delete()

        self.assertEqual(response.status_code, 204)
        self.provider_delete.assert_called_once_with("file_1")

    def test_database_failure_touches_no_files(self):
        attachment = self.make_attachment(file_id="file_1")

        with patch.object(ChatSession, "delete", side_effect=DatabaseError("db down")), \
                self.assertRaises(DatabaseError):
            ChatSessionService.delete_session(self.session.session_id, self.student_id)

        self.assertTrue(ChatSession.objects.filter(pk=self.session.pk).exists())
        self.assertTrue(ChatAttachment.objects.filter(pk=attachment.pk).exists())
        self.assertTrue(self.local_file(attachment).exists())
        self.provider_delete.assert_not_called()

    def test_groq_session_without_attachments_makes_no_claude_call(self):
        with patch("ChatBot.services.claude_files.anthropic.Anthropic") as anthropic_class:
            response = self.delete()

        self.assertEqual(response.status_code, 204)
        anthropic_class.assert_not_called()
        self.provider_delete.assert_not_called()


class DeleteFileTimeoutTests(SimpleTestCase):
    @override_settings(ANTHROPIC_API_KEY="test-key", CHAT_ATTACHMENT_DELETE_TIMEOUT_SECONDS=5)
    @patch("ChatBot.services.claude_files.anthropic.Anthropic")
    def test_delete_uses_the_delete_timeout(self, anthropic_class):
        claude_files.delete_file("file_1")

        anthropic_class.return_value.files.delete.assert_called_once_with("file_1", timeout=5)


# ---------------------------------------------------------------------------
# deleted attachments are ignored everywhere
# (the attachment limit is covered by
# test_attachments.AttachmentLimitTests.test_deleted_attachments_do_not_count_toward_limit)
# ---------------------------------------------------------------------------


class DeletedAttachmentExclusionTests(LifecycleTestMixin, TestCase):
    @override_settings(CHAT_ATTACHMENT_MAX_SESSION_PAGES=30)
    def test_deleted_pages_do_not_count_toward_page_budget(self):
        deleted = self.make_attachment(status=ChatAttachment.STATUS_DELETED, file_id="file_old")
        ChatAttachment.objects.filter(pk=deleted.pk).update(page_count=30)
        attachment = self.make_attachment(status=ChatAttachment.STATUS_PROCESSING)

        reserve_pages(attachment, 6)  # would raise PermanentError if deleted counted

        attachment.refresh_from_db()
        self.assertEqual(attachment.page_count, 6)

    def test_deleted_attachments_are_not_waited_for(self):
        self.make_attachment(status=ChatAttachment.STATUS_DELETED)
        self.assertEqual(get_unready_attachment_ids(self.session), [])

    def test_deleted_attachments_are_not_sent_to_claude(self):
        self.make_attachment(status=ChatAttachment.STATUS_DELETED, file_id="file_old")
        ready = self.make_attachment(file_id="file_new")

        self.assertEqual(get_ready_attachments(self.session), [ready])


@override_settings(**CLAUDE_SETTINGS)
class ClaudeSessionAfterExpiryTests(LifecycleTestMixin, TestCase):
    def test_pinned_session_without_ready_attachments_still_answers(self):
        ChatSession.objects.filter(pk=self.session.pk).update(
            llm_provider=ChatSession.PROVIDER_CLAUDE
        )
        self.make_attachment(status=ChatAttachment.STATUS_DELETED, file_id="file_old")

        with patch(ANTHROPIC_PATH) as anthropic_class, patch(RETRIEVE_PATH) as retrieve:
            create = anthropic_class.return_value.messages.create
            create.return_value = answer("I no longer have that file.")
            retrieve.return_value = rag_result()
            response = self.client.post(
                f"/api/chat/sessions/{self.session.session_id}/messages/send/",
                {"content": "Summarize my file"},
                content_type="application/json",
                HTTP_X_GATEWAY_SECRET=GATEWAY_SECRET,
                HTTP_X_STUDENT_ID=str(self.student_id),
            )

        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json()["sources"], [])
        messages = create.call_args.kwargs["messages"]
        self.assertEqual(len(messages), 1)
        self.assertTrue(all(block["type"] == "text" for block in messages[0]["content"]))


# ---------------------------------------------------------------------------
# expire_chat_attachments
# ---------------------------------------------------------------------------


class ExpireCommandTestMixin(LifecycleTestMixin):
    def expire(self, *args):
        output = io.StringIO()
        call_command("expire_chat_attachments", *args, stdout=output)
        return output.getvalue()

    def age_session(self, session, days):
        ChatSession.objects.filter(pk=session.pk).update(created_at=days_ago(days))

    def add_message(self, session, days):
        message = ChatMessage.objects.create(session=session, role="user", content="Hi")
        ChatMessage.objects.filter(pk=message.pk).update(created_at=days_ago(days))

    def age_attachment(self, attachment, days):
        ChatAttachment.objects.filter(pk=attachment.pk).update(created_at=days_ago(days))

    # An inactive session: created, last message and attachment 40 days ago.
    def make_inactive_session_with_ready_attachment(self):
        self.age_session(self.session, 40)
        self.add_message(self.session, 40)
        attachment = self.make_attachment(file_id="file_1")
        self.age_attachment(attachment, 40)
        return attachment

    def status_of(self, attachment):
        attachment.refresh_from_db()
        return attachment.status


class ExpireAttachmentsTests(ExpireCommandTestMixin, TestCase):
    def test_inactive_session_loses_its_ready_attachments_only(self):
        attachment = self.make_inactive_session_with_ready_attachment()

        output = self.expire()

        self.assertEqual(self.status_of(attachment), ChatAttachment.STATUS_DELETED)
        self.assertFalse(self.local_file(attachment).exists())
        self.provider_delete.assert_called_once_with("file_1")
        self.assertIn(f"Expire attachment {attachment.attachment_id}", output)
        # The session and its messages are kept.
        self.assertTrue(ChatSession.objects.filter(pk=self.session.pk).exists())
        self.assertEqual(ChatMessage.objects.filter(session=self.session).count(), 1)

    def test_recent_message_keeps_session_active(self):
        attachment = self.make_inactive_session_with_ready_attachment()
        self.add_message(self.session, 2)

        self.expire()

        self.assertEqual(self.status_of(attachment), ChatAttachment.STATUS_READY)
        self.provider_delete.assert_not_called()

    def test_recent_attachment_keeps_session_active(self):
        attachment = self.make_inactive_session_with_ready_attachment()
        self.make_attachment(status=ChatAttachment.STATUS_FAILED, write_file=False)

        self.expire()

        self.assertEqual(self.status_of(attachment), ChatAttachment.STATUS_READY)

    def test_recent_session_without_messages_is_kept(self):
        attachment = self.make_attachment(file_id="file_1")
        self.age_attachment(attachment, 40)

        self.expire()

        self.assertEqual(self.status_of(attachment), ChatAttachment.STATUS_READY)

    def test_other_statuses_are_untouched(self):
        self.age_session(self.session, 40)
        others = [
            self.make_attachment(status=status)
            for status in (
                ChatAttachment.STATUS_PENDING,
                ChatAttachment.STATUS_PROCESSING,
                ChatAttachment.STATUS_FAILED,
            )
        ]
        for attachment in others:
            self.age_attachment(attachment, 40)

        self.expire()

        for attachment in others:
            status_before = attachment.status
            self.assertEqual(self.status_of(attachment), status_before)
            self.assertTrue(self.local_file(attachment).exists())
        self.provider_delete.assert_not_called()

    def test_dry_run_changes_nothing(self):
        attachment = self.make_inactive_session_with_ready_attachment()

        output = self.expire("--dry-run")

        self.assertIn(f"[dry-run] Expire attachment {attachment.attachment_id}", output)
        self.assertEqual(self.status_of(attachment), ChatAttachment.STATUS_READY)
        self.assertTrue(self.local_file(attachment).exists())
        self.provider_delete.assert_not_called()

    def test_days_option_overrides_the_setting(self):
        self.age_session(self.session, 10)
        attachment = self.make_attachment(file_id="file_1")
        self.age_attachment(attachment, 10)

        self.expire()  # default 30 days: still active
        self.assertEqual(self.status_of(attachment), ChatAttachment.STATUS_READY)

        self.expire("--days", "7")
        self.assertEqual(self.status_of(attachment), ChatAttachment.STATUS_DELETED)

    def test_days_below_one_is_rejected(self):
        with self.assertRaises(CommandError):
            self.expire("--days", "0")

    def test_claude_failure_still_marks_attachment_deleted(self):
        attachment = self.make_inactive_session_with_ready_attachment()
        self.provider_delete.side_effect = RuntimeError("provider down")

        with self.assertLogs(SERVICE, level="ERROR"):
            self.expire()

        # The reconciler deletes the Claude file of a deleted attachment later.
        self.assertEqual(self.status_of(attachment), ChatAttachment.STATUS_DELETED)
        self.assertFalse(self.local_file(attachment).exists())

    @override_settings(ANTHROPIC_API_KEY=None)
    def test_missing_key_refuses_real_run_but_allows_dry_run(self):
        attachment = self.make_inactive_session_with_ready_attachment()

        with self.assertRaises(CommandError):
            self.expire()
        self.expire("--dry-run")

        self.assertEqual(self.status_of(attachment), ChatAttachment.STATUS_READY)


class OrphanFolderSweepTests(ExpireCommandTestMixin, TestCase):
    def make_folder(self, student_name, session_name):
        folder = self.storage_root / student_name / session_name
        folder.mkdir(parents=True)
        (folder / f"{uuid4()}.pdf").write_bytes(PDF_BYTES)
        return folder

    def test_removes_folder_of_deleted_session_and_keeps_existing_ones(self):
        orphan = self.make_folder(str(self.student_id), str(uuid4()))
        kept = self.make_folder(str(self.student_id), str(self.session.session_id))

        output = self.expire()

        self.assertFalse(orphan.exists())
        self.assertTrue(kept.exists())
        self.assertIn(f"Remove folder of deleted session {orphan.name}", output)

    def test_ignores_names_that_are_not_uuids(self):
        folders = [
            self.make_folder("notes", str(uuid4())),
            self.make_folder(str(self.student_id), "backup"),
            self.make_folder(str(self.student_id), str(uuid4()).upper()),
        ]

        self.expire()

        for folder in folders:
            self.assertTrue(folder.exists())

    def test_dry_run_keeps_orphan_folder(self):
        orphan = self.make_folder(str(self.student_id), str(uuid4()))

        output = self.expire("--dry-run")

        self.assertTrue(orphan.exists())
        self.assertIn(f"[dry-run] Remove folder of deleted session {orphan.name}", output)

    def test_remove_error_is_logged_and_sweep_continues(self):
        self.make_folder(str(self.student_id), str(uuid4()))
        self.make_folder(str(self.student_id), str(uuid4()))

        with patch(f"{EXPIRE}.shutil.rmtree", side_effect=[OSError("in use"), None]) as rmtree, \
                self.assertLogs(EXPIRE, level="ERROR"):
            self.expire()

        self.assertEqual(rmtree.call_count, 2)

    def test_missing_storage_root_is_fine(self):
        with override_settings(CHAT_ATTACHMENTS_STORAGE_ROOT=self.storage_root / "missing"):
            self.expire()


# ---------------------------------------------------------------------------
# Reconciler: Claude files of deleted attachments are orphans
# ---------------------------------------------------------------------------


class ReconcileDeletedAttachmentTests(ReconcilerTestMixin, TestCase):
    def test_file_of_deleted_attachment_is_removed(self):
        deleted = self.make_attachment(status=ChatAttachment.STATUS_DELETED, attempts=1)
        ChatAttachment.objects.filter(pk=deleted.pk).update(provider_file_id="file_deleted")
        self.list_mock.return_value = [
            provider_file("file_deleted", provider_filename(deleted.attachment_id, "pdf"), 7200),
        ]

        self.reconcile()

        self.provider_delete_mock.assert_called_once_with("file_deleted")
