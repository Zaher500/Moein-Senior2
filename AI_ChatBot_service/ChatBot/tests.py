from unittest.mock import MagicMock, patch

from django.test import SimpleTestCase, override_settings

from ChatBot.services.chat_orchestrator import ChatOrchestrator

from django.http import HttpResponse
from django.test import RequestFactory

from ChatBot.middleware import GatewaySecretMiddleware
from ChatBot.services.llm_service import LLMService

from ChatBot.services.rag_client import (
    RAGClientError,
    retrieve_context,
)

class RAGClientTests(SimpleTestCase):
    @override_settings(
        RAG_SERVICE_URL="http://rag-service:8005",
        RAG_INTERNAL_API_KEY="test-key",
        RAG_RETRIEVAL_TIMEOUT=15,
    )
    @patch("ChatBot.services.rag_client.requests.post")
    def test_retrieve_context_sends_expected_request(self, mock_post):
        response = MagicMock()
        response.json.return_value = {
            "chunks": [],
            "context_text": "",
            "sources": [],
        }
        mock_post.return_value = response

        result = retrieve_context(
            student_id="student-1",
            query="What is RAG?",
            course_id="course-1",
            lecture_id="lecture-1",
            top_k=5,
        )

        self.assertEqual(
            result,
            {
                "chunks": [],
                "context_text": "",
                "sources": [],
            },
        )

        mock_post.assert_called_once_with(
            "http://rag-service:8005/api/rag/retrieve/",
            json={
                "student_id": "student-1",
                "query": "What is RAG?",
                "top_k": 5,
                "course_id": "course-1",
                "lecture_id": "lecture-1",
            },
            headers={
                "X-Internal-Service-Key": "test-key",
            },
            timeout=15,
        )

        response.raise_for_status.assert_called_once_with()

    @override_settings(
        RAG_SERVICE_URL="http://rag-service:8005",
        RAG_INTERNAL_API_KEY=None,
        RAG_RETRIEVAL_TIMEOUT=15,
    )
    def test_retrieve_context_rejects_missing_internal_key(self):
        with self.assertRaises(RAGClientError):
            retrieve_context(
                student_id="student-1",
                query="What is RAG?",
            )

    @override_settings(
        RAG_SERVICE_URL="http://rag-service:8005",
        RAG_INTERNAL_API_KEY="test-key",
        RAG_RETRIEVAL_TIMEOUT=15,
    )
    @patch("ChatBot.services.rag_client.requests.post")
    def test_retrieve_context_wraps_request_failure(self, mock_post):
        import requests

        mock_post.side_effect = requests.RequestException(
            "connection failed"
        )

        with self.assertRaises(RAGClientError):
            retrieve_context(
                student_id="student-1",
                query="What is RAG?",
            )

    @override_settings(
        RAG_SERVICE_URL="http://rag-service:8005",
        RAG_INTERNAL_API_KEY="test-key",
        RAG_RETRIEVAL_TIMEOUT=15,
    )
    @patch("ChatBot.services.rag_client.requests.post")
    def test_retrieve_context_rejects_invalid_json(self, mock_post):
        response = MagicMock()
        response.json.side_effect = ValueError("invalid json")
        mock_post.return_value = response

        with self.assertRaises(RAGClientError):
            retrieve_context(
                student_id="student-1",
                query="What is RAG?",
            )


