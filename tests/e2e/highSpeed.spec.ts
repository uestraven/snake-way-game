/**
 * M0.1 browser coverage: the developer fixture controls, the speed-aware
 * camera and the sprite experiment, in a real browser against the production
 * build.
 *
 * These run against a build with `VITE_ENABLE_DEVTOOLS=true`. A plain
 * production build has none of these controls; `npm run check:production`
 * asserts that.
 */

import { expect, test, type Page } from '@playwright/test';
import { collectConsoleErrors, snapshot, waitForBoot } from './bridge.js';

async function openDevPanel(page: Page): Promise<void> {
  await page.goto('/');
  await waitForBoot(page);
  await page.keyboard.press('F1');
  await expect(page.getByTestId('dev-panel')).toBeVisible();
}

/** Holds forward and run while steering back toward the centreline. */
async function driveCentred(page: Page, durationMs: number): Promise<void> {
  await page.keyboard.down('w');
  await page.keyboard.down('Shift');
  const deadline = Date.now() + durationMs;
  let holding: 'a' | 'd' | null = null;
  while (Date.now() < deadline) {
    const state = await snapshot(page);
    if (!state.grounded) {
      break;
    }
    const halfWidth = state.halfWidthMetres ?? 5.5;
    const tolerance = halfWidth * 0.08;
    // Reducing a positive lateral offset needs a positive heading offset, and
    // steering right lowers it, so a positive offset is corrected with 'a'.
    const wanted =
      state.lateralMetres > tolerance ? 'a' : state.lateralMetres < -tolerance ? 'd' : null;
    if (wanted !== holding) {
      if (holding !== null) {
        await page.keyboard.up(holding);
      }
      if (wanted !== null) {
        await page.keyboard.down(wanted);
      }
      holding = wanted;
    }
    await page.waitForTimeout(100);
  }
  if (holding !== null) {
    await page.keyboard.up(holding);
  }
  await page.keyboard.up('Shift');
  await page.keyboard.up('w');
}

