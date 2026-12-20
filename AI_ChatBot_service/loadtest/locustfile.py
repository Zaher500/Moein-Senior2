"""Locust load test for ChatBot Claude sessions. See README.md before running.

Target ONLY a ChatBot started with DJANGO_SETTINGS_MODULE=core.settings_loadtest
(fake Claude provider, its own database and queue). Two guards stop the run:
the host must be local, and the first answer that is not the fake provider's
answer quits the test.

Scenarios (pick one user class on the command line):
  SteadyChatUser      steady chat, a message every 5-15 s per student
  BurstChatUser       many students at once, a message every 8 s each (llm_busy)
  RateLimitUser       one student, a message every second (rate_limited)
  UpstreamStormUser   steady chat; start ChatBot with FAKE_CLAUDE_429_RATE=0.3
  UploadBurstUser     many students upload at once, 3 files each (queue age, worker)
"""
import os
import random
import time
import uuid
from urllib.parse import urlparse

from locust import HttpUser, between, constant, events, task
from locust.exception import StopUser

API = "/api/chat"
LOCAL_HOSTS = ("127.0.0.1", "localhost", "::1")
# Same text as FAKE_ANSWER in fake_claude.py (that module needs Django, so it is not imported).
FAKE_ANSWER = "This is a fake answer from the load-test provider [1]."
READY_TIMEOUT_SECONDS = 180
POLL_SECONDS = 0.5
MAX_FILES_PER_SESSION = 3

QUESTIONS = (
    "Explain the main idea of my file.",            # Claude only
    "Summarize page 1 of the attachment.",           # Claude only
    "What does the lecture say about this topic?",   # course word: RAG prefetch
)


# A valid one-page PDF built in memory (the worker counts its pages with pypdf).
def make_pdf() -> bytes:
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>",
    ]
    pdf = bytearray(b"%PDF-1.4\n")
    offsets = []
    for number, body in enumerate(objects, start=1):
        offsets.append(len(pdf))
        pdf += b"%d 0 obj\n%s\nendobj\n" % (number, body)
    xref = len(pdf)
    pdf += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objects) + 1)
    pdf += b"".join(b"%010d 00000 n \n" % offset for offset in offsets)
    pdf += b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objects) + 1, xref)
    return bytes(pdf)


PDF_BYTES = make_pdf()


def gateway_secret() -> str:
    secret = os.getenv("LOADTEST_GATEWAY_SECRET")
    if not secret:
        raise RuntimeError("Set LOADTEST_GATEWAY_SECRET to the ChatBot's GATEWAY_SECRET")
    return secret


# "503 llm_busy", "429 rate_limited", ... so failures group by cause in the stats.
def describe(response) -> str:
    try:
        code = response.json().get("code")
    except (ValueError, AttributeError):
        code = None
    return f"{response.status_code} {code or ''}".strip()


def record(environment, name: str, started: float, exception=None) -> None:
    environment.events.request.fire(
        request_type="WAIT",
        name=name,
        response_time=(time.monotonic() - started) * 1000,
        response_length=0,
        exception=exception,
        context={},
    )


@events.test_start.add_listener
def refuse_remote_hosts(environment, **kwargs):
    # Without --host, Locust leaves environment.host empty and the users use ChatBotUser.host.
    host = urlparse(environment.host or ChatBotUser.host).hostname
    if host not in LOCAL_HOSTS:
        print(f"Refusing to load-test {host!r}: only a local ChatBot is allowed.")
        environment.runner.quit()


class ChatBotUser(HttpUser):
    """One student: own X-Student-ID, own chat session."""

    abstract = True
    host = "http://127.0.0.1:8004"  # 127.0.0.1, not localhost: avoids a 2 s IPv6 fallback

    def on_start(self):
        self.client.headers.update({
            "X-GATEWAY-SECRET": gateway_secret(),
            "X-Student-ID": str(uuid.uuid4()),
        })
        self.session_id = self.create_session()

    def create_session(self) -> str:
        with self.client.post(f"{API}/sessions/create/", json={"title": "load test"},
                              name="create session", catch_response=True) as response:
            if response.status_code != 201:
                response.failure(describe(response))
                raise StopUser()
            return response.json()["session_id"]

    def upload_pdf(self):
        url = f"{API}/sessions/{self.session_id}/attachments/upload/"
        files = {"file": ("load-test.pdf", PDF_BYTES, "application/pdf")}
        with self.client.post(url, files=files, name="upload attachment",
                              catch_response=True) as response:
            if response.status_code != 202:
                response.failure(describe(response))
                return None
            return response.json()["attachment_id"]

    # Poll until the worker finishes; records "attachment ready" with the wait time.
    def wait_until_ready(self, attachment_id) -> bool:
        url = f"{API}/sessions/{self.session_id}/attachments/{attachment_id}/"
        started = time.monotonic()
        while time.monotonic() - started < READY_TIMEOUT_SECONDS:
            response = self.client.get(url, name="attachment status")
            status = response.json().get("status") if response.ok else None
            if status == "ready":
                record(self.environment, "attachment ready", started)
                return True
            if status == "failed":
                record(self.environment, "attachment ready", started, RuntimeError("failed"))
                return False
            time.sleep(POLL_SECONDS)
        record(self.environment, "attachment ready", started, TimeoutError("not ready in time"))
        return False


class ClaudeChatUser(ChatBotUser):
    """Uploads one PDF (pinning the session to Claude), waits for it, then chats."""

    abstract = True

    def on_start(self):
        super().on_start()
        attachment_id = self.upload_pdf()
        if not attachment_id or not self.wait_until_ready(attachment_id):
            raise StopUser()

    @task
    def send_message(self):
        url = f"{API}/sessions/{self.session_id}/messages/send/"
        with self.client.post(url, json={"content": random.choice(QUESTIONS)},
                              name="send message", catch_response=True) as response:
            if response.status_code != 201:
                response.failure(describe(response))
                return
            self.check_fake_answer(response)

    # Stop everything if a real model answered: the target is not in load-test mode.
    def check_fake_answer(self, response) -> None:
        content = response.json()["assistant_message"]["content"]
        if content != FAKE_ANSWER:
            response.failure("not the fake provider")
            print("The answer is not the fake provider's: stopping the load test.")
            self.environment.runner.quit()


class SteadyChatUser(ClaudeChatUser):
    wait_time = between(5, 15)


class BurstChatUser(ClaudeChatUser):
    """Run with many users and a high spawn rate so messages arrive together."""

    wait_time = constant(8)


class RateLimitUser(ClaudeChatUser):
    """A single student sending every second: expect 429 rate_limited after 8 a minute."""

    fixed_count = 1
    wait_time = constant(1)


class UpstreamStormUser(SteadyChatUser):
    """Steady chat while the fake Claude answers 429 often; start the ChatBot with
    FAKE_CLAUDE_429_RATE=0.3. Expect 503 llm_busy with retry_after_seconds."""


class UploadBurstUser(ChatBotUser):
    """Each student uploads 3 files as fast as allowed and waits for each to be ready."""

    wait_time = constant(0)

    def on_start(self):
        super().on_start()
        self.uploads = 0

    @task
    def upload_and_wait(self):
        if self.uploads >= MAX_FILES_PER_SESSION:
            raise StopUser()
        self.uploads += 1
        attachment_id = self.upload_pdf()
        if attachment_id:
            self.wait_until_ready(attachment_id)
