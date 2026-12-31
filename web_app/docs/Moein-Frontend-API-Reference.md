# Moein — Backend API Reference for the Frontend

Source: repo `Zaher500/Moein-Senior2`, branch `development` at `aeae91b` (PR #36), read 16 Dec 2026. Section 8 (quizzes) and the file checks in section 2 were read again at `56582f9` (PR #44 and #45), 26 Dec 2026. Section 10 (study plans) and the summary status in section 4 were read again at `983d482` (PR #54 and #55), 29 Dec 2026. The admin endpoints for courses and lectures in section 3 were read at `f24d024` (PR #65 and #66), 31 Dec 2026. Read-only audit: nothing was changed.
Purpose: the frontend (web app = Zaher, mobile = Othman) talks **only to the API Gateway**. This doc lists every gateway route, its input, output, errors and the async flows behind it. Re-check against the repo if a service changes after this date.

---

## 1. System map

| Service | Local port (defaults in code) | Gateway prefix(es) | Storage | Owner |
|---|---|---|---|---|
| API Gateway | 8002 | — | none | — |
| Account & User | 8000 | `/api/signup`, `/api/login`, `/api/verify-otp`, `/api/resend-otp`, `/api/me`, `/api/edit`, `/api/delete`, `/api/admin/…`, `/api/check-*`, `/api/decode-token` | MySQL | Awab |
| Course & Lecture | 8001 | `/api/courses`, `/api/lectures`, `/api/media` | MySQL/SQLite + files on disk | — |
| AI ChatBot | 8004 | `/api/chat/sessions`, `/api/chat/test` | MySQL + attachment files | Zaher |
| RAG | 8008 (Zaher's .env; code default 8005) | **not exposed** (internal only) | Milvus | Zaher |
| Summarization | ngrok default | `/api/summarize` | MongoDB | Yahia |
| STT | ngrok default | `/stt/upload`, `/stt/stt-status`, `/stt/summary` | MongoDB + files | Yahia |
| Quiz Generator | ngrok default | `/api/quiz` (rewritten to `/quiz/…`) | MySQL + MongoDB | Othman |
| Notification | 8005 | `/api/notifications` | in-memory dict | Awab |
| Study Plan | 8010 | `/api/study-plans` | MongoDB | Yahia |

Async backbone: RabbitMQ (local `localhost` + a CloudAMQP queue for notifications from Summarizer/STT).

Cross-service flows the UI depends on:
- **Lecture upload** → Course saves file + Lecture row (`summary_status=PROCESSING`) → background thread: extract text (PDF/DOCX/PPTX incl. OCR/vision) → RAG ingest (chunks to Milvus) → Summarization (`/api/lecture-text/`, saves extracted text to Mongo, queues summary) → summary saved → notification "The lecture summary is ready".
- **Chat** → ChatBot → RAG `/api/rag/retrieve/` (all the student's lectures, no course filter) → Groq (no attachments) or Claude (session has attachments).
- **Quiz from lecture** → Quiz fetches the lecture file from Course, extracts text, queues a job → worker generates questions.
- **Study plan** → needs the lecture's extracted text already saved by Summarization (else 409 "Lecture text is not ready").

---

## 2. Gateway rules (apply to every call)

- Base URL = gateway (local `http://127.0.0.1:8002`; use 127.0.0.1 not localhost on Windows).
- Routing is **prefix match, longest first**; the gateway forwards the full path unchanged (except `/api/quiz/…` → `/quiz/…`) plus query string.
- **Auth:** every route needs `Authorization: Bearer <JWT>` except: `/api/signup/`, `/api/login/`, `/api/verify-otp/`, `/api/resend-otp/`, `/api/decode-token/`, `/health/`, `/api/check-student/<uuid>/`, `/api/check-user/<uuid>/` (exact paths, trailing slash required).
- On each authenticated call the gateway decodes the JWT, then calls Account `/api/internal/token/validate/` (token revoked / user deactivated → 401). It then strips any client-sent `X-Student-ID / X-User-ID / X-Username` and sets them from the token. Services trust only these headers.
- Gateway auth errors: `401 {"error": "No authorization header" | "Invalid token format" | "Token expired" | "Invalid token" | "Token invalid or revoked" | "Invalid token identity"}`; `503 {"error": "Token validation service unavailable" | ...}` (Account down).
- Upstream errors made by the gateway itself (always JSON):
  - `503 {"error":"Cannot connect to service"}`: the service is down, **or** the connection dropped before it answered. The two look the same, so the request may have been handled.
  - `500 {"error":"Gateway error: …"}`: the 60 s ran out (`Gateway error: HTTPConnectionPool(host='127.0.0.1', port=8004): Read timed out. (read timeout=60)`) or another forwarding error. The service may still be working.
- **A service that crashes also answers 500, but it has finished.** The gateway passes its answer on unchanged: Django's error **page**, `text/html; charset=utf-8`, not JSON. With `DEBUG` on it is a debug page of about 115 kB with details of the code and settings; with `DEBUG` off it is a 145-character "Server Error (500)" page. Tell the two 500s apart by the text `Gateway error`, not by the status.
- **Uploaded files are checked first** (PR #46): `/api/quiz/generate/file/`, lecture upload, chat attachments and `/stt/upload`. After the token check: the form and the file itself, then a virus scan **if it is turned on**, and only then the 60 s of the service begin. A refusal is `{"error", "reason"}`:
  - 400 `INVALID_MULTIPART` · `FILE_REQUIRED` · `INVALID_FILE_COUNT` · `INVALID_FILE_FIELD` · `EMPTY_FILE`; 413 `FILE_TOO_LARGE`; 415 `INVALID_FILE_TYPE` (also when the content is not what the extension says). Nothing was saved after any of these refusals.
  - Allowed: a lecture `.pdf` `.docx` `.pptx`, 50 MB; a chat file `.pdf` `.png` `.jpg` `.jpeg`, 15 MB; a quiz file `.pdf` `.docx` `.pptx`, 20 MB; a recording 100 MB. The ending must fit the content: a PNG named `.jpg`, or a `.jfif`, is refused here although ChatBot itself would take it (the web app corrects the ending of a good picture or PDF before it sends it).
  - 422 `MALICIOUS_FILE` · `SUSPICIOUS_FILE`; 504 `ANTIVIRUS_TIMEOUT`; 503 `ANTIVIRUS_UNAVAILABLE`.
  - The scan is off by default (`ANTIVIRUS_ENABLED`, PR #49). When it is on, it takes at least 25 s and up to about 135 s, so with the service's 60 s the client must wait more than 200 s (the web app waits 240 s). On, but without `VIRUSTOTAL_API_KEY`, every upload is refused with 503. The files go to VirusTotal, a service outside Moein.
- **Timeout 60 s** per request. No streaming / websockets / SSE anywhere — chat answers arrive in one response.
- Bodies: JSON is re-sent as JSON; `multipart/form-data` is re-sent with `request.POST.dict()` + one file per field name (repeated keys collapse to one value).
- Response headers passed back: **only Content-Type and Content-Disposition** (so `Retry-After` is lost — ChatBot puts `retry_after_seconds` in the body).
- CORS: all origins allowed; `Content-Disposition` is **not** in exposed headers → browser JS cannot read the download filename; name downloads on the client.
- **Files/media need the token** too → `<img src>` / `<a href>` won't work directly; fetch with the Authorization header and use a blob URL.
- Student-only endpoints (courses, chat, quiz, study plan…) need a STUDENT token; admin tokens carry no `student_id` → those services answer 400/401.

**Error shapes differ per service** (frontend needs a small normalizer):
- Account/Course/ChatBot/Study Plan/Notification: `{"error": "..."}`; DRF validation: `{"field": ["msg"]}` or `{"non_field_errors": [...]}`; DRF 404/403: `{"detail": "..."}`.
- Quiz: always `{"success": bool, "message": str, "data": {...}}`.
- ChatBot load/LLM errors: `{"error", "code", "retry_after_seconds"?}`.

---

## 3. Account & User (`/api/...`)

JWT: HS256, **24 h expiry, no refresh endpoint** (re-login). Payload: `sub` (user_id), `username`, `role` (`STUDENT|ADMIN|MAIN_ADMIN`), `token_version`, `iat`, `exp`, and `student_id` for students.

### Sign-up (2 steps, OTP by email)
**POST `/api/signup/`** (public) — starts registration, emails a 6-digit OTP (valid 10 min).
- Body: `{username, email, phone, password, password_confirm}`; password ≥ 6; phone ≤ 10 chars — **always send `phone`** (missing key → 500; `""` is OK).
- 200 `{"message":"OTP sent successfully","email"}` · 400 serializer errors (`non_field_errors`: "Passwords don't match" / "Username already exists" / "Email already exists") · 500 `{"error":"Failed to send OTP","details"}`.

**POST `/api/verify-otp/`** (public) — `{email, otp}` → 201 `{"message":"Account created successfully","user":{user_id,username,email},"student":{student_id}}`. Errors 400 `{"error"}`: "Email and OTP are required", "OTP expired. Please request a new one", "Too many attempts. Please request a new OTP" (5 tries), "Invalid OTP"; 404 "No pending registration found". **No token returned → log in next.**

**POST `/api/resend-otp/`** (public) — `{email}` → 200 `{"message":"OTP resent successfully","email"}`; 429 `{"error","retry_after"}` (30 s cooldown); 404; 500.

### Session & profile
**POST `/api/login/`** (public) — `{username, password}` (username, not email) → 200 `{"message","token","user":{user_id,username,email,phone,role,must_change_password},"student":{student_id}|null}`. 401 `{"non_field_errors":["Invalid username or password" | "Account is deactivated"]}`.

**GET `/api/me/`** → 200 `{"user":{user_id,username,email,phone,role,must_change_password,created_at},"student":{student_id}|null}`.

**PUT|PATCH `/api/edit/`** — partial `{username?, email?, phone?, password?, password_confirm?}` → 200 `{"message":"Account updated successfully","user":{user_id,username,email,phone}}`; 400 errors. Admins: 403 if `must_change_password`, 403 if they send password fields (use admin endpoint).

**DELETE `/api/delete/`** (students only) — JSON body `{password}` → 200 `{"message","courses_deleted":bool,"deleted":true}`; 400 "Incorrect password"; 403 for admins. Also deletes the student's courses/lectures/RAG chunks (best-effort).

### Admin (role-based)
Roles: STUDENT, ADMIN, MAIN_ADMIN. A new admin gets a temporary password and `must_change_password=true` — UI must force the change screen first.
Permission codes (seeded): `VIEW_STUDENTS, EDIT_STUDENTS, DELETE_STUDENTS, VIEW_COURSES, CREATE_COURSES, EDIT_COURSES, DELETE_COURSES`. The three student codes guard the endpoints below (`DELETE_STUDENTS` only deactivates and reactivates). `/api/me/` does not send an admin's permissions.

- **POST `/api/admin/change-password/`** (ADMIN/MAIN_ADMIN) `{current_password,new_password,confirm_password}` → 200; 400 `{"error"}` or `{"errors":[django password rules]}`. Bumps token_version → **old token stops working; log in again**.
- MAIN_ADMIN only (403 `{"detail":"Main Admin access required" | "Password change required"}`):
  - **POST `/api/admin/create/`** `{username,email,permissions:[codes]}` → 201 `{message,user_id,username,email,role,permissions,must_change_password:true,temporary_password}` (show once).
  - **GET `/api/admin/list/`** → `{"admins":[{user_id,username,email,phone,role,is_active,must_change_password,permissions,created_at}]}`.
  - **PATCH `/api/admin/<admin_id>/permissions/`** `{permissions:[codes]}` (replaces all) → 200.
  - **PATCH `/api/admin/<admin_id>/edit/`** `{username?,email?}` only → 200 (username change revokes that admin's tokens).
  - **PATCH `/api/admin/<admin_id>/deactivate/`** and **`/reactivate/`** → 200. There is no way to delete an admin or to give a new temporary password.
- Students (ADMIN with the permission, or MAIN_ADMIN; otherwise 403, which is saved in the audit log, so never repeat it):
  - **GET `/api/admin/students/?page=&search=`** (`VIEW_STUDENTS`) → `{count,next,previous,results:[…]}`, 20 per page. Use `page` and `count` only. A page that does not exist → 404.
  - **GET `/api/admin/students/<student_id>/`** (`VIEW_STUDENTS`), **PATCH** the same address (`EDIT_STUDENTS`) `{username?,email?,phone?}`; an inactive student → 409.
  - **PATCH `/api/admin/students/<student_id>/deactivate/`** and **`/reactivate/`** (`DELETE_STUDENTS`).
- Logs (MAIN_ADMIN only; newest first; the first two have 20 per page and answer `{count,next,previous,results}`):
  - **GET `/api/admin/audit-logs/?page=&action=&status=`** → `{id,action,status:SUCCESS|FAILED,actor_username,actor_role,target_type:ADMIN|STUDENT|COURSE|LECTURE,target_id,target_username,changes:{field:{before,after}},reason,created_at}`. `FAILED` = refused; then `target_username` is null and `changes` is empty. Unknown filter value → 400.
  - **GET `/api/admin/student-upload-audit-logs/?page=&student_id=&service=COURSE|CHATBOT|STT|QUIZ&status=`** → `{id,student_id,service,files:[{name,size,content_type}],status,status_code,reason,created_at}`. No names of students; `files` can be empty.
  - **GET `/api/notifications/failed-otps/`** (Notification service) → a plain array of the last 50: `{id,email,purpose:REGISTRATION|PASSWORD_RESET,retry_count,failure_reason,failed_at}`. No pages, no filters.

- Courses and lectures of a student (Course service; ADMIN with the permission, or MAIN_ADMIN; a 403 is saved in the audit log). GET = `VIEW_COURSES`, POST = `CREATE_COURSES`, PATCH = `EDIT_COURSES`, DELETE = `DELETE_COURSES`. All under `/api/courses/admin/`:
  - **GET `students/<student_id>/`** → `{count,courses:[{course_id,student_id,course_name,course_teacher,lecture_count,created_at,updated_at}]}`; **POST** `{course_name,course_teacher}` → 201.
  - **GET / PATCH / DELETE `<course_id>/`**.
  - **GET `<course_id>/lectures/`** → `{count,lectures:[{lecture_id,course_id,lecture_name,summary_status,has_file,file_url,created_at,…}]}`; **POST** multipart `lecture_name` + `file` (pdf, docx, pptx; 50 MB) → 201 `{message,lecture}`. A name that is used already is NOT refused here.
  - **GET / PATCH `{lecture_name}` / DELETE `<course_id>/lectures/<lecture_id>/`**. Only this GET brings `summary_status` up to date; the list does not. PATCH: 400 `"Lecture name already exists"`.
  - **GET `<course_id>/lectures/<lecture_id>/file/`**, `?download=1` to download. The type is in `Content-Type`; no answer names the file.
  - Deletes wait for RAG: 503 = nothing was deleted. 404 is `{"detail":"No Course matches the given query."}` (or `Lecture`).
  - Audit log actions: `LIST_STUDENT_COURSES, VIEW_COURSE_DETAILS, CREATE_COURSE, EDIT_COURSE, DELETE_COURSE, LIST_COURSE_LECTURES, VIEW_LECTURE_DETAILS, CREATE_LECTURE, EDIT_LECTURE, DELETE_LECTURE, VIEW_LECTURE_FILE`. `target_username` is null: the name is in `changes.course_name` / `changes.lecture_name`, and only when it changed. Creates and deletes also have `student_id`, `course_id` and `lecture_id` there.

Misc (public, mostly internal/debug): `GET /api/check-student/<student_id>/`, `GET /api/check-user/<user_id>/` → `{exists,user_id,student_id,username,is_active}` / 404; `GET /api/decode-token/` (debug, unverified decode). Internal only: `/api/internal/token/validate/`, `/api/internal/admin/authorize/`.

---

## 4. Course & Lecture (`/api/courses`, `/api/lectures`, `/api/media`)

Models: Course `{course_id, student_id, course_name ≤200, course_teacher?, created_at, updated_at}`; Lecture `{lecture_id, student_id, course_id, lecture_name ≤200, file_name, summary_status: PENDING|PROCESSING|READY|FAILED, created_at, updated_at}`.

| Method & path | Input | Output |
|---|---|---|
| GET `/api/courses/` | — | `{count, courses:[{course_id,course_name,course_teacher,lecture_count,lectures:[3 {lecture_id,lecture_name,has_file,created_at}],created_at}]}` · **no `order_by`**: neither the courses nor the 3 lectures have a guaranteed order (sort on the client) |
| POST `/api/courses/create/` | `{course_name, course_teacher?}` | 201 course object (lectures `[]`, lecture_count 0) |
| GET `/api/courses/<course_id>/` | — | course object — **quirk: lectures `[]` and lecture_count 0 here** (serializer has no request); use the lectures endpoint |
| PUT `/api/courses/<course_id>/edit/` | partial `{course_name?, course_teacher?}` | course object — **same quirk as create: lectures `[]` and lecture_count 0** (serializer has no request); keep the counts you already have |
| DELETE `/api/courses/<course_id>/delete/` | — | `{message,deleted_course,files_deleted,files_count,folder_deleted}`; **503 `{"error":"Could not remove lecture content from search. Try again."}` if RAG is down — nothing deleted** |
| GET `/api/courses/<course_id>/lectures/` | — | `{course:{course_id,course_name,course_teacher,created_at,lecture_count}, lectures:[lecture + course_info, course_name, file_url (absolute, uses gateway ngrok URL), filename, has_file, file_exists, detail_url], count}` ordered by created_at |
| POST `/api/courses/<course_id>/lectures/upload/` | multipart: `lecture_name`, `file` (.pdf/.docx/.pptx) | 201 `{message, lecture:{lecture_id,student_id,course_id,lecture_name,summary_status:"PROCESSING",course_info,created_at,updated_at}, file_saved_as}` · 400 DRF field errors `{"lecture_name":["This field is required."]}` / `["Lecture name cannot exceed 200 characters."]` · 400 "No file submitted" / "Only PDF, Word, and PowerPoint files are allowed" · 401 · 404 course. **50 MB (the gateway's limit; Course has none), and duplicate names are accepted** (rename refuses them). The file is stored as `<uuid>.<ext>`: the original file name is lost |
| PUT `/api/courses/<course_id>/lectures/<lecture_id>/update-name/` | `{lecture_name}` | `{message,old_name,new_name,lecture}` · 400 `lecture_name field is required` / `New name is identical to current name` / `Lecture name "…" already exists in this course` (case-insensitive) · 404 · 500 `Failed to update lecture name: …`. **The name is not trimmed and its length is not checked here** (the model's 200 limit is not validated): trim and limit on the client |
| DELETE `/api/courses/<course_id>/lectures/<lecture_id>/delete/` | — | `{message,deleted_lecture,course,file_deleted,folder_deleted,note}` · 503 like course delete |
| GET `/api/lectures/<lecture_id>/` | — | lecture + `course:{course_id,course_name,course_teacher}`, `file_url` (relative `/api/media/…/`), `has_file`, `file_exists`. **This call is what moves PROCESSING to READY or FAILED**: while PROCESSING it asks the Summarizer at `SUMMARIZATION_SERVICE['base_url']`, a **hard-coded ngrok URL** (no env variable), with a 60 s timeout. A failed check is swallowed (still PROCESSING) — slow, so don't render a page from this call |
| GET `/api/lectures/<lecture_id>/summary/` | — | While PROCESSING it asks the Summarizer first, like the call above. 200 `{lecture_id, summary}` (Markdown; `summary` can be null or blank) · **409 `{"error":"Summary is not ready yet","summary_status":"PROCESSING"}`** when Course's status isn't READY · 503 `{"error":"Failed to fetch summary: …"}` when the Summarizer call fails |
| GET `/api/lectures/names/?ids=a,b` | 1–50 UUIDs | `{lectures:[{lecture_id,lecture_name,course_id,course_name}]}` (unknown/others' ids left out) |
| GET `/api/media/<student_id>/<course_id>/<file_name>/` | — | the file, `inline` (needs token → blob) |
| GET `/api/lectures/<lecture_id>/file/` | — | the file (used by Quiz; **no ownership check**) |

Notes for the UI:
- Lecture processing status = `summary_status`; poll `GET /api/lectures/<id>/` (e.g. every 5–10 s) until READY/FAILED. The courses list never updates it on its own.
- **FAILED comes from two places.** Course sets it when text extraction failed (including a missing `HF_TOKEN`, which the vision step checks on every document) or the text could not be sent to the Summarizer. **The Summarizer reports it when its job failed** (no answer from the model, or an error while working); Course saves that at the next `GET /api/lectures/<id>/` or `/summary/`.
- A lecture can still stay PROCESSING: when the Summarizer or its worker is not running, or the status check does not get through. Treat a long PROCESSING as "may never finish" (the web app shows it as late, with "Check again" and "Upload again", after 10 min, and stops checking automatically at 30 min).
- There is **no separate "indexed for chat" flag**; RAG ingestion runs before summarization, so READY ≈ the chatbot can use the lecture. FAILED can mean extraction failed (then nothing indexed) or only summarization failed.
- Gateway timeout: the gateway forwards with `requests` `timeout=60`, a **connect/read timeout** (time waiting for the service's answer), not a limit on the whole upload. A read timeout is not caught as a connection error: it comes back as **500 `{"error":"Gateway error: …"}`**, not 504. Upload answers return before processing starts, so they are not affected; the lecture detail call can hit it when the Summarizer status check hangs.
- Dead route: `/api/generate/existing/` is mapped to Course but its view needs a lecture_id → error. Use Quiz's `/api/quiz/generate/existing/`.

---

## 5. AI ChatBot (`/api/chat/sessions/...`) — Zaher's service

Re-checked against the code on 24 Dec 2026 (`web-app` at `64aeb2c`); the error responses were captured from the running code on 25 Dec 2026.

Two answer paths, chosen per session:
- **Groq path** (default, `openai/gpt-oss-20b`, max 500 tokens): every message → RAG over **all the student's lectures**; evidence check (dense score ≥ 0.47); follow-up retry with the previous question (below 0.55); if evidence is insufficient the model answers conversational messages naturally and says the lectures don't cover knowledge questions. **No sources/citations returned.** Most failures are normal 201 answers, saved in the history, with no flag:
  - LLM failure, including Groq rate limits: `Sorry, I couldn't generate a response right now. Please try again.` (always English).
  - RAG down: `Searching your lectures is unavailable right now. Please try again in a moment.` or `البحث في محاضراتك غير متاح حاليًا. يرجى المحاولة مرة أخرى بعد قليل.`
  - The answer can be **cut at the 500-token limit, or empty** (`content: ""`), also without a flag.
  - **Not every failure is a 201.** Without a `GROQ_API_KEY` the ChatBot crashes (`LLMService()` is created outside the `try` in `generate_answer`): a **500 HTML page at once** (see section 2), with no `error` or `code`. The question is already saved and no answer will come. Read the session once and offer to ask again; waiting is pointless.
  - **The user message is saved before the answer is generated**, so a request that fails or times out leaves it in the history, and sending it again duplicates it.
  - **No total time limit**: up to two RAG calls (15 s each), then Groq (60 s timeout, 2 SDK retries that wait for Groq's Retry-After). The gateway gives up at 60 s with 500 `{"error":"Gateway error: …"}`, but ChatBot carries on and **saves the answer later**: re-read the session before offering to resend.
- **Claude path** (`claude-haiku-5-5`): a session becomes Claude **permanently** after its first attachment upload. Claude reads the attachments, can call course search (tool, up to 2 searches; prefetch when the message mentions lecture/course/slides/محاضرة/مادة…), answers with `[n]` refs and returns `sources`, `warnings`, `quota`.

Models: Session `{session_id, student_id, title (≤255, default "New Chat"), created_at, updated_at}` (provider is not exposed; **`updated_at` does not move when messages are sent**, so there is no last-activity time). Message `{message_id, session, role: user|assistant, content, created_at, sources?}` — `sources` only on Claude answers.

| Method & path | Input | Output |
|---|---|---|
| POST `/api/chat/sessions/create/` | `{title?}` | 201 session |
| GET `/api/chat/sessions/` | — | `[session…]` newest **created** first (plain array) |
| GET `/api/chat/sessions/<session_id>/` | — | `{session, messages:[…]}` oldest first; 404 `{"detail"}` |
| DELETE `/api/chat/sessions/<session_id>/delete/` | — | 204 (messages + attachments + files removed) · 404 when already gone. Can take about 5 s per attachment (Claude file deletes) |
| POST `/api/chat/sessions/<session_id>/messages/send/` | `{content}` (non-blank) | 201 `{user_message, assistant_message}` (+ Claude: `sources, warnings, quota`) · 400 `{"content":[…]}` when blank · 404. `content` is trimmed and has **no length limit**. No idempotency key: the same text sent twice is answered twice |
| POST `/api/chat/sessions/<session_id>/attachments/upload/` | multipart, exactly one field `file` | 202 attachment |
| GET `/api/chat/sessions/<session_id>/attachments/<attachment_id>/` | — | attachment · 404 also when it expired (see below) |
| GET `/api/chat/test/` | — | `{message, user}` (connectivity check) |

**Claude message extras:**
- `sources`: attachments first `{type:"attachment", attachment_id, original_name}`, then course passages `{type:"course", ref (the [n] in the text), lecture_name, course_name, chunk_id, lecture_id, course_id, chunk_index}` (names may be null). Render `[n]` in the text as chips linked to the matching `ref` (numbering restarts in every answer). Saved on the message, so history shows them too. **The list is everything Claude was given, not what it cited**: all ready attachments and every passage found. Attachments have no `ref`: the text cites them by name, e.g. `(lec3.pdf, page 7)` or `(ملخص المتطلبات.pdf، صفحة 1)`, as plain text in the language of the answer and often several times in one answer. The form is only asked for in the prompt, so it can vary.
- `warnings`: `course_search_unavailable`, `answer_truncated`, `refused` (text: `Sorry, I can't help with that request.`), `lecture_names_unavailable`. **Only in the send response**: not saved, so the history does not have them.
  - `course_search_unavailable`: **at least one** lecture search of this answer failed. Another one may have found passages (then `sources` has `course` entries), and earlier answers of the conversation are given to Claude too. Don't say "not based on your lectures" unless it is the first answer and has no course source.
  - `lecture_names_unavailable`: at least one course source has no `lecture_name`. The answer and its `[n]` are still valid.
  - `answer_truncated`: the answer hit the output limit and stops in the middle.
- `quota`: `{limit, used, remaining, resets_at}` (1,000,000 price-weighted units/day, resets midnight Asia/Damascus; `limit/remaining` null if off; **the whole object is null if it could not be read**). `used` can exceed `limit`. Only in a Claude send response and in the 429 below: there is no endpoint to read it.

**Claude message errors** (nothing saved → the client can resend the same text):
- 409 `{"code":"attachments_not_ready","attachment_ids":[…]}` — wait for processing.
- 429 `{"code":"rate_limited","retry_after_seconds"}` — 8 messages per clock minute per student.
- 429 `{"code":"daily_quota_exceeded","retry_after_seconds","quota"}` — tell apart from rate_limited by `code`.
- 503 `{"code":"llm_busy","retry_after_seconds"}`; 502 `{"code":"llm_unavailable"}`.
- A Claude message can take up to ~50 s (5 s slot wait + 45 s deadline) — show a typing state; under the gateway's 60 s.

**Attachments:**
- Types by real file bytes: PDF, PNG, JPEG only. Max 15 MB. Max 3 active per session; max 30 pages per session (images = 1). Upload rate 10/hour per student (rejected files count).
- Upload errors: 400 (not exactly one `file` / empty), 404 session, 413 too big, 415 type, 409 limit reached, 429 `rate_limited`, 500 storage. **Only the 429 has a `code`**; the others are `{"error"}`, so tell them apart by status. The gateway forwards the whole file before ChatBot can refuse it: check size and type in the browser.
- Attachment object: `{attachment_id, session_id, original_name, detected_type (application/pdf | image/png | image/jpeg), size_bytes, status: pending|processing|ready|failed, processing_step, attempts, created_at, updated_at}`. Poll the GET until `ready` or `failed`.
- `processing_step` while working: `validating`, `uploading`, `retry_wait`; when failed: `page_limit`, `encrypted`, `corrupted`, `check_timeout`, `file_missing`, `provider_rejected`, `max_attempts`.
- `retry_wait` comes with status `pending`: it is retried only when the `reconcile_chat_attachments` command runs, and not before 5 min.
- The page limit, password and damage checks run in the worker, so they show up as `failed` after a successful upload (202).
- A file still `pending` or `processing` blocks **every** message of its conversation (409 above). Failed files do not block and do not count toward the 3.
- **There is no endpoint to remove one attachment.** Ready files are removed after 30 days without activity (`expire_chat_attachments`): the GET then answers 404, while the conversation stays on Claude.
- Processing needs the RabbitMQ worker `process_chat_attachments` running (`start-dev.ps1` does not start it).

Gaps for the frontend (not in the API today): no rename-session endpoint (title stays as created); no "list attachments of a session" endpoint (keep ids client-side, or infer from `sources`); no per-course chat scope (RAG supports `course_id`/`lecture_id` filters but ChatBot doesn't take them); provider (Groq/Claude) not exposed; Groq answers have no citations; list sorted by created_at not last activity.

---

## 6. Summarization (`/api/summarize/...`)

Frontend normally uses Course's `/api/lectures/<id>/summary/` (ownership-checked). Direct routes (JWT required, **no ownership check**):
- GET `/api/summarize/summary/status/<lecture_id>/` → `{lecture_id, ready}`
- GET `/api/summarize/summary/<lecture_id>/` → `{lecture_id, summary}` · 404 `{"error":"Summary not ready"}`
- GET `/api/summarize/summary/<lecture_id>/pdf/` → PDF download (`attachment; filename="summary_<id>.pdf"`) · 404 `{"error":"Summary not ready"}` / `{"error":"Summary is empty"}`
- GET `/api/summarize/summary/<lecture_id>/word/` → DOCX download (`summary_<id>.docx`) · same 404s
- POST `/api/summarize/lecture-text/` — internal (called by Course).
Summary text is **Markdown** (headings, lists, tables) in the lecture's language (Arabic/English/bilingual) → render with a Markdown renderer supporting RTL and tables.

---

## 7. Speech-to-Text (`/stt/...` — no `/api` prefix)

- **POST `/stt/upload/`** multipart field `audio` (no type/size validation in code. The gateway's `DATA_UPLOAD_MAX_MEMORY_SIZE` = 100 MB does **not** apply to file uploads (Django excludes them), but since PR #46 its upload check refuses a recording over 100 MB (section 2); the 60 s timeout is a read timeout, see §4) → 202 `{message, job_id, user_id, student_id}`.
- **GET `/stt/stt-status/<job_id>/`** → full job doc: `{job_id, student_id, user_id, original_file_name, local_file_path, status: queued|processing|completed|failed, raw_transcript, cleaned_transcript, error_message, summary, summary_status, summary_error_message, summary_updated_at, created_at, updated_at}`; 404.
- **GET `/stt/summary/<job_id>/`** → `{job_id, summary_status: not_started|queued|processing|completed|failed, summary? (when completed), message?}`.
Flow: upload → poll status until `completed` (show `cleaned_transcript`) → summary is queued automatically → poll summary. Notifications type `transcribe`. **GET `/stt/jobs/`** lists the student's recordings, newest first: `{jobs: [{job_id, original_file_name, status, summary_status, created_at}]}` (UTC without a zone). **DELETE `/stt/jobs/<job_id>/`** → 200; 404; 409 while it is still being worked on; 503/500. Not linked to courses/lectures.

---

## 8. Quiz Generator (`/api/quiz/...`)

All responses: `{"success", "message", "data"}`. Questions: MCQ (4 options) or TRUE_FALSE; `question_mode`: `mcq|true_false|mixed` (default mixed); `num_questions` positive int (default 5, **no upper limit**); difficulty 1–5 set automatically from the student's last attempt (adaptive). A missing quiz or attempt, **or one of another student**, answers 404 with DRF's `{"detail"}` instead.

`error_code` says why something failed: `generation_failed` · `no_text_found` · `timed_out` · `unsupported_file` · `extraction_failed` · `course_unavailable` · `queue_unavailable`. It is a field of a FAILED quiz (null otherwise), and in a refused creation it is in `data.error_code`. Some 400s have none (for example an exam lecture without a file).

Generation (all async → 202 `data:{quiz_id, status:"PENDING", difficulty}`):
- POST `/api/quiz/generate/existing/` `{lecture_id, course_id, num_questions?, title?, question_mode?}` — from an uploaded lecture.
- POST `/api/quiz/generate/scope/` `{lecture_id, course_id, scope (topic text), num_questions?, title?, question_mode?}`.
- POST `/api/quiz/generate/file/` multipart `file` (.pdf/.docx/.pptx, up to 20 MB; PowerPoint since PR #49), `lecture_id?`, `course_id?`, `num_questions?`, `title?`, `question_mode?`. The gateway checks the file first (section 2).
- POST `/api/quiz/generate/exam/` `{course_id, selection_mode: "selected"|"entire_course", lecture_ids? (selected only, unique), num_questions ≥ number of lectures, question_mode?, title?}`; all chosen lectures must have files; 502 if Course can't be reached.

What generation really does (read in the code; items marked ✓ were also run against the real views on an in-memory database, 2026-12-25):
- **Lectures can be PDF, DOCX or PPTX** (PowerPoint since PR #47, for a whole lecture, one topic and an exam). Any other type, an old `.doc` too, is refused with `unsupported_file`; one such lecture fails a whole `entire_course` exam. Scanned PDFs, and slides that are only pictures, have no text here (no OCR) → `no_text_found`.
- **Timeouts.** The file is fetched and read *before* the 202 (up to 5 + 60 s for each lecture, one after the other in an exam). After 60 s the gateway answers 500 `Gateway error: …`, but Quiz goes on and may still create the quiz (and pay for it). Use a client timeout of about 75 s, then look in `mine/` for a newer quiz.
- **A refused creation can leave a FAILED quiz** in the student's list (the queue is down, or an exam could not be prepared); the refusal does not give its id.
- **Count.** Lecture, topic and file quizzes may have fewer questions than asked (similar ones are dropped, PR #50; older quizzes may also have more); `num_questions` keeps the requested number, so show `questions.length`. An exam needs the exact number for every lecture, or all of it is FAILED.
- **Options.** A `|` inside an option usually makes the question disappear (it no longer splits into 4). Blank ✓ and repeated options can get through: hide blank ones, and don't use the text as a key. Answers are stored in 255 characters.
- **Topic (`scope`)** is not searched for by code: the model gets the whole lecture and is told to return `[]` when the topic isn't in it, and the quiz is then FAILED. How a different wording or an Arabic topic does depends on the model (not tested live).
- **Title.** Send your own (at most 255 characters): the default is the English "Generated Quiz".
- `error` and `message` are English texts for developers: use `error_code`, never show them.

Poll & read:
- GET `/api/quiz/mine/?page=1&page_size=20` → `data:{count, page, page_size, quizzes:[{quiz_id, title, source, lecture_id, course_id, status, error, error_code, num_questions, difficulty, created_at, updated_at, attempts_count, in_progress_attempt: {attempt_id, answered_questions, total_questions, updated_at} | null, last_result: {attempt_id, score, total, percentage, submitted_at} | null}]}`. All of the student's quizzes in every status, newest first.
  - `page_size` 1 to 50 (default 20), otherwise 400. A page past the end is an empty list. `attempts_count` counts submitted attempts only.
  - `num_questions` is the number that was asked for. The real one is only known from `total_questions` or `total`.
  - An exam's lectures and the topic of a topic quiz are not in it (only the title).
- GET `/api/quiz/<quiz_id>/status/` → `data:{quiz_id, status: PENDING|PROCESSING|READY|FAILED, error, error_code}`.
  - **PENDING** can be a long wait: one worker takes one quiz at a time, and with the worker off the job stays in the queue until it is back. Nothing ends it.
  - **PROCESSING** ends: the worker reports every 15 s, and a quiz without a sign for 120 s is marked FAILED `timed_out` (checked every 30 s, and whenever quizzes are read). A quiz takes up to 3 model rounds of up to 180 s, an exam up to 3 for **each** lecture (10 lectures: up to about 90 min). So `PROCESSING` always means that it is being worked on: never delete it to make it again, that pays twice.
- GET `/api/quiz/<quiz_id>/` → `data:{quiz_id, lecture_id, course_id, student_id, title, source: FILE|EXISTING|SCOPE|EXAM, status, error, error_code, num_questions, difficulty, created_at, updated_at, questions:[{question_id, question_type, question_text, options:[…], order}]}` (no answers).
- DELETE `/api/quiz/<quiz_id>/` → 204. Its attempts go too, so its scores leave the progress data. With MongoDB down it can take about 30 s. (Deleting a *lecture* keeps its quizzes.)
- GET `/api/quiz/lecture/<lecture_id>/` → `data:[quiz…]` (the student's quizzes of the lecture, with their questions, in no fixed order and without attempt state; the web app uses `mine/` instead).

Taking a quiz:
- POST `/api/quiz/<quiz_id>/attempts/start/` → 201 new / 200 resumed; `data:{attempt_id, quiz_id, status, answered_questions, total_questions, progress_percentage, started_at, updated_at, answers:[{question_id, selected_answer}]}`; 400 if quiz not READY. ✓ A quiz that was started appears in `in-progress` with 0 answers. ✓ After a submit, start makes a new attempt with the same questions.
- PUT `/api/quiz/attempts/<attempt_id>/answer/` `{question_id, selected_answer}` → same progress data (autosave per question). MCQ: send the full option text. TRUE_FALSE: `options` is `[]` → the UI draws its own buttons and sends `"True"` / `"False"`. A blank answer is refused (400), so an answer can be changed but not cleared.
- GET `/api/quiz/attempts/in-progress/` → `data:[{attempt_id, quiz_id, title, lecture_id, course_id, status, answered_questions, total_questions, progress_percentage, started_at, updated_at}]` (for "continue quiz").
- POST `/api/quiz/<quiz_id>/submit/` `{attempt_id?, answers?: [{question_id, selected_answer}]}` → 201 with the result below. **Always send `attempt_id`**: repeating it returns the saved result with 200 and changes nothing. 404 if the attempt is not the student's; 400 with no answers at all.
- GET `/api/quiz/attempts/<attempt_id>/result/` → the same result, at any time, on any device. 409 when it is not submitted yet, 404 when it is not the student's.
- The result: `data:{attempt_id, quiz_id, title, score, total, percentage, submitted_at, results:[{question_id, question_type, question_text, options:[…], selected_answer | null, correct_answer, is_correct, explanation, order}]}`. All questions are in it, in order. `selected_answer` is null when nothing was saved: show "not answered", not "wrong". `options` are as stored here (the quiz itself trims them), so compare trimmed.
  - Grading is a case-insensitive text match. Unanswered questions count as not right.

What is safe to repeat (after a lost answer, or a double click):

| Call | Repeat? |
|---|---|
| `generate/*` | **No**: another quiz, another cost. After a lost answer, look in `mine/` first |
| `attempts/start/` | Yes ✓: the same attempt (201, then 200) |
| `attempts/<id>/answer/` | Yes, but the last one to *arrive* wins (no version): send one at a time, the latest value only |
| `submit/` with `attempt_id` | Yes: the saved result, 200 |
| `submit/` without `attempt_id` | **No**: it takes whatever attempt is open |
| `DELETE` | Yes: 404 means it is gone |

Analytics:
- GET `/api/quiz/progress/` → `data:{overview:{total_attempts, unique_quizzes_completed, average_score, best_score, latest_score, total_questions, correct_answers, accuracy}, score_trend:[{attempt_id, quiz_id, title, submitted_at, percentage}], lecture_performance:[{lecture_id, attempts, average_score}], difficulty_progression:[{attempt_id, quiz_id, submitted_at, difficulty, percentage}]}`.
- GET `/api/quiz/review-topics/` → `data:{overview:{total_analyzed_attempts, unclassified_questions, …}, topic_performance:[{topic, scope_type: course|lecture|quiz, scope_id, total_questions, correct_answers, incorrect_answers, unanswered_questions, ungraded_answers, evaluated_questions, accuracy, error_rate, priority: HIGH|MEDIUM|LOW|INSUFFICIENT_DATA, lectures:[{lecture_id, total_questions, incorrect_answers}]}], review_topics:[same, only topics with errors]}`.
- Read from the code (`progress_service.py`, `error_analysis_service.py`):
  - Only submitted attempts count, and every repeat of a quiz counts again, in the totals and in the topics. "I don't know" and questions without an answer count as wrong. No pagination: `score_trend` holds every attempt, oldest first. With no attempts: zeros and empty lists.
  - `accuracy` is right answers ÷ all questions; `average_score` is the mean of the attempts' percentages. `lecture_performance` has no names and leaves out exams and quizzes from a file. Quizzes of deleted lectures and courses stay in all of it; deleting the quiz removes them.
  - Topics are free texts written by the model: one topic in two wordings is two topics. `priority`: `INSUFFICIENT_DATA` under 3 answers, `HIGH` from 60% wrong, `MEDIUM` from 30%. Sorted weakest first.
  - **The scope is the course whenever the quiz has a `course_id`**, also when it was made from one lecture, so `scope_id` doesn't say which lecture a topic is from: `lectures` does.
  - **`lectures`** (since PR #48) are the lectures the topic's questions are from, exams included, most wrong answers first. Its `incorrect_answers` **includes questions without an answer** (the topic's own `incorrect_answers` does not). It has no names, it keeps deleted lectures, a lecture can have 0 wrong, and it is `[]` for a quiz from a file.
  - What the web app does with it: one lecture that still works is filled in; of several the first is, and the student can change it. When none is left, or an older service doesn't send the field, the lecture is filled in only when all attempts are from one lecture of that course; otherwise the student chooses it.

Gaps: no list of the past attempts of one quiz (only the last result, or `score_trend`); no notification when a quiz is ready; migration `0009_quiz_processing_lease` must be applied before this version runs.

---

## 9. Notifications (`/api/notifications/...`)

- GET `/api/notifications/user-notifications/` → plain array `[{id, message, type, is_read}]` for the token's user_id (oldest first; no timestamp, no pagination).
- POST `/api/notifications/mark-as-read/` `{notification_id}` → 200 always.
- POST `/api/notifications/send-otp/` — internal (Account fallback).
Types seen: `summary` ("The lecture is being summarized" / "…summary is ready" / "…summarization failed"), `transcribe` ("the audio is processing" / "…completed" / "…failed to process"). **Stored in memory → lost when the service restarts**; no push → poll (e.g. every 30–60 s). Quiz, chat and study plan send no notifications.

---

## 10. Personalized Study Plan (`/api/study-plans/...`)

Making a plan is a job: the request is answered at once, a worker makes the plan, and the job says how it ended (`STUDY_PLAN_ASYNC_ENABLED = True`). It needs the lecture text that the Summarizer saved, its RabbitMQ worker (`study_plan_generation`), and Gemini (one call per lecture; the answer is kept and used again while the text and the model stay the same).

| Method & path | Input | Output |
|---|---|---|
| POST `/api/study-plans/generate/` | `{start_date:"YYYY-MM-DD", daily_study_minutes: whole number 5–1440, courses:[{course_id, lecture_ids:[…] (at least 1), exam_date (after start_date), knowledge_level: beginner\|intermediate\|advanced}]}`; at most 10 courses and 20 lectures in all | 202 `{job_id, message}` · 400 `{"error"}` · **409 `{"error":"Lecture text is not ready","lecture_id"}`**: only the first lecture without text, there may be more · 503 `{"error"}`; when the queue is down it also has a `job_id`, and **the job still exists** (the recovery command can send it later) |
| GET `/api/study-plans/jobs/<job_id>/` | — | `{job_id, status, plan_id}`. `status`: `pending_publish`, `queued`, `processing`, `retry_pending` (a stopped worker's job, waiting to be sent again), `completed` (with `plan_id`), `insufficient_time` (with `message` and `deadline_checks`), `failed` (with `error`: `generation_failed`, `insufficient_time`, `max_attempts_exceeded` or `schedule_not_ready`) · 404 |
| GET `/api/study-plans/` | — | `{count, plans:[{plan_id, status, start_date, total_courses, total_required_minutes, created_at, updated_at, progress, courses:[{course_id, course_name, exam_date}]}]}`: **the newest 20 only**, without the schedule |
| GET `/api/study-plans/<plan_id>/` | — | `{plan_id, student_id, status:"ready", start_date, total_courses, total_required_minutes, schedule, generation_parameters:{start_date, daily_study_minutes, courses}, generation_job_id, progress, created_at, updated_at, replan_history?}` · 404 |
| PATCH `/api/study-plans/<plan_id>/tasks/<task_id>/` | `{completion_status: pending\|completed\|missed}` | `{message, plan_id, task_id, completion_status}` · 400 · 404 |
| POST `/api/study-plans/<plan_id>/replan/` | `{replan_date?: "YYYY-MM-DD", daily_study_minutes?: 5–1440}`. Send both: the default date is the server's day in UTC, and the default time is the one saved in the plan | 200 `{message, plan}` · 409 `{status:"insufficient_time", message, deadline_checks}` · **409 `{"error":"Study plan was modified. Please retry."}`** (a task was marked while it was working) · 400 · 404 · 503 |
| DELETE `/api/study-plans/<plan_id>/delete/` | — | 204 without a body · 404 when it is not there (any more) · 503 (PR #54) |
| GET `/api/study-plans/test/` | — | connectivity check |

Shapes:
- `schedule`: `[{date, total_minutes, tasks:[{task_id, type: study\|review, course_id, course_name, lecture_id, topic, duration_minutes, page_numbers, source_task_id?, completion_status, replanned_from_date?, replanned_from_status?}]}]`. Days without tasks are left out.
- `progress`: `{total_tasks, completed_tasks, pending_tasks, missed_tasks, completion_percentage}`. **A topic split over several days counts once** (by `source_task_id`), and is done when all its parts are done.
- `deadline_checks`: one per exam day, in order: `{exam_date, required_minutes, available_minutes, shortage_minutes}`. **They add up**: each has everything due until that day, so the same missing time shows again in the later exams.

Rules the UI depends on:
- **A replan moves every unfinished task**, not only the missed ones, to `replan_date` or later, before its exam. Tasks that are done stay on their day and take up its time.
- **An exam on or before `replan_date` has passed**: its unfinished tasks stay where they are, with their status (PR #54; before it, one passed exam made every replan fail). When nothing is left to move, the answer is 200 with the same schedule.
- `replan_date` before the plan's `start_date` → 400. A `start_date` in the past is accepted by `generate`: check it on the client.
- A job is held by one worker for 30 minutes at a time. If that worker stops, the job stays `processing` until `manage.py run_study_plan_recovery --apply` (PR #54) has run after those 30 minutes: it sends the job again, or ends it as `max_attempts_exceeded` after 3 attempts. **Without that command running, the job stays `processing` for good.** The web app offers "Create again" after 30 minutes.
- Nothing stops two jobs for the same choices: they make two plans.

---

## 11. Suggested frontend screens → endpoints

- Auth: sign-up (signup → verify-otp → resend-otp) → login → store token (24 h, handle 401 → login). Admin first login with `must_change_password` → change-password → login again.
- Dashboard: courses list, in-progress quizzes, notifications, study plan today, quiz progress.
- Course page: lectures list + upload + status polling + rename/delete.
- Lecture page: file preview (blob), summary (Markdown) + PDF/Word export, quizzes of the lecture, generate quiz.
- Chat: sessions list/create/delete, messages, send, attachments upload + polling, citation chips (Claude), quota and error codes.
- Quiz: generate → poll status → start/resume → autosave answers → submit → results; progress & review-topics charts; exam generator.
- Audio (STT): upload → transcript → summary (job ids kept client-side).
- Study plan: generate (course/lecture picker) → job polling → day view → mark tasks → replan → delete.
- Main admin: admins list/create/edit/permissions/deactivate/reactivate.
- Admins: students list/search/detail/edit/deactivate/reactivate; a student's courses and lectures (list, add, edit, delete, upload, open and download the file).

## 12. Known backend issues relevant to the frontend (not fixed)

- Ownership gaps: Summarizer direct routes, Course `/api/lectures/<id>/file/` — any logged-in user with an id can read others' data.
- Stale gateway routes: `/api/register-initiate/` (public but Account has no such route — use `/api/signup/`), `/api/chat/lectures/ingest`, `/api/generate/existing` (Course, broken).
- Course `file_url` in the lectures list is absolute with the ngrok gateway URL; in lecture detail it's relative → build URLs from the `/api/media/…` path only.
- Course asks the Summarizer for readiness and summaries at a hard-coded ngrok URL (`SUMMARIZATION_SERVICE['base_url']`); only the text POST follows `SUMMARIZER_SERVICE_URL`.
- A lecture stays PROCESSING while the Summarizer's worker is not running: nothing ends it.
- Study plans: a job whose worker stopped stays `processing` unless `run_study_plan_recovery --apply` runs beside the worker; the 409 of `generate` names only the first lecture without text; a `start_date` in the past is accepted.
- Hard-coded secrets and ngrok URLs in settings (security card pending).
- Notifications in memory; no timestamps.
- Student username change doesn't refresh the JWT `username` (X-Username stays old until re-login).
- The junior-year report PDF in the repo root describes the old system; not a source for current APIs.
