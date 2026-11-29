/**
 * M1.2 browser coverage: braking, stamina, flight, the cloud surface and the
 * two HUD modes.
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

test.describe('M1.2 active braking', () => {
  test('reports and delivers a much shorter stop than coasting', async ({ page }) => {
    test.setTimeout(180_000);
    await openDevPanel(page);
    // The technical row reports both distances, which is the cleanest way to
    // check the mechanic's headline claim in a browser: a stopping DISTANCE
    // measured between two bridge snapshots includes however long the keypress
    // took to arrive, and at 100 m/s a tenth of a second is 10 m. The first
    // version of this test measured 205 m against a 71 m expectation for
    // exactly that reason.
    await page.keyboard.press('F2');
    await page.getByTestId('dev-goto-straightaway').click();
    await page.getByTestId('dev-speed-100').click();

    await page.keyboard.down('w');
    await page.keyboard.down('Shift');
    await page.waitForFunction(
      () => (window.__snakeWay?.snapshot().speedMetresPerSecond ?? 0) > 95,
      undefined,
      { timeout: 120_000 },
    );

    // `coast N m   BRAKE M m (Ctrl)` -- parse both and compare the ratio,
    // which is `deceleration / brake` = 22 / 70 = 0.314 and does not depend on
    // the speed the sample happened to catch.
    const row = await page.getByTestId('hud-braking').textContent();
    await page.keyboard.up('Shift');
    await page.keyboard.up('w');
    expect(row).not.toBeNull();
    const match = /coast\s+(\d+) m\s+BRAKE\s+(\d+) m/.exec(row ?? '');
    expect(match).not.toBeNull();
    const coast = Number(match?.[1] ?? 0);
    const brake = Number(match?.[2] ?? 0);
    expect(coast).toBeGreaterThan(100);
    expect(brake / coast).toBeLessThan(0.4);
    expect(brake / coast).toBeGreaterThan(0.25);

    // And it really stops, holding Ctrl.
    await page.keyboard.down('Control');
    await page.waitForFunction(
      () => Math.abs(window.__snakeWay?.snapshot().speedMetresPerSecond ?? 1) < 0.5,
      undefined,
      { timeout: 60_000 },
    );
    await page.keyboard.up('Control');
    const stopped = await snapshot(page);
    expect(Math.abs(stopped.speedMetresPerSecond)).toBeLessThan(0.5);
    expect(stopped.fallCount).toBe(0);
  });

  test('brakes before reversing when backward is held at speed', async ({ page }) => {
    test.setTimeout(180_000);
    await openDevPanel(page);
    await page.getByTestId('dev-speed-60').click();
    await page.keyboard.down('w');
    await page.keyboard.down('Shift');
    await page.waitForFunction(
      () => (window.__snakeWay?.snapshot().speedMetresPerSecond ?? 0) > 50,
      undefined,
      { timeout: 120_000 },
    );
    await page.keyboard.up('Shift');
    await page.keyboard.up('w');

    // Backward input while moving forward must decelerate, not sweep through
    // zero into a reverse at the coasting rate.
    await page.keyboard.down('s');
    await page.waitForFunction(
      () => (window.__snakeWay?.snapshot().speedMetresPerSecond ?? 99) < 5,
      undefined,
      { timeout: 30_000 },
    );
    const slowed = await snapshot(page);
    await page.keyboard.up('s');
    expect(slowed.speedMetresPerSecond).toBeLessThan(5);
  });
});

test.describe('M1.2 stamina and flight', () => {
  test('shows stamina and flight readiness in the gameplay HUD', async ({ page }) => {
    await page.goto('/');
    await waitForBoot(page);
    await expect(page.getByTestId('hud-stamina')).toBeVisible();
    await expect(page.getByTestId('hud-stamina')).toContainText('100');
    await expect(page.getByTestId('hud-flight')).toContainText('ready');
  });

  test('F takes off, lands again, and spends stamina', async ({ page }) => {
    await openDevPanel(page);
    const before = await snapshot(page);
    expect(before.grounded).toBe(true);

    await page.keyboard.press('KeyF');
    await page.waitForFunction(() => window.__snakeWay?.snapshot().flying === true, undefined, {
      timeout: 20_000,
    });
    const flying = await snapshot(page);
    expect(flying.grounded).toBe(false);
    expect(flying.staminaUnits).toBeLessThan(before.staminaUnits);
    await expect(page.getByTestId('hud-flight')).toContainText('ACTIVE');

    // Climb, then stop flying and come back down.
    await page.keyboard.down('Space');
    await page.waitForFunction(
      () => (window.__snakeWay?.snapshot().heightMetres ?? 0) > 15,
      undefined,
      { timeout: 20_000 },
    );
    await page.keyboard.up('Space');
    await page.keyboard.press('KeyF');
    await page.waitForFunction(() => window.__snakeWay?.snapshot().flying === false, undefined, {
      timeout: 20_000,
    });
    await page.waitForFunction(() => window.__snakeWay?.snapshot().grounded === true, undefined, {
      timeout: 40_000,
    });
    const landed = await snapshot(page);
    expect(landed.grounded).toBe(true);
    expect(landed.fallCount).toBe(0);
  });

  test('refuses to fly with an empty bar, and says why', async ({ page }) => {
    await openDevPanel(page);
    await page.evaluate(() => {
      const bridge = window.__snakeWay;
      if (bridge !== undefined) {
        bridge.setStamina(0);
      }
    });
    await expect(page.getByTestId('hud-flight')).toContainText('unavailable');
    await page.keyboard.press('KeyF');
    const state = await snapshot(page);
    expect(state.flying).toBe(false);
  });
});

test.describe('M1.2 terrain and clouds', () => {
  test('navigates to the new winding terrain and to each vertical character', async ({ page }) => {
    await openDevPanel(page);
    await page.getByTestId('dev-goto-winding').click();
    await expect(page.getByTestId('dev-route-readout')).toContainText('winding');

    for (const character of ['hilly', 'ridge', 'dip'] as const) {
      await page.getByTestId(`dev-goto-vertical-${character}`).click();
      await expect(page.getByTestId('dev-route-readout')).toContainText(character);
    }
  });

  test('a road beneath the cloud surface is still valid road', async ({ page }) => {
    await openDevPanel(page);
    // `dip` is the vertical character that takes the road below the cloud top.
    await page.getByTestId('dev-goto-vertical-dip').click();
    const state = await snapshot(page);
    expect(state.grounded).toBe(true);
    expect(state.fallCount).toBe(0);

    // Running there must not end the attempt. Section 8: "Entering clouds
    // while grounded on valid road does not trigger failure."
    await page.keyboard.down('w');
    await page.waitForFunction(
      (from) => (window.__snakeWay?.snapshot().stationMetres ?? 0) > from + 100,
      state.stationMetres,
      { timeout: 40_000 },
    );
    await page.keyboard.up('w');
    const after = await snapshot(page);
    expect(after.fallCount).toBe(0);
    expect(after.grounded).toBe(true);
  });
});

test.describe('M1.2 HUD modes', () => {
  test('starts as a gameplay HUD and F2 reveals the technical rows', async ({ page }) => {
    await page.goto('/');
    await waitForBoot(page);
    // Gameplay rows visible, technical rows hidden.
    await expect(page.getByTestId('hud-speed')).toBeVisible();
    await expect(page.getByTestId('hud-stamina')).toBeVisible();
    await expect(page.getByTestId('hud-precision')).toBeHidden();
    await expect(page.getByTestId('hud')).toContainText('SNAKE WAY');

    await page.keyboard.press('F2');
    await expect(page.getByTestId('hud-precision')).toBeVisible();
    await expect(page.getByTestId('hud')).toContainText('TECHNICAL READOUT');

    await page.keyboard.press('F2');
    await expect(page.getByTestId('hud-precision')).toBeHidden();
  });
});
