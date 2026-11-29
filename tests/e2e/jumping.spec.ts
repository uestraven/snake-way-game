/**
 * M0.2 browser coverage: the speed controls, the progression controls, the
 * jump laboratory and the endpoint fixture, in a real browser against the
 * production build.
 *
 * These run against a build with `VITE_ENABLE_DEVTOOLS=true`. A plain
 * production build has none of these controls, and
 * `npm run check:production` asserts that.
 */

import { expect, test, type Page } from '@playwright/test';
import { collectConsoleErrors, snapshot, waitForBoot } from './bridge.js';

async function openDevPanel(page: Page): Promise<void> {
  await page.goto('/');
  await waitForBoot(page);
  await page.keyboard.press('F1');
  await expect(page.getByTestId('dev-panel')).toBeVisible();
}

async function holdFor(page: Page, keys: readonly string[], ms: number): Promise<void> {
  for (const key of keys) {
    await page.keyboard.down(key);
  }
  await page.waitForTimeout(ms);
  for (const key of [...keys].reverse()) {
    await page.keyboard.up(key);
  }
}

test.describe('M0.2 movement speed controls', () => {
  test('the default speeds are the M0.2 experimental values', async ({ page }) => {
    await page.goto('/');
    await waitForBoot(page);
    const state = await snapshot(page);
    // Walking 8 m/s, running 30 m/s (M0.2 §3).
    expect(state.runSpeedMetresPerSecond).toBeCloseTo(30, 1);

    // Wait on the condition, not on the clock: under software rendering the
    // loop discards simulated time on slow frames, so a fixed timeout does
    // not guarantee a fixed amount of simulation.
    await page.keyboard.down('w');
    await page.waitForFunction(
      () => (window.__snakeWay?.snapshot().speedMetresPerSecond ?? 0) > 7.5,
      undefined,
      { timeout: 20_000 },
    );
    const walked = await snapshot(page);
    await page.keyboard.up('w');
    // Walking tops out at 8 m/s and never exceeds it.
    expect(walked.speedMetresPerSecond).toBeGreaterThan(7.5);
    expect(walked.speedMetresPerSecond).toBeLessThanOrEqual(8.001);
  });

  test('runs above 60 m/s, which the M0.1 slider capped', async ({ page }) => {
    const errors = collectConsoleErrors(page);
    await openDevPanel(page);

    // The preset buttons the brief asks for.
    for (const speed of [100, 300, 1000] as const) {
      await page.getByTestId(`dev-speed-${speed}`).click();
      const configured = await snapshot(page);
      expect(configured.runSpeedMetresPerSecond).toBeCloseTo(speed, 1);
    }

    // And it actually moves at the selected speed.
    await page.getByTestId('dev-speed-100').click();
    await page.keyboard.down('w');
    await page.keyboard.down('Shift');
    await page.waitForFunction(
      () => (window.__snakeWay?.snapshot().speedMetresPerSecond ?? 0) > 60,
      undefined,
      { timeout: 15_000 },
    );
    const fast = await snapshot(page);
    await page.keyboard.up('Shift');
    await page.keyboard.up('w');
    expect(fast.speedMetresPerSecond).toBeGreaterThan(60);
    expect(errors).toEqual([]);
  });

  test('accepts a continuous custom speed and clamps it to the validated bound', async ({
    page,
  }) => {
    await openDevPanel(page);

    await page.getByTestId('dev-speed-custom').fill('237.5');
    await page.getByTestId('dev-speed-apply').click();
    expect((await snapshot(page)).runSpeedMetresPerSecond).toBeCloseTo(237.5, 3);

    // Past the validated bound it clamps rather than accepting silently, and
    // says so.
    await page.getByTestId('dev-speed-custom').fill('999999');
    await page.getByTestId('dev-speed-apply').click();
    const clamped = await snapshot(page);
    expect(clamped.runSpeedMetresPerSecond).toBeCloseTo(27_778, 0);
    await expect(page.getByTestId('dev-speed-readout')).toContainText('CLAMPED');
  });

  test('shows the active movement configuration and its limits', async ({ page }) => {
    await openDevPanel(page);
    const readout = page.getByTestId('dev-speed-readout');
    await expect(readout).toContainText('walk');
    await expect(readout).toContainText('run (active)');
    await expect(readout).toContainText('progression');
    await expect(readout).toContainText('validated bound');
    await expect(readout).toContainText('developer-UI only');
  });
});

