/// <reference types="node" />
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Read from disk (Vitest runs from web_app/): Vitest skips CSS by default, so `tokens.css?raw` is empty.
const tokensCss = readFileSync('src/theme/tokens.css', 'utf8');

// WCAG contrast checks on the token values themselves, for both themes.
// Text: 1.4.3 (>= 4.5:1). Non-text UI parts: 1.4.11 (>= 3:1).

function parseTheme(theme: 'light' | 'dark'): Record<string, string> {
  const block = tokensCss.match(new RegExp(`\\[data-theme='${theme}'\\]\\s*\\{([^}]*)\\}`));
  if (!block) throw new Error(`no ${theme} block in tokens.css`);
  const tokens: Record<string, string> = {};
  for (const [, name, hex] of block[1].matchAll(/--moein-([a-z-]+):\s*(#[0-9a-f]{6})/gi)) tokens[name] = hex;
  return tokens;
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const SURFACES = ['background', 'surface', 'surface-container-low', 'surface-container'];

// Every text colour pair the UI uses: [foreground, background, where it is used].
const TEXT_PAIRS: Array<[string, string, string]> = [
  ...[...SURFACES, 'surface-container-high'].map((bg): [string, string, string] => ['on-surface', bg, 'body text, labels']),
  ...SURFACES.map((bg): [string, string, string] => ['on-surface-variant', bg, 'secondary text, hints']),
  ['on-surface-variant', 'surface', 'input placeholder (inputs are bg-surface)'],
  ['primary', 'surface', 'links, secondary/ghost button text'],
  ['primary', 'background', 'links on the page background, logo name'],
  ['primary', 'surface-container', 'ghost button text on hover'],
  ['primary', 'surface-container-low', 'secondary button text on hover'],
  ['error', 'surface', 'field error messages'],
  ['error', 'background', 'field error messages outside cards'],
  ['on-primary', 'primary', 'primary button, selected segment'],
  ['on-error', 'error', 'danger button'],
  ['on-accent', 'accent', 'accent fill text'],
  ['on-primary-container', 'primary-container', 'info banner'],
  ['on-accent-container', 'accent-container', 'citation chips, tags'],
  ['on-success-container', 'success-container', 'success banner'],
  ['on-warning-container', 'warning-container', 'warning banner'],
  ['on-error-container', 'error-container', 'error banner'],
];

const NON_TEXT_PAIRS: Array<[string, string, string]> = [
  ['outline', 'surface', 'input / checkbox / segmented-control border'],
  ['outline', 'background', 'input / checkbox / segmented-control border'],
  ['error', 'surface', 'invalid input border'],
  ['primary', 'surface', 'checked checkbox, selected segment, focused input border'],
  ...SURFACES.map((bg): [string, string, string] => ['focus-ring', bg, 'focus ring']),
];

describe.each(['light', 'dark'] as const)('%s theme contrast', (theme) => {
  const tokens = parseTheme(theme);

  it.each(TEXT_PAIRS)('text %s on %s >= 4.5:1 (%s)', (fg, bg) => {
    expect(tokens[fg], fg).toBeDefined();
    expect(tokens[bg], bg).toBeDefined();
    expect(contrast(tokens[fg], tokens[bg])).toBeGreaterThanOrEqual(4.5);
  });

  it.each(NON_TEXT_PAIRS)('non-text %s on %s >= 3:1 (%s)', (fg, bg) => {
    expect(contrast(tokens[fg], tokens[bg])).toBeGreaterThanOrEqual(3);
  });

  it('defines the same token names as the other theme', () => {
    const other = parseTheme(theme === 'light' ? 'dark' : 'light');
    expect(Object.keys(tokens).sort()).toEqual(Object.keys(other).sort());
  });
});

// Guard: colours that fail 4.5:1 as text (outline, accent, warning, success) are never used as text
// in source. text-success / text-error on icons are fine (icons need 3:1, checked above).
describe('text colour usage in source', () => {
  function sourceFiles(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = `${dir}/${entry.name}`;
      if (entry.isDirectory()) return sourceFiles(path);
      return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
    });
  }
  const files = sourceFiles('src').map((path) => ({ path, text: readFileSync(path, 'utf8') }));

  it.each(['text-outline', 'text-outline-variant', 'text-accent', 'text-warning', 'placeholder:text-outline'])(
    'never uses %s',
    (cls) => {
      const pattern = new RegExp(`(^|[\\s'"\`:])${cls}(?![\\w-])`);
      expect(files.filter((f) => pattern.test(f.text)).map((f) => f.path)).toEqual([]);
    },
  );

  it('uses text-success only on icons', () => {
    const offenders = files.filter((f) => /text-success(?![\w-])/.test(f.text) && !/iconColor: 'text-success'/.test(f.text));
    expect(offenders.map((f) => f.path)).toEqual([]);
  });
});
