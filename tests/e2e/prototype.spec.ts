/**
 * Browser integration tests.
 *
 * These run against the production build served by `vite preview` on the
 * loopback interface. They assert the things only a browser can prove: that
 * WebGL initialises, that the HUD renders, and that real keyboard events reach
 * the simulation.
 */

import { expect, test } from '@playwright/test';
import { collectConsoleErrors, snapshot, waitForBoot } from './bridge.js';

test.describe('Snake Way M0 prototype in the browser', () => {
  test('loads, initialises WebGL and renders the HUD with no console errors', async ({ page }) => {
    const errors = collectConsoleErrors(page);
    await page.goto('/');
    await waitForBoot(page);

    await expect(page.getByTestId('viewport')).toBeVisible();
    await expect(page.getByTestId('hud')).toBeVisible();
    await expect(page.getByTestId('webgl-error')).toHaveCount(0);

    const webglAvailable = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      const context = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
      return context !== null;
    });
    expect(webglAvailable).toBe(true);

    const drawnFrames = await page.evaluate(() => {
      const canvas = document.getElementById('viewport');
      return canvas instanceof HTMLCanvasElement ? canvas.width * canvas.height : 0;
    });
    expect(drawnFrames).toBeGreaterThan(0);

    await expect(page.getByTestId('hud-routePosition')).toContainText('route position');
    await expect(page.getByTestId('hud-seed')).toContainText('snake-way');

    expect(errors).toEqual([]);
  });

  test('holding forward moves the character along the route', async ({ page }) => {
    await page.goto('/');
    await waitForBoot(page);

    const before = await snapshot(page);
    expect(before.stationMetres).toBe(0);

    await page.keyboard.down('w');
    await page.waitForFunction(() => (window.__snakeWay?.snapshot().stationMetres ?? 0) > 2, {
      timeout: 10_000,
    });
    await page.keyboard.up('w');

    const after = await snapshot(page);
    expect(after.stationMetres).toBeGreaterThan(2);
    expect(after.routePositionMetres).toBeCloseTo(after.stationMetres, 9);
    expect(after.actualMovementMetres).toBeGreaterThan(0);
  });

  test('Shift alone does not move the character', async ({ page }) => {
    await page.goto('/');
    await waitForBoot(page);

    await page.keyboard.down('Shift');
    await page.waitForTimeout(1500);
    await page.keyboard.up('Shift');

    const after = await snapshot(page);
    expect(after.stationMetres).toBe(0);
    expect(after.speedMetresPerSecond).toBe(0);
    expect(after.actualMovementMetres).toBe(0);
    expect(after.lifetimeRunningMetres).toBe(0);
  });

  test('Shift with forward runs faster than forward alone', async ({ page }) => {
    await page.goto('/');
    await waitForBoot(page);

    await page.keyboard.down('w');
    await page.waitForTimeout(1500);
    const walking = await snapshot(page);

    await page.keyboard.down('Shift');
    await page.waitForTimeout(1500);
    const running = await snapshot(page);
    await page.keyboard.up('Shift');
    await page.keyboard.up('w');

    expect(walking.movementState).toBe('walking');
    expect(running.movementState).toBe('running');
    expect(running.speedMetresPerSecond).toBeGreaterThan(walking.speedMetresPerSecond + 1);
    expect(running.lifetimeRunningMetres).toBeGreaterThan(0);
  });

  test('Escape pauses and prevents progression', async ({ page }) => {
    await page.goto('/');
    await waitForBoot(page);

    await page.keyboard.down('w');
    await page.waitForFunction(() => (window.__snakeWay?.snapshot().stationMetres ?? 0) > 1, {
      timeout: 10_000,
    });
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('pause-overlay')).toBeVisible();

    const paused = await snapshot(page);
    expect(paused.paused).toBe(true);

    // Hold forward hard while paused.
    await page.keyboard.down('w');
    await page.waitForTimeout(1200);
    const stillPaused = await snapshot(page);
    expect(stillPaused.stationMetres).toBe(paused.stationMetres);
    expect(stillPaused.totalSteps).toBe(paused.totalSteps);

    await page.keyboard.press('Escape');
    await expect(page.getByTestId('pause-overlay')).toBeHidden();
    await page.keyboard.down('w');
    await page.waitForFunction(
      (previous) => (window.__snakeWay?.snapshot().stationMetres ?? 0) > previous,
      stillPaused.stationMetres,
      { timeout: 10_000 },
    );
    await page.keyboard.up('w');
  });

  test('losing window focus clears held input', async ({ page }) => {
    await page.goto('/');
    await waitForBoot(page);

    await page.keyboard.down('w');
    await page.waitForFunction(
      () => (window.__snakeWay?.snapshot().speedMetresPerSecond ?? 0) > 1,
      { timeout: 10_000 },
    );

    // Dispatch a real blur on the window, which is what happens when the user
    // switches application.
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await page.waitForFunction(
      () => (window.__snakeWay?.snapshot().speedMetresPerSecond ?? 1) === 0,
      { timeout: 10_000 },
    );

    const after = await snapshot(page);
    expect(after.speedMetresPerSecond).toBe(0);
    expect(after.inputClearedCount).toBeGreaterThan(0);
    await page.keyboard.up('w');
  });

  test('developer tools open and the prototype reset works', async ({ page }) => {
    await page.goto('/');
    await waitForBoot(page);

    await page.keyboard.down('w');
    await page.keyboard.down('Shift');
    await page.waitForFunction(() => (window.__snakeWay?.snapshot().stationMetres ?? 0) > 5, {
      timeout: 15_000,
    });
    await page.keyboard.up('Shift');
    await page.keyboard.up('w');

    await page.keyboard.press('F1');
    await expect(page.getByTestId('dev-panel')).toBeVisible();
    await expect(page.getByTestId('dev-geometry')).toContainText('station');

    const before = await snapshot(page);
    expect(before.stationMetres).toBeGreaterThan(5);

    await page.getByTestId('dev-force-fall').click();
    await page.waitForFunction(
      (previous) => (window.__snakeWay?.snapshot().resetCount ?? 0) > previous,
      before.resetCount,
      { timeout: 10_000 },
    );

    const after = await snapshot(page);
    expect(after.stationMetres).toBe(0);
    expect(after.attemptNumber).toBe(before.attemptNumber + 1);
    // Permanent progression is retained across the prototype reset.
    expect(after.furthestRoutePositionMetres).toBeGreaterThanOrEqual(
      before.furthestRoutePositionMetres,
    );
    expect(after.lifetimeRunningMetres).toBeGreaterThanOrEqual(before.lifetimeRunningMetres);
  });

  test('the character can be steered off the road and falls', async ({ page }) => {
    await page.goto('/');
    await waitForBoot(page);

    await page.keyboard.down('w');
    await page.keyboard.down('Shift');
    await page.keyboard.down('d');

    await page.waitForFunction(() => window.__snakeWay?.snapshot().grounded === false, {
      timeout: 20_000,
    });
    const airborne = await snapshot(page);
    expect(airborne.grounded).toBe(false);
    expect(Math.abs(airborne.lateralMetres)).toBeGreaterThan(5);

    await page.waitForFunction(() => (window.__snakeWay?.snapshot().fallCount ?? 0) > 0, {
      timeout: 30_000,
    });
    const reset = await snapshot(page);
    expect(reset.fallCount).toBeGreaterThan(0);
    expect(reset.attemptNumber).toBeGreaterThan(1);

    await page.keyboard.up('d');
    await page.keyboard.up('Shift');
    await page.keyboard.up('w');
  });

  test('the developer coordinate experiments reach the far end of the route', async ({ page }) => {
    await page.goto('/');
    await waitForBoot(page);

    await page.keyboard.press('F1');
    await page.getByTestId('dev-jump-999999').click();
    await page.waitForFunction(
      () => (window.__snakeWay?.snapshot().stationMetres ?? 0) > 999_000_000,
      { timeout: 15_000 },
    );

    const far = await snapshot(page);
    expect(far.stationMetres).toBeCloseTo(999_999_000, 0);
    expect(far.anchorChunkIndex).toBe(499_999);
    expect(Math.abs(far.localPosition.x)).toBeLessThan(4000);

    await page.getByTestId('dev-run-probe').click();
    await expect(page.getByTestId('dev-precision')).toContainText('station(km)');

    // Walking at the far end still works at character scale.
    await page.keyboard.down('w');
    await page.waitForFunction(
      (previous) => (window.__snakeWay?.snapshot().stationMetres ?? 0) > previous + 1,
      far.stationMetres,
      { timeout: 15_000 },
    );
    await page.keyboard.up('w');
  });
});
