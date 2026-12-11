"""Lecture names from the Course & Lecture service, for Claude chat citations.

Called directly, with the identity headers the gateway would send: X-Student-ID
(the session's student) and the gateway secret. Course returns only that student's
own lectures.
"""
import requests
from django.conf import settings

# Same limit as the Course endpoint; lectures past it are simply not named.
LOOKUP_MAX_IDS = 50
NAME_MAX_LENGTH = 100


class CourseClientError(Exception):
    pass


# A name made safe to put in the answer text: one line, no control characters,
# limited length. None when nothing is left.
def clean_name(name) -> str | None:
    if not isinstance(name, str):
        return None
    cleaned = "".join(ch if ch.isprintable() else " " for ch in name)
    return " ".join(cleaned.split())[:NAME_MAX_LENGTH] or None


# {lecture_id: {"lecture_name", "course_name"}} for the given IDs that Course knows
# for this student. Raises CourseClientError when the call or its response fails.
def get_lecture_names(student_id, lecture_ids) -> dict:
    ids = list(dict.fromkeys(str(lecture_id) for lecture_id in lecture_ids if lecture_id))
    if not ids:
        return {}

    headers = {"X-Student-ID": str(student_id)}
    if settings.GATEWAY_SECRET:
        headers["X-GATEWAY-SECRET"] = settings.GATEWAY_SECRET

    try:
        response = requests.get(
            f"{settings.COURSE_SERVICE_URL.rstrip('/')}/api/lectures/names/",
            params={"ids": ",".join(ids[:LOOKUP_MAX_IDS])},
            headers=headers,
            timeout=settings.COURSE_LOOKUP_TIMEOUT,
        )
        response.raise_for_status()
        lectures = response.json()["lectures"]
        return {
            str(lecture["lecture_id"]): {
                "lecture_name": clean_name(lecture.get("lecture_name")),
                "course_name": clean_name(lecture.get("course_name")),
            }
            for lecture in lectures
        }
    except (requests.RequestException, ValueError, KeyError, TypeError) as exc:
        raise CourseClientError("Failed to get lecture names from the Course service.") from exc
