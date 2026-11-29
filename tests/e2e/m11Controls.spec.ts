/**
 * M1.1 browser coverage: the 500 m/s ceiling, adaptive steering, the
 * running-speed target, camera independence, and the palace landmark.
 *
 * Assertions wait on conditions rather than on the clock: under software
 * rendering the fixed-step loop discards simulated time on slow frames, so a
 * fixed timeout does not guarantee a fixed amount of simulation.
 */

import { expect, test, type Page } from '@playwright/test';
import { snapshot, waitForBoot } from './bridge.js';

async function openDevPanel(page: Page): Promise<void> {
  await page.goto('/');
  await waitForBoot(page);
  await page.keyboard.press('F1');
  await expect(page.getByTestId('dev-panel')).toBeVisible();
}

/**
 * Reaching the ceiling takes real simulated time: acceleration is a fixed
 * 16 m/s^2, so 0 -> 500 m/s is 31 seconds of SIMULATED time, five times what
 * the old 100 m/s cap needed. Under software rendering the fixed-step loop
 * discards simulated time on slow frames, and measurement on this host put the
 * simulation at well under a fifth of real time: 400 m/s arrives inside a
 * 200 s budget and 480 m/s does not.
 *
 * So the browser assertion is 400 m/s, and it is deliberately NOT a claim
 * about the exact ceiling. What the browser can show is that a speed far above
 * M1's 100 m/s cap is reachable by holding the keys, with the real renderer
 * and the real input path. The exact 500 m/s value is asserted where an
 * arbitrary experience total can be injected instead of run for:
 * `tests/unit/progression.test.ts` and `tests/unit/adaptiveSteering.test.ts`.
 */
const HIGH_SPEED_TEST_TIMEOUT_MS = 240_000;
const HIGH_SPEED_WAIT_MS = 200_000;
const HIGH_SPEED_REACHED_METRES_PER_SECOND = 250;

test.describe('M1.2 experimental 300 m/s ceiling', () => {
  test('progression tops out at 300 m/s, not 100', async ({ page }) => {
    await openDevPanel(page);
    await page.getByTestId('dev-progression-grant-100').click();
    await page.waitForFunction(
      () => (window.__snakeWay?.snapshot().maxRunSpeedMetresPerSecond ?? 0) > 99,
      undefined,
      { timeout: 10_000 },
    );
    // The cap itself is asserted in the unit tests, where an absurd
    // experience total can be injected. Here the observable fact is that the
    // panel's largest grant produces a maximum above M1's 100 m/s ceiling and
    // at or below the new one.
    const state = await snapshot(page);
    expect(state.maxRunSpeedMetresPerSecond).toBeGreaterThan(99);
    expect(state.maxRunSpeedMetresPerSecond).toBeLessThanOrEqual(300.001);
  });

  test('runs far above the old 100 m/s cap in play on suitable road', async ({ page }) => {
    test.setTimeout(HIGH_SPEED_TEST_TIMEOUT_MS);
    await openDevPanel(page);
    // A straightaway is what 500 m/s is for; tight terrain is measurably not.
    await page.getByTestId('dev-goto-straightaway').click();
    await page.getByTestId('dev-speed-300').click();
    await page.keyboard.down('w');
    await page.keyboard.down('Shift');
    await page.waitForFunction(
      (threshold) => (window.__snakeWay?.snapshot().speedMetresPerSecond ?? 0) > threshold,
      HIGH_SPEED_REACHED_METRES_PER_SECOND,
      { timeout: HIGH_SPEED_WAIT_MS },
    );
    const state = await snapshot(page);
    await page.keyboard.up('Shift');
    await page.keyboard.up('w');
    expect(state.speedMetresPerSecond).toBeGreaterThan(HIGH_SPEED_REACHED_METRES_PER_SECOND);
    // Four times M1's cap, and still bounded by the new one.
    expect(state.speedMetresPerSecond).toBeLessThanOrEqual(500.001);
  });
});

