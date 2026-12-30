// How much JavaScript each page needs before it can be shown: the entry file and the files that index.html asks for
// in advance (vite.config.ts, PAGE_CODE), gzip. Part of `npm run size`, after a build. .size-limit.json has the limits
// of the single files.
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

/** In kB (1000 bytes): what it was when the limit was set (December 2026), and 3% more. */
const LIMITS = {
  '/admin': 160, // the entry file only: the panel's code comes once the role is known
  '/transcription': 191,
  '/': 196.9,
  '/courses': 200,
  '/assistant': 201.8,
  '/quizzes': 211.9,
  '/progress': 189.5,
  '/study-plans/new': 218.2,
  '/study-plans': 199.3,
  '/settings': 182.6,
};

const html = readFileSync('dist/index.html', 'utf8');
const [, list] = html.match(/var pages = (\[.*?\]);/s);
const pages = JSON.parse(list);
const entry = html.match(/\/assets\/index-[\w-]+\.js/)[0];
const kB = (file) => gzipSync(readFileSync(`dist${file}`), { level: 9 }).length / 1000;

let failed = pages.length !== Object.keys(LIMITS).length;
if (failed) console.error('Every page in PAGE_CODE (vite.config.ts) needs a limit here, and only those.');
for (const { path, files } of pages) {
  const size = [entry, ...files].reduce((sum, file) => sum + kB(file), 0);
  const ok = size <= LIMITS[path];
  failed ||= !ok;
  console.log(`${ok ? 'ok      ' : 'TOO BIG '} ${path.padEnd(18)} ${size.toFixed(1)} kB of ${LIMITS[path]} kB, ${files.length + 1} files`);
}
process.exitCode = failed ? 1 : 0;
