/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// The self-hosted fonts are OFL-1.1, which requires shipping the license with the fonts.
// public/ is copied to dist/ as-is; this keeps the copies identical to the installed packages.
describe('font licenses', () => {
  it.each([
    ['public/licenses/fonts/ReadexPro-OFL.txt', 'node_modules/@fontsource-variable/readex-pro/LICENSE'],
    ['public/licenses/fonts/IBMPlexSansArabic-OFL.txt', 'node_modules/@fontsource/ibm-plex-sans-arabic/LICENSE'],
  ])('%s matches %s', (shipped, source) => {
    const read = (path: string) => readFileSync(path, 'utf8').replace(/\r\n/g, '\n'); // git may check out CRLF
    const text = read(shipped);
    expect(text).toBe(read(source));
    expect(text).toContain('SIL Open Font License, Version 1.1');
  });
});