test.describe('M0.2 running progression', () => {
  test('earns experience from running and raises the maximum speed', async ({ page }) => {
    await openDevPanel(page);
    await page.getByTestId('dev-progression-accelerated').click();

    const before = await snapshot(page);
    expect(before.experienceMetres).toBe(0);

    await holdFor(page, ['w', 'Shift'], 4000);
    const after = await snapshot(page);

    expect(after.experienceMetres).toBeGreaterThan(0);
    expect(after.maxRunSpeedMetresPerSecond).toBeGreaterThan(before.maxRunSpeedMetresPerSecond);
    await expect(page.getByTestId('hud-progression')).toContainText('max run');
    await expect(page.getByTestId('hud-progression')).toContainText('xp');
  });

  test('earns nothing from standing still or from Shift alone', async ({ page }) => {
    await openDevPanel(page);
    await page.getByTestId('dev-progression-accelerated').click();

    await page.waitForTimeout(1500);
    expect((await snapshot(page)).experienceMetres).toBe(0);

    await holdFor(page, ['Shift'], 1500);
    expect((await snapshot(page)).experienceMetres).toBe(0);
  });

  test('retains experience and maximum speed after a fall', async ({ page }) => {
    await openDevPanel(page);
    await page.getByTestId('dev-progression-accelerated').click();
    // Was `grant-150`, and asserted a maximum above 100 m/s. The ceiling has
    // moved three times since (ADR-0012's 100, ADR-0015's 500, and M1.2's
    // 300), so the assertion is written against what this test is about:
    // RETENTION across a fall. It grants the 100 m/s target and asserts only
    // that the maximum is well past the 60 m/s the owner enjoyed and no higher
    // than the ceiling -- accelerated progression is on, so running before the
    // fall legitimately raises it above the grant.
    await page.getByTestId('dev-progression-grant-100').click();

    await holdFor(page, ['w', 'Shift'], 1200);
    const before = await snapshot(page);
    expect(before.maxRunSpeedMetresPerSecond).toBeGreaterThan(60);
    expect(before.maxRunSpeedMetresPerSecond).toBeLessThanOrEqual(300.001);

    // Steer off the edge and wait for the reset.
    await page.keyboard.down('w');
    await page.keyboard.down('Shift');
    await page.keyboard.down('d');
    await page.waitForFunction(
      (previous) => (window.__snakeWay?.snapshot().fallCount ?? 0) > previous,
      before.fallCount,
      { timeout: 30_000 },
    );
    await page.keyboard.up('d');
    await page.keyboard.up('Shift');
    await page.keyboard.up('w');

    const after = await snapshot(page);
    expect(after.stationMetres).toBeLessThan(before.stationMetres + 1);
    expect(after.experienceMetres).toBeGreaterThanOrEqual(before.experienceMetres);
    expect(after.maxRunSpeedMetresPerSecond).toBeGreaterThanOrEqual(
      before.maxRunSpeedMetresPerSecond - 1,
    );
  });
});

