# ChatBot load test (local only)

Measures the ChatBot service's Claude sessions under load **without calling Claude**.
A fake provider (`fake_claude.py`) answers instead, inside the ChatBot process.
The results measure our service (rate limits, slots, timings, the worker queue),
not Anthropic's latency or rate limits.

## Safety: what keeps this local

1. The fake is enabled only by `DJANGO_SETTINGS_MODULE=core.settings_loadtest`.
   `core/settings.py` hard-codes `CLAUDE_FAKE_PROVIDER = False` and reads it from no
   environment variable. If the flag is ever on under another settings module,
   every Claude client factory raises `ImproperlyConfigured`.
2. `settings_loadtest` clears `ANTHROPIC_API_KEY` and `GROQ_API_KEY`. A code path
   that skipped the fake could not authenticate.
3. It uses its own database (`moein_chatbot_loadtest`, or `LOADTEST_DB_NAME`), its
   own queue (`chat_attachment_processing_loadtest`) and its own storage folder
   (`loadtest/attachments_storage/`). Importing the module fails if any of them
   matches the normal one.
4. The process logs `FAKE CLAUDE PROVIDER ENABLED` at start-up.
5. The locustfile refuses non-local hosts and quits at the first answer that is
   not the fake provider's.

## Setup (once)

```powershell
# Locust lives in its own venv, never in the service venv.
python -m venv loadtest\venv
loadtest\venv\Scripts\python -m pip install -r loadtest\requirements.txt

# Empty MySQL database for the load test (same user as the normal ChatBot database).
#   CREATE DATABASE moein_chatbot_loadtest CHARACTER SET utf8mb4;
$env:DJANGO_SETTINGS_MODULE = "core.settings_loadtest"
venv\Scripts\python manage.py migrate
```

## Run

Run everything from `AI_ChatBot_service\`, each process in its own terminal, with
`$env:DJANGO_SETTINGS_MODULE = "core.settings_loadtest"` set in each terminal.

1. RabbitMQ must be running.
2. ChatBot: `venv\Scripts\python manage.py runserver 127.0.0.1:8004 --noreload`
3. Worker (needed by every scenario, since each uploads a file):
   `venv\Scripts\python manage.py process_chat_attachments`
4. RAG (optional): questions with a course word ("lecture") and the fake's tool
   calls reach the real RAG service. Without it they fail fast and are logged as
   `rag_failures`. `FAKE_CLAUDE_TOOL_USE_RATE=0` removes only the tool searches:
   questions with a course word still fetch passages from RAG before calling Claude.
   Every metrics line shows `rag_ms` separately from `claude_ms`.
5. Locust, with the gateway secret from the ChatBot's `.env` (never commit or print it):

```powershell
$env:LOADTEST_GATEWAY_SECRET = "<GATEWAY_SECRET>"
loadtest\venv\Scripts\locust -f loadtest\locustfile.py SteadyChatUser `
    --headless -u 20 -r 2 -t 5m --csv loadtest\results\steady
```

## Scenarios

| User class | Suggested run | Expect |
|---|---|---|
| `SteadyChatUser` | `-u 20 -r 2 -t 5m` | mostly 201; p95 of `send message` |
| `BurstChatUser` | `-u 30 -r 30 -t 3m` | `503 llm_busy` when all `CLAUDE_CHAT_MAX_CONCURRENT` slots stay busy for 5 s (at 4: 27–43% of messages; at 10: none); no response slower than about 55 s |
| `RateLimitUser` | `-u 1 -t 2m` | `429 rate_limited` after the 8th message in each minute |
| `UpstreamStormUser` | start ChatBot with `FAKE_CLAUDE_429_RATE=0.3`, then `-u 20 -r 5 -t 5m` | `503 llm_busy` (outcome `upstream_busy` in the metrics) |
| `UploadBurstUser` | `-u 20 -r 20 -t 5m` | `attachment ready` times; worker `queue_age_s` |

Locust groups failures by status and code, such as `503 llm_busy`. The custom
`WAIT / attachment ready` row is the time from upload to `ready`.

## Fake provider settings (environment of the ChatBot and worker processes)

| Variable | Default | Meaning |
|---|---|---|
| `FAKE_CLAUDE_LATENCY_MEDIAN_SECONDS` | 2.5 | median of the log-normal call latency |
| `FAKE_CLAUDE_LATENCY_P95_SECONDS` | 8 | its 95th percentile; above `CLAUDE_CHAT_TIMEOUT_SECONDS` a call times out |
| `FAKE_CLAUDE_429_RATE` | 0.02 | share of calls answered 429 with `Retry-After` |
| `FAKE_CLAUDE_RETRY_AFTER_SECONDS` | 5 | that `Retry-After` |
| `FAKE_CLAUDE_5XX_RATE` | 0.01 | share of calls answered 500 |
| `FAKE_CLAUDE_TOOL_USE_RATE` | 0.3 | share of first calls that ask for one course search |
| `FAKE_CLAUDE_UPLOAD_SECONDS` | 1.5 | Files API upload time in the worker |

The latency numbers are assumptions, not measurements of Claude.

## Reading the results

The ChatBot logs one line per Claude message and the worker one line per job:

```
INFO ChatBot.metrics claude_chat outcome=ok session=… calls=2 searches=1 prefetch=1 rag_ms=… claude_ms=… wait_ms=… total_ms=… input=… output=… cache_read=… cache_write=… error=- cost_usd=na
INFO ChatBot.metrics attachment_job outcome=ready attachment=… type=application/pdf size_bytes=… pages=1 attempt=1 queue_age_s=… check_ms=… upload_ms=… total_ms=…
```

`cost_usd` uses the `CLAUDE_PRICE_*` settings and the fake's token counts, so it
estimates what the same traffic would cost with Claude.

## Limits

- `runserver` is a development server, so the numbers show trends only.
- Rate-limit counters and Claude slots belong to one process. Several server
  processes would each keep their own.
- The fake skips the SDK and HTTP layer (connection pooling, TLS).
