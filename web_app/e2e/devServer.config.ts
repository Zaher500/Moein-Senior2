import { defineConfig, mergeConfig } from 'vite';
import app from '../vite.config';

// The development server of the "dev" tests (playwright.config.ts). Its own cache, so it never disturbs an
// `npm run dev` that is running. Every page is looked through at the start: a package found later would reload the page.
export default defineConfig((env) =>
  mergeConfig(app(env), {
    cacheDir: 'node_modules/.vite-e2e',
    optimizeDeps: { entries: ['index.html', 'src/**/*.tsx', '!src/**/*.test.tsx'] },
  }),
);
