import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_PREFS,
  PREFS_KEY,
  getPreferences,
  parsePreferences,
  resetPreferencesForTests,
  setPreferences,
  subscribePreferences,
} from './preferences';

beforeEach(() => resetPreferencesForTests());

describe('parsePreferences', () => {
  it('returns defaults for missing, broken or unknown values', () => {
    expect(parsePreferences(null)).toEqual(DEFAULT_PREFS);
    expect(parsePreferences('{oops')).toEqual(DEFAULT_PREFS);
    expect(parsePreferences('null')).toEqual(DEFAULT_PREFS);
    expect(parsePreferences('{"theme":"neon","lang":"fr"}')).toEqual(DEFAULT_PREFS);
  });

  it('keeps valid values', () => {
    expect(parsePreferences('{"theme":"dark","lang":"en"}')).toEqual({ theme: 'dark', lang: 'en' });
  });
});

describe('setPreferences', () => {
  it('saves, applies to <html> and notifies subscribers', () => {
    const listener = vi.fn();
    const unsubscribe = subscribePreferences(listener);

    setPreferences({ lang: 'en', theme: 'dark' });

    expect(JSON.parse(localStorage.getItem(PREFS_KEY)!)).toEqual({ lang: 'en', theme: 'dark' });
    expect(document.documentElement.lang).toBe('en');
    expect(document.documentElement.dir).toBe('ltr');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(getPreferences()).toEqual({ lang: 'en', theme: 'dark' });

    setPreferences({ lang: 'ar' });
    expect(document.documentElement.dir).toBe('rtl');
    expect(getPreferences().theme).toBe('dark');
    unsubscribe();
  });

  it('resolves "system" from the OS setting', () => {
    window.matchMedia = ((query: string) => ({ matches: query.includes('dark') })) as typeof window.matchMedia;
    setPreferences({ theme: 'system' });
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
  });
});
