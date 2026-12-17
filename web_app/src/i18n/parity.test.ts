import { describe, expect, it } from 'vitest';
import ar from './locales/ar.json';
import en from './locales/en.json';
import devAr from '../features/dev/locales/ar.json';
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

// Main strings plus the dev-only styleguide strings (merged into the same namespace at runtime).
const flatAr = { ...flatten(ar), ...flatten(devAr) };
const flatEn = { ...flatten(en), ...flatten(devEn) };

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

  it('dev-only strings never collide with (or leak into) the main bundle', () => {
    const main = Object.keys(flatten(ar));
    expect(Object.keys(flatten(devAr)).filter((key) => main.includes(key))).toEqual([]);
    expect(main.some((key) => key.startsWith('styleguide.'))).toBe(false);
  });
});
