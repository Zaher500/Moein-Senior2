import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createUploadProgress } from './uploadProgress';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const after = (ms: number) => vi.advanceTimersByTimeAsync(ms);

it('a tiny file, sent at once: the bar still moves from 0 to the end, then it is being checked', async () => {
  const progress = createUploadProgress();
  const seen: number[] = [];
  progress.subscribe(() => seen.push(progress.get().percent));
  progress.onProgress(10, 10);
  progress.onBodySent();
  await after(100);
  expect(progress.get().stage).toBe('sending');
  await after(500);
  expect(progress.get()).toEqual({ stage: 'checking', percent: 100 });
  expect(seen.length).toBeGreaterThan(15);
  expect(Math.max(...seen.map((percent, i) => percent - (seen[i - 1] ?? 0)))).toBeLessThan(6);
});

it('is never ahead of the file, and stands where the file stands', async () => {
  const progress = createUploadProgress();
  progress.onProgress(30, 100);
  await after(5000);
  expect(progress.get()).toEqual({ stage: 'sending', percent: 30 });
  expect(progress.sent).toBe(false);
});

it('answered before the bar is at the end: straight to the check mark', async () => {
  const progress = createUploadProgress();
  const stages = new Set<string>();
  progress.subscribe(() => stages.add(progress.get().stage));
  progress.onBodySent();
  void progress.finish();
  await after(1200);
  expect([...stages]).toEqual(['sending', 'done']);
});

it('the end waits for the bar, then for the check mark, and not longer', async () => {
  const progress = createUploadProgress();
  progress.onBodySent();
  let over = false;
  void progress.finish().then(() => (over = true));
  await after(650);
  expect([progress.get().stage, over]).toEqual(['done', false]);
  await after(500);
  expect(over).toBe(true);
});

it('a tab in the background draws no frames: it ends all the same', async () => {
  vi.stubGlobal('requestAnimationFrame', () => 1);
  const progress = createUploadProgress();
  progress.onBodySent();
  void progress.finish();
  await after(600);
  expect(progress.get().stage).toBe('done');
});

it('lost before it was all sent: nothing to wait for', async () => {
  const progress = createUploadProgress();
  progress.onProgress(1, 2);
  await expect(progress.settled()).resolves.toBeUndefined();
});

it('with reduced motion the bar shows the real number at once', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  const progress = createUploadProgress();
  progress.onProgress(1, 2);
  expect(progress.get().percent).toBe(50);
});
