import logging

from django.conf import settings

from .embedding_service import EmbeddingService
from .evidence import assess_evidence
from .vector_store_service import VectorStoreService


logger = logging.getLogger(__name__)


class RAGService:
    @staticmethod
    def retrieve_context(
        student_id: str,
        query: str,
        course_id: str | None = None,
        lecture_id: str | None = None,
        top_k: int | None = None,
    ) -> dict:
        if not student_id:
            raise ValueError("student_id is required.")

        # Single source of truth for the default Top-K.
        if top_k is None:
            top_k = settings.RAG_DEFAULT_TOP_K

        if top_k <= 0:
            raise ValueError("top_k must be greater than zero.")

        if not query or not query.strip():
            return {
                "chunks": [],
                "context_text": "",
                "sources": [],
                "evidence": assess_evidence([]),
            }

        query_embedding = EmbeddingService.embed_text(query)

        chunks = VectorStoreService.search_chunks(
            query_embedding=query_embedding,
            query_text=query,
            limit=top_k,
            student_id=student_id,
            course_id=course_id,
            lecture_id=lecture_id,
        )

        evidence = assess_evidence(chunks)
        logger.info(
            "rag_evidence top_dense_score=%s min_dense_score=%s "
            "sufficient=%s chunks=%d",
            evidence["top_dense_score"],
            evidence["min_dense_score"],
            evidence["sufficient"],
            len(chunks),
        )

        # dense_score is used for the evidence decision only; the chunk
        # schema of the response is unchanged.
        chunks = [
            {key: value for key, value in chunk.items() if key != "dense_score"}
            for chunk in chunks
        ]

        context_text = "\n\n".join(
            chunk["chunk_text"]
            for chunk in chunks
            if chunk.get("chunk_text")
        )

        sources = [
            {
                "chunk_id": chunk["chunk_id"],
                "lecture_id": chunk["lecture_id"],
                "course_id": chunk["course_id"],
                "chunk_index": chunk["chunk_index"],
                "score": chunk["score"],
            }
            for chunk in chunks
        ]

        return {
            "chunks": chunks,
            "context_text": context_text,
            "sources": sources,
            "evidence": evidence,
        }
