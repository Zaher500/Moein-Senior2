import { describe, expect, it } from 'vitest';
import ar from './locales/ar.json';
import en from './locales/en.json';
import assistantAr from '../features/assistant/locales/ar.json';
import assistantEn from '../features/assistant/locales/en.json';
import quizzesAr from '../features/quizzes/locales/ar.json';
import quizzesEn from '../features/quizzes/locales/en.json';
import quizFormsAr from '../features/quizzes/locales/forms.ar.json';
import quizFormsEn from '../features/quizzes/locales/forms.en.json';
import progressAr from '../features/progress/locales/ar.json';
import progressEn from '../features/progress/locales/en.json';
import plansAr from '../features/plans/locales/ar.json';
import plansEn from '../features/plans/locales/en.json';
import newPlanAr from '../features/plans/locales/new.ar.json';
import newPlanEn from '../features/plans/locales/new.en.json';
import settingsAr from '../features/settings/locales/ar.json';
import settingsEn from '../features/settings/locales/en.json';
import notificationsAr from '../features/notifications/locales/ar.json';
import notificationsEn from '../features/notifications/locales/en.json';
import recordingsAr from '../features/recordings/locales/ar.json';
import recordingsEn from '../features/recordings/locales/en.json';
import homeAr from '../features/home/locales/ar.json';
import homeEn from '../features/home/locales/en.json';
import adminAr from '../features/admin/locales/ar.json';
import adminEn from '../features/admin/locales/en.json';
import adminLogsAr from '../features/admin/locales/logs.ar.json';
import authAr from '../features/auth/locales/ar.json';
import authEn from '../features/auth/locales/en.json';
import googleAr from '../features/auth/locales/google.ar.json';
import googleEn from '../features/auth/locales/google.en.json';
import resetAr from '../features/auth/locales/reset.ar.json';
import resetEn from '../features/auth/locales/reset.en.json';
import devAr from '../features/dev/locales/ar.json';
import adminLogsEn from '../features/admin/locales/logs.en.json';
import devEn from '../features/dev/locales/en.json';

function flatten(obj: object, prefix = ''): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === 'object') Object.assign(out, flatten(value, path));
    else out[path] = value;
  }
  return out;
}

// Main strings plus the assistant's, the quiz pages', progress, study plans, settings, the bell's, recordings', the home page's and the dev-only styleguide's (merged into the same namespace at runtime).
const flatAr = { ...flatten(ar), ...flatten(assistantAr), ...flatten(quizzesAr), ...flatten(quizFormsAr), ...flatten(progressAr), ...flatten(plansAr), ...flatten(newPlanAr), ...flatten(settingsAr), ...flatten(notificationsAr), ...flatten(recordingsAr), ...flatten(homeAr), ...flatten(adminAr), ...flatten(adminLogsAr), ...flatten(authAr), ...flatten(googleAr), ...flatten(resetAr), ...flatten(devAr) };
const flatEn = { ...flatten(en), ...flatten(assistantEn), ...flatten(quizzesEn), ...flatten(quizFormsEn), ...flatten(progressEn), ...flatten(plansEn), ...flatten(newPlanEn), ...flatten(settingsEn), ...flatten(notificationsEn), ...flatten(recordingsEn), ...flatten(homeEn), ...flatten(adminEn), ...flatten(adminLogsEn), ...flatten(authEn), ...flatten(googleEn), ...flatten(resetEn), ...flatten(devEn) };

function placeholders(text: unknown): string[] {
  return [...String(text).matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1]).sort();
}

describe('translations', () => {
  it('ar and en have exactly the same keys', () => {
    expect(Object.keys(flatAr).sort()).toEqual(Object.keys(flatEn).sort());
  });

  it('every value is a non-empty string', () => {
    for (const [key, value] of Object.entries({ ...flatAr, ...flatEn })) {
      expect(typeof value === 'string' && value.trim().length > 0, key).toBe(true);
    }
  });

  it('uses the same {{placeholders}} in both languages', () => {
    for (const key of Object.keys(flatAr)) {
      expect(placeholders(flatAr[key]), key).toEqual(placeholders(flatEn[key]));
    }
  });

  it('Arabic: a percentage has its sign on the same side everywhere (isolated, so the words around it do not turn it)', () => {
    for (const [key, value] of Object.entries(flatAr)) expect(String(value).replace(/\u2066\{\{\w+\}\}%\u2069/g, ''), key).not.toContain('%');
  });

  it('the strings of the lazy chunks (assistant, quizzes, progress, study plans, settings, the bell, recordings, home, Google login) never collide with the main bundle or each other', () => {
    const main = Object.keys(flatten(ar));
    const lazy = [assistantAr, quizzesAr, quizFormsAr, progressAr, plansAr, newPlanAr, settingsAr, notificationsAr, recordingsAr, homeAr, adminAr, authAr, googleAr, resetAr].flatMap((texts) => Object.keys(flatten(texts)));
    expect(lazy.filter((key, i) => main.includes(key) || lazy.indexOf(key) !== i)).toEqual([]);
  });

  it('dev-only strings never collide with (or leak into) the main bundle', () => {
    const main = Object.keys(flatten(ar));
    expect(Object.keys(flatten(devAr)).filter((key) => main.includes(key))).toEqual([]);
    expect(main.some((key) => key.startsWith('styleguide.'))).toBe(false);
  });

  it('Arabic: no mark between lam and alef (the lam-alef ligature breaks in Readex Pro: أهلاً, not أهلًا)', () => {
    // A harakah or tanween (U+064B–U+0652) after ل and before ا/أ/إ/آ splits لا into two letters in
    // the headline font. The mark belongs after the alef.
    const broken = Object.entries(flatAr).filter(([, text]) => /\u0644[\u064B-\u0652]+[\u0627\u0623\u0625\u0622]/.test(String(text)));
    expect(broken).toEqual([]);
  });

  it('Arabic: one tanween spelling, after the alef (جداً, قريباً, أهلاً; never جدًا)', () => {
    // Fathatan (U+064B, with or without a shadda) directly before the alef is the other convention.
    const otherSpelling = Object.entries(flatAr).filter(([, text]) => /\u064B\u0651?\u0627/.test(String(text)));
    expect(otherSpelling).toEqual([]);
  });
});
