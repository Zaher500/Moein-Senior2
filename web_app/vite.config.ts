/// <reference types="vitest/config" />
import { createReadStream, cpSync, existsSync, statSync } from 'node:fs';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Font preload, Arabic only. Without it the Arabic fonts are found only after the CSS, and the
// first text paints late. Lighthouse (mobile, 9 runs, Chrome 160) measured a median LCP of
// 3.21 s without preload and 3.06 s with it on /login and / (performance 93 → 94); the README
// has the full numbers. English pages never download the Arabic subsets (unicode-range), so a
// static <link rel=preload> would cost them ~66 KB. Instead the boot script in index.html adds the
// links when the language is Arabic (saved, or the default on a first visit); this plugin fills in
// the hashed file names at build time. In dev the list stays empty (no preload).
const ARABIC_PRELOAD_FONTS = [/^readex-pro-arabic-wght-normal-[\w-]+\.woff2$/, /^ibm-plex-sans-arabic-arabic-400-normal-[\w-]+\.woff2$/];
const PRELOAD_PLACEHOLDER = '/*arabic-font-preloads*/ []';

function arabicFontPreload(): Plugin {
  let base = '/';
  return {
    name: 'moein-arabic-font-preload',
    apply: 'build',
    configResolved(config) {
      base = config.base;
    },
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        const files = Object.keys(ctx.bundle ?? {});
        const hrefs = ARABIC_PRELOAD_FONTS.map((pattern) => {
          const file = files.find((name) => pattern.test(name.split('/').pop()!));
          if (!file) throw new Error(`arabic-font-preload: no built font matches ${pattern}`);
          return base + file;
        });
        if (!html.includes(PRELOAD_PLACEHOLDER)) throw new Error('arabic-font-preload: placeholder missing from index.html');
        return html.replace(PRELOAD_PLACEHOLDER, JSON.stringify(hrefs));
      },
    },
  };
}

// pdf.js fetches these at run time, and only when a document needs them: character maps (CJK and
// other non-Latin encodings), the 14 standard fonts, colour profiles and image decoders (wasm).
// They are served from /pdfjs/ (dev: straight from node_modules; build: copied into dist).
// quickjs (PDF scripting) is left out: scripting is off.
const PDFJS_ROOT = join(dirname(fileURLToPath(import.meta.resolve('pdfjs-dist/package.json'))));
const PDFJS_ASSET_DIRS = ['cmaps', 'standard_fonts', 'wasm', 'iccs'];
const isPdfjsAsset = (relative: string) => !/(^|[\\/])quickjs/.test(relative);
const PDFJS_TYPES: Record<string, string> = {
  '.bcmap': 'application/octet-stream',
  '.pfb': 'application/octet-stream',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
  '.icc': 'application/octet-stream',
  '.js': 'text/javascript',
};

function pdfjsAssets(): Plugin {
  let outDir = 'dist';
  return {
    name: 'moein-pdfjs-assets',
    configResolved(config) {
      outDir = join(config.root, config.build.outDir);
    },
    configureServer(server) {
      server.middlewares.use('/pdfjs/', (req, res, next) => {
        const relative = normalize(decodeURIComponent((req.url ?? '').split('?')[0])).replace(/^[\\/]+/, '');
        const [dir] = relative.split(sep);
        const file = join(PDFJS_ROOT, relative);
        if (!PDFJS_ASSET_DIRS.includes(dir) || !isPdfjsAsset(relative) || !file.startsWith(PDFJS_ROOT + sep) || !existsSync(file) || !statSync(file).isFile()) {
          next();
          return;
        }
        res.setHeader('Content-Type', PDFJS_TYPES[extname(file)] ?? 'application/octet-stream');
        createReadStream(file).pipe(res);
      });
    },
    writeBundle() {
      for (const dir of PDFJS_ASSET_DIRS) {
        cpSync(join(PDFJS_ROOT, dir), join(outDir, 'pdfjs', dir), { recursive: true, filter: (source) => isPdfjsAsset(source) });
      }
    },
  };
}

