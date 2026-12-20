"""Decides whether retrieved chunks are enough evidence to answer from.

The only rule today: the best chunk's dense cosine similarity to the query
(dense_score) must be at least RAG_MIN_DENSE_SCORE. Swapping in another signal,
such as a cross-encoder score, means changing assess_evidence only.
"""
import logging

from django.conf import settings


logger = logging.getLogger(__name__)


# Returns {"sufficient", "top_dense_score", "min_dense_score"}.
# - No chunks: never sufficient.
# - Check off (min_dense_score None): sufficient whenever there are chunks.
# - Chunks without any dense_score (no vectors returned): sufficient, with a
#   warning, so a Milvus change cannot silently reject every question.
def assess_evidence(chunks: list[dict]) -> dict:
    min_dense_score = settings.RAG_MIN_DENSE_SCORE
    scores = [
        chunk["dense_score"]
        for chunk in chunks
        if chunk.get("dense_score") is not None
    ]
    top_dense_score = max(scores) if scores else None

    if not chunks:
        sufficient = False
    elif min_dense_score is None:
        sufficient = True
    elif top_dense_score is None:
        logger.warning(
            "rag_evidence: no dense scores for the returned chunks; "
            "treating the evidence as sufficient"
        )
        sufficient = True
    else:
        sufficient = top_dense_score >= min_dense_score

    return {
        "sufficient": sufficient,
        "top_dense_score": (
            round(top_dense_score, 4) if top_dense_score is not None else None
        ),
        "min_dense_score": min_dense_score,
    }