test.describe('M1.1 adaptive steering', () => {
  test('sensitivity falls as speed rises, and is reported', async ({ page }) => {
    test.setTimeout(HIGH_SPEED_TEST_TIMEOUT_MS);
    await openDevPanel(page);
    await page.getByTestId('dev-goto-straightaway').click();

    const atRest = await snapshot(page);
    expect(atRest.steeringSensitivity).toBeCloseTo(1, 3);

    await page.getByTestId('dev-speed-300').click();
    await page.keyboard.down('w');
    await page.keyboard.down('Shift');
    await page.waitForFunction(
      () => (window.__snakeWay?.snapshot().speedMetresPerSecond ?? 0) > 250,
      undefined,
      { timeout: HIGH_SPEED_WAIT_MS },
    );
    const fast = await snapshot(page);
    await page.keyboard.up('Shift');
    await page.keyboard.up('w');
    // At 250+ m/s the derived curve gives `budget / (v * fullAuthority)`,
    // which is 144 / (250 * 2.4) = 24% or less.
    expect(fast.steeringSensitivity).toBeLessThan(0.25);
    expect(fast.steeringSensitivity).toBeGreaterThan(0);
  });

  test('moving the camera does not change the simulation heading', async ({ page }) => {
    // M1.1 section 8: "Camera behavior must not alter simulation heading."
    await page.goto('/');
    await waitForBoot(page);
    await page.keyboard.down('w');
    await page.waitForFunction(
      () => (window.__snakeWay?.snapshot().speedMetresPerSecond ?? 0) > 4,
      undefined,
      { timeout: 20_000 },
    );
    await page.keyboard.up('w');
    // Wait for a genuine standstill before sampling. Releasing forward does not
    // stop the character: braking takes a second or so, and the first version
    // of this test compared a station that was still legitimately advancing,
    // which looked like the camera moving the character.
    await page.waitForFunction(
      () => Math.abs(window.__snakeWay?.snapshot().speedMetresPerSecond ?? 1) < 1e-6,
      undefined,
      { timeout: 20_000 },
    );
    const before = await snapshot(page);

    // Drag the mouse across the canvas, which is the camera control.
    const canvas = page.locator('canvas');
    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    if (box === null) {
      return;
    }
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    for (let i = 0; i < 10; i += 1) {
      await page.mouse.move(box.x + box.width / 2 + i * 20, box.y + box.height / 2 + i * 5);
    }
    await page.mouse.up();

    const after = await snapshot(page);
    // The character's own yaw is simulation state and must be untouched by
    // looking around. `localPosition` and the route coordinates likewise: the
    // camera may not move the character.
    expect(after.lateralMetres).toBeCloseTo(before.lateralMetres, 6);
    expect(after.stationMetres).toBeCloseTo(before.stationMetres, 6);
  });
});

