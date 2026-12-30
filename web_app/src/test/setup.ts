import '@testing-library/jest-dom/vitest';
import { cleanup, configure } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, vi } from 'vitest';
import { connectApiToSession, resetSessionForTests } from '../features/auth/session';
import { clearPendingSignup } from '../features/auth/pendingSignup';
import { conversationDeletes } from '../features/assistant/conversationDeletes';
import { sendStore } from '../features/assistant/sendStore';
import { lectureWatch } from '../features/courses/lectureWatch';
import { pendingDeletes } from '../features/courses/pendingDeletes';
import { readHere } from '../features/notifications/readHere';
import { recordingDeletes } from '../features/recordings/recordingDeletes';
import { attemptStore } from '../features/quizzes/attemptStore';
import { resetPreferencesForTests } from '../theme/preferences';
import { resetCourseDb } from './msw/courses';
import { server } from './msw/server';

// findBy*/waitFor wait up to 3 s (default 1 s). The first test of a file loads route chunks
// and the lazy Markdown renderer cold, which took just over 1 s on a busy machine.
configure({ asyncUtilTimeout: 3000 });

// jsdom has <dialog> but not showModal()/close(). Enough of them for our Dialog: the open
// attribute (which puts the dialog in the accessibility tree) and the "close" event.
// Escape is simulated in tests by firing "cancel" on the dialog.
if (typeof HTMLDialogElement !== 'undefined' && !HTMLDialogElement.prototype.showModal) {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    if (!this.hasAttribute('open')) return;
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
}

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
  resetCourseDb();
  pendingDeletes.cancelAll(); // lecture deletes still in their undo window
  lectureWatch.reset(); // lectures watched during the test (and its pending "ready" toast)
  conversationDeletes.cancelAll();
  sendStore.reset(); // questions being sent, drafts
  attemptStore.reset(); // quiz answers being saved
  recordingDeletes.cancelAll();
  readHere.reset(); // notifications marked as read
  resetSessionForTests();
  clearPendingSignup();
  vi.useRealTimers();
  localStorage.clear();
  sessionStorage.clear();
  resetPreferencesForTests(); // back to the defaults (Arabic, system theme) for the next test
});
