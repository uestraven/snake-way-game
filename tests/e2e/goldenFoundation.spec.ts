/**
 * M1.4-D2-R section 4 — the golden atmospheric foundation, measured.
 *
 * The brief makes the downward view a mandatory acceptance condition: "No
 * prototype should reveal an exposed purple void beneath the cloud ocean."
 * This file measures it, in a real browser, across the views section 10 asks
 * to be matched -- and it is the file that found the cause.
 *
 * ## What the purple void actually was
 *
 * Not missing cloud volume. The sky dome's radius was 9000 m and the smallest
 * value the speed-aware far plane takes is 4000 m, so the whole dome was
 * frustum-clipped and never drawn. `depthTest: false` does not exempt geometry
 * from clipping. Every sky in this project through M1.4-A, D1 and D2 was the
 * flat lavender `scene.background` showing through -- in every direction,
 * including downward, which is why it read as a void.
 *
 * The shader had a golden nadir all along: below the horizon it mixes 85% of
 * the way to `cloudGlowColour`. It was simply never on screen.
 *
 * ## Tolerances
 *
 * The purple threshold is `blue > red && blue > 110`. It is deliberately
 * generous about what counts as purple, because the assertion is that there is
 * essentially NONE of it -- a tight threshold would let a dim lavender pass.
 * The bound is 1% rather than 0% because the road's own ivory brick carries
 * cool pixels in shadow and the character's gi is blue; neither is the void.
 */

import { expect, test, type Page } from '@playwright/test';
import { waitForBoot } from './bridge.js';

/** A sampled view: what the camera was doing, and what came back. */
interface Reading {
  readonly label: string;
  readonly meanHex: string;
  readonly purpleFraction: number;
}

const PURPLE_BOUND = 0.01;

async function boot(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await waitForBoot(page);
  await page.waitForFunction(
    () => (window.__snakeWay?.visuals().assetStatus ?? '').indexOf('loading') < 0,
    undefined,
    { timeout: 20_000 },
  );
  await page.evaluate(() => window.__snakeWay?.setHudVisible(false));
  // `setHudVisible` hides the HUD's own root and nothing else. The controls
  // hint and the save-indicator banner are separate DOM, so they survived it
  // and sat across the first evidence captures. They are also dark, which
  // drags the mean colour of a measured view, so this is accuracy and not just
  // tidiness.
  await page.addStyleTag({
    content: '#controls-hint, .save-indicator { display: none !important; }',
  });
}

/**
 * Measures a screenshot of the current view.
 *
 * Takes a real screenshot and hands the PNG back to the page as a data URL so
 * the browser's own decoder does the work. The obvious approach -- sampling
 * the live WebGL canvas with `drawImage` in the page -- CANNOT work here and
 * silently returns an all-black image: the renderer is created without
 * `preserveDrawingBuffer`, so the drawing buffer is empty once the frame has
 * been presented. The first version of this file did exactly that, reported
 * `#000000` and `0.0% purple` for every view, and would have passed the
 * mandatory purple assertion while measuring nothing at all. It was caught
 * only because a second assertion demanded the result also be GOLDEN.
 *
 * Every fourth pixel in each direction: a full 1440x900 read per view is slow
 * and the statistic is a large-area average either way.
 */
async function measure(page: Page, label: string): Promise<Reading> {
  const png = await page.screenshot();
  const dataUrl = `data:image/png;base64,${png.toString('base64')}`;
  const result = await page.evaluate(async (url) => {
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
    let red = 0;
    let green = 0;
    let blue = 0;
    let counted = 0;
    let purple = 0;
    for (let y = 0; y < scratch.height; y += 4) {
      for (let x = 0; x < scratch.width; x += 4) {
        const offset = (y * scratch.width + x) * 4;
        const r = data[offset] ?? 0;
        const g = data[offset + 1] ?? 0;
        const b = data[offset + 2] ?? 0;
        red += r;
        green += g;
        blue += b;
        counted += 1;
        if (b > r && b > 110) {
          purple += 1;
        }
      }
    }
    return { red, green, blue, counted, purple };
  }, dataUrl);
  if (result === null || result.counted === 0) {
    throw new Error(`could not read the framebuffer for ${label}`);
  }
  // A frame that decoded to pure black is the `preserveDrawingBuffer` trap
  // described above, not a dark scene: this game has no black view.
  if (result.red + result.green + result.blue === 0) {
    throw new Error(`read an all-black frame for ${label}, which means the read is broken`);
  }
  const channel = (total: number): string =>
    Math.round(total / result.counted)
      .toString(16)
      .padStart(2, '0')
      .toUpperCase();
  return {
    label,
    meanHex: `#${channel(result.red)}${channel(result.green)}${channel(result.blue)}`,
    purpleFraction: result.purple / result.counted,
  };
}

