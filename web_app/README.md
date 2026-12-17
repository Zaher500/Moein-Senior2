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

The feature pages (courses, assistant, quizzes, progress, study plans, transcription) are placeholders for now.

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
| `CHROME_PATH` | `scripts/lighthouse.mjs` | Playwright's Chromium | The Chrome that Lighthouse runs. |
| `LHCI_RUNS` | `scripts/lighthouse.mjs` | 3 | Lighthouse runs per page. |

Only `VITE_*` variables reach the browser. Never put secrets in them.

## Scripts

| Script | What it does |
|---|---|
| `npm run dev` | Dev server with hot reload. `/dev/styleguide` shows every component (dev builds only). |
| `npm run build` / `npm run preview` | Production build into `dist/` / serve it on port 4173. |
| `npm run typecheck` | `tsc` for the app and for Node-side code (configs, e2e). |
| `npm run lint` | ESLint, zero warnings allowed (includes the React Compiler hook rules). |
| `npm test` / `npm run test:watch` | Vitest unit and integration tests (jsdom + MSW). |
| `npm run size` | Bundle budgets (size-limit, gzip). |
| `npm run check` | typecheck + lint + test + build + size. Must stay green. |
| `npm run e2e` | Playwright end-to-end and axe accessibility tests against the production build. |
| `npm run lhci` | Lighthouse CI on the production preview (`/login` and `/`), with the score assertions. |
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
│  │  ├─ shell/           student layout: sidebar/drawer, header, account menu, "coming soon"
│  │  ├─ boot/            full-page loader, "service unavailable"
│  │  ├─ errors/          error page, route error element, top-level boundary
│  │  └─ NotFoundPage.tsx
│  ├─ features/           one folder per product area
│  │  ├─ auth/            login, sign-up, OTP, guards, session/ (JWT store)
│  │  ├─ settings/  home/  admin/
│  │  └─ dev/             styleguide + its strings (dev builds only)
│  ├─ shared/
│  │  ├─ api/             request(), ApiError, error messages, QueryClient, query keys
│  │  ├─ ui/              design-system components (Button, TextField, Banner, Toast, Icon…)
│  │  └─ lib/             small helpers (digits, safeRedirect, focus trap…)
│  ├─ i18n/               i18next setup, locales/ar.json + en.json
│  ├─ theme/              tokens.css, preferences store
│  ├─ styles/index.css    Tailwind v4 theme mapping and base styles
│  └─ test/               Vitest setup, MSW handlers, fixtures, renderApp()
├─ e2e/                   Playwright specs + browser-side API mock
├─ scripts/lighthouse.mjs Lighthouse CI runner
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
- Arabic uses Western digits (`intlLocale('ar')` → `ar-u-nu-latn`). User-typed Arabic/Persian digits are converted with `toLatinDigits` / `onlyDigits`.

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

### Pages and routes
- Routes are in `app/router.tsx`. Each page is a lazy chunk with a `handle: { titleKey }`. That key gives the document title and, in the shell, the header h1.
- One h1 per page. Inside the shell the h1 is in the header, so page sections start at h2. After a navigation, focus moves to the h1.
- A new section: add it to `app/shell/navItems.ts` (sidebar and routes are built from it). Swap the "coming soon" page for the real one when it exists.

## Testing

- **Unit and integration** (`npm test`): Vitest + Testing Library + MSW.
  - Requests without a handler fail the test.
  - `renderApp(path, { token })` renders the real routes and providers.
  - Tests live next to the code (`*.test.ts(x)`).
- **End-to-end** (`npm run e2e`): Playwright on the production build (`vite preview`, port 4174).
  - The API is mocked inside the browser (`e2e/support.ts`), and any call without a mock fails the test.
  - The preview proxy points at a closed port, so nothing reaches a real backend.
  - Covers: login → shell → Settings with reload persistence, sign-up → OTP → home, 401 handling, the drawer by keyboard at 768 px, the admin route, no horizontal scroll at 375 px, the Arabic-only font preload, the Arabic OTP boxes (left to right on screen, with typing, arrows, Backspace and paste in that order), the shell layout at 1440 px and the direction of the back-to-home arrow.
  - Playwright output goes to `test-results/e2e/` (emptied on every run); the rest of `test-results/` is left alone.
- **Accessibility** (`e2e/a11y.spec.ts`): axe (WCAG 2.2 A/AA + best practices) on every page in light/dark × Arabic/English, plus the open drawer, the open account menu and the error page. The target is zero violations.
- **Lighthouse** (`npm run lhci`): `/login` and `/` on the production preview, default (mobile) preset, 3 runs each (median).
  - Asserts performance ≥ 90, accessibility = 100 and best practices ≥ 95.
  - `/` is measured logged in, in Arabic: each run starts Chrome on a fresh profile that already holds a test token, and Lighthouse attaches to it. A local mock gateway answers `/api/me/`.
  - The run fails if a page ends on another URL or any API call doesn't return 200, so a broken session can't produce a good score on the wrong page.
  - `LHCI_RUNS=9 npm run lhci` gives steadier medians for comparisons: LCP is bimodal (about 0.75 s or 3.1 s, depending on whether the first text waits for the web fonts).
  - Reports go to `.lighthouseci/` (git-ignored).
- **Bundle budgets** (`npm run size`, `.size-limit.json`, gzip, measured at the end of card 1 + about 10%):

  | Budget | Measured | Limit |
  |---|---:|---:|
  | Entry chunk (`index-*.js`, loads on every page) | 144.7 kB | 160 kB |
  | All JS chunks | 156.5 kB | 172 kB |
  | CSS | 8.9 kB | 10 kB |

  Raise them only on purpose, and say why in the PR.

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
- **Notifications bell.** Comes with the notifications card.
- **Admins.** They land on a placeholder page; the admin console (including the forced password change) is a later card.
- **Code splitting.**
  - The main chunk holds React, the router, Query, i18n, the session and the guards.
  - Auth pages, the student shell, Settings, admin and 404 are separate lazy chunks.
  - The styleguide and its strings are dev-only and never in a production build.
- **Fonts.** Self-hosted from `@fontsource` (Readex Pro for headings, IBM Plex Sans Arabic for text), `font-display: swap`, split by `unicode-range` so each language downloads only its own subset. Their OFL-1.1 licenses ship in `public/licenses/fonts/` (a test keeps them identical to the packages').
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
- **Drawer and menus.**
  - Below 1024 px the sidebar is a modal drawer: focus trap, Escape, focus returns to the toggle, page behind `inert`.
  - The account menu is a disclosure (links and buttons), not an ARIA `menu`, because it holds a link and a button rather than application commands.
