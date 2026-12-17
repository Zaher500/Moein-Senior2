import { useSyncExternalStore } from 'react';

// Language and theme, saved per device (the backend has no preferences endpoint).
// The inline script in index.html applies the same rules before first paint: keep them in sync.

export type ThemeChoice = 'system' | 'light' | 'dark';
export type Language = 'ar' | 'en';
export interface Preferences {
  theme: ThemeChoice;
  lang: Language;
}

export const PREFS_KEY = 'moein.prefs';
export const DEFAULT_PREFS: Preferences = { theme: 'system', lang: 'ar' };

const DARK_QUERY = '(prefers-color-scheme: dark)';

export function parsePreferences(raw: string | null): Preferences {
  let value: unknown;
  try {
    value = raw ? JSON.parse(raw) : null;
  } catch {
    return { ...DEFAULT_PREFS };
  }
  const obj = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  return {
    theme: obj.theme === 'light' || obj.theme === 'dark' ? obj.theme : 'system',
    lang: obj.lang === 'en' ? 'en' : 'ar',
  };
}

function readStorage(): string | null {
  try {
    return localStorage.getItem(PREFS_KEY);
  } catch {
    return null; // storage blocked (privacy mode): fall back to defaults
  }
}

function systemPrefersDark(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia(DARK_QUERY).matches;
}

export function resolveTheme(choice: ThemeChoice, systemDark: boolean): 'light' | 'dark' {
  if (choice === 'system') return systemDark ? 'dark' : 'light';
  return choice;
}

export function applyPreferences(prefs: Preferences, root: HTMLElement = document.documentElement): void {
  root.lang = prefs.lang;
  root.dir = prefs.lang === 'ar' ? 'rtl' : 'ltr';
  root.setAttribute('data-theme', resolveTheme(prefs.theme, systemPrefersDark()));
}

// Tiny external store so React components re-render on change.
let current: Preferences = parsePreferences(readStorage());
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function getPreferences(): Preferences {
  return current;
}

export function setPreferences(patch: Partial<Preferences>): void {
  current = { ...current, ...patch };
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(current));
  } catch {
    // Not saved, but still applied for this visit.
  }
  applyPreferences(current);
  emit();
}

export function subscribePreferences(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function usePreferences(): Preferences {
  return useSyncExternalStore(subscribePreferences, getPreferences);
}

/** Follows OS theme changes (when "system" is chosen) and changes made in other tabs. */
export function startPreferenceSync(): () => void {
  const media = typeof window.matchMedia === 'function' ? window.matchMedia(DARK_QUERY) : null;
  const onSystemChange = () => {
    if (current.theme === 'system') applyPreferences(current);
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key !== PREFS_KEY) return;
    current = parsePreferences(event.newValue);
    applyPreferences(current);
    emit();
  };
  media?.addEventListener('change', onSystemChange);
  window.addEventListener('storage', onStorage);
  applyPreferences(current);
  return () => {
    media?.removeEventListener('change', onSystemChange);
    window.removeEventListener('storage', onStorage);
  };
}

/** Test helper: reload state from storage. */
export function resetPreferencesForTests(): void {
  current = parsePreferences(readStorage());
  emit();
}