class ChatOrchestratorRegressionTests(SimpleTestCase):
    @patch("ChatBot.services.chat_orchestrator.LLMService")
    @patch("ChatBot.services.chat_orchestrator.PromptBuilder")
    @patch("ChatBot.services.chat_orchestrator.get_llm_ready_history")
    @patch("ChatBot.services.chat_orchestrator.retrieve_context")
    @patch(
        "ChatBot.services.chat_orchestrator."
        "ChatMessageService.create_assistant_message"
    )
    @patch(
        "ChatBot.services.chat_orchestrator."
        "ChatMessageService.create_user_message"
    )
    @patch(
        "ChatBot.services.chat_orchestrator."
        "get_student_session_or_404"
    )
    def test_send_message_does_not_expose_llm_error_details(
        self,
        mock_get_session,
        mock_create_user_message,
        mock_create_assistant_message,
        mock_retrieve_context,
        mock_get_history,
        mock_prompt_builder_class,
        mock_llm_service_class,
    ):
        session = MagicMock()
        mock_get_session.return_value = session

        mock_retrieve_context.return_value = {
            "chunks": [],
            "context_text": "",
            "sources": [],
        }
        mock_get_history.return_value = []

        prompt_builder = mock_prompt_builder_class.return_value
        prompt_builder.build_messages.return_value = []

        llm_service = mock_llm_service_class.return_value
        llm_service.generate_response.side_effect = RuntimeError(
            "provider secret internal error"
        )

        ChatOrchestrator.send_message(
            student_id="student-1",
            session_id="session-1",
            message_text="Test message",
        )

        mock_create_assistant_message.assert_called_once_with(
            session=session,
            content=(
                "Sorry, I couldn't generate a response right now. "
                "Please try again."
            ),
        )

        assistant_text = (
            mock_create_assistant_message.call_args.kwargs["content"]
        )
        self.assertNotIn("provider secret internal error", assistant_text)

    @patch("ChatBot.services.chat_orchestrator.LLMService")
    @patch("ChatBot.services.chat_orchestrator.PromptBuilder")
    @patch("ChatBot.services.chat_orchestrator.get_llm_ready_history")
    @patch("ChatBot.services.chat_orchestrator.retrieve_context")
    @patch(
        "ChatBot.services.chat_orchestrator."
        "ChatMessageService.create_assistant_message"
    )
    @patch(
        "ChatBot.services.chat_orchestrator."
        "ChatMessageService.create_user_message"
    )
    @patch(
        "ChatBot.services.chat_orchestrator."
        "get_student_session_or_404"
    )
    def test_send_message_uses_rag_context_in_prompt(
        self,
        mock_get_session,
        mock_create_user_message,
        mock_create_assistant_message,
        mock_retrieve_context,
        mock_get_history,
        mock_prompt_builder_class,
        mock_llm_service_class,
    ):
        session = MagicMock()
        user_message = MagicMock()
        assistant_message = MagicMock()

        mock_get_session.return_value = session
        mock_create_user_message.return_value = user_message
        mock_create_assistant_message.return_value = assistant_message
        mock_get_history.return_value = []

        mock_retrieve_context.return_value = {
            "chunks": [
                {
                    "chunk_id": "chunk-1",
                    "chunk_text": "First retrieved chunk",
                },
                {
                    "chunk_id": "chunk-2",
                    "chunk_text": "Second retrieved chunk",
                },
            ],
            "context_text": (
                "First retrieved chunk\n\n"
                "Second retrieved chunk"
            ),
            "sources": [],
        }

        prompt_builder = mock_prompt_builder_class.return_value
        prompt_builder.build_messages.return_value = [
            {
                "role": "user",
                "content": "What is RAG?",
            }
        ]

        llm_service = mock_llm_service_class.return_value
        llm_service.generate_response.return_value = "Assistant response"

        result = ChatOrchestrator.send_message(
            student_id="student-1",
            session_id="session-1",
            message_text="What is RAG?",
        )

        mock_get_session.assert_called_once_with(
            "session-1",
            "student-1",
        )

        mock_create_user_message.assert_called_once_with(
            session=session,
            content="What is RAG?",
        )

        mock_retrieve_context.assert_called_once_with(
            student_id="student-1",
            query="What is RAG?",
        )

        prompt_builder.build_messages.assert_called_once_with(
            user_message="What is RAG?",
            chat_history=[],
            retrieved_context=[
                "First retrieved chunk",
                "Second retrieved chunk",
            ],
        )

        llm_service.generate_response.assert_called_once_with(
            messages=[
                {
                    "role": "user",
                    "content": "What is RAG?",
                }
            ]
        )

        mock_create_assistant_message.assert_called_once_with(
            session=session,
            content="Assistant response",
        )

        self.assertIs(result["user_message"], user_message)
        self.assertIs(result["assistant_message"], assistant_message)
        self.assertEqual(
            result["rag_result"],
            mock_retrieve_context.return_value,
        )

    @patch("ChatBot.services.chat_orchestrator.LLMService")
    @patch("ChatBot.services.chat_orchestrator.PromptBuilder")
    @patch("ChatBot.services.chat_orchestrator.get_llm_ready_history")
    @patch("ChatBot.services.chat_orchestrator.retrieve_context")
    @patch(
        "ChatBot.services.chat_orchestrator."
        "ChatMessageService.create_assistant_message"
    )
    @patch(
        "ChatBot.services.chat_orchestrator."
        "ChatMessageService.create_user_message"
    )
    @patch(
        "ChatBot.services.chat_orchestrator."
        "get_student_session_or_404"
    )
    def test_send_message_preserves_history_and_excludes_current_message(
        self,
        mock_get_session,
        mock_create_user_message,
        mock_create_assistant_message,
        mock_retrieve_context,
        mock_get_history,
        mock_prompt_builder_class,
        mock_llm_service_class,
    ):
        session = MagicMock()
        mock_get_session.return_value = session

        mock_retrieve_context.return_value = {
            "chunks": [],
            "context_text": "",
            "sources": [],
        }

        history = [
            {
                "role": "user",
                "content": "Previous question",
            },
            {
                "role": "assistant",
                "content": "Previous answer",
            },
            {
                "role": "user",
                "content": "Current question",
            },
        ]
        mock_get_history.return_value = history

        prompt_builder = mock_prompt_builder_class.return_value
        prompt_builder.build_messages.return_value = []

        llm_service = mock_llm_service_class.return_value
        llm_service.generate_response.return_value = "Response"

        ChatOrchestrator.send_message(
            student_id="student-1",
            session_id="session-1",
            message_text="Current question",
        )

        mock_get_history.assert_called_once_with(
            session=session,
            limit=10,
        )

        prompt_builder.build_messages.assert_called_once_with(
            user_message="Current question",
            chat_history=[
                {
                    "role": "user",
                    "content": "Previous question",
                },
                {
                    "role": "assistant",
                    "content": "Previous answer",
                },
            ],
            retrieved_context=[],
        )

