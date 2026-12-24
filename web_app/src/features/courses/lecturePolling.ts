import type { LectureStatus } from './api';

// Checks PROCESSING lectures until they are READY or FAILED. Only GET /api/lectures/<id>/ moves a
// lecture to READY (it asks the Summarizer), so each lecture has to be asked one by one.
//
// - One queue: one request at a time, at most ROUND_SIZE per round.
// - Never-checked lectures go first, so every PROCESSING lecture is checked once on page open.
// - After that, the gap depends on the lecture's age at its last check (young ones change soon).
// - A check made when the lecture was LATE_AFTER_MS old or more that still says PROCESSING makes it
//   Stuck, shown as late ("Delayed"): the row and the lecture page offer "Check again" and "Upload
//   again", and the automatic checks go on (every 30 s), so a summary that is ready later is found.
// - A check made at STUCK_AFTER_MS or later that still says PROCESSING: no more automatic checks.
// - Failed checks back off (2 s, 4 s … 60 s) and do not count as a check. After MAX_FAILED_CHECKS
//   failures in a row for one lecture, its automatic checks stop and the row offers "Check again".
//   A successful check resets the count.
// - Nothing runs while the tab is hidden.

export const ROUND_SIZE = 3;
/** From this age a check that still says PROCESSING shows the lecture as late. */
export const LATE_AFTER_MS = 10 * 60_000;
/** From this age a check that still says PROCESSING is the last automatic one. */
export const STUCK_AFTER_MS = 30 * 60_000;
export const MAX_FAILED_CHECKS = 3;
const MIN_ROUND_GAP_MS = 1_000;
const MAX_BACKOFF_MS = 60_000;

/** Gap between automatic checks for a lecture of this age; null when it is no longer re-checked. */
export function checkInterval(ageMs: number): number | null {
  if (ageMs < 2 * 60_000) return 5_000;
  if (ageMs < 10 * 60_000) return 15_000;
  if (ageMs < STUCK_AFTER_MS) return 30_000;
  return null;
}

export interface Pollable {
  id: string;
  /** Upload time, ms since epoch. */
  createdAt: number;
}

/**
 * The lectures to check now (never-checked first, at most ROUND_SIZE), and when the next round
 * should start (null: nothing left to check automatically).
 */
export function planRound(
  items: readonly Pollable[],
  lastChecked: ReadonlyMap<string, number>,
  now: number,
): { due: string[]; nextAt: number | null } {
  const dueAt = (item: Pollable) => {
    const last = lastChecked.get(item.id);
    if (last === undefined) return -Infinity;
    const interval = checkInterval(last - item.createdAt);
    return interval === null ? Infinity : last + interval;
  };
  const queue = items
    .map((item) => ({ id: item.id, at: dueAt(item) }))
    .filter((entry) => entry.at !== Infinity)
    // Not a.at - b.at: two never-checked lectures (-Infinity each) would give NaN.
    .sort((a, b) => (a.at === b.at ? 0 : a.at < b.at ? -1 : 1));
  const due = queue
    .filter((entry) => entry.at <= now)
    .slice(0, ROUND_SIZE)
    .map((entry) => entry.id);
  // After a round: the earliest due time of any lecture, but not sooner than the gap.
  if (queue.length === 0) return { due, nextAt: null };
  return { due, nextAt: Math.max(queue[0].at, now + MIN_ROUND_GAP_MS) };
}

/** Asks the backend; resolves with the current status, throws when the check failed. */
export type CheckLecture = (id: string) => Promise<LectureStatus>;

interface PollerDeps {
  check?: CheckLecture;
  /** A check ended or was reset (what isStuck() or checkFailed() return may have changed). */
  onChange: () => void;
  isHidden?: () => boolean;
  now?: () => number;
}

export class LecturePoller {
  private items: Pollable[] = [];
  private readonly lastChecked = new Map<string, number>();
  private readonly confirmed = new Set<string>();
  /** Failed checks in a row, per lecture. */
  private readonly failedChecks = new Map<string, number>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running = false;
  private stopped = false;
  private failures = 0;
  private readonly deps: Required<Omit<PollerDeps, 'check'>>;
  private check: CheckLecture | undefined;

  constructor({ check, ...deps }: PollerDeps) {
    this.deps = { isHidden: () => document.hidden, now: () => Date.now(), ...deps };
    this.check = check;
  }

  /** Replaces the check (a React hook passes a fresh one on every render). */
  setCheck(check: CheckLecture) {
    this.check = check;
  }

  /** The PROCESSING lectures right now. Others are forgotten. */
  setItems(items: readonly Pollable[]) {
    this.items = [...items];
    const ids = new Set(items.map((i) => i.id));
    for (const id of [...this.lastChecked.keys()]) if (!ids.has(id)) this.lastChecked.delete(id);
    for (const id of [...this.confirmed]) if (!ids.has(id)) this.confirmed.delete(id);
    for (const id of [...this.failedChecks.keys()]) if (!ids.has(id)) this.failedChecks.delete(id);
    this.schedule(0);
  }

  /** "Check again": treat it as never checked and check it next. */
  checkNow(id: string) {
    this.lastChecked.delete(id);
    this.confirmed.delete(id);
    this.failedChecks.delete(id);
    this.deps.onChange();
    this.schedule(0);
  }

  /**
   * Stuck (shown as late): a check on this visit, made when the lecture was 10 min old or more, still
   * said PROCESSING. Until it was 30 min old at a check, it is still checked automatically.
   */
  isStuck(id: string): boolean {
    const item = this.items.find((i) => i.id === id);
    const last = this.lastChecked.get(id);
    return item !== undefined && last !== undefined && this.confirmed.has(id) && last - item.createdAt >= LATE_AFTER_MS;
  }

  /** The last MAX_FAILED_CHECKS checks of this lecture failed: no more automatic checks. */
  checkFailed(id: string): boolean {
    return (this.failedChecks.get(id) ?? 0) >= MAX_FAILED_CHECKS;
  }

  /** The lectures that are still checked automatically. */
  private pollable(): Pollable[] {
    return this.items.filter((i) => !this.checkFailed(i.id));
  }

  /** The tab became visible again. */
  resume() {
    this.schedule(0);
  }

  /** Start (or restart after stop()). */
  start() {
    this.stopped = false;
    this.schedule(0);
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
  }

  private schedule(delayMs: number) {
    if (this.stopped) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.round(), delayMs);
  }

  private async round() {
    const check = this.check;
    if (this.running || this.stopped || !check || this.deps.isHidden()) return;
    this.running = true;
    let failed = false;
    for (const id of planRound(this.pollable(), this.lastChecked, this.deps.now()).due) {
      if (this.stopped) break;
      if (!this.items.some((i) => i.id === id)) continue;
      try {
        const status = await check(id);
        this.failedChecks.delete(id);
        this.lastChecked.set(id, this.deps.now());
        if (status === 'PROCESSING') this.confirmed.add(id);
        else this.items = this.items.filter((i) => i.id !== id);
      } catch {
        failed = true;
        this.failedChecks.set(id, (this.failedChecks.get(id) ?? 0) + 1);
      }
      this.deps.onChange();
    }
    this.running = false;
    if (this.stopped) return;

    this.failures = failed ? this.failures + 1 : 0;
    const now = this.deps.now();
    const { nextAt } = planRound(this.pollable(), this.lastChecked, now);
    if (nextAt === null) return;
    let delay = nextAt - now;
    if (this.failures > 0) delay = Math.max(delay, Math.min(MAX_BACKOFF_MS, 1_000 * 2 ** this.failures));
    this.schedule(delay);
  }
}
