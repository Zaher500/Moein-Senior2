import { defineConfig, devices } from '@playwright/test';

const PORT = 4174;
const DEV_PORT = 4175;
const SPEED = /@speed/;
const DEV_MODE = /(devMode|googleLogin|googleConfirm)\.spec\.ts/;
const desktop = { ...devices['Desktop Chrome'], channel: 'chromium', viewport: { width: 1440, height: 900 } };

// End-to-end and accessibility tests against the production build (vite preview).
// The API is mocked in the browser (e2e/support.ts); the preview proxy points at a closed port,
// so an unmocked call fails instead of reaching a real gateway.
export default defineConfig({
  testDir: 'e2e',
  // Playwright empties outputDir on every run: keep it a subfolder so test-results/screenshots stays.
  outputDir: 'test-results/e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? 'line' : [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
    reducedMotion: 'reduce',
  },
  projects: [
    {
      name: 'chromium',
      // "chromium" channel = the full browser in new headless mode (no separate headless shell).
      use: desktop,
      grepInvert: SPEED,
      testIgnore: DEV_MODE,
    },
    {
      // Against the development server: there StrictMode runs every effect twice, which the build does not.
      // It also has a (fake) Google client ID; the build has none, whatever .env.local says.
      name: 'dev',
      use: { ...desktop, baseURL: `http://localhost:${DEV_PORT}` },
      testMatch: DEV_MODE,
    },
    {
      // Tests that measure time or frames: after all the others and one at a time. Beside five other
      // browsers they measured how busy the machine was. One alone: --project=speed --no-deps
      name: 'speed',
      use: desktop,
      grep: SPEED,
      dependencies: ['chromium'],
      workers: 1,
    },
  ],
  webServer: [
    {
      command: `npm run build && npx vite preview --port ${PORT} --strictPort`,
      url: `http://localhost:${PORT}/login`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: { GATEWAY_PROXY_TARGET: 'http://127.0.0.1:9', VITE_GOOGLE_CLIENT_ID: '' },
    },
    {
      command: `npx vite --config e2e/devServer.config.ts --port ${DEV_PORT} --strictPort`,
      url: `http://localhost:${DEV_PORT}/login`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: { GATEWAY_PROXY_TARGET: 'http://127.0.0.1:9', VITE_GOOGLE_CLIENT_ID: 'e2e-client-id' },
    },
  ],
});