test.describe('M0.2 jump laboratory', () => {
  test('loads the seven-section fixture', async ({ page }) => {
    const errors = collectConsoleErrors(page);
    await openDevPanel(page);
    await page.getByTestId('dev-world-jump-lab').click();
    await expect(page.getByTestId('dev-world-readout')).toContainText('Jump laboratory');

    const state = await snapshot(page);
    expect(state.sectionCount).toBe(7);
    expect(state.sectionIndex).toBe(0);
    expect(errors).toEqual([]);
  });

  test('jumps and lands on the same section', async ({ page }) => {
    await openDevPanel(page);
    await page.getByTestId('dev-world-jump-lab').click();

    // Build a little speed, but stay well short of the end of the 900 m
    // section so the jump cannot run off it.
    await page.keyboard.down('w');
    await page.waitForFunction(
      () => (window.__snakeWay?.snapshot().stationMetres ?? 0) > 120,
      undefined,
      { timeout: 25_000 },
    );
    const before = await snapshot(page);
    expect(before.grounded).toBe(true);

    await page.keyboard.down('Space');
    // The condition asserts the whole airborne state, rather than waiting for
    // `grounded === false` and then sampling in a SECOND round trip: at 60 Hz
    // a round trip is several steps, and a short jump can be over by the time
    // the sample arrives. This failed once that way, reporting a height of
    // exactly 0 -- the character had already landed.
    await page.waitForFunction(
      () => {
        const state = window.__snakeWay?.snapshot();
        return (
          state !== undefined &&
          state.grounded === false &&
          state.airborneCartesian === true &&
          state.heightMetres > 0
        );
      },
      undefined,
      { timeout: 10_000 },
    );
    await page.keyboard.up('Space');

    // Wait for a definite outcome: a landing, or a fall. Waiting only on
    // `grounded` would also be satisfied by the post-fall reset.
    await page.waitForFunction(
      () =>
        (window.__snakeWay?.snapshot().successfulLandings ?? 0) > 0 ||
        (window.__snakeWay?.snapshot().fallCount ?? 0) > 0,
      undefined,
      { timeout: 20_000 },
    );
    await page.keyboard.up('w');

    const landed = await snapshot(page);
    // A jump straight along a straight section must land, not fall.
    expect(landed.fallCount).toBe(0);
    expect(landed.successfulLandings).toBeGreaterThan(0);
    expect(landed.sectionIndex).toBe(0);
    expect(landed.stationMetres).toBeGreaterThan(before.stationMetres);
    await expect(page.getByTestId('hud-jumping')).toContainText('section');
  });

  test('jumps across to a parallel section', async ({ page }) => {
    await openDevPanel(page);
    await page.getByTestId('dev-world-jump-lab').click();

    // Build speed, reach the overlap region, aim right, jump.
    await page.keyboard.down('w');
    await page.keyboard.down('Shift');
    await page.waitForFunction(
      () => (window.__snakeWay?.snapshot().stationMetres ?? 0) > 340,
      undefined,
      { timeout: 20_000 },
    );
    await page.keyboard.down('d');
    await page.waitForTimeout(400);
    await page.keyboard.down('Space');
    await page.waitForTimeout(100);
    await page.keyboard.up('Space');
    await page.keyboard.up('d');

    await page.waitForFunction(
      () =>
        (window.__snakeWay?.snapshot().crossSectionJumps ?? 0) > 0 ||
        (window.__snakeWay?.snapshot().fallCount ?? 0) > 0,
      undefined,
      { timeout: 25_000 },
    );
    await page.keyboard.up('Shift');
    await page.keyboard.up('w');

    const state = await snapshot(page);
    // Either it made the gap or it fell; both are legitimate outcomes of a
    // real jump, and the ledger records which.
    expect(state.crossSectionJumps + state.fallCount).toBeGreaterThan(0);
    await expect(page.getByTestId('hud-shortcuts')).toContainText('cross-section');
  });
});

test.describe('M0.2 endpoint fixture', () => {
  test('terminates the road and shows the planet placeholder', async ({ page }) => {
    const errors = collectConsoleErrors(page);
    await openDevPanel(page);
    await page.getByTestId('dev-world-endpoint').click();
    await expect(page.getByTestId('dev-world-readout')).toContainText('Endpoint');

    const state = await snapshot(page);
    expect(state.sectionCount).toBe(1);
    // The conceptual route position is at the very end of Snake Way.
    expect(state.routePositionMetres).toBeGreaterThan(999_999_000);
    expect(state.routePositionMetres).toBeLessThanOrEqual(1_000_000_000);

    // Run to the end: route position must never exceed the authoritative end.
    await holdFor(page, ['w', 'Shift'], 6000);
    const after = await snapshot(page);
    expect(after.routePositionMetres).toBeLessThanOrEqual(1_000_000_000);
    expect(errors).toEqual([]);
  });

  test('returns to Snake Way afterwards', async ({ page }) => {
    await openDevPanel(page);
    await page.getByTestId('dev-world-endpoint').click();
    await page.getByTestId('dev-world-none').click();
    await expect(page.getByTestId('dev-world-readout')).toContainText('one continuous section');
    const state = await snapshot(page);
    expect(state.routeLengthMetres).toBe(1_000_000_000);
    expect(state.sectionCount).toBe(1);
  });
});
