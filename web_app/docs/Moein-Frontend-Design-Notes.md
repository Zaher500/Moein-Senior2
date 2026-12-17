# Moein — Frontend Design (Stitch) and Notes for Coding

Read 16 Dec 2026. Source: Google Stitch project "Moein Arabic Study Assistant" (https://stitch.google.com/projects/3515427721059845535), generated from two prompts; exported by Zaher as `stitch_moein_arabic_study_assistant.zip` (one `code.html` per screen, Tailwind CDN + Google Fonts, plus `moein_design_system.md`). Design tokens are in the project doc `claude/Moein-Design-System.md`. Backend contracts: `claude/Moein-Frontend-API-Reference.md`.

## Screens in the export (21, all present)

0 style guide · 1 login · 2 sign up · 3 email verification (OTP) · 4 home dashboard · 5 my courses · 6 course page · 7 lecture page · 8 AI assistant · 9 quizzes hub · 10 create quiz dialog · 11 take quiz · 12 quiz results · 13 my progress · 14 study plans list · 15 create study plan (3-step wizard) · 16 study plan view · 17 audio transcription · 18 notifications dropdown · 19 account settings · 20 admin panel (separate admin shell).

Most screens carry small state-switch buttons at the top (e.g. empty state, generating, failed, daily limit) — useful as a checklist of states to implement.

## Look

Arabic RTL, warm paper background #F6F3EC, white surfaces with 1px #E4DED2 borders, ink green #14322B primary, saffron #E0A22B accent used sparingly, Readex Pro headings, IBM Plex Sans Arabic body, Material Symbols Outlined icons (weight 300), radius 10px, almost no shadows. Shared right sidebar + top header (language switch, bell, avatar).

## Where the design shows data the backend doesn't have (adapt in code, no regeneration needed)

1. **Chat usage meter** shows "14 / 30 messages". Backend quota is price-weighted units per day (`quota: {limit, used, remaining, resets_at}`) plus a rate limit of 8 messages/min → show remaining as a percentage + reset time.
2. **Lecture summary** says "derived from 18 pages" → no page count from the backend; drop it.
3. **Study plans list** shows plan names and "active/completed" badges → plans have no title and status is always `ready`; build a label from courses + start date, compute completion % from task statuses, treat the newest plan as the active one (also for "today's tasks" on Home).
4. **Audio transcription** shows timestamps per paragraph and recording durations → backend returns plain `cleaned_transcript` text and no duration; there is no list endpoint, so "recordings in this session" must be kept client-side.
5. **Notifications** show times ("5 minutes ago") and "mark all as read" → no timestamps; mark-all = one `mark-as-read` call per notification.
6. **Account settings** asks for the current password → `/api/edit/` takes only `password` + `password_confirm`; drop the current-password field (or keep it client-side only).
7. **Progress → accuracy per difficulty level** → not returned directly; compute from `difficulty_progression`.
8. **Quizzes hub "quizzes by course/lecture"** → there is no "all my quizzes" endpoint; only `GET /api/quiz/lecture/<lecture_id>/` per lecture (N calls) — biggest backend gap for the frontend; decide between N calls or a new Quiz endpoint (Othman's service).

## Study plan: Yahia's guide vs Stitch (compared 16 Dec 2026)

Yahia's PDF "Moein_Personalized_Study_Plan_Full_Guide" proposes 9 study-plan screens (concepts, not implemented). Stitch screens 14–16 cover the same core: plans list, 3-step wizard with exam date + knowledge level per course, review, generating state, insufficient time, lectures-still-processing error, plan view with daily tasks + overall progress, replan dialog with the 409 conflict message. Take from Yahia when coding:
1. Wizard order: lectures first (course → lecture checkboxes, show lecture status, disable lectures not READY) → settings (start date, daily minutes, level + exam date per course) → review. Stitch puts date/minutes first and shows only a lecture count.
2. Waiting screen: step tracker mapped to job status (received → processing → done), no fake percentage; poll until completed / insufficient_time / failed.
3. Per-course progress section in the plan view (completed tasks ÷ tasks per course_id).
4. A generic "generation failed" state (Stitch has none for study plans).
Follow the code, not either design, for data: `deadline_checks` is a list per exam date with `required_minutes`, `available_minutes`, `missing_minutes` (not per course, not hours); task status has pending / completed / missed (Stitch's "missed" button is right). The guide's `pending_retry` job status is not in development @ aeae91b — treat any unknown status as "still waiting". Plans have no title/active flag in either source of truth → label from courses + dates.

## Small visual fixes to make in code

- Select inputs: the dropdown arrow overlaps the text in RTL (Tailwind forms plugin puts it on the right) → move the arrow/padding to the left.
- Course page leaves a large empty area under the lectures table.
- Replace the Tailwind CDN and Google Fonts links with a proper build when coding.