test.describe('M1.4-D2-R section 4 the golden atmospheric foundation', () => {
  test('the mandatory downward view reveals no purple void', async ({ page }) => {
    test.setTimeout(240_000);
    await boot(page);
    const readings: Reading[] = [];

    // Straight down, from three heights. The camera is raised rather than the
    // player flown, because section 10 wants matched conditions and a flown
    // altitude is not repeatable to the metre.
    for (const height of [120, 260, 1200]) {
      await page.evaluate(() => window.__snakeWay?.goToLocation('straightaway'));
      await page.waitForTimeout(700);
      await page.evaluate(
        (metres) =>
          window.__snakeWay?.inspectCharacter({
            relativeDegrees: 0,
            distanceMetres: 2,
            heightMetres: metres,
          }),
        height,
      );
      await page.waitForTimeout(800);
      const reading = await measure(page, `straight down from ${height} m`);
      readings.push(reading);
      await page.screenshot({
        path: `docs/evidence/screenshots/15${readings.length + 1}-m14d2r-down-${height}m.png`,
      });
    }
    await page.evaluate(() => window.__snakeWay?.inspectCharacter(null));

    for (const reading of readings) {
      console.log(
        `DOWNWARD ${reading.label}: mean ${reading.meanHex}, purple ${(reading.purpleFraction * 100).toFixed(1)}%`,
      );
    }
    // The mandatory condition. Before the dome fix this was 97.5%.
    for (const reading of readings) {
      expect(reading.purpleFraction, `purple looking ${reading.label}`).toBeLessThan(PURPLE_BOUND);
    }
    // And it is GOLDEN, not merely not-purple: red and green both lead blue by
    // a wide margin in a warm colour, and a grey or washed-out foundation
    // would pass a purple test while failing the brief.
    for (const reading of readings) {
      const red = Number.parseInt(reading.meanHex.slice(1, 3), 16);
      const blue = Number.parseInt(reading.meanHex.slice(5, 7), 16);
      expect(red, `red over blue looking ${reading.label}`).toBeGreaterThan(blue + 40);
    }
  });

  test('the sky is a gradient rather than a flat fill', async ({ page }) => {
    test.setTimeout(240_000);
    await boot(page);
    await page.evaluate(() => window.__snakeWay?.goToLocation('straightaway'));
    await page.waitForTimeout(900);

    // The defect's signature was a sky with ZERO vertical variation: the upper
    // rows were byte-identical #A88BC0 because they were the clear colour, not
    // the shader. This samples a column down the left edge of the frame, away
    // from the road and the character.
    const png = await page.screenshot();
    const column = await page.evaluate(
      async (url) => {
        const response = await fetch(url);
        const bitmap = await createImageBitmap(await response.blob());
        const scratch = document.createElement('canvas');
        scratch.width = bitmap.width;
        scratch.height = bitmap.height;
        const context = scratch.getContext('2d');
        if (context === null) {
          return [];
        }
        context.drawImage(bitmap, 0, 0);
        const samples: number[][] = [];
        for (let y = 0; y < 180; y += 20) {
          const { data } = context.getImageData(40, y, 1, 1);
          samples.push([data[0] ?? 0, data[1] ?? 0, data[2] ?? 0]);
        }
        return samples;
      },
      `data:image/png;base64,${png.toString('base64')}`,
    );
    console.log(
      'SKY COLUMN ' +
        column.map((c) => `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`).join(' '),
    );
    expect(column.length).toBeGreaterThan(5);

    // Distinct colours down the column. A clipped dome gives exactly one.
    const distinct = new Set(column.map((c) => c.join(',')));
    expect(distinct.size).toBeGreaterThan(3);

    // And the variation is real rather than dither: the top and bottom of the
    // sampled band differ by more than 8 levels in at least one channel. 8 is
    // above 8-bit rounding and far below the ~36-level spread measured.
    const first = column[0] ?? [0, 0, 0];
    const last = column[column.length - 1] ?? [0, 0, 0];
    const spread = Math.max(...first.map((value, index) => Math.abs(value - (last[index] ?? 0))));
    expect(spread).toBeGreaterThan(8);
  });

  test('the dome reports itself drawn, not merely visible', async ({ page }) => {
    await boot(page);
    // `skyDomeVisible` returned `mesh.visible` and so claimed true for three
    // milestones while the dome was clipped. It now also checks the radius
    // against the live far plane.
    expect(await page.evaluate(() => window.__snakeWay?.visuals().skyDomeVisible)).toBe(true);
  });

  test('no purple void at the locations the road actually passes through', async ({ page }) => {
    test.setTimeout(300_000);
    await boot(page);
    const readings: Reading[] = [];
    // Section 10's location sweep, in the ordinary following camera. 'cloud'
    // is the hard case: the road is near the cloud deck there.
    for (const location of ['straightaway', 'sweeping', 'ridge', 'cloud', 'descending']) {
      const moved = await page.evaluate((id) => window.__snakeWay?.goToLocation(id), location);
      expect(moved, `location ${location} exists`).toBe(true);
      await page.waitForTimeout(900);
      readings.push(await measure(page, location));
    }
    for (const reading of readings) {
      console.log(
        `LOCATION ${reading.label}: mean ${reading.meanHex}, purple ${(reading.purpleFraction * 100).toFixed(1)}%`,
      );
    }
    // The forward view contains sky, road and clouds, so this is a weaker
    // bound than the downward one -- the upper sky is legitimately lavender at
    // the zenith. What must not happen is a majority-purple frame.
    for (const reading of readings) {
      expect(reading.purpleFraction, `purple at ${reading.label}`).toBeLessThan(0.5);
    }
  });
});