class GatewaySecretMiddlewareTests(SimpleTestCase):
    def setUp(self):
        self.factory = RequestFactory()
        self.get_response = MagicMock(
            return_value=HttpResponse(status=200)
        )
        self.middleware = GatewaySecretMiddleware(self.get_response)

    @override_settings(GATEWAY_SECRET=None)
    def test_rejects_request_when_gateway_secret_is_not_configured(self):
        request = self.factory.get("/api/chat/test/")

        response = self.middleware(request)

        self.assertEqual(response.status_code, 403)
        self.get_response.assert_not_called()

    @override_settings(GATEWAY_SECRET="expected-secret")
    def test_rejects_request_without_gateway_secret_header(self):
        request = self.factory.get("/api/chat/test/")

        response = self.middleware(request)

        self.assertEqual(response.status_code, 403)
        self.get_response.assert_not_called()

    @override_settings(GATEWAY_SECRET="expected-secret")
    def test_rejects_request_with_invalid_gateway_secret(self):
        request = self.factory.get(
            "/api/chat/test/",
            HTTP_X_GATEWAY_SECRET="wrong-secret",
        )

        response = self.middleware(request)

        self.assertEqual(response.status_code, 403)
        self.get_response.assert_not_called()

    @override_settings(GATEWAY_SECRET="expected-secret")
    def test_allows_request_with_valid_gateway_secret(self):
        request = self.factory.get(
            "/api/chat/test/",
            HTTP_X_GATEWAY_SECRET="expected-secret",
        )

        response = self.middleware(request)

        self.assertEqual(response.status_code, 200)
        self.get_response.assert_called_once_with(request)


class LLMServiceSecurityTests(SimpleTestCase):
    @patch("ChatBot.services.llm_service.LLMClient")
    def test_generate_response_hides_provider_error_details(
        self,
        mock_llm_client_class,
    ):
        client = mock_llm_client_class.return_value
        client.chat_completion.side_effect = Exception(
            "provider API key or internal details"
        )

        service = LLMService()

        with self.assertRaisesMessage(
            RuntimeError,
            "LLM service request failed.",
        ) as context:
            service.generate_response(
                messages=[{"role": "user", "content": "Hello"}]
            )

        self.assertNotIn(
            "provider API key or internal details",
            str(context.exception),
        )


# ---------------------------------------------------------------------------
# RRF Top-8 regression coverage
# ---------------------------------------------------------------------------