// The first page's code, for students who are logged in. Without this the browser finds it only after the
// entry file has loaded and run: one more wait on a slow connection (README, "Page code preload").
// The first path that matches wins; the shell is the frame of every page.
const PAGE_CODE = [
  // Nothing in advance: students can have this address too, and must not get the panel's code.
  { path: '/admin', chunks: [] },
  { path: '/courses', chunks: ['shell', 'coursesChunk'] },
  { path: '/assistant', chunks: ['shell', 'assistantChunk'] },
  { path: '/quizzes', chunks: ['shell', 'quizzesChunk'] },
  { path: '/progress', chunks: ['shell', 'progressChunk'] },
  { path: '/study-plans/new', chunks: ['shell', 'newPlanChunk'] },
  { path: '/study-plans', chunks: ['shell', 'plansChunk'] },
  { path: '/settings', chunks: ['shell', 'settingsChunk'] },
  { path: '/transcription', chunks: ['shell', 'recordingsChunk'] },
  { path: '/', chunks: ['shell', 'homeChunk'] },
];
const PAGE_CODE_PLACEHOLDER = '/*page-code-preloads*/ []';

function pageCodePreload(): Plugin {
  let base = '/';
  return {
    name: 'moein-page-code-preload',
    apply: 'build',
    configResolved(config) {
      base = config.base;
    },
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        const built = Object.values(ctx.bundle ?? {}).filter((file) => file.type === 'chunk');
        /** A chunk's file and the files it imports, without the entry file: the page has that already. */
        const filesOf = (fileName: string): string[] => {
          const chunk = built.find((file) => file.fileName === fileName);
          return !chunk || chunk.isEntry ? [] : [fileName, ...chunk.imports.flatMap(filesOf)];
        };
        const pages = PAGE_CODE.map(({ path, chunks }) => {
          const files = chunks.flatMap((name) => {
            const chunk = built.find((file) => file.name === name);
            if (!chunk) throw new Error(`page-code-preload: no built chunk is called ${name}`);
            return filesOf(chunk.fileName);
          });
          return { path, files: [...new Set(files)].map((file) => base + file) };
        });
        if (!html.includes(PAGE_CODE_PLACEHOLDER)) throw new Error('page-code-preload: placeholder missing from index.html');
        return html.replace(PAGE_CODE_PLACEHOLDER, JSON.stringify(pages));
      },
    },
  };
}

export default defineConfig(({ mode }) => {
  // '' prefix: also read non-VITE_ vars. GATEWAY_PROXY_TARGET is dev/preview-only and never reaches the bundle.
  const env = loadEnv(mode, process.cwd(), '');
  // 127.0.0.1, not localhost: on Windows, localhost tries IPv6 first and adds ~2 s per call.
  const gateway = env.GATEWAY_PROXY_TARGET || 'http://127.0.0.1:8002';
  const proxy = Object.fromEntries(
    ['/api', '/stt', '/health'].map((prefix) => [prefix, { target: gateway, changeOrigin: true }]),
  );

  return {
    plugins: [react(), tailwindcss(), arabicFontPreload(), pageCodePreload(), pdfjsAssets()],
    // Only index.html is an entry: keeps design-reference/*.html out of the dep scan and build.
    // Every browser this app runs in knows <link rel=modulepreload>; without it, code still loads.
    build: { modulePreload: { polyfill: false } },
    optimizeDeps: { entries: ['index.html'] },
    server: { port: 5173, strictPort: true, proxy },
    preview: { port: 4173, strictPort: true, proxy },
    test: {
      environment: 'jsdom',
      env: { VITE_GOOGLE_CLIENT_ID: '' }, // not the one in .env.local
      setupFiles: ['./src/test/setup.ts'],
      include: ['src/**/*.test.{ts,tsx}'],
    },
  };
});
