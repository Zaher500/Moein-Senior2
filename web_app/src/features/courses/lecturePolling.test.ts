import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LectureStatus } from './api';
import { LATE_AFTER_MS, LecturePoller, MAX_FAILED_CHECKS, ROUND_SIZE, STUCK_AFTER_MS, checkInterval, planRound, type Pollable } from './lecturePolling';

const MIN = 60_000;
const NOW = Date.UTC(2026, 11, 20, 12, 0, 0);
const lecture = (id: string, ageMs: number): Pollable => ({ id, createdAt: NOW - ageMs });

describe('checkInterval', () => {
  it('checks young lectures often, older ones less, and stops at 30 minutes', () => {
    expect(checkInterval(30_000)).toBe(5_000);
    expect(checkInterval(5 * MIN)).toBe(15_000);
    expect(checkInterval(20 * MIN)).toBe(30_000);
    expect(checkInterval(STUCK_AFTER_MS)).toBeNull();
  });
});

describe('planRound', () => {
  it('checks never-checked lectures first, at most 3 per round, whatever their age', () => {
    const items = [lecture('a', 1 * MIN), lecture('b', 3 * 60 * MIN), lecture('c', 40 * MIN), lecture('d', 10_000), lecture('e', 2 * MIN)];
    const checked = new Map([['a', NOW - 1_000]]);
    const plan = planRound(items, checked, NOW);
    expect(plan.due).toEqual(['b', 'c', 'd']);
    expect(plan.due).toHaveLength(ROUND_SIZE);
    // 'e' is still due now: the next round comes after the 1 s gap.
    expect(plan.nextAt).toBe(NOW + 1_000);
  });

  it('waits for the interval that fits the age at the last check', () => {
    const items = [lecture('young', 1 * MIN), lecture('mid', 5 * MIN)];
    const checked = new Map([
      ['young', NOW - 2_000],
      ['mid', NOW - 2_000],
    ]);
    expect(planRound(items, checked, NOW)).toEqual({ due: [], nextAt: NOW + 3_000 });
    expect(planRound(items, checked, NOW + 3_000).due).toEqual(['young']);
  });

  it('never re-checks a lecture that was 30 min or older at its last check', () => {
    const items = [lecture('old', 31 * MIN)];
    expect(planRound(items, new Map([['old', NOW - 1_000]]), NOW)).toEqual({ due: [], nextAt: null });
  });

  it('checks once more after a lecture crosses 30 minutes, so Stuck rests on a check made at that age', () => {
    const items = [lecture('x', 29.9 * MIN)];
    const checked = new Map([['x', NOW]]);
    const later = NOW + 30_000;
    expect(planRound(items, checked, later).due).toEqual(['x']);
  });
});