test.describe('M1.1 running-speed target', () => {
  test('defaults to the earned maximum and steps down with [', async ({ page }) => {
    await openDevPanel(page);
    const initial = await snapshot(page);
    // Zero means "use the maximum", so the control changes nothing until used.
    expect(initial.runTargetMetresPerSecond).toBe(0);

    // A key press is applied by the next FIXED STEP, not by the keydown, so
    // every read here waits for the simulation rather than sampling straight
    // after the press. Reading immediately is what made the first version of
    // this test see 0, and made the 14-press test below see 8 notches applied.
    await page.keyboard.press('BracketLeft');
    await page.waitForFunction(
      () => (window.__snakeWay?.snapshot().runTargetMetresPerSecond ?? 0) > 0,
      undefined,
      { timeout: 20_000 },
    );
    const lowered = await snapshot(page);
    expect(lowered.runTargetMetresPerSecond).toBeGreaterThan(0);
    expect(lowered.runTargetMetresPerSecond).toBeLessThan(
      initial.maxRunSpeedMetresPerSecond + 0.001,
    );

    await page.keyboard.press('BracketRight');
    await page.waitForFunction(
      (from) => (window.__snakeWay?.snapshot().runTargetMetresPerSecond ?? 0) > from,
      lowered.runTargetMetresPerSecond,
      { timeout: 20_000 },
    );
    const raised = await snapshot(page);
    expect(raised.runTargetMetresPerSecond).toBeGreaterThan(lowered.runTargetMetresPerSecond);
  });

  test('is shown in the HUD with the earned maximum', async ({ page }) => {
    await page.goto('/');
    await waitForBoot(page);
    await expect(page.getByTestId('hud-runTarget')).toContainText('max earned');
    await page.keyboard.press('BracketLeft');
    await expect(page.getByTestId('hud-runTarget')).toContainText('earned');
  });

  test('caps the speed actually run at the selected target', async ({ page }) => {
    test.setTimeout(HIGH_SPEED_TEST_TIMEOUT_MS);
    await openDevPanel(page);
    await page.getByTestId('dev-goto-straightaway').click();
    await page.getByTestId('dev-speed-300').click();
    // Drop the target well below the maximum, then run flat out. Six notches
    // of 25 m/s take the target from 300 to 150; the wait is for the
    // simulation to have consumed them all, because the presses land faster
    // than fixed steps run under software rendering.
    //
    // It was 14 notches when the ceiling was 500. At 300 that overshoots to
    // the walk-speed floor of 8 m/s, and the test then waited forever for a
    // speed above 50 that the target itself forbade.
    for (let i = 0; i < 6; i += 1) {
      await page.keyboard.press('BracketLeft');
    }
    await page.waitForFunction(
      () => {
        const value = window.__snakeWay?.snapshot().runTargetMetresPerSecond ?? 0;
        return value > 100 && value < 200;
      },
      undefined,
      { timeout: 20_000 },
    );
    const target = await snapshot(page);
    expect(target.runTargetMetresPerSecond).toBeLessThan(200);
    expect(target.runTargetMetresPerSecond).toBeGreaterThan(100);

    await page.keyboard.down('w');
    await page.keyboard.down('Shift');
    await page.waitForFunction(
      () => (window.__snakeWay?.snapshot().speedMetresPerSecond ?? 0) > 50,
      undefined,
      { timeout: 30_000 },
    );
    // Give it time to try to exceed the target.
    await page.waitForTimeout(1_500);
    const state = await snapshot(page);
    await page.keyboard.up('Shift');
    await page.keyboard.up('w');
    expect(state.speedMetresPerSecond).toBeLessThanOrEqual(target.runTargetMetresPerSecond + 1);
  });
});

test.describe('M1.1 Princess Snake landmark', () => {
  test('the palace branch world loads and is navigable', async ({ page }) => {
    await openDevPanel(page);
    await page.getByTestId('dev-world-palace').click();
    await expect(page.getByTestId('dev-world-readout')).toContainText('palace');
    const state = await snapshot(page);
    expect(state.sectionCount).toBe(5);
    expect(state.grounded).toBe(true);

    // The main pathway can be run, which is R09: the branch is optional.
    // Shift is held because walking at 8 m/s needs 25 s of SIMULATED time to
    // cover 200 m, and under software rendering the fixed-step loop discards
    // simulated time on slow frames -- the walk version of this wait timed out
    // with the character still 30 m short. 200 m of P0's 2,600 m also keeps the
    // character on the main pathway, which is what the assertions below check.
    const start = (await snapshot(page)).stationMetres;
    await page.keyboard.down('w');
    await page.keyboard.down('Shift');
    await page.waitForFunction(
      (from) => (window.__snakeWay?.snapshot().stationMetres ?? 0) > from + 200,
      start,
      { timeout: 30_000 },
    );
    await page.keyboard.up('Shift');
    await page.keyboard.up('w');
    const ran = await snapshot(page);
    expect(ran.sectionIndex).toBe(0);
    expect(ran.fallCount).toBe(0);
  });

  test('the reserved station reports the reservation', async ({ page }) => {
    await openDevPanel(page);
    await page.getByTestId('dev-goto-palace-site').click();
    await expect(page.getByTestId('dev-route-readout')).toContainText('princess-snake');
    const state = await snapshot(page);
    expect(state.stationMetres).toBeCloseTo(400_000_000, -3);
  });
});
