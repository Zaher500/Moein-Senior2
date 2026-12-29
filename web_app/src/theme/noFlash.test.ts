import { afterEach, describe, expect, it } from 'vitest';
import indexHtml from '../../index.html?raw';
import { SESSION_KEY } from '../features/auth/session';
import { PREFS_KEY, parsePreferences, resolveTheme } from './preferences';

// Runs the real inline script from index.html and checks it agrees with preferences.ts.

const script = indexHtml.match(/<script id="moein-prefs-boot">([\s\S]*?)<\/script>/)?.[1];

function runBootScript(systemDark = false, source = script!) {
  window.matchMedia = ((query: string) => ({ matches: systemDark && query.includes('dark') })) as typeof window.matchMedia;
  new Function(source)();
  const html = document.documentElement;
  return { lang: html.lang, dir: html.dir, theme: html.getAttribute('data-theme') };
}

afterEach(() => {
  for (const link of document.head.querySelectorAll('link')) link.remove();
  const html = document.documentElement;
  html.lang = 'ar';
  html.dir = 'rtl';
  html.setAttribute('data-theme', 'light');
});

describe('no-flash boot script', () => {
  it('is present in index.html', () => {
    expect(script).toBeTruthy();
  });

  it.each([
    { stored: null, systemDark: false },
    { stored: null, systemDark: true },
    { stored: '{"lang":"en","theme":"dark"}', systemDark: false },
    { stored: '{"lang":"ar","theme":"light"}', systemDark: true },
    { stored: '{"lang":"en","theme":"system"}', systemDark: true },
    { stored: '{"lang":"fr","theme":"neon"}', systemDark: false },
    { stored: 'not json', systemDark: false },
  ])('matches preferences.ts for $stored (system dark: $systemDark)', ({ stored, systemDark }) => {
    if (stored !== null) localStorage.setItem(PREFS_KEY, stored);
    const result = runBootScript(systemDark);
    const expected = parsePreferences(stored);
    expect(result).toEqual({
      lang: expected.lang,
      dir: expected.lang === 'ar' ? 'rtl' : 'ltr',
      theme: resolveTheme(expected.theme, systemDark),
    });
  });

  it('adds the Arabic font preloads only when the language is Arabic', () => {
    // The build fills in the hashed file names (vite.config.ts); the source list is empty.
    expect(script).toContain('/*arabic-font-preloads*/ []');
    const built = script!.replace('/*arabic-font-preloads*/ []', '["/assets/a.woff2", "/assets/b.woff2"]');
    const preloads = () =>
      [...document.head.querySelectorAll<HTMLLinkElement>('link[rel="preload"]')].map((link) => ({
        href: new URL(link.href).pathname,
        as: link.getAttribute('as'),
        type: link.type,
        crossOrigin: link.crossOrigin,
      }));

    runBootScript(false, built);
    expect(preloads()).toEqual([
      { href: '/assets/a.woff2', as: 'font', type: 'font/woff2', crossOrigin: 'anonymous' },
      { href: '/assets/b.woff2', as: 'font', type: 'font/woff2', crossOrigin: 'anonymous' },
    ]);

    for (const link of document.head.querySelectorAll('link[rel="preload"]')) link.remove();
    localStorage.setItem(PREFS_KEY, '{"lang":"en"}');
    runBootScript(false, built);
    expect(preloads()).toEqual([]);
  });

  it("preloads the opened page's code, only with a session", () => {
    expect(script).toContain('/*page-code-preloads*/ []');
    const pages = [
      { path: '/quizzes', files: ['/assets/shell.js', '/assets/quizzes.js'] },
      { path: '/', files: ['/assets/shell.js'] },
    ];
    const built = script!.replace('/*page-code-preloads*/ []', JSON.stringify(pages));
    const opened = (path: string) => {
      for (const link of document.head.querySelectorAll('link')) link.remove();
      window.history.replaceState(null, '', path);
      runBootScript(false, built);
      return [...document.head.querySelectorAll<HTMLLinkElement>('link[rel="modulepreload"]')].map((link) => new URL(link.href).pathname);
    };
    expect(opened('/quizzes/1')).toEqual([]);
    localStorage.setItem(SESSION_KEY, 'a.b.c');
    expect(opened('/quizzes/1')).toEqual(pages[0].files);
    expect(opened('/settings')).toEqual(pages[1].files);
    window.history.replaceState(null, '', '/');
  });
});
