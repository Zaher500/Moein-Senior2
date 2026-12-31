# Moein web app (معين)

The student web frontend for Moein. It is a React single-page app that talks only to the API Gateway.
Arabic (RTL) is the default; English (LTR) is fully supported. Light and dark themes are both supported.

Card 1 ("Frontend Foundation") delivers:
- the design system (tokens, theme, UI primitives)
- the API layer and JWT session
- login, sign-up and email verification
- the student app shell
- Settings → Appearance
- the quality gates

Card 2 ("Courses & Lectures") adds My courses, the course page (upload, status, rename, delete with confirmation and undo) and the lecture page (PDF preview and viewer, summary, exports). See [Courses and lectures](#courses-and-lectures-card-2).

Card 3 ("Assistant") adds the AI assistant: conversations, asking, recovering a question whose answer got lost, files, sources and the daily limit. See [Assistant](#assistant-card-3).

Card 4 ("Quizzes") adds quizzes from lectures or a file, taking them, their results and the progress page. See [Quizzes](#quizzes-card-4).

Card 5 ("Study plans") adds the study plans: creating one in three steps, the tasks of each day, rearranging what is left, and deleting. See [Study plans](#study-plans-card-5).

Card 6 adds Home, the recordings (audio to text and a summary), the full Settings page (personal data, password, deleting the account) and the notifications bell. See [Home](#home-card-6), [Recordings](#recordings-card-6), [Settings](#settings-card-6) and [Notifications](#notifications-card-6).

## Requirements

- Node.js **22.22 or newer** (`.nvmrc` pins 26). `engine-strict` is on, so older versions fail on install.
- npm. Versions are pinned exactly (`save-exact`); install with `npm ci`.
- For a real backend: the API Gateway (port 8002) and the Account service (8000) running (see the repository root).
- For end-to-end and Lighthouse runs: Playwright's Chromium (build 1259 for `@playwright/test` 1.66). Lighthouse can use another Chrome through `CHROME_PATH`.

## Setup

```bash
cd web_app
npm ci
npx playwright install chromium   # once, for npm run e2e / lhci
cp .env.example .env.local   # optional: only if the defaults below don't fit
npm run dev                  # http://localhost:5173
```

`npx playwright install chromium` is the normal way to get the test browser. During card 1 it hung on one machine, so Chromium 1259 was installed there by hand from the official Chrome for Testing zip (MD5 checked). That was a one-off workaround, not part of the setup.

The dev server and `vite preview` proxy `/api`, `/stt` and `/health` to the gateway, so the browser always calls its own origin (no CORS setup needed).

## Environment variables

| Variable | Read by | Default | Purpose |
|---|---|---|---|
| `GATEWAY_PROXY_TARGET` | `vite.config.ts` only (never in the bundle) | `http://127.0.0.1:8002` | Where the dev/preview proxy sends API calls. Use `127.0.0.1`, not `localhost`: on Windows, `localhost` tries IPv6 first and adds about 2 s per call. |
| `VITE_API_BASE_URL` | the browser bundle | empty | Base URL for API calls. Empty means same origin (dev and preview go through the proxy). Set it for a deployment where the gateway lives elsewhere. |
| `VITE_GOOGLE_CLIENT_ID` | the browser bundle | empty | Google OAuth client ID (public), the same as `GOOGLE_CLIENT_ID` in the Account service. Empty means no Google button. See [Google login](#google-login). |
| `CHROME_PATH` | `scripts/lighthouse.mjs` | Playwright's Chromium | The Chrome that Lighthouse runs. |
| `LHCI_RUNS` | `scripts/lighthouse.mjs` | 3 | Lighthouse runs per page. |
| `LHCI_PAGES` | `scripts/lighthouse.mjs` | all | Only these pages, for example `assistant,conversation`. |

Only `VITE_*` variables reach the browser. Never put secrets in them.

## Scripts

| Script | What it does |
|---|---|
| `npm run dev` | Dev server with hot reload. `/dev/styleguide` shows every component (dev builds only). |
| `npm run build` / `npm run preview` | Production build into `dist/` / serve it on port 4173. |
| `npm run typecheck` | `tsc` for the app and for Node-side code (configs, e2e). |
| `npm run lint` | ESLint, zero warnings allowed (includes the React Compiler hook rules). |
| `npm test` / `npm run test:watch` | Vitest unit and integration tests (jsdom + MSW). |
| `npm run size` | Size limits, gzip: of single files (size-limit), and of all the code a page needs (`scripts/page-size.mjs`). |
| `npm run check` | typecheck + lint + test + build + size. Must stay green. |
| `npm run e2e` | Playwright end-to-end and axe accessibility tests against the production build. |
| `npm run lhci` | Lighthouse CI on the production preview (`/login`, `/`, `/courses`, a course page, a lecture page, `/assistant`, a conversation, `/quizzes`, a quiz, a result, `/progress`, `/study-plans`, a plan, two steps of a new plan, `/transcription`, a recording, `/settings`), with the score assertions. |
| `npm run check:all` | `check` + `e2e` + `lhci`. |

## Folder structure

```
web_app/
├─ index.html             inline script applies saved theme/language before first paint (no flash)
├─ public/                copied as-is (favicon, font licenses)
├─ src/
│  ├─ main.tsx            starts preference sync, loads the session, renders <App>
│  ├─ app/                app-wide wiring
│  │  ├─ router.tsx       all routes; pages are lazy chunks
│  │  ├─ RootLayout.tsx   document title, focus on navigation, loading bar
│  │  ├─ AppProviders.tsx QueryClient, toasts, "session ended" notifier
│  │  ├─ shell/           student layout: sidebar/drawer, header, account menu, place of the bell, "coming soon"
│  │  ├─ boot/            full-page loader, "service unavailable"
│  │  ├─ errors/          error page, route error element, top-level boundary
│  │  └─ NotFoundPage.tsx
│  ├─ features/           one folder per product area
│  │  ├─ auth/            login, sign-up, OTP, forgot password, guards, session/ (JWT store)
│  │  ├─ courses/         My courses, course page, lecture page (summary, PDF viewer)
│  │  ├─ assistant/       conversation list, thread, composer, sendStore (sending and recovery)
│  │  ├─ notifications/   the bell, its panel, what was read here (readHere)
│  │  ├─ plans/           study plans: the list, one plan, creating one, rearranging it
│  │  ├─ progress/        what the finished quizzes say: numbers, what to review, scores
│  │  ├─ quizzes/         all quizzes, creating, taking a quiz, its result (attemptStore: saving answers)
│  │  ├─ recordings/      audio recordings: uploading, the list, one recording's text and summary
│  │  ├─ settings/  home/
│  │  ├─ admin/           the admin panel: students with their courses and lectures, admins, logs, the admin's own account, the first password
│  │  └─ dev/             styleguide + its strings (dev builds only)
│  ├─ shared/
│  │  ├─ api/             request(), ApiError, error messages, QueryClient, query keys
│  │  ├─ ui/              design-system components (Button, TextField, Banner, Toast, Icon…)
│  │  ├─ undo/            delete queue + undo toast (lectures, conversations)
│  │  └─ lib/             small helpers (digits, safeRedirect, focus trap…)
│  ├─ i18n/               i18next setup, locales/ar.json + en.json
│  ├─ theme/              tokens.css, preferences store
│  ├─ styles/index.css    Tailwind v4 theme mapping and base styles
│  └─ test/               Vitest setup, MSW handlers, fixtures, renderApp()
├─ e2e/                   Playwright specs + browser-side API mock
├─ scripts/               lighthouse.mjs (Lighthouse CI runner), page-size.mjs (code per page)
├─ design-reference/      Stitch screens (the visual source of truth)
└─ docs/                  API reference and design notes
```

## Conventions

### Design tokens
- Colours exist only as tokens (`src/theme/tokens.css`, `--moein-*`). They're mapped to Tailwind utilities in `styles/index.css`: `bg-surface`, `text-on-surface`, `border-outline`…
- The default Tailwind palette is removed, so a raw colour like `text-gray-500` doesn't compile to anything.
- Every text/background pair in use must reach 4.5:1 and every UI boundary 3:1 in both themes. `src/theme/contrast.test.ts` checks this.
- Some colours fail 4.5:1 as text: `outline`, `accent`, `warning`, `success`. Never use them for text; a test scans the source for this.
- Use logical properties only (`ms-`, `pe-`, `start-`, `border-e`, `text-start`), so layouts mirror in RTL.
- Directional icons (arrows, logout) mirror automatically in RTL.
- One focus ring for everything: the global `:focus-visible` style. Don't remove outlines.

### i18n
- All UI text comes from `src/i18n/locales/{ar,en}.json`. Keys are grouped by area (`auth.login.title`, `nav.home`, `errors.*`).
- Keys are type-checked: `t('typo.key')` fails `tsc`. Both files must have the same keys and placeholders (`parity.test.ts`).
- Language and theme live in the preferences store (`theme/preferences.ts`, `localStorage["moein.prefs"]`); i18next follows it.
- Change them only with `setPreferences()`.
- Dates in the UI are written out with `formatLongDate` (`i18n/formatDate.ts`): "2 December 2026", «2 ديسمبر 2026».
- Arabic uses Western digits (`intlLocale('ar')` → `ar-u-nu-latn`). User-typed Arabic/Persian digits are converted with `toLatinDigits` / `onlyDigits`.

### Logo
- In the app: `Logo` (sidebar and drawer), built on `LogoMark` (one colour, follows the text colour). Browser tab: `public/favicon.svg`, white on the green tile.
- `LogoMark` is plain shapes on purpose. With SVG masks, Chrome gave every part of every mark its own layer: in a long conversation the tile was there some frames before the drawing.
- The full-colour emblem (`src/assets/moein-emblem.webp`) is only for the sign-in pages (`AuthLayout`). It is decorative there: the name is real text under it.

### Google login
- Google's own button (`features/auth/google/GoogleButton.tsx`), under the form on the login and sign-up pages. One call, `POST /api/google-login/`, creates the account or logs in to it.
- Our code for it is a chunk of its own (`google/googleChunk.ts`), loaded through `LazyGoogle`, which keeps the button's space. Nothing of it belongs in the entry chunk.
- Google's script (`googleScript.ts`) loads only where the button is shown, and only when `VITE_GOOGLE_CLIENT_ID` is set. If it fails or takes over 10 s, a short message with "Try again" shows; the form works without it.
- In the Google console, the client's "Authorized JavaScript origins" need the address in the browser: for development both `http://localhost` and `http://localhost:5173`.
- Password and Google logins end in the same helper, `useLoginMutation`. The Google credential is never logged or stored.
- A session that began with Google remembers the id of that Google account (`googleSub`, the `sub` of the credential) in `moein.google`, with the student's id. It ends with the session.
- **Confirming in Settings.** The new email, the new password and the delete ask such a session for "Confirm with Google" in place of the password (`CurrentPassword.tsx`):
  - The account is compared with the remembered one before any request: `/api/google-login/` would create a new student for another one.
  - It only confirms, for 5 minutes and in that dialog. The student then presses the button of the dialog.
  - If Google cannot load, the action waits. It is never done without the confirmation.
- Tests never use the ID in `.env.local`: unit tests and the e2e build have none, and `e2e/googleLogin.spec.ts` and `e2e/googleConfirm.spec.ts` run on the dev server with a fake one and a fake script.

### API calls and errors
- Every call goes through `request()` (`shared/api/client.ts`):
  - paths need exact trailing slashes (`/api/me/`)
  - JSON or `FormData` bodies
  - the Bearer token is attached automatically
  - 20 s timeout by default (pass `timeoutMs` for longer calls)
- Failures are `ApiError` (`status`, `code`, `fieldErrors`, `formErrors`, `retryAfterSeconds`); `normalizeError()` handles every backend error shape.
- Never show `error.message` to users.
  - Use `describeError(error)` for banners and toasts, and `describeFieldMessage(text, field)` for field errors.
  - Both map known backend messages to translation keys and fall back to a generic message by status, so raw backend English never reaches the UI.
- Only a 401 on a request that carried the token ends the session. Parallel 401s end it once, with one toast. A 401 from the login form is a form error. A 503 never logs out.

### Server state and query keys
- Use TanStack Query for server data.
- Defaults (`shared/api/queryClient.ts`):
  - queries never retry 4xx and retry network errors and 5xx at most twice, with backoff
  - mutations never retry
  - no refetch on window focus
- All query keys come from `queryKeys` in the same file, so invalidation always matches. Keys for user data include the user id.
- The cache is cleared when a session ends.

### Deleting
- **Every delete asks first, with `ConfirmDeleteDialog`** (`shared/ui/ConfirmDeleteDialog.tsx`), on every page, now and in future cards: the item's name, one short sentence about what will be lost, and "Delete" / "Cancel" with Cancel focused. Say only what the backend really deletes (it keeps summaries).
- A delete that offers Undo (courses, lectures, conversations, quizzes) shows its undo toast after the confirmation. All use `shared/undo/`: `createDeleteQueue()` (what is waiting, sending or done) and `useUndoDelete()` (the toast).
- **X during the ten seconds means "go ahead now"** (`onExpire` in `Toast.tsx`): the same toast says "deleting…", then "deleted", or the error with Retry. While it is sent there is no X (`closable: false`). Only a newer toast can push it out (one toast at a time on phones, three otherwise): the delete then goes on, and only a failure is shown.
- **"Deleting…" stays for at least 0.7 s** (`DELETING_AT_LEAST_MS`), also when the server answers at once, and then the same toast changes calmly: the new icon and text fade in over the old ones, and the toast never gets smaller. It is a minimum, not a promise: "deleted" still waits for the server.
- **Rows close smoothly** (`rowMotion.ts`): the queue tells its listeners inside `glideRows()`. The removed row fades out and the ones below glide up. Put `data-glide="<id>"` on a row, and an empty `data-glide` on a block below a list that has to move with it.

### Dialogs and sheets
- Every `Dialog` is a sheet from the bottom on phones. It closes by X, Escape, a tap or click outside, the Back button, and by pulling it down (`useSheetDrag.ts`: it follows the finger, a short pull goes back, and scrolled content scrolls first). All of them call `onClose` and nothing else, so a confirmation closed this way means "no".
- **Back** (`shared/lib/backCloses.ts`): the step back is taken forward again before the router sees it, so the page does not change. On the first page of a visit there is nothing to go back to, so opening a dialog there adds one history entry, which is skipped later.
- **What was chosen or typed is kept** while the student stays on the page (`useKept` in `shared/lib/kept.ts`); Cancel or a finished send forgets it.
- `busy` keeps a dialog open for a short send. A long one (an upload, creating a quiz) goes on when its window is closed, and is never sent twice.
- A chosen file takes the place of the drop zone (`FileDrop.tsx`), with "change" and "remove". A refused file is cleared at once, and the other choices stay.

### Messages
- **No message announces success before the server confirms it.** Show "Deleting…", "Uploading…" or a busy button while a request runs, and "deleted", "saved" or "uploaded" only in the success handler. When the outcome is unknown, say so (see `lectures.upload.unknown`).
- When one action has several states, keep one toast and change it with `toast.update()` (the lecture delete: waiting with Undo → sending → deleted, or failed with Retry).
- **Texts are short, in everyday words, with no internal terms**: what happened and what to do, in one or two short sentences. No service, server or request names, no repeated information. Arabic texts use Arabic words; only file type names (PDF, Word, PowerPoint) and Google stay in Latin letters.

### User text
- Names the student typed (courses, lectures, username, email) that are cut on one line use `NameText` (`shared/ui/NameText.tsx`): it takes its direction from the name, so an English name in the Arabic UI loses its end, not its beginning. When fixed words come before a name ("Back to …"), only the name is cut.

### Scrollbars

One slim style for the page and every box in it, defined once in `styles/index.css`: a rounded thumb in the `outline` token, no arrows, no visible track. A new scrolling box needs nothing.
- Chrome, Edge and Safari with a mouse use the `::-webkit-scrollbar` parts, because only there can the arrows be removed. They ignore those parts while `scrollbar-width` or `scrollbar-color` is set, so both are `auto` there. Firefox and touch screens use the standard properties. High contrast keeps the system’s colours.
- The page always keeps the width of its scrollbar, so a short and a long page are equally wide. With nothing to scroll, that strip looks like what is beside it (`--strip`): the header and the page, or the sidebar in Arabic.

When a dialog or the menu stops the page from scrolling, the width of its scrollbar is kept (`keepScrollbarGap` in `shared/lib/motion.ts`), so nothing moves. The scrollbar comes back once the dimming has faded, because the browser draws it above everything.

### Motion
- One small system, in the design tokens (120 ms state changes, 220 ms surfaces in, 150 ms out). Only opacity and transform.
- Enter: CSS in `styles/index.css` (dialogs, toasts, the drawer, `item-enter` for list items added while the list is on screen, `content-enter` for content replacing a skeleton). Exit: a still copy of the removed element fades out (`shared/lib/exitGhost.ts`; rows of a list: `shared/undo/rowMotion.ts`); the element itself is gone at once. Page changes: `usePageEnter` (deeper pages come from the inline end, going back from the inline start, mirrored in RTL; not on the first load).
- Nothing waits for an animation: no click, no focus move and no content is delayed. With "reduce motion" in the OS every animation is off (the undo toast then shows the seconds left instead of a bar).
- Preview every part on the dev styleguide page (`/dev/styleguide`, "Motion").

### Pages and routes
- Routes are in `app/router.tsx`. Each page is a lazy chunk with a `handle: { titleKey }`. That key gives the document title and, in the shell, the header h1.
- One h1 per page. Inside the shell the h1 is in the header, so page sections start at h2. After a navigation, focus moves to the h1. `app/pageOf.ts` says which paths are one page: moving between conversations plays no page motion and focuses the conversation's title instead.
- A new section: add it to `app/shell/navItems.ts` (sidebar and routes are built from it). Swap the "coming soon" page for the real one when it exists.

## Testing

- **Unit and integration** (`npm test`): Vitest + Testing Library + MSW.
  - Requests without a handler fail the test.
  - `renderApp(path, { token })` renders the real routes and providers.
  - A page's test file imports that page's lazy code (`import './assistantChunk'`), so it loads before the tests' time limits start. Otherwise the first test pays for it, and can run out of time on a busy machine.
  - Tests live next to the code (`*.test.ts(x)`).
- **End-to-end** (`npm run e2e`): Playwright on the production build (`vite preview`, port 4174).
  - Tests tagged `@speed` measure time or frames, so they run after all the others, one at a time (the `speed` project). To run only them: `npx playwright test --project=speed --no-deps`.
  - `devMode.spec.ts` runs against the development server (the `dev` project, port 4175, its own Vite cache). There StrictMode runs every effect twice, which the build does not: every dialog must still open, stay open and close once. To run only it: `npx playwright test --project=dev`.
  - The API is mocked inside the browser (`e2e/support.ts`), and any call without a mock fails the test.
  - The preview proxy points at a closed port, so nothing reaches a real backend.
  - Courses (`courses.spec.ts`, `lecture.spec.ts`, `journey.spec.ts`): one full journey in Arabic and English (create a course, upload, Processing → Ready, open the lecture, read the summary, rename, delete with undo, delete for real); real pdf.js on a real Arabic PDF (thumbnail, viewer, fit modes, keyboard, download); the same page drawn in Arabic and English must give identical canvas pixels; list bullets, padding and quote borders on their own start side; truncated text tall enough for Arabic dots; which lazy chunks load where; rows at 320 px.
  - Also covers: login → shell → Settings with reload persistence, sign-up → OTP → home, 401 handling, the drawer by keyboard at 768 px, the admin route, no horizontal scroll at 375 px, the Arabic-only font preload, the Arabic OTP boxes (left to right on screen, with typing, arrows, Backspace and paste in that order), the shell layout at 1440 px and the direction of the back-to-home arrow.
  - Playwright output goes to `test-results/e2e/` (emptied on every run); the rest of `test-results/` is left alone.
  - Assistant (`assistant.spec.ts`): ask, wait, read, reload, delete and undo in both languages; a mixed Arabic/English answer; what scrolls and what must not; lost questions with a moved clock; the motion between conversations, read frame by frame; 320 and 375 px; reduced motion; its own axe checks.
  - Assistant files and sources (`assistantFiles.spec.ts`): add, paste, drop, remove and send; a connection lost before and after the file has left (a small local server that hangs up); reload, logout and another conversation during an upload; source chips, card, sheet and Copy; the daily limit; axe.
  - Assistant on phones, by keyboard and with a screen reader (`assistantPhone.spec.ts`): the screen keyboard, notches, landscape, 320 px, 200% zoom, 44 px touch areas; the whole way with the keyboard only; what is announced, and that it is said once; what loads when; axe on the states the other specs don't open.
  - Answers after the live check (`assistantAnswers.spec.ts`): a crash of the server against a gateway timeout, with the real responses (`src/test/chatErrors.ts`); the search notice; the phone panel; file labels; numbers beside their word at every width.
  - Questions about lectures (`lectureQuestions.spec.ts`): from a lecture to the box, long and English names, the starters’ names arriving, typing anywhere (with "لا" as Windows sends it), axe.
  - The message box (`boxGrowth.spec.ts`): its lower edge stays in every frame while lines and files come and go, and the sidebar changes in the same frame as the header.
  - A conversation of 200 messages (`assistantLong.spec.ts`): the latest are there at once, the older come without moving the page, and typing is as quick as in a short one, on a slowed CPU. Without a trace, which would be measured too.
  - Creating quizzes (`quizCreating.spec.ts`): from a lecture, a topic and several lectures, at 1530×650, 375 and 320 px; one press, a double click, a lost answer or a closed form never make two; late, failed, ready while elsewhere or after logging in again; the lecture page never waits for its quizzes.
  - The quizzes page (`quizzesPage.spec.ts`): the list by state, more pages, a new quiz from a lecture or a file, a refused file, deleting with Undo, a failed delete, a quiz deleted on another device.
  - The progress page (`progress.spec.ts`): order and layout on three sizes, touching the line, "Quiz me on it", a part that fails, new numbers after a delete.
  - Quizzes (`quizTaking.spec.ts`, `quizResult.spec.ts`): the whole way in both languages, on desktop and phone; what stays in place between questions; no connection, slow saving, a reload with unsent answers; two tabs; a submit whose answer is lost, on both sides; keyboard only; long, English and code questions at 320 px. The mock (`src/test/quizServer.ts`, shared with the unit tests) keeps the answers and counts the score like the real service.
  - Settings (`settings.spec.ts`): axe and width in both languages and themes at 1440, 375 and 320 px; every row and its dialog (closed only when nothing is being saved, focus back on the row's button); long names and emails; a wrong password keeps the session; a new name shows at once; deleting, with the three ends of a lost answer; log out in the sidebar, the drawer and the account menu. The mock (`src/test/accountServer.ts`) is shared with the unit tests.
  - Notifications (`notifications.spec.ts`, `notificationMotion.spec.ts`): axe and width in both languages and themes at 1440, 375 and 320 px; the header stands still while the bell's code arrives; one line, all lines and a failed mark; an old check that arrives late; no checks in a hidden tab; the bell and the account menu close each other. The mock (`src/test/notificationServer.ts`) is shared with the unit tests.
  - Recordings (`recordings.spec.ts`): the whole way with the page open, a hidden tab, a lost answer (a real server that hangs up), .opus, too big, delete with Undo and a refused delete, UTC times, long names and texts at 1440, 375 and 320 px. The mock (`src/test/recordingServer.ts`) is shared with the unit tests.
  - Home (`home.spec.ts`): the order on desktop and phones, marking a task, one service down, a new student.
- **Accessibility** (`e2e/a11y.spec.ts`): axe (WCAG 2.2 A/AA + best practices) on every page in light/dark × Arabic/English, plus the open drawer, the open account menu and the error page. The target is zero violations.
- **Lighthouse** (`npm run lhci`): `/login`, `/`, `/courses`, a course page, a lecture page (READY, real two-page PDF, Markdown summary), `/assistant`, a conversation with a Markdown answer, `/quizzes` with 20 quizzes, a quiz (its start screen), a result with its questions, `/progress`, `/study-plans`, a plan, the first two steps of a new plan, `/transcription` with 20 recordings, a recording and `/settings`, on the production preview, default (mobile) preset, 3 runs each (median).
  - Asserts performance ≥ 90, accessibility = 100 and best practices ≥ 95 (`assertMatrix` in `lighthouserc.json`).
  - **The lecture page asserts performance ≥ 85 and CLS 0** (at most 0.0009, which Lighthouse shows as 0.000). Its largest element is now the summary text itself instead of the title, so LCP measures the real content, which needs its own request, the Markdown code and the Arabic fonts. Bringing it back to 90 is listed under known limitations.
  - **An open conversation asserts performance ≥ 85** (it measures 87, LCP about 4.0 s; 85 before the page code preload). The cause is the same as on the lecture page: before the first answer can be drawn, the page needs the messages, the Markdown code (about 0.6 s of the simulated time) and the bold Arabic font (about 0.4 s). `/assistant` itself stays at 90 (it measures 92). Bringing the conversation to 90 is for card 7.
  - Measured at the end of card 5 (medians of 9 runs; "before" is the state before card 5):

    | Page | Before | Card 5 |
    |---|---:|---:|
    | `/login` | 98 | 98 |
    | `/` | 96 | 96 |
    | `/courses` | 93 | 94 |
    | a course | 93 | 93 |
    | a lecture (gate 85) | 85 | 91 |
    | `/assistant` | 91 | 92 |
    | a conversation (gate 85) | 85 | 87 |
    | `/quizzes` | 90 | 91 |
    | a quiz | 91 | 92 |
    | a result | 89 | 91 |
    | `/progress` | 92 | 92 |
    | `/study-plans` | – | 93 |
    | a plan | – | 92 |
    | a new plan, steps 1 and 2 | – | 93 and 93 |
  - The logged-in pages are measured in Arabic: each run starts Chrome on a fresh profile that already holds a test token, and Lighthouse attaches to it. A local mock gateway in the script answers `/api/me/`, the course and lecture lists, the summary and the PDF.
  - The run fails if a page ends on another URL or any API call doesn't return 200 (and, for the lecture page, if the summary or the PDF was never requested), so a broken session can't produce a good score on the wrong page.
  - `LHCI_RUNS=9 npm run lhci` gives steadier medians for comparisons: LCP is bimodal (about 0.75 s or 3.1 s, depending on whether the first text waits for the web fonts).
  - Reports go to `.lighthouseci/` (git-ignored).
- **Bundle budgets** (`npm run size`, `.size-limit.json`, gzip; limits are the measured size + about 10%, raised in cards 2 to 5 where noted):

  | Budget | Measured (card 6, Settings and the bell) | Limit |
  |---|---:|---:|
  | Entry chunk (`index-*.js`, loads on every page) | 159.7 kB | 160 kB |
  | App JS (every chunk except Markdown and pdf.js; it adds all pages, so it grows with every feature. Raised in cards 4 and 5, and once for all of card 6 and of card 7) | 367.3 kB | 385 kB |
  | Courses chunk (`coursesChunk-*.js`: My courses, course page, lecture page) | 20.0 kB | 25 kB |
  | Assistant chunk (`assistantChunk-*.js`) | 27.4 kB | 29 kB |
  | Quizzes chunk (`quizzesChunk-*.js`; the forms load on their own) | 26.2 kB | 28 kB |
  | Progress chunk (`progressChunk-*.js`) | 7.5 kB | 9 kB |
  | Study plans chunk (`plansChunk-*.js`: the list, one plan, rearranging) | 17.6 kB | 17.7 kB |
  | New plan chunk (`newPlanChunk-*.js`: the three steps, the calendar, waiting) | 17.9 kB | 18.6 kB |
  | Settings chunk (`settingsChunk-*.js`) | 5.3 kB | 5.6 kB |
  | Notifications chunk (`notificationsChunk-*.js`; the bell, after the page) | 3.9 kB | 4.2 kB |
  | Markdown (`Markdown-*.js`, summaries and answers) | 49.6 kB | 55 kB |
  | pdf.js (`pdfDocument-*.js`, lecture page with a PDF only) | 131.9 kB | 150 kB |
  | pdf.js worker (`pdf.worker.min-*.mjs`, same) | 379.2 kB | 400 kB |
  | Recordings chunk (`recordingsChunk-*.js`) | 9.2 kB | 10.2 kB |
  | Home chunk (`homeChunk-*.js`) | 4.2 kB | 4.7 kB |
  | Admin chunk (`adminChunk-*.js`; admins only) | 15.2 kB | 16.7 kB |
  | Main admin chunk (`mainAdminChunk-*.js`; the main admin only: admins, logs) | 10.5 kB | 10.8 kB |
  | CSS | 18.1 kB | 20 kB |

  `scripts/page-size.mjs` adds up what a page needs before it can be shown (the entry file and its preloaded files). The limits are what it was in December 2026, and 3% more:

  | Page | Measured | Limit |
  |---|---:|---:|
  | `/` (since card 6 it shows tasks, quizzes and courses) | 191.1 kB | 196.9 kB |
  | `/courses` | 194.9 kB | 200 kB |
  | `/assistant` | 196.7 kB | 201.8 kB |
  | `/quizzes` | 206.5 kB | 211.9 kB |
  | `/progress` | 184.7 kB | 189.5 kB |
  | `/study-plans` | 194.2 kB | 199.3 kB |
  | `/study-plans/new` | 212.6 kB | 218.2 kB |
  | `/transcription` | 185.4 kB | 191 kB |
  | `/settings` | 177.9 kB | 182.6 kB |

  Raise them only on purpose, and say why in the PR.
- **Review screenshots** (`e2e/screenshots.spec.ts`, not a test): `SCREENSHOTS=1 npx playwright test e2e/screenshots.spec.ts` writes PNGs to `test-results/screenshots/` for every state in Arabic light and English dark, desktop (1440 × 900) and mobile (375 × 812), and 320 px for the mixed course list. Skipped in normal runs.

## Key decisions (card 1)

- **Session.**
  - The JWT lives in `localStorage` (24 h, no refresh endpoint).
  - The payload is decoded only for UI routing and the expiry timer; `GET /api/me/` is the source of truth for user and role.
  - The app logs out at `exp`, re-checks on focus/visibility (timers drift while a laptop sleeps), and syncs logout/login across tabs.
  - Logout is client-side (the backend has no logout endpoint).
- **Sign-up.**
  - `phone` is always sent (an empty string is fine; a missing key is a backend 500).
  - `verify-otp` returns no token, so the app logs in with the in-memory credentials. After a reload it sends you to login with the username prefilled.
  - The password is never stored.
- **Duplicate username/email** come back as DRF field errors (`{"username": ["user with this username already exists."]}`, confirmed live). They're matched by field + "already exists".
- **Language switch.** On the auth pages and in Settings only, not in the shell header.
- **Notifications bell.** See [Notifications](#notifications-card-6).
- **Admins.** See [Admin panel](#admin-panel-card-7).
- **Code splitting.**
  - The main chunk holds React, the router, Query, i18n, the session and the guards.
  - Auth pages, the student shell, Settings, admin and 404 are separate lazy chunks.
  - The styleguide and its strings are dev-only and never in a production build.
- **Fonts.** Self-hosted from `@fontsource` (Readex Pro for headings, IBM Plex Sans Arabic for text), `font-display: swap`, split by `unicode-range` so each language downloads only its own subset. Their OFL-1.1 licenses ship in `public/licenses/fonts/` (a test keeps them identical to the packages').
- **Labels render at weight 400 on purpose.** The `label-*` tokens and `font-medium` ask for 500, but only the 400 and 600 files of IBM Plex Sans Arabic are imported, so the browser uses the 400 face (no synthetic bold: Chrome synthesizes bold only from 600). The 500 files cost about 65 kB (45 kB Arabic + 20 kB Latin) before the first text on Arabic pages and kept the lecture page below 90 in Lighthouse; without them, labels look slightly lighter and nothing else changes. Don't add the 500 imports back without measuring.
- **Font preload: Arabic only.**
  - Without a preload, the fonts are found only after the CSS has loaded, so the first text (the LCP element) paints late.
  - Measured with Lighthouse (mobile preset, 9 runs per variant, home logged in, Arabic):

    | Browser and variant | `/login`: performance / LCP (medians) | `/`: performance / LCP (medians) |
    |---|---|---|
    | Chrome 160 (Playwright 1259), no preload | 93 / 3.21 s | 93 / 3.21 s |
    | Chrome 160, Arabic-only preload (shipped) | 94 / 3.06 s | 94 / 3.06 s |
    | Chrome 1234 build, no preload | 100 / 0.75 s | 93 / 3.21 s |
    | Chrome 1234 build, static preload for everyone | 100 / 0.75 s | 100 / 0.75 s |
    | Chrome 1234 build, Arabic-only preload | 100 / 0.75 s | 100 / 0.75 s |

  - LCP is bimodal: about 0.75 s when the text paints once, about 3.1 s when it waits for the fonts. On Chrome 160 nearly every run is late, so the preload's gain there is smaller (about 150 ms of simulated LCP, +1 point) than the 1234 runs suggested. It is still a gain on both pages, and it costs English users nothing.
  - English pages never download the Arabic subsets, so a static preload would cost them about 66 KB for nothing.
  - So the boot script in `index.html` adds the two preloads (Readex Pro Arabic, IBM Plex Sans Arabic 400) only when the language is Arabic: saved, or the default on a first visit. A small Vite plugin (`vite.config.ts`) fills in the hashed file names at build time and fails the build if a font isn't found.
  - The e2e suite checks a first visit with nothing saved, saved Arabic and saved English. Arabic gets both preloads, each file downloads once with no "preloaded but not used" warning, and English gets none.
  - What's left of the late LCP is mostly bytes on the simulated slow-4G link before the first text: the 145 kB entry chunk plus the fonts. The entry chunk is mostly framework code (estimated gzip shares: React DOM about 55 kB, React Router 35 kB, i18next 17 kB, TanStack Query 12 kB), so further gains would come from fewer or smaller font files, not from more code splitting.
- **Page code preload** (card 5).
  - A page's code is a lazy chunk. The browser found it only after the entry file (159 kB) had loaded and run, and asked for `/api/me/` only after that chunk: two waits, one after the other, on a slow connection.
  - Now the boot script in `index.html` asks for the opened page's chunks at once, if a session is saved. `vite.config.ts` (`PAGE_CODE`) says which chunks belong to which path and fills in the file names; the build fails if a chunk is missing. **A new area with its own chunk needs a line there** (without it the page still works, only later).
  - And `askForMe()` (`auth/useMe.ts`, called in `main.tsx`) asks for `/api/me/` while that code loads. The page then waits for this same request.
  - Measured (9 runs, medians): `/study-plans` 90 → 93, a plan 89 → 92, `/quizzes` 88 → 91, a lecture 85 → 91, a conversation 85 → 87.
  - `flows.spec.ts` checks for every area that exactly the files the page needs are preloaded, each loaded once.
- **Drawer and menus.**
  - Below 1024 px the sidebar is a modal drawer: focus trap, Escape, focus returns to the toggle, page behind `inert`.
  - The account menu is a disclosure (links and buttons), not an ARIA `menu`, because it holds a link and a button rather than application commands.

## Settings (card 6)

- **One row per item:** its name, its value and one button, which opens a dialog (a sheet on phones) with only that item (`EditDialog.tsx`, `ProfileDialog.tsx`, `PasswordDialog.tsx`). Theme and language are changed in their rows. Log out is not here: it is in the sidebar, the drawer and the account menu. The page's texts are in its own chunk (`features/settings/locales`).
- **Texts say what it means for the student and what to do**, never what did or did not reach us (no answers, requests, servers or checks).
- **The rules** for username, email, phone and password are in `auth/accountRules.ts`, and one field in `auth/ProfileFields.tsx`. Sign-up uses the same ones.
- **The name comes from `/api/me/`** (`useCurrentUser()`), never from the token: the token keeps the old name after a change.
- **Checking the current password** (`settings/account.ts`): the backend has no request for it, and does not ask for it on a change or a delete. So the app asks `/api/me/` for the name as it is now, then sends a login. The token that comes back is not used or kept. A 401 there is a wrong password and does not end the session.
  - Asked for a new email, a new password and the delete. This protects an open laptop, not the API.
- **A lost answer** (no response, or a 5xx) is never taken as a failure: personal data are compared with `/api/me/`, and a new password is tried.
- **Deleting the account.**
  - From the moment the request is sent, a 401 to any request means that the account is gone (`expectDeleted()` in the session store). The session then ends as `deleted`: the login page says so, and everything this browser kept for the student is removed (`forgetStudent()` in `auth/logOut.ts`). **A new key in `localStorage` or `sessionStorage` that belongs to a student must be removed there too.**
  - After a lost answer the app asks `/api/me/`: gone, still there, or not known yet ("Try again", which only asks again and never sends a second delete). "Deleting your account…" stays on the screen through all of it. "Not deleted" is said only 20 s after the request was sent, because the server can still be busy with it until then.
  - The courses are deleted by another service, and the account goes even if that fails (`courses_deleted: false`). Files, quizzes, plans and conversations stay on the server. The text says so.

## Forgot password

- **Pages:** `/forgot-password` (the email) and `/reset-password` (the code and the new password on one page), in the auth chunk. Their texts are in `features/auth/locales/reset.*.json`.
- **The server never says whether an account exists**, or whether it sent anything: it answers 202 and ignores a request within 30 s, or after 3 codes in 15 minutes. So the texts say "if this email has a student account", and `auth/passwordReset.ts` counts the same limits, per email, in `sessionStorage`. If the limits in `password_reset_service.py` change, change them there too. The code and the passwords are never stored.
- **A wrong code** empties only the code. **A weak password** (Django's rules, `passwordProblems()` in `auth/accountRules.ts`, also used for admins) keeps the code: it still works.
- **Afterwards** the student logs in by hand: the server returns no token, and login needs the username.

## Notifications (card 6)

- **What the backend gives:** a list without names or times, kept in memory (a restart empties it), with fixed English messages. `kinds.ts` compares type and message word for word and turns them into four kinds. "Has started" messages and unknown ones are neither shown nor counted, so **a message that changes in the Summarizer or STT service must be changed in `kinds.ts` too**.
- **Lines:** all unread ones of a kind are one line with a number, and so are the read ones. The number on the bell counts each notification.
- **When it asks** (`useNotifications.ts`): once the page has settled, every minute while the tab is visible, when the tab is visible again after more than a minute, and when the panel opens. A failed check keeps the list and says nothing; an error shows only if there is no list yet.
- **Marked here** (`readHere.ts`): the screen changes at once and the requests follow, at most three at a time. A failed one is unread again. What was marked here stays read even if a check from before the marking arrives later.
- **Size:** only the picture of the bell is in the entry file. The rest (`notificationsChunk.ts`) loads after the page has settled (`whenSettled` in `shared/lib/usePageEnter.ts`) and takes the picture's place. The bell can be pressed from then on. `notificationsChunk.ts` also re-exports the small parts it shares with the pages: without that the bundler moves them into a file of their own, one more request on every page.

## Courses and lectures (card 2)

- **Pages.** `/courses` (My courses), `/courses/:courseId` (lectures, upload, status), `/courses/:courseId/lectures/:lectureId` (file, summary). All three are one lazy chunk (`features/courses/pages.ts`).
- **Data.**
  - The lecture page renders from the course's lecture list (`GET /api/courses/<id>/lectures/`), never from `GET /api/lectures/<id>/`: that call asks the Summarizer and can wait up to 60 s. It is used only by the status poller.
  - The list's `file_url` is absolute and points at the backend's own gateway URL (an ngrok host). The app keeps only its `/api/media/<student>/<course>/<file>/` path and calls it on its own API base, with the token.
  - Status polling (`lecturePolling.ts`): one request at a time; young lectures are checked every 5 s, then 15 s, then 30 s; from 10 minutes a lecture still processing shows as late ("Delayed", with "The summary is taking longer than usual. Wait a little, or upload the lecture again.") and offers "Check again" and "Upload again" (the same replacement as for a failed lecture: the old one is deleted only after the new file is saved); it is still checked every 30 s, so a summary ready later updates the page and shows the ready toast; the automatic checks stop at 30 minutes; three failed checks in a row stop the checks ("Couldn't check the status"). Nothing runs while the tab is hidden.
  - A summary that answers 409 although the lecture said READY sends it back to Processing once per visit; a second 409 shows "The summary isn't available right now" with Retry, so the page can't loop.
- **Uploads.** PDF, DOCX and PPTX up to 50 MB (checked in the browser; the gateway has the same limits). Duplicate names in a course are refused in the browser (the backend allows them on upload). Progress comes from the XHR upload events; after the last byte the dialog says that the file is being checked and saved, and after 4 s that it can take a minute or more.
- **The bar of an upload** (`shared/lib/uploadProgress.ts`, `shared/ui/UploadStatus.tsx`; lectures and quiz from a file):
  - it follows the real bytes, but moves to them smoothly: a tiny file is sent at once, and the bar still goes from empty to full in about half a second. It is never ahead of the file;
  - while the server checks, something travels along the bar, without a number and without `aria-valuenow`. With reduced motion nothing travels: the bar slowly grows darker and paler;
  - saved: a check mark for 0.5 s, then the window closes and the toast comes. The answer is already in, so nothing waits for it but the window;
  - not saved: the bar fades, then the message comes in the same place. That room is kept, so the window keeps its height; `FileDrop` also keeps the height the file needed;
  - window closed: the toast shows the same bar, and "Show" brings the window back.
- **Refused files** (lectures, chat, quiz from a file). The gateway checks every file and can scan it for viruses (off by default). `uploadRefusal` in `shared/api/errors.ts` turns its `reason` into one of our kinds, and each page has its own texts for them; a reason we don't know gets a general text. A refused file is taken out, so it is not sent twice. When only the check failed (503, 504), nothing was saved: the file stays and "Try again" is offered. Uploads wait 240 s for the answer after the last byte (`shared/api/client.ts`), longer than the gateway can take (a scan and then the service: about 200 s).
- **Delete: confirm, then undo.** After the confirmation the lecture hides at once and one toast follows the real state: "Deleting “X”…" with Undo and a 10 s countdown bar (hovering or focusing the toast pauses it; the time left then continues), then "Deleting “X”…" with a spinner while the DELETE runs, then "“X” deleted" only when the server confirms, or "We couldn't delete “X”" with Retry. Closing the toast during the countdown sends the DELETE at once. Leaving the page keeps the queue; closing or reloading the tab drops it (nothing is sent); ending the session cancels what isn't in flight. A 503 (RAG or Milvus down: nothing was deleted on the server) shows the lecture again with the error.
- **Summary.** Markdown from the Summarizer, rendered by react-markdown + remark-gfm in a lazy chunk. Raw HTML is dropped, `javascript:`/`data:` links become plain text, other links open in a new tab with `noopener`, images show only their alt text, headings start at h4. Paragraphs, headings and cells use `dir="auto"`; lists, quotes and tables take the direction of their first strong letter (see `shared/ui/Markdown.tsx`), so Arabic and English blocks each read their own way. Exports (PDF, Word) are named after the lecture.
- **PDF preview.** pdf.js 6.5 in a lazy chunk with its worker. PDFs up to 20 MB load a thumbnail automatically, but only once the summary has rendered (or after 3 s, or at once when there is no summary to wait for), the card is near the viewport, fonts are ready and the browser is idle, so the PDF never competes with the title and the summary. "Open" and "Download" start at once. Bigger PDFs load on request. The viewer shows one page: on desktop the whole page fits in 85% of the window height, with a "Fit width" toggle; on smaller screens it fits the width. Keys: arrows (reading direction), Page Up/Down, Home/End. The canvas is always `dir="ltr"`: pdf.js draws text with `fillText`, and an inherited RTL direction garbled every line in the Arabic UI. DOCX and PPTX show an icon and the download only.
- **Hosting the pdf.js files.** The build copies pdf.js's `cmaps/`, `standard_fonts/`, `wasm/` and `iccs/` from `node_modules/pdfjs-dist` into `dist/pdfjs/` (Vite plugin `pdfjsAssets` in `vite.config.ts`; the dev server serves the same files). pdf.js loads them from `/pdfjs/…` at run time, never from a CDN. The hosting server must:
  - serve `*.mjs` as `text/javascript` (the worker is `assets/pdf.worker.min-<hash>.mjs`; browsers refuse a module worker served as `application/octet-stream`),
  - serve `*.wasm` as `application/wasm`, `*.ttf` as `font/ttf`, `*.js` (the wasm fallbacks) as `text/javascript`, and `*.bcmap`, `*.pfb`, `*.icc` as binary (`application/octet-stream`),
  - allow the worker from the same origin (with a CSP: `worker-src 'self'`).
- **"Ask Moein about this lecture"**, on a READY lecture only, opens a new conversation with the lecture's name ready in the message box (see Assistant). Until then one line keeps the button's place, so nothing below it moves when the lecture turns ready or fails.
- **Known limitations.**
  - The PDF viewer has no text layer: page text can't be selected, searched or read by a screen reader (each page has a label; the original can be downloaded).
  - No preview for DOCX and PPTX.
  - The original file name is not kept by the backend (files are stored as `<uuid>.<ext>`), so downloads are named after the lecture.
  - A Summarizer job that fails never reaches Course: such a lecture stays Processing and shows as late ("Delayed", with "Upload again") after 10 minutes. FAILED comes only from Course itself (extraction failed, or the text couldn't be sent).
  - Course checks summary readiness on a hard-coded ngrok URL, so status checks depend on that tunnel being up.
  - Rename: the backend doesn't trim names or check their length; the app does both.
  - **An open conversation scores 87 in Lighthouse, not 90** (see Testing). To do in card 7.
  - **Lecture page performance** is 91 since the page code preload (card 5), but single runs go down to 87, so its gate is still 85. To look at again in the final performance pass (card 7). Measured before that:
    - Loading the Markdown code in parallel with the lecture list (deep link): 87 → 85. Removed.
    - Line height 1.65 instead of 1.75: LCP about 300 ms shorter, score unchanged (85). Kept 1.75.
    - Summary above the file card: CLS 0.07. Reverted; the file card stays above it (side column at 1200 px and wider).
    - Dropping the IBM Plex Sans Arabic 500 files (about 65 kB before the first text): kept, see "Labels render at weight 400".
    - Not tried: a plain-text first paragraph before the Markdown code, font changes.
    - The Arabic 600 font swap moves the first summary paragraph by about 0.0003 CLS.

## Assistant (card 3)

- **Pages.** `/assistant` (a new conversation) and `/assistant/:conversationId`: one route, one mounted page, so the composer keeps its text and focus when the first question creates the conversation. Its strings are in `features/assistant/locales/` and load with the chunk.
- **Sending** (`sendStore.ts`; the phases are listed at its top). The backend can save a question and still answer with an error (the gateway gives up after 60 s), and it has no idempotency, so the app **never re-sends by itself**:
  - a clear refusal (4xx, or a 5xx with a ChatBot code): nothing was saved, the text returns to the composer at once with the reason. With `retry_after_seconds` the notice counts down (the daily limit shows the time it ends) and Send stays off until then; the notice goes when the time is up, or with the next edit when there is no time;
  - the server finished with an error (a 500 that is not the gateway's own `Gateway error: …`): the history is read at once. The question is there: "Couldn’t prepare an answer" and "Ask again". It is not: "Send again" and "Edit". This takes about a second;
  - anything else (the gateway's timeout, a lost connection): the outcome is unknown, so the history is read every 5 s. The question is recognised by a message id that was not there before the send (and its text), never by the text alone;
  - still no question 60 s after the send, in a fresh read: "Send again" (reads once more first) and "Edit";
  - question saved but no answer after 3 minutes: "Check again" and "Ask again" (fills the composer, sends nothing).
- **Fixed failure sentences** come from the backend as normal answers. `failureTexts.ts` lists them with their backend source and matches them exactly. A changed sentence there must be changed here. An answer that was cut (`answer_truncated`) and one whose lecture search failed (`course_search_unavailable`) are known only from the send response, so these notices are remembered in this tab only: they survive a reload, not a new tab or a logout. The search notice is an amber box above the answer; red is for real failures.
  - `course_search_unavailable` means that **at least one** search failed, not all of them: another one may have found passages, and earlier answers are given to the model too. So "this answer isn’t based on them" is said only for a first answer without lecture sources; otherwise the notice says that something may be missing.
- **Per student.** Drafts, the question being sent and the notices are in `sessionStorage` under the user id, and are cleared on logout and when the session ends.
- **From a lecture** (`lecturePrompts.ts`): the router state `askAbout` holds its name; it is written in the box once and cleared, so a reload or Back does not repeat it. What the student had typed always stays; only our own untouched words are replaced. No text promises answers from that lecture only: the backend searches all of them. A name of the other language gets a direction mark at an end that is a sign or a digit ("01 - Intro to C++").
- **Starters** (`useStarters.ts`) name the student's newest lectures and one course with lectures, from the courses list. Without names (loading, an error, no lectures) they are general. The names come in under the same words, in room that is always there. What is being deleted (undo still runs) is left out, and READY lectures come first when another page has already loaded their status; nothing extra is requested.
- **The message box grows upward** (`boxMotion.ts`): its lower edge and buttons never move; its text, the files, the hint and the messages move with its upper edge. So everything that comes and goes, the hint too, is above the box.
- **Typing anywhere** (`typeAnywhere.ts`) goes to the message box, from its first character. Chrome on Windows reports the Arabic keys that type two letters ("لا") as `Unidentified`, with the key's `code`. Off on touch screens, in other fields, behind dialogs and open menus, and while a control has the keyboard focus.
- **Title.** It is usually the first question, so the bar shows it only once that question has scrolled away. The h2 is always there for screen readers. From 1200 px the bar takes no room in the page and lies over the thread.
- **Moving between conversations** (`stageMotion.ts`, `useListMotion.ts`). Everything is at its final place at once; only the drawing moves, so nothing waits and a second click starts from where things are:
  - the old messages leave as a still copy under the header and the composer; the new ones in view rise in, 20 ms apart. While the new ones load, the copy stays, dimmed; the skeleton comes after 400 ms and then stays at least 350 ms (`useLateSkeleton.ts`). The composer never leaves;
  - in the list, the selected background glides, and rows slide to make room for a new row or to close the place of a deleted one;
  - a conversation is loaded when the pointer rests on its row, or on focus or press;
  - a question that was not asked (a refusal, "Edit question", a file that failed) moves back to the composer, and the messages above it glide to their new place;
  - a sent question moves from the composer to its place. The conversation it creates continues the same screen (`stage` in `AssistantPage.tsx`), so nothing is drawn again when the URL changes;
  - phones: the list is a sheet from the bottom (`<Dialog sheet>`). It shows the choice for 120 ms, then slides away.
- **Delete** is in the list only (on smaller screens: in the conversations panel).
- **Waiting.** Moein's mark stays where it is when the answer arrives; only the text changes. The real time since the send, no fake progress and no stop button (the backend offers neither). The next question can be typed meanwhile.
- **Scrolling.** A conversation opens at its latest message. An answer never moves a student who scrolled up: the button says "New answer" instead.
- **Direction.** Arabic text that starts with an English word ("TCP ينشئ…") is laid out right to left everywhere (answers, summaries, questions, names): `shared/lib/textDirection.ts`. Any other text keeps the browser's rule, its first letter.
- **Files** (`files.ts`, `uploads.ts`, `sendStore.ts`). PDF, PNG and JPEG, 15 MB, 3 in a conversation:
  - they are checked in the browser first, by content: the backend counts refused uploads toward its 10 an hour;
  - a good PDF, PNG or JPEG whose name ends wrong (a PNG called `.jpg`, a PDF called `.txt`, `.jfif`, no ending) gets the right ending before it is sent (`withRightEnding`): the gateway would refuse it for its name. ChatBot only shows the name, so nothing else changes;
  - they wait beside the message box until Send, because an uploaded file cannot be taken back. Send creates the conversation if needed, uploads one after another, waits until all are ready, then asks;
  - after the last byte the waiting line says the file is being checked, without "100%";
  - when one fails, the question is not sent without it. "Taking longer" after 2 minutes; "Check again" and "Start a new conversation" after 15. "Edit question" brings back the files that did not fail; one that was already uploaded is marked "In this conversation" and has no remove button;
  - the backend cannot list a conversation's files, so an upload that lost its answer is never repeated without telling the student. If it did arrive, the send answers 409 with its id, and the app waits for it;
  - the ids of uploaded files survive a reload, the files themselves do not: the text comes back and the student chooses them again;
  - which question a file came with is known in this tab only. The answer's own "Your files" line comes from the backend.
- **Sources** (`citations.ts`, `Sources.tsx`, loaded with the Markdown code by `AnswerText.tsx`). A `[n]` becomes a chip only when the answer has a source with that number, never in code. The lectures below are listed by their numbers, in the page's direction. The card asks for the lecture's present name; a lecture missing from that reply was deleted.
- **References to the student's files** (`fileRefs.ts`, `FileReference.tsx`). The model writes them as plain text, "(name.pdf, page 1)". One becomes a small label only when the name is exactly that of a file of this conversation, never in code; anything else stays as it was written. It is not a button. "Copy" keeps the text the model wrote.
- **Numbers and labels stay with their sentence** (`keepTogether` in `shared/ui/Markdown.tsx`): the last word, the source numbers and the punctuation after them are one unbreakable piece. A browser may break a line beside an inline box even at a no-break space, so only `white-space: nowrap` works.
- **Daily limit.** Shown only in a conversation whose answers returned it, and only until its reset time.
- **Phones.**
  - "New conversation" is at the top of the conversations panel, as on wide screens. The bar has only "Conversations" and the title.
  - Enter makes a new line where the main pointer is a finger, and sends elsewhere (Shift+Enter makes a line there).
  - The composer and the toasts stay above the screen keyboard. Chrome shrinks the page itself (`interactive-widget` in `index.html`); Safari does not, so `shared/lib/keyboard.ts` measures what the keyboard covers and sets `--keyboard`. A pinch zoom does not count as a keyboard.
  - `viewport-fit=cover` with `env(safe-area-inset-*)` keeps everything clear of notches and the home bar. On a low screen (landscape) the header scrolls away.
  - Touch areas are at least 44 px, also where the button looks smaller. A source number inside a line gets as much as its line allows.
  - The empty page never shows a cut greeting: when files, a warning or the keyboard take its room, the starters go first, then the mark, then the greeting (`useWelcomeRoom.ts`).
- **Screen readers.** One polite line says what arrived, another what happened to the files; refusals are alerts. The clock and the moving dots of the waiting line are silent. When a button that had the focus goes away, the focus moves to what took its place.
- **Long conversations.** The last 20 messages are drawn first and the older ones after them, without moving the page. Rows are memoized, and the browser sizes the message box itself (`field-sizing`; by script in browsers without it), so a letter does not lay out the whole conversation again. With 200 messages on a 4× slowed CPU a letter takes about 45 ms.
- **What loads when.** The assistant chunk is just under the size where an open conversation takes one more simulated network round trip (150 ms, Lighthouse 85 → 84; about 27.0 kB by `gzip -9`, measured by padding it), so what nothing on screen needs at first is in `later.ts` (the box and list motion, the drop overlay, typing anywhere). A conversation asks for the code that draws answers together with its messages. The greeting does not need it and asks for it 1.5 s later. If it can't be loaded, answers are shown as plain text. The number of files counts too: when the quiz pages came, the bundler split the small parts that several pages share into two files, and that one more request cost the same round trip. `quizzesChunk.ts` keeps them in one.
- **Limits.** 2,000 characters a question; longer text is kept and the composer says why it can't be sent.

## Quizzes (card 4)

All quizzes, creating one from lectures or a file, waiting for it, taking it, its result, deleting it, and the progress page.

- **Routes.** `/quizzes` lists all quizzes; `/quizzes/:quizId` is the start screen and then the questions; `/quizzes/:quizId/results/:attemptId` is the result. An attempt starts only when the student presses a button. A reload shows the start screen again, with "Continue".
- **The list** (`QuizzesPage.tsx`, `quizLists.ts`). Four sections: waiting for the student (to continue, being prepared), ready to start, finished (latest submitted first), could not be prepared. Each shows five and "Show all (N)", and is hidden when empty. The newest 20 quizzes are shown at once; then all of them load by themselves behind that, 50 at a time and up to 500 (`MAX_PAGES`), and above that a button loads 50 more at a time. A number is shown only once it is certain. A quiz whose state changes glides to its new section (`sectionMotion.ts`). One main action by state; Delete is in the ⋯ menu. The whole row opens the quiz, also in a course's and a lecture's list: the title is the one link, stretched over the row, and the main button is a copy of it for the mouse, hidden from screen readers and the keyboard. Lecture and course names come from Course.
- **Search and course** (`QuizFilters.tsx`, `quizFilter.ts`), with more than 8 quizzes. They work on the loaded quizzes and are kept in the address (`?course=…&q=…`). The search ignores Arabic diacritics, the forms of alef, ة/ه, ي/ى and letter case. "Nothing found" is said only when all pages have loaded.
- **Every question needs an answer before submitting.** "I don't know" is an answer: it is saved as the fixed text `I don't know` in both languages, and counts as wrong. A question that really has that option doesn't get it twice (`choices.ts`). The submit is therefore always sent without answers.
- **Saving** (`attemptStore.ts`). One request at a time per attempt, and the latest choice wins. An answer is written to this browser before it is sent, and removed when the server confirms it. When it can't be sent it is tried again after 3, 6, 12 and then every 30 seconds, and as soon as the browser is online. At the next start of the app, answers left over are sent only if their attempt is still open. Tabs tell each other (`BroadcastChannel`), and `navigator.locks` keeps two of them from saving at once.
- **Two devices at once:** the last choice wins, and the other device shows its older choice until the quiz is opened again there.
- **A submit always names its attempt**, so it can be repeated: after a lost answer it is sent again (after 1 and 3 seconds), and the server gives the saved result.
- **Results** (`attemptResult.ts`) are read from the server, on any device. The sentence under the score goes by the percentage: 100, from 90, from 75, from 40, and below (`sentenceOf`). A question without a saved answer says "not answered", not "wrong".
- **What stays in the browser** (`deviceStorage.ts`): unsent answers, per student. They survive an expired session. Logging out first tries to send the answers, and asks if it can't; then it removes them (`features/auth/logOut.ts`). That dialog is part of the quiz pages' code, so it is there without a connection.
- **Creating** (`create.ts`). It costs money, so one press sends one request and nothing repeats it. One creation at a time per lecture or course; a window opened again joins the one that is running. When the answer is lost, the student's quizzes are compared with those from before (`/mine/`, four times in 14 seconds, and again before the next try), so a quiz that was made after all is opened, not made twice. It always sends the chosen lectures (`selection_mode: "selected"`), at least one question for each. The file types are in one place (`fileTypes.ts`): PDF, Word and PowerPoint, for lectures and for an uploaded file. The gateway's `UPLOAD_RULES["QUIZ"]` must allow the same.
- **From a file.** Its type and size are checked before it is sent. The button's place shows the real upload progress, then "checking the file": with the virus scan on, the gateway can take more than a minute. It goes on when the window is closed. Every reason the servers give becomes one of our texts in `problems.ts`; an unknown one gets a general text.
- **Deleting** (`quizDeletes.ts`) asks first, then waits 10 seconds for Undo, like lectures. Leaving or logging out in that time keeps the quiz.
- **Waiting.** `/quizzes/:quizId` says what the server says (waiting, writing), "longer than usual" after 3 minutes for each lecture. A quiz that is still waiting for its turn after 10 minutes for each lecture can be created again: the status is checked once more, the old quiz deleted, then the new one made. One that is being written is never offered again and never deleted for it (it is paid for, and the server ends it by itself when it gets stuck); if its writing began just before the press, the page simply goes on waiting. An exam made in another tab does not say its number of lectures: then it counts as 10, or as its number of questions when that is smaller. `QuizWatch` (loaded only when something is being prepared) looks every 8, 20, then 60 seconds, and after two hours only when the app is opened or looked at again. It shows one message when a quiz is ready elsewhere in the app.
- **A lecture's quizzes** are asked for by the lecture page itself (`courses/quizParts.ts`, `QuizSection.tsx`), once it has been drawn; the 20 kB of quiz code load only when the form is about to be opened. (Loading them for the list cost the lecture page 4 Lighthouse points.) If the list fails, the section is just not there. The course page shows quizzes from several lectures while they are prepared or unfinished.
- **Quizzes to say "ready" about** stay in the browser after logging out (only id, kind and time, per student). What they were made from is kept for the tab only (`sessionStorage`, removed at logout); without it, "Create it again" opens the form.
- **Progress** (`features/progress/`, its own chunk). Every number is the server's, of all submitted attempts; "I don't know" counts as wrong. `progress.ts` decides the rest:
  - *Worth reviewing*: the server's HIGH and MEDIUM topics with at least two wrong answers. The others are never called weak.
  - *"Quiz me on it"* opens the form with the topic. The form shows the topic as what the quiz is about, with "Edit", and does not ask "whole lecture or one topic". The topic's `lectures` decide where its questions come from, always one lecture: of those that still exist and can be used, the one with the most wrong answers is filled in, and "Change" offers the others. When none is left, or an older server does not send the field, the lecture is filled in only when all results of the course are from one; otherwise the student chooses it first. A topic from exactly one lecture shows its name. No button when no quiz can be made (a file, a deleted course, an old `.doc`).
  - What is under the numbers appears at once, when each part has its answer or failed once, so nothing is pushed down. Each part has its own error and Retry.
  - Its two queries are under the key of the lists of quizzes: a submit and a delete refresh them.
  - `progressChunk.ts` re-exports small shared parts it does not use. Without them the bundler splits those into more files, and the course page and a conversation wait for more requests.
- **Server texts are never shown.** Not found, being prepared, failed and "could not be loaded" have their own texts.

## Study plans (card 5)

A plan spreads the topics of the chosen lectures over the days until each exam. The service makes it with a paid model (one call per lecture); everything after that is free.

- **Routes.** `/study-plans` lists the plans; `/study-plans/new?step=1..3` creates one; `/study-plans/jobs/:jobId` waits for it; `/study-plans/:planId` is the plan. Two chunks: `plansChunk` (the list and a plan) and `newPlanChunk` (creating, waiting, "your plan is ready").
- **Dates are text** ("2026-12-29") and never a moment in time: `shared/lib/days.ts` does all the counting, so no time zone can move a day. "Today" is this device's day (`useToday`, which notices midnight).
- **Creating** (`draft.ts`, `makePlan.ts`). Three steps: lectures, dates and daily time, review.
  - The choices are saved in this browser per student after every change, and removed at logout. Opened on a later day, dates that are over must be chosen again. Lectures that were deleted since, or are not ready any more, are taken out and named.
  - Only a READY lecture can be chosen. The others say why; one that is being read is asked for again and can be chosen as soon as it is ready (`newPlanApi.ts`, `stateOf`).
  - One press sends one request and nothing repeats it, because every request makes another plan. When the answer is lost, the newest plans are compared with those from before; a plan that appeared is the one.
  - One plan is made at a time per browser (`deviceStorage.ts`, `making`). Its id survives logging out, so the plan is still found after the next login.
  - The job is asked every 5 s, after 3 minutes every 15 s, after 30 minutes once a minute. After 30 minutes (the time the service holds a job) "Create again" is offered, with the warning that there may be two plans in the end.
  - A lecture without text gives a 409 that names only the first one. The page says which one, and takes it out if the student wants.
- **Not enough time** (`NotEnoughTime.tsx`, `planTime.ts`). The service's numbers add up from one exam to the next, so an exam is shown only if more is missing until it than until the exams before it. The daily time that would be enough is offered; above 6 hours a day it is not the main advice, and above 24 hours it is not offered.
- **One plan** (`PlanPage.tsx`). Today first, then the coming days; days that are over are folded, with their unfinished tasks in sight. Progress is the service's rule: a topic split over several days counts once, and only when all its parts are done.
- **Marking a task** (`taskMarks.ts`). The row says "saving" until the server has confirmed, and the last choice wins. Requests for the same task go one after the other. When a save fails, the plan itself is asked: the mark may be there after all; the plan may be gone (it leaves the list, nothing is tried again) or rearranged in another tab without this task (it is loaded again). Only what is left is "could not be saved", with "Try again".
- **Rearranging** (`replan.ts`, `ReplanDialog.tsx`). Moves **all** unfinished tasks whose exam is ahead to the days from today on; the dialog says so. It is offered when tasks are left from days before, in a banner ("Not now" hides it for the day), in the header of the past days, and in the ⋯ menu of such a task. Tasks of an exam that is over stay where they are.
  - Marks on their way are waited for first: a mark in the middle makes the service refuse with "Study plan was modified". Then the plan is read again and the student is asked to look at it and try once more; nothing is sent again by itself.
  - After a lost answer the plan is read and compared before anything is sent again.
  - Not enough time: `replan.ts` calculates the missing time for any daily time with the service's own rule (a done task takes up its day), so the numbers follow what the student chooses. When no day is long enough, the main button is "New plan".
- **Deleting** asks first, then waits 10 seconds for Undo, like the other lists.
- **The date picker** (`shared/ui/DateField.tsx`, `Calendar.tsx`) is our own: the browser's looks different everywhere and does not follow the app's language. It is a button that opens a dialog with a month grid: arrows, Page Up/Down, Home and End move, and a day that can't be chosen says why. The week begins on Sunday in both languages. On phones it is a sheet.
- **Names in the other language** begin on the UI's side (`text-align-match-parent` with `dirOf`). `e2e/names.spec.ts` searches every page and dialog of the app for one that does not.
- **Tests:** `plans`, `newPlan`, `planDelete`, `planMotion`, `replan`, `calendar` and `sheetWidth.spec.ts`. The mock (`src/test/planServer.ts`, shared with the unit tests) follows the service's rules for progress, 409s and rearranging.

## Recordings (card 6)

- **Routes.** `/transcription` (upload and list) and `/transcription/:jobId` (transcript and summary). Arabic only: the service always listens for Arabic.
- **Only the light list is asked again** (`/stt/jobs/`): every 10 s, after 3 minutes every 20 s, after 10 minutes once a minute, and only while something is unfinished and the tab is visible. A recording's texts are asked for once per state. The summary sends no notification, so the page has to notice it.
- **Kept out of the page:** the service sends the raw text, its own errors and a path on its disk with every recording. `getTexts` keeps the two texts only.
- **Times** come in UTC without saying so (`timeOf`).
- **Uploading.** `.opus` is sent as `.ogg`: the gateway does not take the ending, and it is the same kind of file. After a lost answer the list is compared with the one from before; nothing is sent again by itself.
- **Deleting** is offered only when the service accepts it (`canDelete`). A 409 brings the row back.
- **Limits of the service.** An empty transcript makes the summary fail, so the list says "Transcript ready, no summary"; the recording's page says that no speech was found. A failed summary cannot be made again.

## Home (card 6)

- Each part has its own request, error and "Try again". It reuses the queries and rows of the other pages (`QuizLine`, the plan's tasks), so a mark made here is there too.
- **Which plan:** it has started and still has an exam ahead; of several, the newest.
- **A new student** (the server says there are no courses) sees one card, "Add your first course". Never after an error.
- **What loads first.** On the first load, the quizzes and the progress line are asked for after the tasks and courses, and after one second at the latest: they are further down, and like this the first text comes sooner (Lighthouse 88 → 92, medians of 9 runs). After a click inside the app everything is asked for at once.
- The newest courses, not the newest lectures: those would need one request per course.

## Admin panel (card 7)

- **Students never download it.** The guards are in the main chunk and load the panel only once the role is known (`features/admin/adminRoute.tsx`); a route `lazy` would load it for everyone. The page of the admins is one more chunk, for the main admin only.
- **First login.** While `must_change_password` is true, every /admin address leads to `/admin/password`. After the change the old token is dead, so the login page follows and says so.
- **Permissions** (`permissions.ts`). `/api/me/` does not say what an admin may do, so everything is shown until the server says no.
- **A 403 is never asked again**: the backend saves each one as a failed action. What was refused is hidden for the rest of that login, also after a reload and in other tabs (`moein.admin.refused` in `localStorage`; it names the login by user id and expiry, never by the token). Logging out or in forgets it. An ADMIN never calls the main admin's requests.
- **The temporary password** is shown once and lives only in that dialog's state, never in the query cache, the storage or a log. Escape, Back and a press outside ask first (`asksFirst` in `Dialog`). It cannot be shown or made again: if it is lost, deactivate the admin and add another one with a different name and email.
- **DELETE_STUDENTS only deactivates**, so the texts never say "delete". A deactivated student cannot be edited (409): reactivate first.
- **Courses and lectures** are on the page of a student (`StudentCourses.tsx`) and have a page of their own, `/admin/students/:studentId/courses/:courseId` (`CoursePage.tsx`). There is no list of all courses: `/admin/courses` leads to the students. A menu with nothing left in it leads to `/admin/account`.
  - The dialogs for a course, a new lecture and a new name are the students' own; the admin pages give them what to send (`save`, `send`, `refresh`).
  - They come from the Course service. When only that is down, the student's details still show.
  - The list of lectures does not ask the Summarizer how far a lecture is; the request for one lecture does. `useLectureChecks` asks for each unfinished one, with the pace of the students' pages, until its state is final or the page is closed.
  - The answer has no file name or type. The type comes with the file: a PDF is shown, Word and PowerPoint can only be downloaded.
  - **Deleting is for good**: no Undo, and "deleted" only after the server says so. It waits up to 30 s for the search service; a 503 means that nothing was deleted, and the question offers "Try again".
  - The lectures are asked for only once the course is known, so one refusal makes one failed action.
- **Logs** (`LogsPage.tsx`; main admin only, code and texts in the main admin's chunk). Three tabs; the tab, its filters and its page are in the address.
  - *Admin actions*: one sentence per entry, with the old and the new values in our names. The backend does not name the target of a refused action, so the sentence says "a student", with a link.
  - *Student uploads*: the answer has only student ids. `useStudentNames` asks for each different student once, at most 4 at a time, and keeps the names. A 404 means a deleted account.
  - *Failed codes*: the last 50, from the Notification service. When only that is down, only this tab says so.
  - `reason` and `failure_reason` are written for developers: `reasons.ts` maps the known ones to our texts, and everything else gets one general text. Never show them, a status code or an id.
