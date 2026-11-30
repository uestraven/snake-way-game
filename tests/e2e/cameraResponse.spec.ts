import { expect, test, type Page } from '@playwright/test';
import { waitForBoot } from './bridge.js';

/**
 * M1.4-C1-V §7 — how much of Goku survives at the speed ceiling, per camera
 * response preset.
 *
 * This file is half instrument and half test. The logged measurements are the
 * evaluation's actual output and are quoted in `docs/milestones/M1_4_C1_V.md`;
 * the assertions defend the two things that must stay true whatever the owner
 * decides — that the character does not shrink out of existence at 300 m/s,
 * and that every preset here is developer-only and leaves the shipping camera
 * as the default.
 *
 * It is slow by nature: the speed ceiling is EARNED, and reaching it takes
 * over twenty seconds of real acceleration per preset. That cost buys the one
 * measurement M1.4-C1-V could not get any other way.
 */

/**
 * Accelerates to the speed ceiling and samples once the camera has settled.
 *
 * Acceleration to 300 m/s takes over 20 s, so the run is long and the reading
 * is taken from the last third, where the speed is near the ceiling and the
 * camera's lag has converged.
 */
async function run(
  page: Page,
  preset: 'shipping' | 'speed-aware' | 'responsive' | 'responsive-30',
) {
  await page.evaluate((p) => window.__snakeWay?.setCameraResponse(p), preset);
  await page.evaluate(() => window.__snakeWay?.setExperienceForSpeed(300));
  await page.keyboard.down('w');
  await page.keyboard.down('Shift');

  // STEERED, and grounded samples only.
  //
  // The first version of this ran unattended for 34 s. At 300 m/s with no
  // steering the character leaves the road within seconds, so the readings
  // were partly of a FALL -- and a falling camera aims straight at the
  // character instead of blending toward the look-ahead, which changes the
  // framing completely. The screenshot made it obvious: open cloud and a
  // sliver of road in the corner.
  const samples: { speed: number; px: number; dist: number; fov: number }[] = [];
  let airborne = 0;
  const started = Date.now();
  let holding: 'a' | 'd' | null = null;
  while (Date.now() - started < 40_000) {
    await page.waitForTimeout(110);
    const reading = await page.evaluate(() => {
      const bridge = window.__snakeWay;
      if (bridge === undefined) return null;
      const state = bridge.snapshot();
      const trial = bridge.cameraTrial();
      return {
        lateral: state.lateralMetres,
        grounded: state.grounded,
        speed: state.speedMetresPerSecond,
        px: trial.characterScreenHeightPixels ?? 0,
        dist: trial.followDistanceMetres,
        fov: trial.fieldOfViewDegrees,
      };
    });
    if (reading === null) continue;
    // Crude centring controller, same approach as the evidence spec.
    const wanted = reading.lateral > 0.3 ? 'a' : reading.lateral < -0.3 ? 'd' : null;
    if (wanted !== holding) {
      if (holding !== null) await page.keyboard.up(holding);
      if (wanted !== null) await page.keyboard.down(wanted);
      holding = wanted;
    }
    if (!reading.grounded) {
      airborne += 1;
      continue;
    }
    if (reading.speed > 240) {
      samples.push(reading);
    }
  }
  if (holding !== null) await page.keyboard.up(holding);
  await page.keyboard.up('Shift');
  await page.keyboard.up('w');

  // A preset that cannot hold the road long enough to be measured is a
  // finding, not a skip: it would mean the camera makes the game unplayable at
  // speed, which is exactly what this evaluation is for.
  expect(
    samples.length,
    `preset ${preset} produced no grounded samples above 240 m/s (${airborne} airborne)`,
  ).toBeGreaterThan(0);
  {
    const top = Math.max(...samples.map((s) => s.speed));
    const mean = samples.reduce((a, s) => a + s.px, 0) / samples.length;
    const min = Math.min(...samples.map((s) => s.px));
    const last = samples[samples.length - 1];
    console.log(
      `RESPONSE ${preset.padEnd(14)} ${samples.length} grounded samples >240 m/s (${airborne} airborne discarded) | ` +
        `top ${top.toFixed(0)} m/s | Goku mean ${mean.toFixed(0)} px, min ${min.toFixed(0)} px ` +
        `(${((min / 900) * 100).toFixed(1)}% of frame) | camera ${last?.dist.toFixed(1)} m, fov ${last?.fov.toFixed(0)}°`,
    );
    await page.screenshot({ path: `/tmp/response-${preset}.png` });

    // Goku must stay RESOLVABLE at the ceiling. 20 px on a 900 px viewport is
    // about 2% of frame height -- small, but still a recognisable silhouette
    // rather than a smudge. Below that the character has effectively left the
    // screen and no camera decision can be made from it.
    expect(min, `preset ${preset} shrank Goku to ${min.toFixed(0)} px`).toBeGreaterThan(20);
    // And the camera must still be pointing at the road, not at open cloud --
    // the failure that made the first version of this measurement worthless.
    expect(samples.length).toBeGreaterThan(3);
  }
  await page.evaluate(() => window.__snakeWay?.setCameraResponse('shipping'));
}

test('the shipping camera response is the default', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await waitForBoot(page);
  // Nothing in this file is adopted on the owner's behalf: a fresh boot is on
  // the shipping geometry, which is the constraint M1.4-C1-V was given.
  const trial = await page.evaluate(() => window.__snakeWay?.cameraTrial());
  expect(trial?.active).toBe(false);
  expect(trial?.followDistanceMetres).toBe(8);
  expect(trial?.followHeightMetres).toBe(6.5);
  expect(trial?.fieldOfViewDegrees).toBe(55);
});

for (const preset of ['shipping', 'speed-aware', 'responsive', 'responsive-30'] as const) {
  test(`camera response: ${preset}`, async ({ page }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await waitForBoot(page);
    await page.waitForFunction(
      () => (window.__snakeWay?.visuals().assetStatus ?? '').indexOf('loading') < 0,
      undefined,
      { timeout: 20_000 },
    );
    await page.evaluate(() => window.__snakeWay?.setHudVisible(false));
    await run(page, preset);
  });
}
