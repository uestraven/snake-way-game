/**
 * Captures the visual evidence requested by the milestone handoff.
 *
 * Output: docs/evidence/screenshots/*.png. Re-running this spec regenerates
 * every image, so the evidence is reproducible rather than hand-collected.
 *
 * Note on the steering helper: holding forward without steering drifts the
 * character off the road (there is no automatic steering), so travelling any
 * distance requires a controller. `steerTowardCentre` is a crude one, driven
 * from the debug bridge, and exists only so the screenshots are repeatable.
 */

import { expect, test, type Page } from '@playwright/test';
import { snapshot, waitForBoot } from './bridge.js';

const OUTPUT_DIR = 'docs/evidence/screenshots';

async function boot(page: Page): Promise<void> {
  await page.goto('/');
  await waitForBoot(page);
  await page.waitForTimeout(400);
}

async function shoot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: `${OUTPUT_DIR}/${name}.png`, fullPage: false });
}

/** Travels forward for roughly `durationMs`, steering back toward the centre. */
async function steerTowardCentre(page: Page, durationMs: number, run: boolean): Promise<void> {
  await page.keyboard.down('w');
  if (run) {
    await page.keyboard.down('Shift');
  }
  const deadline = Date.now() + durationMs;
  let holding: 'a' | 'd' | null = null;
  while (Date.now() < deadline) {
    const state = await snapshot(page);
    if (!state.grounded) {
      break;
    }
    const wanted = state.lateralMetres > 0.4 ? 'a' : state.lateralMetres < -0.4 ? 'd' : null;
    if (wanted !== holding) {
      if (holding !== null) {
        await page.keyboard.up(holding);
      }
      if (wanted !== null) {
        await page.keyboard.down(wanted);
      }
      holding = wanted;
    }
    await page.waitForTimeout(120);
  }
  if (holding !== null) {
    await page.keyboard.up(holding);
  }
  if (run) {
    await page.keyboard.up('Shift');
  }
  await page.keyboard.up('w');
}

test.describe('visual evidence', () => {
  test('captures the required screenshots', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await boot(page);

    // 1. Initial scene: sky, cloud layer, suspended pathway, placeholder
    //    character with its heading plate, technical HUD.
    await shoot(page, '01-initial-scene');

    // 2. Collision boundary and route centreline, while grounded at the start.
    await page.keyboard.press('F1');
    await page.getByTestId('dev-toggle-centreline').click();
    await page.getByTestId('dev-toggle-collision').click();
    await page.waitForTimeout(400);
    await shoot(page, '02-collision-and-centreline');

    // 3. The developer panel's precision probe output.
    await page.getByTestId('dev-run-probe').click();
    await expect(page.getByTestId('dev-precision')).toContainText('station(km)');
    await shoot(page, '03-dev-panel-precision');

    await page.getByTestId('dev-toggle-centreline').click();
    await page.getByTestId('dev-toggle-collision').click();
    await page.keyboard.press('F1');

    // 4. Walking.
    await page.keyboard.down('w');
    await page.waitForTimeout(1800);
    await shoot(page, '04-walking');
    await page.keyboard.up('w');
    await page.waitForTimeout(600);

    // 5. Running, on a straight stretch.
    await page.keyboard.down('w');
    await page.keyboard.down('Shift');
    await page.waitForTimeout(2500);
    await shoot(page, '05-running');
    await page.keyboard.up('Shift');
    await page.keyboard.up('w');

    // 6. Curved pathway, reached by travelling with corrective steering.
    await steerTowardCentre(page, 14_000, true);
    await shoot(page, '06-curved-pathway');

    const travelled = await snapshot(page);
    expect(travelled.stationMetres).toBeGreaterThan(50);

    // 7. Leaving the road, with the edge still in frame.
    await page.keyboard.down('w');
    await page.keyboard.down('Shift');
    await page.keyboard.down('d');
    await page.waitForFunction(() => window.__snakeWay?.snapshot().grounded === false, {
      timeout: 25_000,
    });
    await page.keyboard.up('d');
    await page.waitForTimeout(250);
    await shoot(page, '07-leaving-the-road');

    // 8. Mid-fall, well below the road. Waiting on height rather than on a
    //    timer keeps the shot deterministic regardless of frame rate.
    await page.waitForFunction(() => (window.__snakeWay?.snapshot().heightMetres ?? 0) < -45, {
      timeout: 25_000,
    });
    await shoot(page, '08-falling');
    await page.keyboard.up('Shift');
    await page.keyboard.up('w');

    // 9. Paused overlay, after the reset has returned us to station zero.
    await page.waitForFunction(() => (window.__snakeWay?.snapshot().fallCount ?? 0) > 0, {
      timeout: 25_000,
    });
    await page.waitForTimeout(400);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('pause-overlay')).toBeVisible();
    await shoot(page, '09-paused-after-reset');
    await page.keyboard.press('Escape');

    // 10. The far end of the route: same geometry, same scale, station 999,999 km.
    await page.keyboard.press('F1');
    await page.getByTestId('dev-jump-999999').click();
    await page.waitForTimeout(800);
    await shoot(page, '10-station-999999km');
  });
});
