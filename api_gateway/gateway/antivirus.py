import time
from urllib.parse import quote, urlparse

import requests
from django.conf import settings


BASE_URL = "https://www.virustotal.com/api/v3"
MAX_DIRECT_UPLOAD_SIZE = 32 * 1024 * 1024
SCAN_TIMEOUT = 60


def scan_file(file):
    api_key = settings.VIRUSTOTAL_API_KEY

    if not api_key:
        return "ANTIVIRUS_UNAVAILABLE"

    headers = {"x-apikey": api_key}

    try:
        file.seek(0)
        upload_url = f"{BASE_URL}/files"

        # الحصول على رابط خاص للملفات الكبيرة
        if file.size > MAX_DIRECT_UPLOAD_SIZE:
            response = requests.get(
                f"{BASE_URL}/files/upload_url",
                headers=headers,
                timeout=5,
                allow_redirects=False,
            )

            if response.status_code != 200:
                return "ANTIVIRUS_UNAVAILABLE"

            upload_url = response.json()["data"]

            parsed = urlparse(upload_url)
            host = parsed.hostname or ""

            if parsed.scheme != "https" or not (
                host == "virustotal.com"
                or host.endswith(".virustotal.com")
            ):
                return "ANTIVIRUS_UNAVAILABLE"

        # إرسال الملف للفحص
        response = requests.post(
            upload_url,
            headers=headers,
            files={"file": (file.name, file)},
            timeout=(5, 60),
            allow_redirects=False,
        )

        if response.status_code != 200:
            return "ANTIVIRUS_UNAVAILABLE"

        analysis_id = quote(
            response.json()["data"]["id"], safe=""
        )

        deadline = time.monotonic() + SCAN_TIMEOUT

        # استعلامان كحد أقصى
        for _ in range(2):
            remaining = deadline - time.monotonic()

            if remaining <= 0:
                return "ANTIVIRUS_TIMEOUT"

            time.sleep(min(25, remaining))

            remaining = deadline - time.monotonic()

            if remaining <= 0:
                return "ANTIVIRUS_TIMEOUT"

            response = requests.get(
                f"{BASE_URL}/analyses/{analysis_id}",
                headers=headers,
                timeout=min(5, remaining),
                allow_redirects=False,
            )

            if response.status_code != 200:
                return "ANTIVIRUS_UNAVAILABLE"

            if time.monotonic() > deadline:
                return "ANTIVIRUS_TIMEOUT"

            attributes = response.json()["data"]["attributes"]
            status = attributes["status"]

            if status in ("queued", "in-progress"):
                continue

            if status != "completed":
                return "ANTIVIRUS_UNAVAILABLE"

            stats = attributes["stats"]

            malicious = stats["malicious"]
            suspicious = stats["suspicious"]
            undetected = stats.get("undetected", 0)
            harmless = stats.get("harmless", 0)

            if any(
                type(value) is not int or value < 0
                for value in (
                    malicious, suspicious, undetected, harmless
                )
            ):
                return "ANTIVIRUS_UNAVAILABLE"

            if malicious > 0:
                return "MALICIOUS_FILE"

            if suspicious > 0:
                return "SUSPICIOUS_FILE"

            if undetected + harmless == 0:
                return "ANTIVIRUS_UNAVAILABLE"

            return None

        return "ANTIVIRUS_TIMEOUT"

    except requests.Timeout:
        return "ANTIVIRUS_TIMEOUT"

    except (requests.RequestException, KeyError, ValueError, TypeError):
        return "ANTIVIRUS_UNAVAILABLE"

    finally:
        file.seek(0)