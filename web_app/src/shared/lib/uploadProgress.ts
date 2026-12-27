import { useSyncExternalStore } from 'react';
import { prefersReducedMotion } from './motion';

// What the student sees of an upload. The number is the real one, but the bar moves to it smoothly: a tiny
// file is sent at once, and a bar that jumps from empty to full says nothing. It is never ahead of the file.

export interface UploadView {
  /** `checking`: all of it was sent, and nobody knows how long the answer takes. */
  stage: 'sending' | 'checking' | 'done';
  percent: number;
}

/** The bar needs at most this long to reach the end after the last byte. */
const SETTLE_MS = 600;
/** The check mark stays this long. */
const DONE_MS = 500;
/** Percent per ms: never faster, and slower near the real number. */
const FASTEST = 0.25;
const SLOWEST = 0.05;
const EASE_MS = 100;

export function createUploadProgress() {
  let real = 0;
  let after: 'checking' | 'done' | null = null;
  let view: UploadView = { stage: 'sending', percent: 0 };
  let frame = 0;
  let last = 0;
  const listeners = new Set<() => void>();
  let full: Array<() => void> = [];

  const show = (percent: number) => {
    const stage = percent >= 100 && after ? after : 'sending';
    if (stage !== view.stage || percent !== view.percent) {
      view = { stage, percent };
      listeners.forEach((listener) => listener());
    }
    if (stage !== 'sending') {
      full.forEach((resolve) => resolve());
      full = [];
    }
  };
  const step = (time: number) => {
    frame = 0;
    const ms = Math.min(50, Math.max(0, time - last));
    last = time;
    const left = real - view.percent;
    show(Math.min(real, view.percent + ms * Math.min(FASTEST, Math.max(SLOWEST, left / EASE_MS))));
    if (view.percent < real) frame = requestAnimationFrame(step);
  };
  const follow = () => {
    if (prefersReducedMotion()) return show(real);
    if (frame) return;
    if (view.percent >= real) return show(view.percent);
    last = performance.now();
    frame = requestAnimationFrame(step);
  };
  /** The bar is at the end. Not only frames: a tab in the background has none. */
  const settled = async () => {
    if (!after || view.stage !== 'sending') return;
    await new Promise<void>((resolve) => {
      full.push(resolve);
      setTimeout(show, SETTLE_MS, 100);
    });
  };

  return {
    get: () => view,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** All of it has left this device. */
    get sent() {
      return !!after;
    },
    onProgress(loaded: number, total: number) {
      if (after || !total) return;
      real = Math.max(real, Math.min(100, (loaded / total) * 100));
      follow();
    },
    onBodySent() {
      real = 100;
      after = 'checking';
      follow();
    },
    settled,
    /** The server said yes: the check mark, for a moment. */
    async finish() {
      // Answered before the bar got there: straight to the check mark, without a glimpse of "checking".
      after = 'done';
      real = 100;
      follow();
      await settled();
      await new Promise((resolve) => setTimeout(resolve, DONE_MS));
    },
  };
}
export type UploadProgress = ReturnType<typeof createUploadProgress>;

export const useUpload = (progress: UploadProgress) => useSyncExternalStore(progress.subscribe, progress.get);