test.describe('M0.1 developer fixtures in the browser', () => {
  test('loads a mid-speed fixture and reaches its target speed', async ({ page }) => {
    const errors = collectConsoleErrors(page);
    await openDevPanel(page);

    const before = await snapshot(page);
    expect(before.routeLengthMetres).toBe(1_000_000_000);

    await page.getByTestId('dev-fixture-F04').click();
    await expect(page.getByTestId('dev-fixture-geometry')).toContainText('F04');

    const loaded = await snapshot(page);
    expect(loaded.routeLabel).toContain('F04');
    expect(loaded.routeLengthMetres).toBeLessThan(1_000_000_000);
    expect(loaded.runSpeedMetresPerSecond).toBeCloseTo(1000 / 3.6, 1);

    await driveCentred(page, 6000);
    const moving = await snapshot(page);
    expect(moving.speedMetresPerSecond).toBeGreaterThan((1000 / 3.6) * 0.9);
    expect(moving.stationMetres).toBeGreaterThan(500);
    expect(moving.substeps).toBeGreaterThan(1);

    expect(errors).toEqual([]);
  });

  test('loads the extreme stress fixture without breaking the renderer', async ({ page }) => {
    const errors = collectConsoleErrors(page);
    await openDevPanel(page);

    await page.getByTestId('dev-fixture-F10').click();
    await expect(page.getByTestId('dev-fixture-geometry')).toContainText('F10');

    const loaded = await snapshot(page);
    expect(loaded.runSpeedMetresPerSecond).toBeCloseTo(100_000 / 3.6, 0);
    // The road is widened to hold a usable visual angle at 6.9 km.
    expect(loaded.halfWidthMetres).toBeGreaterThan(40);
    // At rest the look-ahead is at its minimum: it is derived from the CURRENT
    // speed, not from the fixture's target.
    expect(loaded.cameraLookAheadMetres).toBeLessThan(100);

    await page.keyboard.down('w');
    await page.keyboard.down('Shift');
    // Wait for the condition this test is ABOUT -- a floating-origin rebase
    // under sustained motion -- rather than for a fixed three seconds and then
    // hoping one happened. The fixed wait passed for four milestones and then
    // failed when M1.4-A's road mesh grew by 62%: a heavier mesh build means
    // fewer fixed steps in the same wall-clock, so the same three seconds
    // covered less ground and the anchor had not yet advanced. The assertion
    // was right and the wait was measuring the wrong thing.
    const startedMs = Date.now();
    await page.waitForFunction(
      () => (window.__snakeWay?.snapshot().rebaseCount ?? 0) > 0,
      undefined,
      { timeout: 30_000 },
    );
    const rebaseAfterMs = Date.now() - startedMs;
    const fast = await snapshot(page);
    await page.keyboard.up('Shift');
    await page.keyboard.up('w');
    console.log(`MEASURED F10 stress fixture: first rebase after ${rebaseAfterMs} ms`);

    expect(Number.isFinite(fast.stationMetres)).toBe(true);
    expect(Number.isFinite(fast.localPosition.x)).toBe(true);
    expect(fast.stationMetres).toBeGreaterThan(10_000);
    expect(fast.rebaseCount).toBeGreaterThan(0);
    // Now that it is moving, the camera must see tens of kilometres.
    expect(fast.cameraLookAheadMetres).toBeGreaterThan(10_000);
    expect(fast.cameraFarPlaneMetres).toBeGreaterThan(fast.cameraLookAheadMetres);
    expect(errors).toEqual([]);
  });

  test('switches geometry presets and changes the road width', async ({ page }) => {
    await openDevPanel(page);

    await page.getByTestId('dev-preset-narrow').click();
    await page.getByTestId('dev-fixture-F10').click();
    const narrow = await snapshot(page);

    await page.getByTestId('dev-preset-broad').click();
    const broad = await snapshot(page);

    expect(broad.halfWidthMetres).toBeGreaterThan(narrow.halfWidthMetres * 2);
    expect(broad.runSpeedMetresPerSecond).toBeCloseTo(narrow.runSpeedMetresPerSecond, 0);
  });

  test('returns to the real route', async ({ page }) => {
    await openDevPanel(page);
    await page.getByTestId('dev-fixture-F05').click();
    expect((await snapshot(page)).routeLengthMetres).toBeLessThan(1_000_000_000);

    await page.getByTestId('dev-fixture-none').click();
    await expect(page.getByTestId('dev-fixture-geometry')).toContainText('real route');
    const restored = await snapshot(page);
    expect(restored.routeLengthMetres).toBe(1_000_000_000);
    expect(restored.stationMetres).toBe(0);
  });

  test('the speed-aware camera can be toggled and changes visible distance', async ({ page }) => {
    await openDevPanel(page);
    await page.getByTestId('dev-fixture-F08').click();

    // The look-ahead is derived from the CURRENT speed, so the comparison only
    // means anything while the character is actually moving fast.
    await page.keyboard.down('w');
    await page.keyboard.down('Shift');
    await page.waitForTimeout(2500);
    const aware = await snapshot(page);
    expect(aware.cameraLookAheadMetres).toBeGreaterThan(1000);

    await page.getByTestId('dev-toggle-speed-camera').click();
    await page.waitForTimeout(500);
    const unaware = await snapshot(page);
    await page.keyboard.up('Shift');
    await page.keyboard.up('w');

    // With speed-awareness off the camera reverts to the fixed look-ahead.
    expect(unaware.cameraLookAheadMetres).toBeLessThan(aware.cameraLookAheadMetres);
  });

  test('the sprite experiment cycles direction counts', async ({ page }) => {
    const errors = collectConsoleErrors(page);
    await openDevPanel(page);
    await page.getByTestId('dev-fixture-F02').click();

    expect((await snapshot(page)).spriteDirectionCount).toBeNull();

    // Dynamically imported chunk: retry the click rather than wait once.
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const count = await page.evaluate(
        () => window.__snakeWay?.snapshot().spriteDirectionCount ?? null,
      );
      if (count !== null) {
        break;
      }
      await page.getByTestId('dev-toggle-sprite').click();
      await page.waitForTimeout(1500);
    }
    await page.waitForFunction(
      () => window.__snakeWay?.snapshot().spriteDirectionCount === 16,
      undefined,
      { timeout: 20_000 },
    );

    await page.getByTestId('dev-toggle-sprite').click();
    await page.waitForFunction(
      () => window.__snakeWay?.snapshot().spriteDirectionCount === 32,
      undefined,
      { timeout: 10_000 },
    );

    await page.getByTestId('dev-toggle-sprite').click();
    await page.waitForTimeout(400);
    expect(errors).toEqual([]);
  });

  test('the HUD reports the new diagnostics with units', async ({ page }) => {
    await openDevPanel(page);
    await page.getByTestId('dev-fixture-F06').click();
    await page.keyboard.down('w');
    await page.keyboard.down('Shift');
    await page.waitForTimeout(2500);
    await page.keyboard.up('Shift');
    await page.keyboard.up('w');

    // M1.2 made the HUD a short gameplay readout by default, with the
    // technical rows behind F2. This test is about the technical diagnostics,
    // so it asks for them.
    await page.keyboard.press('F2');

    await expect(page.getByTestId('hud-speed')).toContainText('km/h');
    await expect(page.getByTestId('hud-speed')).toContainText('target');
    await expect(page.getByTestId('hud-geometry')).toContainText('width');
    await expect(page.getByTestId('hud-geometry')).toContainText('curvature');
    // M1.2 renamed this row's contents: it now reports the coasting distance
    // AND the active-brake distance side by side, because the difference is
    // the point of the brake.
    await expect(page.getByTestId('hud-braking')).toContainText('coast');
    await expect(page.getByTestId('hud-braking')).toContainText('BRAKE');
    await expect(page.getByTestId('hud-braking')).toContainText('substeps');
    await expect(page.getByTestId('hud-cameraView')).toContainText('look-ahead');
    await expect(page.getByTestId('hud-cameraView')).toContainText('visible road');
    await expect(page.getByTestId('hud-precision')).toContainText('float32 resolution');
    await expect(page.getByTestId('hud-chunks')).toContainText('meshes');
    await expect(page.getByTestId('hud-fixture')).toContainText('F06');
  });

  test('manual control still applies at fixture speed', async ({ page }) => {
    await openDevPanel(page);
    await page.getByTestId('dev-fixture-F03').click();

    // Shift alone must still do nothing, at any speed.
    await page.keyboard.down('Shift');
    await page.waitForTimeout(1200);
    await page.keyboard.up('Shift');
    const idle = await snapshot(page);
    expect(idle.speedMetresPerSecond).toBe(0);

    // Steering right must move the character to the road's right.
    await page.keyboard.down('w');
    await page.keyboard.down('Shift');
    await page.keyboard.down('d');
    await page.waitForTimeout(1500);
    await page.keyboard.up('d');
    await page.keyboard.up('Shift');
    await page.keyboard.up('w');
    const steered = await snapshot(page);
    expect(steered.lateralMetres).toBeGreaterThan(0);
  });
});
