import requests
from django.conf import settings


class RAGClientError(Exception):
    pass


def send_for_rag_ingestion(
    lecture_id: str,
    course_id: str,
    student_id: str,
    text: str,
    source_type: str = "lecture",
) -> None:
    if not settings.RAG_INTERNAL_API_KEY:
        raise RAGClientError(
            "RAG internal API key is not configured."
        )

    url = f"{settings.RAG_SERVICE_URL.rstrip('/')}/api/rag/ingest/"

    payload = {
        "lecture_text": text,
        "lecture_id": str(lecture_id),
        "course_id": str(course_id),
        "student_id": str(student_id),
        "source_type": source_type,
    }

    headers = {
        "X-Internal-Service-Key": settings.RAG_INTERNAL_API_KEY,
    }

    try:
        response = requests.post(
            url,
            json=payload,
            headers=headers,
            timeout=settings.RAG_INGESTION_TIMEOUT,
        )
        response.raise_for_status()
    except requests.RequestException as exc:
        raise RAGClientError(
            "Failed to ingest lecture into RAG service."
        ) from exc


# The RAG delete endpoint accepts at most this many lecture ids per call.
DELETE_BATCH_SIZE = 500
DEFAULT_DELETE_TIMEOUT = 10
LIST_TIMEOUT = 60


def _rag_url(path: str) -> str:
    return f"{settings.RAG_SERVICE_URL.rstrip('/')}/api/rag/{path}"


def _internal_headers() -> dict:
    if not settings.RAG_INTERNAL_API_KEY:
        raise RAGClientError("RAG internal API key is not configured.")

    return {"X-Internal-Service-Key": settings.RAG_INTERNAL_API_KEY}


def delete_lecture_chunks(student_id, lecture_ids) -> int:
    """Delete the student's chunks of these lectures from RAG.

    Returns the number of chunks deleted. Raises RAGClientError on failure.
    """
    headers = _internal_headers()
    timeout = getattr(settings, "RAG_DELETE_TIMEOUT", DEFAULT_DELETE_TIMEOUT)
    ids = [str(lecture_id) for lecture_id in lecture_ids]
    deleted = 0

    for start in range(0, len(ids), DELETE_BATCH_SIZE):
        payload = {
            "student_id": str(student_id),
            "lecture_ids": ids[start:start + DELETE_BATCH_SIZE],
        }
        try:
            response = requests.post(
                _rag_url("lectures/delete/"),
                json=payload,
                headers=headers,
                timeout=timeout,
            )
            response.raise_for_status()
            deleted += response.json()["deleted_count"]
        except (requests.RequestException, ValueError, KeyError) as exc:
            raise RAGClientError(
                "Failed to delete lecture chunks from RAG service."
            ) from exc

    return deleted


def list_rag_lectures() -> list:
    """Return [{student_id, lecture_id, chunk_count}] for every lecture in RAG."""
    try:
        response = requests.get(
            _rag_url("lectures/"),
            headers=_internal_headers(),
            timeout=LIST_TIMEOUT,
        )
        response.raise_for_status()
        return response.json()["lectures"]
    except (requests.RequestException, ValueError, KeyError) as exc:
        raise RAGClientError("Failed to list lectures from RAG service.") from exc
