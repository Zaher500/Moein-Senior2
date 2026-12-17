import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, vi } from 'vitest';
import { connectApiToSession, resetSessionForTests } from '../features/auth/session';
import { clearPendingSignup } from '../features/auth/pendingSignup';
import { resetPreferencesForTests } from '../theme/preferences';
import { server } from './msw/server';

// Any request without a handler fails the test, so nothing reaches a real backend.
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterAll(() => server.close());

// jsdom has no matchMedia. Default: light OS theme, no reduced-motion request.
beforeEach(() => {
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList;
  connectApiToSession();
});

afterEach(() => {
  cleanup(); // Vitest globals are off, so RTL's auto-cleanup does not register itself.
  server.resetHandlers();
  resetSessionForTests();
  clearPendingSignup();
  vi.useRealTimers();
  localStorage.clear();
  sessionStorage.clear();
  resetPreferencesForTests(); // back to the defaults (Arabic, system theme) for the next test
});
