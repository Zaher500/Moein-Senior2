"""Fake Claude client for local load tests.

Loaded only through ChatBot.services.fake_provider, which allows it only under
core.settings_loadtest. Nothing here opens a network connection.

messages.create sleeps for a log-normal latency, sometimes fails the way Claude
does (429 with Retry-After, 500, timeout), sometimes asks for one course search,
and returns real SDK Message objects, so the chat code runs as it does with
Claude. It never reads or repeats message content. files.upload sleeps and returns
a fake file id; list and delete do nothing.
"""
import math
import random
import time
import uuid
from types import SimpleNamespace

import anthropic
import httpx2
from anthropic.types import Message
from django.conf import settings

FAKE_URL = "https://fake-claude.invalid/v1/messages"
SEARCH_TOOL_NAME = "search_course_materials"
FAKE_QUERY = "main topics of the lecture"
FAKE_ANSWER = "This is a fake answer from the load-test provider [1]."
CACHED_PREFIX_TOKENS = 24_000

DEFAULTS = {
    "latency_median_seconds": 2.5,
    "latency_p95_seconds": 8.0,
    "rate_limit_rate": 0.02,
    "server_error_rate": 0.01,
    "retry_after_seconds": 5,
    "tool_use_rate": 0.3,
    "upload_seconds": 1.5,
}


def config() -> dict:
    return {**DEFAULTS, **getattr(settings, "FAKE_CLAUDE", {})}


# Log-normal latency with the configured median and 95th percentile.
def sample_latency(cfg: dict) -> float:
    median = cfg["latency_median_seconds"]
    if median <= 0:
        return 0.0
    p95 = max(cfg["latency_p95_seconds"], median)
    sigma = math.log(p95 / median) / 1.645
    return random.lognormvariate(math.log(median), sigma)


def status_error(error_class, status_code: int, headers: dict = None):
    request = httpx2.Request("POST", FAKE_URL)
    response = httpx2.Response(status_code, headers=headers or {}, request=request)
    return error_class(f"Fake {status_code} from the load-test provider", response=response, body=None)


# True when the last user turn carries tool results (Claude is answering a search).
def answering_tool_result(messages) -> bool:
    content = messages[-1].get("content") if messages else None
    if not isinstance(content, list):
        return False
    return any(isinstance(block, dict) and block.get("type") == "tool_result" for block in content)


# Usage like a follow-up message on a cached ~25k-token prefix; 1 in 10 writes the cache.
def fake_usage() -> dict:
    writes_cache = random.random() < 0.1
    return {
        "input_tokens": random.randint(800, 2000),
        "output_tokens": random.randint(100, 500),
        "cache_read_input_tokens": 0 if writes_cache else CACHED_PREFIX_TOKENS,
        "cache_creation_input_tokens": CACHED_PREFIX_TOKENS if writes_cache else 0,
    }


def fake_message(stop_reason: str, content: list) -> Message:
    return Message.model_validate({
        "id": f"msg_fake_{uuid.uuid4().hex}",
        "type": "message",
        "role": "assistant",
        "model": "fake-claude",
        "content": content,
        "stop_reason": stop_reason,
        "stop_sequence": None,
        "usage": fake_usage(),
    })


class FakeMessages:
    def __init__(self, timeout: float):
        self.timeout = timeout

    def create(self, *, messages, **kwargs) -> Message:
        cfg = config()
        self.raise_random_error(cfg)
        self.wait(sample_latency(cfg))
        if not answering_tool_result(messages) and random.random() < cfg["tool_use_rate"]:
            tool_use = {
                "type": "tool_use",
                "id": f"toolu_fake_{uuid.uuid4().hex}",
                "name": SEARCH_TOOL_NAME,
                "input": {"query": FAKE_QUERY},
            }
            return fake_message("tool_use", [tool_use])
        return fake_message("end_turn", [{"type": "text", "text": FAKE_ANSWER}])

    def raise_random_error(self, cfg: dict) -> None:
        draw = random.random()
        if draw < cfg["rate_limit_rate"]:
            headers = {"retry-after": str(cfg["retry_after_seconds"])}
            raise status_error(anthropic.RateLimitError, 429, headers)
        if draw < cfg["rate_limit_rate"] + cfg["server_error_rate"]:
            raise status_error(anthropic.InternalServerError, 500)

    # A latency above the client timeout behaves like the SDK: wait, then time out.
    def wait(self, seconds: float) -> None:
        if seconds > self.timeout:
            time.sleep(self.timeout)
            raise anthropic.APITimeoutError(request=httpx2.Request("POST", FAKE_URL))
        time.sleep(seconds)


class FakeFiles:
    def __init__(self, timeout: float):
        self.timeout = timeout

    def upload(self, *, file):
        name, handle, _mime_type = file
        handle.read()
        time.sleep(min(config()["upload_seconds"], self.timeout))
        return SimpleNamespace(id=f"file_fake_{uuid.uuid4().hex}", filename=name)

    def list(self):
        return []

    def delete(self, file_id, **kwargs) -> None:
        return None


class FakeAnthropic:
    def __init__(self, timeout: float):
        self.messages = FakeMessages(timeout)
        self.files = FakeFiles(timeout)