describe('LecturePoller', () => {
  let hidden = false;
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
    hidden = false;
  });
  afterEach(() => vi.useRealTimers());

  function setup(answer: (id: string) => Promise<LectureStatus>) {
    const calls: string[] = [];
    let inFlight = 0;
    let maxInFlight = 0;
    const poller = new LecturePoller({
      check: async (id) => {
        calls.push(id);
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        try {
          return await answer(id);
        } finally {
          inFlight -= 1;
        }
      },
      onChange: () => {},
      isHidden: () => hidden,
    });
    return { poller, calls, maxInFlight: () => maxInFlight };
  }

  const slow = (status: LectureStatus) => () => new Promise<LectureStatus>((resolve) => setTimeout(() => resolve(status), 200));

  it('checks one at a time, 3 per round, then the rest', async () => {
    const { poller, calls, maxInFlight } = setup(slow('PROCESSING'));
    poller.setItems(['a', 'b', 'c', 'd', 'e'].map((id) => lecture(id, 40 * MIN)));
    poller.start();
    await vi.advanceTimersByTimeAsync(700);
    expect(calls).toEqual(['a', 'b', 'c']);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(calls).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(maxInFlight()).toBe(1);
    // All were 30+ min old and still PROCESSING: Stuck, and no more automatic checks.
    expect(['a', 'b', 'c', 'd', 'e'].every((id) => poller.isStuck(id))).toBe(true);
    await vi.advanceTimersByTimeAsync(10 * MIN);
    expect(calls).toHaveLength(5);
    poller.stop();
  });

  it('is not Stuck before a check on this visit, or when the check failed', async () => {
    let fail = true;
    const { poller } = setup(async () => {
      if (fail) throw new Error('network');
      return 'PROCESSING';
    });
    poller.setItems([lecture('old', 3 * 60 * MIN)]);
    expect(poller.isStuck('old')).toBe(false);
    poller.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(poller.isStuck('old')).toBe(false);
    fail = false;
    await vi.advanceTimersByTimeAsync(2_000); // backoff after one failure
    expect(poller.isStuck('old')).toBe(true);
    poller.stop();
  });

  it('backs off after failed checks (2 s, 4 s) and stops after 3 failures in a row', async () => {
    const { poller, calls } = setup(async () => {
      throw new Error('503');
    });
    poller.setItems([lecture('a', 1 * MIN)]);
    poller.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1_999);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toHaveLength(2);
    expect(poller.checkFailed('a')).toBe(false);
    await vi.advanceTimersByTimeAsync(4_000);
    expect(calls).toHaveLength(MAX_FAILED_CHECKS);
    expect(poller.checkFailed('a')).toBe(true);
    expect(poller.isStuck('a')).toBe(false);
    await vi.advanceTimersByTimeAsync(30 * MIN);
    expect(calls).toHaveLength(MAX_FAILED_CHECKS);
    poller.stop();
  });

  it('an old PROCESSING lecture whose checks fail is "check failed", never Stuck', async () => {
    const { poller, calls } = setup(async () => {
      throw new Error('timeout');
    });
    poller.setItems([lecture('old', 3 * 60 * MIN)]);
    poller.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toEqual(['old']);
    expect(poller.isStuck('old')).toBe(false);
    expect(poller.checkFailed('old')).toBe(false);
    await vi.advanceTimersByTimeAsync(6_000);
    expect(calls).toHaveLength(3);
    expect(poller.checkFailed('old')).toBe(true);
    expect(poller.isStuck('old')).toBe(false);
    poller.stop();
  });

  it('a successful check resets the failure count', async () => {
    const answers: (LectureStatus | Error)[] = [new Error('x'), new Error('x'), 'PROCESSING', new Error('x'), new Error('x')];
    const { poller, calls } = setup(async () => {
      const next = answers.shift() ?? 'PROCESSING';
      if (next instanceof Error) throw next;
      return next;
    });
    poller.setItems([lecture('a', 1 * MIN)]);
    poller.start();
    await vi.advanceTimersByTimeAsync(0); // fail 1
    await vi.advanceTimersByTimeAsync(2_000); // fail 2
    await vi.advanceTimersByTimeAsync(4_000); // success
    expect(calls).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(5_000); // fail 1
    await vi.advanceTimersByTimeAsync(5_000); // fail 2 (after the 2 s backoff, at the 5 s interval)
    expect(calls).toHaveLength(5);
    expect(poller.checkFailed('a')).toBe(false);
    await vi.advanceTimersByTimeAsync(5_000); // success again
    expect(calls).toHaveLength(6);
    expect(poller.checkFailed('a')).toBe(false);
    poller.stop();
  });

  it('"Check again" after 3 failures checks at once with a fresh count', async () => {
    let fail = true;
    const { poller, calls } = setup(async () => {
      if (fail) throw new Error('network');
      return 'PROCESSING';
    });
    poller.setItems([lecture('a', 1 * MIN), lecture('b', 1 * MIN)]);
    poller.start();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(poller.checkFailed('a') && poller.checkFailed('b')).toBe(true);
    const before = calls.length;
    fail = false;
    poller.checkNow('a');
    expect(poller.checkFailed('a')).toBe(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.slice(before)).toEqual(['a']);
    // b stays stopped until its own "Check again".
    expect(poller.checkFailed('b')).toBe(true);
    poller.stop();
  });

  it('stops checking a lecture once it is READY or FAILED', async () => {
    const { poller, calls } = setup(async (id) => (id === 'a' ? 'READY' : 'PROCESSING'));
    poller.setItems([lecture('a', 1 * MIN), lecture('b', 1 * MIN)]);
    poller.start();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(calls).toEqual(['a', 'b', 'b']);
    poller.stop();
  });

  it('pauses while the tab is hidden and catches up when it is shown', async () => {
    const { poller, calls } = setup(async () => 'PROCESSING');
    hidden = true;
    poller.setItems([lecture('a', 1 * MIN)]);
    poller.start();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls).toEqual([]);
    hidden = false;
    poller.resume();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toEqual(['a']);
    poller.stop();
  });

  it('late from a check made at 10 minutes: a check just before says Processing, one just after says late', async () => {
    const { poller } = setup(async () => 'PROCESSING');
    poller.setItems([lecture('before', LATE_AFTER_MS - 1_000), lecture('after', LATE_AFTER_MS)]);
    poller.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(poller.isStuck('before')).toBe(false);
    expect(poller.isStuck('after')).toBe(true);
    poller.stop();
  });

  it('a late lecture is still checked (every 30 s) until a check made at 30 minutes, then never again', async () => {
    const ages: number[] = [];
    const created = NOW - (LATE_AFTER_MS - 10_000); // 9 min 50 s old
    const { poller } = setup(async () => {
      ages.push(Date.now() - created);
      return 'PROCESSING';
    });
    poller.setItems([{ id: 'x', createdAt: created }]);
    poller.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(poller.isStuck('x')).toBe(false); // checked at 9:50
    await vi.advanceTimersByTimeAsync(15_000);
    expect(ages.at(-1)).toBe(LATE_AFTER_MS + 5_000); // checked at 10:05: late
    expect(poller.isStuck('x')).toBe(true);
    await vi.advanceTimersByTimeAsync(60 * MIN);
    // After 10 min, one check every 30 s; the last one made at 30 min or a little later.
    expect(ages.slice(1).every((age, i, all) => i === 0 || age - all[i - 1] === 30_000)).toBe(true);
    expect(ages.at(-1)).toBeGreaterThanOrEqual(STUCK_AFTER_MS);
    expect(ages.at(-1)).toBeLessThan(STUCK_AFTER_MS + 30_000);
    expect(ages.at(-2)).toBeLessThan(STUCK_AFTER_MS);
    expect(poller.isStuck('x')).toBe(true);
    poller.stop();
  });

  it('a late lecture that turns READY at a later automatic check is no longer late (and no longer checked)', async () => {
    let status: LectureStatus = 'PROCESSING';
    const { poller, calls } = setup(async () => status);
    poller.setItems([lecture('x', 12 * MIN)]);
    poller.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(poller.isStuck('x')).toBe(true);
    status = 'READY';
    await vi.advanceTimersByTimeAsync(30_000);
    expect(calls).toEqual(['x', 'x']);
    expect(poller.isStuck('x')).toBe(false);
    await vi.advanceTimersByTimeAsync(30 * MIN);
    expect(calls).toHaveLength(2);
    poller.stop();
  });

  it('"Check again" checks a Stuck lecture at once', async () => {
    const { poller, calls } = setup(async () => 'PROCESSING');
    poller.setItems([lecture('old', 40 * MIN)]);
    poller.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(poller.isStuck('old')).toBe(true);
    poller.checkNow('old');
    expect(poller.isStuck('old')).toBe(false); // shows Processing while it is checked again
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toEqual(['old', 'old']);
    expect(poller.isStuck('old')).toBe(true);
    poller.stop();
  });

  it('does nothing after stop()', async () => {
    const { poller, calls } = setup(async () => 'PROCESSING');
    poller.setItems([lecture('a', 1 * MIN)]);
    poller.start();
    poller.stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls).toEqual([]);
  });
});
