// What the study plan pages keep in this browser, per student (localStorage). A small module of its own: logout
// and the shell read it on every page, without the plans' code.
//   moein.plan.draft.<student>   the choices for a new plan. Goes at logout, and when the plan is ready
//   moein.plan.later.<student>   "Not now" to rearranging a plan: which plan, and on which day
//   moein.plan.making.<student>  the plan that is being made. Stays after logout, so nobody loses it

import type { PlanDraft } from './draft';

const DRAFT = 'moein.plan.draft.';
const MAKING = 'moein.plan.making.';
const LATER = 'moein.plan.later.';

/** There is one at a time. */
export interface MakingPlan {
  /** Without it: the request was sent, and its answer never came. */
  jobId?: string;
  /** When it was asked for. */
  at: number;
  lectures: number;
  start: string;
  courseIds: string[];
  /** The plans that were there before. A new one among them is this one. */
  before: string[];
  /** It ended without a plan, and the student was told. */
  over?: true;
}

/** What could not be written: storage is blocked or full. Remembered until the page is closed. */
const unsaved = new Map<string, string | null>();

function get(key: string): string | null {
  if (unsaved.has(key)) return unsaved.get(key)!;
  try {
    return localStorage.getItem(key);
  } catch {
    return null; // storage is blocked
  }
}

function set(key: string, value: unknown) {
  const text = value === null ? null : JSON.stringify(value);
  try {
    if (text === null) localStorage.removeItem(key);
    else localStorage.setItem(key, text);
    unsaved.delete(key);
  } catch {
    unsaved.set(key, text);
  }
}

function parse<T>(text: string | null): T | null {
  try {
    return JSON.parse(text ?? 'null') as T | null;
  } catch {
    return null;
  }
}

export const readDraft = (userId: string) => parse<PlanDraft>(get(DRAFT + userId));
export const writeDraft = (userId: string, draft: PlanDraft | null) => set(DRAFT + userId, draft);

type Later = Record<string, string>;
const readLater = (userId: string) => parse<Later>(get(LATER + userId)) ?? {};
export const isLater = (userId: string, planId: string, today: string) => readLater(userId)[planId] === today;
/** Only today counts: what was said on other days goes. */
export const saveLater = (userId: string, planId: string, today: string) =>
  set(LATER + userId, { ...Object.fromEntries(Object.entries(readLater(userId)).filter(([, day]) => day === today)), [planId]: today });

const listeners = new Set<() => void>();
/** As text, so that it is the same as long as nothing changed. */
export const makingText = (userId: string) => get(MAKING + userId);
export const parseMaking = (text: string | null) => parse<MakingPlan>(text);
export const readMaking = (userId: string) => parseMaking(makingText(userId));
export function writeMaking(userId: string, making: MakingPlan | null) {
  set(MAKING + userId, making);
  listeners.forEach((listener) => listener());
}
/** Also hears of changes in other tabs. */
export function subscribeMaking(listener: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key.startsWith(MAKING)) listener();
  };
  listeners.add(listener);
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}
/** The account is deleted. */
export function forgetPlans(userId: string) {
  writeDraft(userId, null);
  set(LATER + userId, null);
  writeMaking(userId, null);
}
/** Something to wait for: the shell then loads the code that says when it is ready. */
export const isMaking = (userId: string) => {
  const making = readMaking(userId);
  return !!making && !making.over;
};
