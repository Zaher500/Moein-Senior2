"""4-byte characters (emoji) must survive a save: replies and messages may contain them."""
from uuid import uuid4

from django.test import SimpleTestCase, TestCase

from ChatBot.models import ChatMessage, ChatSession
from core.settings import database_options


class EmojiMessageTests(TestCase):
    def test_message_with_emoji_is_saved_and_read_back(self):
        session = ChatSession.objects.create(student_id=uuid4())
        content = "👋 Hi! Ask me about your lectures 📚 مرحبا"

        message = ChatMessage.objects.create(session=session, role="assistant", content=content)

        self.assertEqual(ChatMessage.objects.get(pk=message.pk).content, content)


class DatabaseOptionsTests(SimpleTestCase):
    def test_mysql_uses_utf8mb4(self):
        self.assertEqual(database_options("django.db.backends.mysql"), {"charset": "utf8mb4"})

    def test_other_engines_get_no_mysql_options(self):
        self.assertEqual(database_options("django.db.backends.sqlite3"), {})
