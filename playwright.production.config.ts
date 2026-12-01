/**
 * Production-build validation (M1.4-D2-P §9).
 *
 * Deliberately builds WITHOUT `VITE_ENABLE_DEVTOOLS`, so the bundle under test
 * is the one a player would get: no debug bridge, no developer panel, no
 * research diagnostics. The specs here therefore cannot use `window.__snakeWay`
 * at all -- they drive the game through its real interface and measure pixels,
 * which is the only honest way to check that the procedural cloud ocean appears
 * for a player without anybody switching it on.
 *
 * Separate port from the developer suite so the two can never share a server.
 */
import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests/production',
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  timeout: 300_000,
  use: {
    baseURL: 'http://127.0.0.1:4174',
    ...devices['Desktop Chrome'],
  },
  webServer: {
    // No devtools flag. This is the production bundle.
    command: 'npm run build && npm run preview -- --port 4174 --strictPort',
    url: 'http://127.0.0.1:4174',
    reuseExistingServer: false,
    timeout: 180_000,
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
