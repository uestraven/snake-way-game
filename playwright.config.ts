import { defineConfig, devices } from '@playwright/test';

/**
 * Browser integration tests.
 *
 * The web server is started on the loopback interface only (see vite.config.ts).
 * WebGL in headless Chromium on a Linux build host usually falls back to
 * SwiftShader software rendering; the flags below enable that explicitly so the
 * tests fail for real reasons rather than for a missing GPU.
 */
export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:4173',
    trace: 'off',
    screenshot: 'off',
    launchOptions: {
      args: [
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
        '--disable-lcd-text',
      ],
    },
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    // The browser tests assert against the developer bridge and the developer
    // panel, so the build under test enables them explicitly. A plain
    // `npm run build` excludes them; `npm run check:production` asserts that.
    command:
      'VITE_ENABLE_DEVTOOLS=true npm run build && npm run preview -- --port 4173 --strictPort',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: false,
    timeout: 180_000,
  },
});