@override_settings(
    RAG_SERVICE_URL="http://rag-service:8005",
    RAG_INTERNAL_API_KEY="test-key",
    RAG_RETRIEVAL_TIMEOUT=15,
)
class RAGClientTopKTests(SimpleTestCase):
    def _mock_response(self, mock_post):
        response = MagicMock()
        response.json.return_value = {
            "chunks": [],
            "context_text": "",
            "sources": [],
        }
        mock_post.return_value = response

    @patch("ChatBot.services.rag_client.requests.post")
    def test_omitted_top_k_is_not_sent(self, mock_post):
        self._mock_response(mock_post)

        retrieve_context(
            student_id="student-1",
            query="What is RAG?",
        )

        payload = mock_post.call_args.kwargs["json"]
        self.assertEqual(
            payload,
            {
                "student_id": "student-1",
                "query": "What is RAG?",
            },
        )
        self.assertNotIn("top_k", payload)

    @patch("ChatBot.services.rag_client.requests.post")
    def test_explicit_none_top_k_is_not_sent(self, mock_post):
        self._mock_response(mock_post)

        retrieve_context(
            student_id="student-1",
            query="What is RAG?",
            top_k=None,
        )

        self.assertNotIn("top_k", mock_post.call_args.kwargs["json"])

    @patch("ChatBot.services.rag_client.requests.post")
    def test_explicit_top_k_is_preserved(self, mock_post):
        self._mock_response(mock_post)

        for explicit_top_k in (1, 5, 8, 20):
            with self.subTest(top_k=explicit_top_k):
                mock_post.reset_mock()

                retrieve_context(
                    student_id="student-1",
                    query="What is RAG?",
                    top_k=explicit_top_k,
                )

                self.assertEqual(
                    mock_post.call_args.kwargs["json"]["top_k"],
                    explicit_top_k,
                )


class ContextAssemblyTopKTests(SimpleTestCase):
    @patch("ChatBot.services.chat_orchestrator.LLMService")
    @patch("ChatBot.services.chat_orchestrator.get_llm_ready_history")
    @patch("ChatBot.services.chat_orchestrator.retrieve_context")
    @patch(
        "ChatBot.services.chat_orchestrator."
        "ChatMessageService.create_assistant_message"
    )
    @patch(
        "ChatBot.services.chat_orchestrator."
        "ChatMessageService.create_user_message"
    )
    @patch(
        "ChatBot.services.chat_orchestrator."
        "get_student_session_or_404"
    )
    def test_eight_chunks_reach_prompt_in_rrf_order(
        self,
        mock_get_session,
        mock_create_user_message,
        mock_create_assistant_message,
        mock_retrieve_context,
        mock_get_history,
        mock_llm_service_class,
    ):
        mock_get_session.return_value = MagicMock()
        mock_get_history.return_value = []

        ranked_order = [3, 0, 7, 1, 5, 2, 6, 4]
        mock_retrieve_context.return_value = {
            "chunks": [
                {
                    "chunk_id": f"chunk-{index}",
                    "chunk_text": f"Chunk text {index}",
                }
                for index in ranked_order
            ],
            "context_text": "",
            "sources": [],
        }

        llm_service = mock_llm_service_class.return_value
        llm_service.generate_response.return_value = "Response"

        ChatOrchestrator.send_message(
            student_id="student-1",
            session_id="session-1",
            message_text="What is RAG?",
        )

        # The orchestrator relies on the RAG service default Top-K.
        mock_retrieve_context.assert_called_once_with(
            student_id="student-1",
            query="What is RAG?",
        )

        messages = llm_service.generate_response.call_args.kwargs["messages"]
        context_message = messages[1]["content"]

        self.assertEqual(messages[1]["role"], "system")
        self.assertTrue(
            context_message.endswith(
                "RETRIEVED COURSE CONTENT:\n"
                + "\n\n".join(
                    f"Chunk text {index}" for index in ranked_order
                )
            )
        )
        self.assertEqual(messages[-1], {"role": "user", "content": "What is RAG?"})

    def test_prompt_builder_keeps_all_retrieved_chunks_untruncated(self):
        from ChatBot.services.prompt_builder import PromptBuilder

        long_chunks = [
            " ".join([f"word{index}"] * 500) for index in range(8)
        ]

        messages = PromptBuilder().build_messages(
            user_message="Question",
            retrieved_context=long_chunks,
        )

        context_message = messages[1]["content"]
        for chunk in long_chunks:
            self.assertIn(chunk, context_message)

    def test_prompt_builder_without_context_keeps_fallback_message(self):
        from ChatBot.services.prompt_builder import PromptBuilder

        messages = PromptBuilder().build_messages(
            user_message="Question",
            retrieved_context=[],
        )

        self.assertIn(
            "No relevant course content was retrieved",
            messages[1]["content"],
        )
