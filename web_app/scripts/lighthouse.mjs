// Lighthouse CI on the production preview: /login (logged out) and / (home, logged in).
// Usage: npm run lhci  (builds first; set CHROME_PATH to use another Chrome). Assertions live in lighthouserc.json.
//
// Home needs a session. Lighthouse has no login step without puppeteer, so each home run uses a
// Chrome on a fresh profile whose localStorage already holds a test token (see startSeededChrome).
// GET /api/me/ is answered by a tiny local mock gateway that the preview proxy points at; nothing
// reaches a real backend.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from '@playwright/test';

const PREVIEW_PORT = 4175;
const GATEWAY_PORT = 8799;
const BASE = `http://localhost:${PREVIEW_PORT}`;
const RUNS = Number(process.env.LHCI_RUNS) || 3; // LHCI_RUNS=9 for a steadier comparison
const require = createRequire(import.meta.url);
const LHCI = require.resolve('@lhci/cli/src/cli.js');
// The flags Lighthouse itself launches Chrome with, so /login and / run under the same conditions.
const LAUNCH_FLAGS = require('chrome-launcher').Launcher.defaultFlags();
// Playwright's Chromium by default; CHROME_PATH points at another Chrome build.
const CHROME = process.env.CHROME_PATH || chromium.executablePath();

function makeToken(username) {
  const now = Math.floor(Date.now() / 1000);
  const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const payload = { sub: 'lh-1', username, role: 'STUDENT', token_version: 1, iat: now, exp: now + 3600, student_id: 's-lh-1' };
  return `${part({ alg: 'HS256', typ: 'JWT' })}.${part(payload)}.lighthouse`;
}

function startMockGateway() {
  const server = http.createServer((req, res) => {
    const token = req.headers.authorization?.replace(/^Bearer /, '');
    res.setHeader('Content-Type', 'application/json');
    if (req.method === 'GET' && req.url === '/api/me/' && token) {
      const claims = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
      const user = { user_id: claims.sub, username: claims.username, email: 'lh@example.com', phone: '', role: claims.role, must_change_password: false };
      res.end(JSON.stringify({ user, student: { student_id: claims.student_id } }));
      return;
    }
    res.statusCode = 404;
    res.end(JSON.stringify({ error: `No mock for ${req.method} ${req.url}` }));
  });
  return new Promise((resolve) => server.listen(GATEWAY_PORT, '127.0.0.1', () => resolve(server)));
}

async function waitFor(url, timeoutMs = 60_000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`${url} did not come up`);
}

