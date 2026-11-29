/**
 * M1 browser coverage: the production speed cap, the route inspector, and
 * navigation to generated formations, in a real browser.
 *
 * These run against a build with `VITE_ENABLE_DEVTOOLS=true`. A plain
 * production build has none of these controls, and
 * `npm run check:production` asserts that.
 *
 * Assertions wait on conditions rather than on the clock. Under software
 * rendering the fixed-step loop discards simulated time on slow frames, so a
 * fixed timeout does not guarantee a fixed amount of simulation — a lesson
 * from two M0.2 test defects.
 */

import { expect, test, type Page } from '@playwright/test';
import { snapshot, waitForBoot } from './bridge.js';

async function openDevPanel(page: Page): Promise<void> {
  await page.goto('/');
  await waitForBoot(page);
  await page.keyboard.press('F1');
  await expect(page.getByTestId('dev-panel')).toBeVisible();
}

test.describe('M1 production speed cap', () => {
  test('offers gameplay presets only up to the production ceiling', async ({ page }) => {
    await openDevPanel(page);
    // The ceiling has moved three times: M1's 100, M1.1's 500, M1.2's 300
    // (the owner's own figure, after playing). The invariant this test defends
    // is not the particular number -- it is that the panel's gameplay row
    // never offers a speed the player cannot legitimately reach, and that
    // anything above the ceiling is labelled as research.
    for (const speed of [8, 30, 60, 100, 150, 200, 300]) {
      await expect(page.getByTestId(`dev-speed-${speed}`)).toBeVisible();
    }
    await expect(page.getByTestId('dev-speed-1000')).toBeVisible();
    await expect(page.getByTestId('dev-panel')).toContainText('above the 300 m/s production cap');
  });

  test('progression stops at the ceiling however much experience is granted', async ({ page }) => {
    await openDevPanel(page);
    // The largest grant the panel offers, which is the ceiling itself.
    await page.getByTestId('dev-progression-grant-300').click();
    // The grant sets experience; the derived maximum is recomputed on the next
    // simulation step, so this waits for the step rather than for the click.
    await page.waitForFunction(
      () => (window.__snakeWay?.snapshot().maxRunSpeedMetresPerSecond ?? 0) > 299,
      undefined,
      { timeout: 10_000 },
    );
    const granted = await snapshot(page);
    expect(granted.maxRunSpeedMetresPerSecond).toBeCloseTo(300, 6);

    // And running further cannot raise it. Accelerated progression multiplies
    // earned distance 200-fold, so a few hundred metres of running here is
    // tens of kilometres of progression -- far more than the anchors need to
    // move the maximum, if it could move at all.
    await page.getByTestId('dev-progression-accelerated').click();
    await page.keyboard.down('w');
    await page.keyboard.down('Shift');
    await page.waitForFunction(
      () => (window.__snakeWay?.snapshot().stationMetres ?? 0) > 400,
      undefined,
      { timeout: 25_000 },
    );
    await page.keyboard.up('Shift');
    await page.keyboard.up('w');
    const after = await snapshot(page);
    expect(after.maxRunSpeedMetresPerSecond).toBeLessThanOrEqual(300 + 1e-6);
  });

  test('reaches 100 m/s in play when the cap is selected', async ({ page }) => {
    await openDevPanel(page);
    await page.getByTestId('dev-speed-100').click();
    await page.keyboard.down('w');
    await page.keyboard.down('Shift');
    await page.waitForFunction(
      () => (window.__snakeWay?.snapshot().speedMetresPerSecond ?? 0) > 99,
      undefined,
      { timeout: 30_000 },
    );
    const state = await snapshot(page);
    await page.keyboard.up('Shift');
    await page.keyboard.up('w');
    expect(state.speedMetresPerSecond).toBeGreaterThan(99);
    expect(state.speedMetresPerSecond).toBeLessThanOrEqual(100.001);
  });
});

test.describe('M1 route inspector', () => {
  test('reports where the player is on the generated route', async ({ page }) => {
    await openDevPanel(page);
    const readout = page.getByTestId('dev-route-readout');
    await expect(readout).toBeVisible();
    // At the start, inside the entrance reservation.
    await expect(readout).toContainText('reserved');
    await expect(readout).toContainText('entrance');
    await expect(readout).toContainText('region 0');
    await expect(readout).toContainText('local geometry');
  });

  test('navigates to each generated formation type without moving any counter', async ({
    page,
  }) => {
    await openDevPanel(page);
    const before = await snapshot(page);

    for (const type of [
      'straightaway',
      'sweeping',
      'serpentine',
      'coil',
      'coil-gate',
      'hairpins',
      'vertical-stack',
    ]) {
      await page.getByTestId(`dev-goto-${type}`).click();
      const state = await snapshot(page);
      // Arrived somewhere on the route, still grounded on road.
      expect(state.grounded).toBe(true);
      expect(state.stationMetres).toBeGreaterThan(0);
      await expect(page.getByTestId('dev-route-readout')).toContainText('formation');
    }

    const after = await snapshot(page);
    // Developer navigation must not affect gameplay statistics (M1 §18).
    expect(after.actualMovementMetres).toBeCloseTo(before.actualMovementMetres, 6);
    expect(after.experienceMetres).toBeCloseTo(before.experienceMetres, 6);
  });

  test('reaches the reserved landmarks', async ({ page }) => {
    await openDevPanel(page);

    await page.getByTestId('dev-goto-palace-site').click();
    let state = await snapshot(page);
    expect(state.stationMetres).toBeCloseTo(400_000_000, -3);
    await expect(page.getByTestId('dev-route-readout')).toContainText('princess-snake');

    await page.getByTestId('dev-goto-endpoint').click();
    state = await snapshot(page);
    expect(state.stationMetres).toBeGreaterThan(999_990_000);
    expect(state.stationMetres).toBeLessThanOrEqual(1_000_000_000);
    await expect(page.getByTestId('dev-route-readout')).toContainText('endpoint');

    await page.getByTestId('dev-goto-entrance').click();
    state = await snapshot(page);
    expect(state.stationMetres).toBe(0);
  });
});

test.describe('M1 route manifest', () => {
  test('loads and matches this build', async ({ page }) => {
    await page.goto('/');
    await waitForBoot(page);
    // The manifest row is a technical diagnostic, and M1.2 hides those behind
    // F2 so the ordinary HUD is not a debugging dashboard (section 22).
    await page.keyboard.press('F2');
    const hud = page.getByTestId('hud-manifest');
    await expect(hud).toBeVisible();
    // Either it loaded and reports pairs plus an identity, or it is absent and
    // says so. A MISMATCH is a failure: it means the committed manifest does
    // not describe the road this build generates.
    await expect(hud).not.toContainText('MISMATCHED');
    await expect(hud).toContainText(/pairs, identity|absent/);
  });

  test('shows the formation the player is on in the HUD', async ({ page }) => {
    await page.goto('/');
    await waitForBoot(page);
    await expect(page.getByTestId('hud-formation')).toContainText('reserved');
  });
});
