from django.conf import settings

from ChatBot.models import ChatSession
from ChatBot.selectors.chat_session_selector import get_student_session_or_404
from ChatBot.services.claude_chat import send_with_claude
from ChatBot.selectors.chat_message_selector import get_llm_ready_history
from ChatBot.services.chat_message_service import ChatMessageService
from ChatBot.services.evidence_policy import (
    followup_query,
    has_sufficient_evidence,
    previous_user_message,
    search_unavailable_reply,
    top_dense_score,
)
from ChatBot.services.rag_client import RAGClientError, retrieve_context
from ChatBot.services.prompt_builder import PromptBuilder
from ChatBot.services.llm_service import LLMService


class ChatOrchestrator:
    @staticmethod
    def send_message(student_id, session_id, message_text):
        session = get_student_session_or_404(session_id, student_id)

        # Sessions with attachments are answered by Claude; the rest keep the
        # Groq path below.
        if session.llm_provider == ChatSession.PROVIDER_CLAUDE:
            return send_with_claude(session, student_id, message_text)

        user_message =ChatMessageService.create_user_message(
            session=session, content=message_text
        )

        history = get_llm_ready_history(session=session, limit=10)

        history_without_current_message = history[:-1] if history else []

        try:
            rag_result = ChatOrchestrator.retrieve_evidence(
                student_id, message_text, history_without_current_message
            )
        except RAGClientError:
            # No Groq call: the model must not guess what the lectures say.
            rag_result = None
            assistant_text = search_unavailable_reply(message_text)
        else:
            assistant_text = ChatOrchestrator.generate_answer(
                message_text, history_without_current_message, rag_result
            )

        assistant_message = ChatMessageService.create_assistant_message(
            session=session, content=assistant_text
        )

        return {
            "user_message": user_message,
            "assistant_message": assistant_message,
            "rag_result": rag_result,
        }

    # The RAG result to answer from. When the message's best lecture match is
    # weak (top_dense_score below CHAT_FOLLOWUP_RETRY_BELOW) and there is an
    # earlier user message, "<previous user message>\n<message>" is searched
    # too (for follow-ups such as "explain more"), and its result is used if
    # it matches better. Whether the evidence is sufficient stays RAG's
    # decision on the result used. A result without a score (an older RAG
    # Service) is not retried. RAGClientError from either call reaches the
    # caller.
    @staticmethod
    def retrieve_evidence(student_id, message_text, history):
        result = retrieve_context(student_id=student_id, query=message_text)
        if "evidence" not in result:
            return result

        score = top_dense_score(result)
        if score is not None and score >= settings.CHAT_FOLLOWUP_RETRY_BELOW:
            return result

        previous = previous_user_message(history)
        if not previous:
            return result

        combined = retrieve_context(
            student_id=student_id,
            query=followup_query(previous, message_text),
        )
        combined_score = top_dense_score(combined)
        if combined_score is not None and (score is None or combined_score > score):
            return combined
        return result

    # Groq answers from the chunks when the evidence is sufficient. Otherwise
    # it gets no chunks, and the prompt's no-evidence instruction applies.
    @staticmethod
    def generate_answer(message_text, history, rag_result):
        retrieved_context = []
        if has_sufficient_evidence(rag_result):
            retrieved_context = [
                chunk["chunk_text"]
                for chunk in rag_result.get("chunks", [])
                if chunk.get("chunk_text")
            ]

        prompt_builder = PromptBuilder()
        messages = prompt_builder.build_messages(
            user_message=message_text,
            chat_history=history,
            retrieved_context=retrieved_context,
        )

        llm_service = LLMService()
        try:
            return llm_service.generate_response(messages=messages)
        except Exception:
            return (
                "Sorry, I couldn't generate a response right now. "
                "Please try again."
            )
