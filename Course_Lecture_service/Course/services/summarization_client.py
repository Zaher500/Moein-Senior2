import requests
from django.conf import settings


def send_for_summarization(
    lecture_id: str,
    text: str,
    student_id: str,
    user_id: str,
    username: str = None
) -> None:
    """
    Send lecture text to summarization service
    with user identity forwarded from API Gateway.
    """

    url = f"{settings.SERVICES['summarizer']}/api/lecture-text/"

    payload = {
        "lecture_id": str(lecture_id),
        "text": text,
    }

    headers = {
        'X-Student-ID': str(student_id),
        'X-User-ID': str(user_id),
    }

    if username:
        headers['X-Username'] = str(username)

    response = requests.post(
        url,
        json=payload,
        headers=headers,
        timeout=settings.SUMMARIZATION_SERVICE['timeout']
    )

    response.raise_for_status()



def get_summary_status(lecture_id: str) -> str:
    """
    Fetch the current summary status from the
    summarization service.
    """

    url = (
        f"{settings.SUMMARIZATION_SERVICE['base_url']}"
        f"/api/summary/status/{lecture_id}/"
    )

    response = requests.get(
        url,
        timeout=settings.SUMMARIZATION_SERVICE['timeout']
    )

    print("STATUS:", response.status_code, response.text)

    response.raise_for_status()

    data = response.json()

    summary_status = data.get("status")

    if summary_status in (
        "PENDING",
        "PROCESSING",
        "READY",
        "FAILED"
    ):
        return summary_status

    # Backward compatibility with the old API response
    if "status" not in data:
        return "READY" if data.get("ready") is True else "PROCESSING"

    raise ValueError("Invalid summary status")


def is_summary_ready(lecture_id: str) -> bool:
    return get_summary_status(lecture_id) == "READY"

def get_summary(lecture_id: str) -> dict:
    """
    Fetch summary from summarization service.
    """
    url = f"{settings.SUMMARIZATION_SERVICE['base_url']}/api/summary/{lecture_id}/"

    response = requests.get(
        url,
        timeout=settings.SUMMARIZATION_SERVICE['timeout']
    )

    response.raise_for_status()
    return response.json()

