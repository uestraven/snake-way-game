import { defineConfig } from 'vite';

/**
 * Vite configuration.
 *
 * Security note: the dev server and the preview server are bound to the
 * loopback interface on purpose. This prototype has no authentication and is
 * not intended to be reachable from other machines. Do not change `host` to
 * `0.0.0.0` / `true`; if the prototype must be shown to someone else, use an
 * SSH local port forward instead of widening the bind.
 */
export default defineConfig({
  base: './',
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: false,
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
    strictPort: false,
  },
  build: {
    target: 'es2022',
    sourcemap: true,
    outDir: 'dist',
  },
});
