/// <reference types="vitest/config" />
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  // 127.0.0.1, not localhost: on Windows, localhost tries IPv6 first and adds ~2 s per call.
  const gateway = env.VITE_GATEWAY_URL || 'http://127.0.0.1:8002';
  const proxy = Object.fromEntries(
    ['/api', '/stt', '/health'].map((prefix) => [prefix, { target: gateway, changeOrigin: true }]),
  );

  return {
    plugins: [react(), tailwindcss()],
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
