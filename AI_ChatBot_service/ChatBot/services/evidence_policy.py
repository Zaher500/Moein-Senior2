"""How the chat uses the RAG evidence decision.

RAG returns "evidence": {"sufficient", ...} with every retrieval. The chat
answers from the lectures only when it is sufficient. A short follow-up such as
"explain more" matches the lectures weakly on its own, so a weak match is also
searched together with the previous user message, and the better match is used.
"""
import re

ARABIC_LETTER = re.compile(r"[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFC]")

# Fixed reply when RAG cannot be reached. It must never claim that the
# lectures do not cover the question: nobody could check.
SEARCH_UNAVAILABLE_REPLY = {
    "ar": "البحث في محاضراتك غير متاح حاليًا. يرجى المحاولة مرة أخرى بعد قليل.",
    "en": "Searching your lectures is unavailable right now. Please try again in a moment.",
}


# "ar" when the message contains any Arabic letter, otherwise "en".
def message_language(text: str) -> str:
    return "ar" if ARABIC_LETTER.search(text or "") else "en"


def search_unavailable_reply(message_text: str) -> str:
    return SEARCH_UNAVAILABLE_REPLY[message_language(message_text)]


# Sufficient needs chunks and, when RAG sends "evidence", its approval. A
# result without "evidence" (an older RAG Service) is sufficient whenever it
# has chunks, which is how every result was treated before.
def has_sufficient_evidence(rag_result: dict) -> bool:
    if not rag_result.get("chunks"):
        return False
    evidence = rag_result.get("evidence")
    return evidence is None or bool(evidence.get("sufficient"))


# RAG's top_dense_score for the result, or None (no chunks, or an older RAG
# Service that sends no "evidence").
def top_dense_score(rag_result: dict) -> float | None:
    return (rag_result.get("evidence") or {}).get("top_dense_score")


# The latest user message in history (oldest first), or None.
def previous_user_message(history) -> str | None:
    for message in reversed(history or []):
        if message.get("role") == "user" and message.get("content"):
            return message["content"]
    return None


def followup_query(previous: str, current: str) -> str:
    return f"{previous}\n{current}"
