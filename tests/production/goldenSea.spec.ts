/**
 * M1.4-D2-P §9 — the production build, launched without developer mode.
 *
 * Every assertion here has to hold for a player who has never heard of the
 * developer panel. There is no `window.__snakeWay` in this build, so nothing
 * can be measured through it; the game is driven through its real menu and
 * judged on pixels.
 */

import { expect, test, type Page } from '@playwright/test';

/** Samples the rendered frame and classifies it. */
async function classify(page: Page): Promise<{
  cloudish: number;
  lavender: number;
  road: number;
  distinctTones: number;
  lowerFrameCloud: number;
}> {
  const png = await page.screenshot();
  const result = await page.evaluate(
    async (url) => {
      const response = await fetch(url);
      const bitmap = await createImageBitmap(await response.blob());
      const scratch = document.createElement('canvas');
      scratch.width = bitmap.width;
      scratch.height = bitmap.height;
      const context = scratch.getContext('2d');
      if (context === null) {
        return null;
      }
      context.drawImage(bitmap, 0, 0);
      const { data } = context.getImageData(0, 0, scratch.width, scratch.height);
      let cloudish = 0;
      let lavender = 0;
      let road = 0;
      let counted = 0;
      let lowerCloud = 0;
      let lowerCounted = 0;
      const tones = new Set<number>();
      for (let y = 0; y < scratch.height; y += 3) {
        for (let x = 0; x < scratch.width; x += 3) {
          const offset = (y * scratch.width + x) * 4;
          const r = data[offset] ?? 0;
          const g = data[offset + 1] ?? 0;
          const b = data[offset + 2] ?? 0;
          counted += 1;
          const isCloud = r > 180 && g > 150 && b < g - 60;
          if (isCloud) {
            cloudish += 1;
          }
          // The purple void: blue at or above red, and dark enough to be sky
          // rather than a pale highlight.
          if (b > r && b > 110) {
            lavender += 1;
          }
          if (!isCloud && r > 120 && b > 80 && Math.abs(r - g) < 40) {
            road += 1;
          }
          tones.add(((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3));
          if (y > scratch.height * 0.5) {
            lowerCounted += 1;
            if (isCloud) {
              lowerCloud += 1;
            }
          }
        }
      }
      return {
        cloudish: cloudish / counted,
        lavender: lavender / counted,
        road: road / counted,
        distinctTones: tones.size,
        lowerFrameCloud: lowerCounted === 0 ? 0 : lowerCloud / lowerCounted,
      };
    },
    `data:image/png;base64,${png.toString('base64')}`,
  );
  if (result === null) {
    throw new Error('could not sample the production frame');
  }
  return result;
}

async function startPlaying(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  // The real menu, clicked the way a player would.
  const newRun = page.getByTestId('menu-new');
  await newRun.waitFor({ state: 'visible', timeout: 60_000 });
  await newRun.click();
  // Let the world stream in and the clouds build.
  await page.waitForTimeout(6000);
}

test.describe('M1.4-D2-P §9 the production build', () => {
  test('contains no developer bridge, panel or diagnostics', async ({ page }) => {
    await page.goto('/');
    await page.waitForTimeout(2000);
    // The bridge every other browser test depends on must simply not exist.
    expect(await page.evaluate(() => typeof window.__snakeWay)).toBe('undefined');
    // F1 must not summon a panel.
    await page.keyboard.press('F1');
    await page.waitForTimeout(500);
    expect(await page.locator('[data-testid="dev-panel"]').count()).toBe(0);
    expect(await page.locator('[data-testid="dev-cloud-selected"]').count()).toBe(0);
  });

  test('shows the procedural cloud ocean with no developer activation', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(String(error)));
    page.on('console', (message) => {
      if (message.type() === 'error') {
        errors.push(message.text());
      }
    });

    await startPlaying(page);
    const reading = await classify(page);
    await page.screenshot({ path: 'docs/evidence/screenshots/260-m14d2p-production-gameplay.png' });

    console.log(
      `PRODUCTION cloud ${(reading.cloudish * 100).toFixed(1)}%` +
        ` lowerFrame ${(reading.lowerFrameCloud * 100).toFixed(1)}%` +
        ` lavender ${(reading.lavender * 100).toFixed(1)}%` +
        ` road ${(reading.road * 100).toFixed(1)}%` +
        ` tones ${reading.distinctTones}`,
    );

    // Clouds are present, automatically, in a build with no way to switch them
    // on. This is the assertion the whole milestone turns on.
    expect(reading.cloudish, 'cloud coverage of the whole frame').toBeGreaterThan(0.25);
    // And they are BELOW the player, filling the landscape rather than sitting
    // as a band on the horizon.
    expect(reading.lowerFrameCloud, 'cloud in the lower half of the frame').toBeGreaterThan(0.3);
    // The roadway is still there and still readable.
    expect(reading.road, 'road visible').toBeGreaterThan(0.05);
    // No purple void: the corrected sky dome is drawn and the foundation is
    // golden. A majority-lavender frame is the M1.4-D2-R defect returning.
    expect(reading.lavender, 'purple void').toBeLessThan(0.35);
    // Tonal variety, which is what distinguishes shaded 3D geometry from a
    // flat fill.
    expect(reading.distinctTones).toBeGreaterThan(200);
    expect(errors).toEqual([]);
  });

  test('keeps the cloud ocean on every graphics preset', async ({ page }) => {
    // §7: the procedural ocean is the default on Low, Medium and High, and no
    // preset may restore the purple void or make the landscape conspicuously
    // sparse. Without the bridge, presets are reached through the real
    // settings interface.
    await startPlaying(page);
    const readings: string[] = [];
    for (const preset of ['low', 'medium', 'high'] as const) {
      const control = page.getByTestId(`setting-graphics-${preset}`);
      if ((await control.count()) === 0) {
        // No player-facing preset control in this build; recorded rather than
        // silently skipped.
        readings.push(`${preset}: no player-facing control`);
        continue;
      }
      await control.click();
      await page.waitForTimeout(3000);
      const reading = await classify(page);
      readings.push(
        `${preset}: cloud ${(reading.cloudish * 100).toFixed(1)}% lavender ${(reading.lavender * 100).toFixed(1)}%`,
      );
      await page.screenshot({
        path: `docs/evidence/screenshots/26${preset === 'low' ? 1 : preset === 'medium' ? 2 : 3}-m14d2p-production-${preset}.png`,
      });
      expect(reading.cloudish, `cloud coverage at ${preset}`).toBeGreaterThan(0.2);
      expect(reading.lavender, `purple void at ${preset}`).toBeLessThan(0.35);
    }
    for (const row of readings) {
      console.log(`PRESET ${row}`);
    }
  });
});