// Each home run: start Chrome on a fresh profile, store a test session through a stub page (no
// app files load, so the measured load is still cold), then point Lighthouse at that Chrome by
// its debugging port. (Passing --user-data-dir through lhci's chromeFlags did not work: the
// launched Chrome came up without the seeded storage.)
async function startSeededChrome(token) {
  const dir = mkdtempSync(path.join(tmpdir(), 'moein-lh-'));
  const chrome = spawn(CHROME, [...LAUNCH_FLAGS, '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${dir}`, 'about:blank'], {
    stdio: 'ignore',
  });
  const exited = new Promise((resolve) => chrome.on('exit', resolve));
  const stop = async () => {
    chrome.kill();
    await exited;
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };
  try {
    const portFile = path.join(dir, 'DevToolsActivePort');
    const end = Date.now() + 15_000;
    while (!existsSync(portFile) || !readFileSync(portFile, 'utf8').includes('\n')) {
      if (Date.now() > end) throw new Error('Chrome did not start');
      await new Promise((r) => setTimeout(r, 100));
    }
    const port = Number(readFileSync(portFile, 'utf8').split('\n')[0].trim());
    const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    const page = await browser.contexts()[0].newPage();
    await page.route(`${BASE}/__seed`, (route) =>
      route.fulfill({ contentType: 'text/html', headers: { 'Cache-Control': 'no-store' }, body: '<!doctype html><title>seed</title>' }),
    );
    await page.goto(`${BASE}/__seed`);
    await page.evaluate((t) => {
      localStorage.setItem('moein.session', t);
      localStorage.setItem('moein.prefs', JSON.stringify({ lang: 'ar', theme: 'light' }));
    }, token);
    await page.close();
    await browser.close(); // disconnects Playwright; Chrome keeps running for Lighthouse
    return { port, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}

// Async on purpose: the mock gateway lives in this process and must keep answering while
// Lighthouse runs (spawnSync would block the event loop and leave GET /api/me/ hanging).
function lhci(args) {
  const child = spawn(process.execPath, [LHCI, ...args], { stdio: 'inherit', env: { ...process.env, CHROME_PATH: CHROME } });
  return new Promise((resolve) => child.on('exit', (code) => resolve(code ?? 1)));
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

function printScores() {
  const dir = '.lighthouseci';
  const byUrl = new Map();
  for (const file of readdirSync(dir).filter((f) => /^lhr-.*\.json$/.test(f))) {
    const lhr = JSON.parse(readFileSync(path.join(dir, file), 'utf8'));
    const url = new URL(lhr.requestedUrl).pathname;
    const final = new URL(lhr.finalDisplayedUrl).pathname;
    if (final !== url) throw new Error(`${url} ended on ${final}: the run did not measure the intended page`);
    const api = lhr.audits['network-requests'].details.items.filter((item) => new URL(item.url).pathname.startsWith('/api/'));
    const bad = api.filter((item) => item.statusCode !== 200);
    if (bad.length) throw new Error(`${url}: API calls did not succeed: ${bad.map((item) => `${item.url} ${item.statusCode}`).join(', ')}`);
    if (url === '/' && !api.length) throw new Error('/: GET /api/me/ was never called: the run had no session');
    const scores = byUrl.get(url) ?? [];
    scores.push({
      performance: lhr.categories.performance.score,
      accessibility: lhr.categories.accessibility.score,
      bestPractices: lhr.categories['best-practices'].score,
      lcp: lhr.audits['largest-contentful-paint'].numericValue,
      tbt: lhr.audits['total-blocking-time'].numericValue,
      cls: lhr.audits['cumulative-layout-shift'].numericValue,
    });
    byUrl.set(url, scores);
  }
  console.log(`\nLighthouse ${JSON.parse(readFileSync(require.resolve('lighthouse/package.json'), 'utf8')).version}, default (mobile) preset, ${RUNS} runs per page, medians:`);
  for (const [url, runs] of byUrl) {
    const m = (key) => median(runs.map((r) => r[key]));
    console.log(
      `  ${url.padEnd(7)} performance ${Math.round(m('performance') * 100)}  accessibility ${Math.round(m('accessibility') * 100)}  best practices ${Math.round(m('bestPractices') * 100)}  | LCP ${Math.round(m('lcp'))} ms  TBT ${Math.round(m('tbt'))} ms  CLS ${m('cls').toFixed(3)}  (runs: ${runs.map((r) => Math.round(r.performance * 100)).join('/')})`,
    );
  }
}

const build = spawnSync('npm', ['run', 'build'], { stdio: 'inherit', shell: true });
if (build.status !== 0) process.exit(build.status ?? 1);

const gateway = await startMockGateway();
const preview = spawn(`npx vite preview --port ${PREVIEW_PORT} --strictPort`, {
  shell: true,
  stdio: 'ignore',
  env: { ...process.env, GATEWAY_PROXY_TARGET: `http://127.0.0.1:${GATEWAY_PORT}` },
});
let status = 1;
try {
  await waitFor(`${BASE}/login`);
  rmSync('.lighthouseci', { recursive: true, force: true });

  if ((await lhci(['collect', `--url=${BASE}/login`, `--numberOfRuns=${RUNS}`])) !== 0) throw new Error('collect /login failed');
  for (let i = 0; i < RUNS; i += 1) {
    const chrome = await startSeededChrome(makeToken('sara'));
    let code;
    try {
      code = await lhci(['collect', '--additive', `--url=${BASE}/`, '--numberOfRuns=1', '--settings.disableStorageReset=true', `--settings.port=${chrome.port}`]);
    } finally {
      await chrome.stop();
    }
    if (code !== 0) throw new Error('collect / failed');
  }
  printScores();
  status = await lhci(['assert']);
  await lhci(['upload']);
} catch (error) {
  console.error(error);
} finally {
  gateway.close();
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(preview.pid), '/T', '/F'], { stdio: 'ignore' });
  else preview.kill();
}
process.exit(status);
