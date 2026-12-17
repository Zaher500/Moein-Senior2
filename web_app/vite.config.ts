/// <reference types="vitest/config" />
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

export default defineConfig(({ mode }) => {
  // '' prefix: also read non-VITE_ vars. GATEWAY_PROXY_TARGET is dev/preview-only and never reaches the bundle.
  const env = loadEnv(mode, process.cwd(), '');
  // 127.0.0.1, not localhost: on Windows, localhost tries IPv6 first and adds ~2 s per call.
  const gateway = env.GATEWAY_PROXY_TARGET || 'http://127.0.0.1:8002';
  const proxy = Object.fromEntries(
    ['/api', '/stt', '/health'].map((prefix) => [prefix, { target: gateway, changeOrigin: true }]),
  );

  return {
    plugins: [react(), tailwindcss(), arabicFontPreload()],
    // Only index.html is an entry: keeps design-reference/*.html out of the dep scan and build.
    optimizeDeps: { entries: ['index.html'] },
    server: { port: 5173, strictPort: true, proxy },
    preview: { port: 4173, strictPort: true, proxy },
    test: {
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.ts'],
      include: ['src/**/*.test.{ts,tsx}'],
    },
  };
});
