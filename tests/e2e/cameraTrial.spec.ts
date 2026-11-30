/**
 * M1.4-C1-V — camera and character visual evaluation.
 *
 * This spec is half test and half instrument. The assertions check that the
 * trial camera is rendering-only and does what it is asked; the logged
 * measurements are the evaluation's actual output, and they go into
 * `docs/milestones/M1_4_C1_V.md`.
 *
 * Everything here is developer-only and nothing is persisted. §9 of the brief
 * requires the production camera to stay the default until the owner chooses,
 * and no test in this file changes a default.
 */

import { expect, test, type Page } from '@playwright/test';
import { decodePng, rgbAt, type DecodedPng } from '../helpers/png.js';
import { snapshot, visuals, waitForBoot } from './bridge.js';

/**
 * How much road the player can see, measured in the rendered image.
 *
 * Two numbers, and the second is the one that matters for navigation: the
 * share of the viewport the road surface occupies, and how far up the screen
 * the furthest visible road reaches. A shallow camera compresses distant road
 * toward the horizon, which is what makes the road harder to read ahead even
 * though it occupies a similar area.
 *
 * The road is the pale warm surface -- red above green above blue, with a wide
 * red-to-blue spread. The sky is lavender and the cloud pink, and in both the
 * blue channel is comparable to or above the red.
 */
function measureRoad(png: DecodedPng): {
  readonly roadFraction: number;
  readonly furthestRoadFromBottom: number;
  readonly roadBandRows: number;
} {
  let roadPixels = 0;
  let highestRoadRow = -1;
  let lowestRoadRow = -1;
  // Skip the HUD strips at the very top and bottom of the frame.
  const firstRow = Math.floor(png.height * 0.04);
  const lastRow = Math.floor(png.height * 0.94);
  for (let y = firstRow; y < lastRow; y += 1) {
    let rowRoad = 0;
    for (let x = 0; x < png.width; x += 4) {
      const { r, g, b } = rgbAt(png, x, y);
      if (r > g && g > b && r - b > 30 && r > 110) {
        rowRoad += 1;
      }
    }
    if (rowRoad > 2) {
      roadPixels += rowRoad;
      if (highestRoadRow < 0) {
        highestRoadRow = y;
      }
      lowestRoadRow = y;
    }
  }
  return {
    roadFraction: (roadPixels * 4) / (png.width * (lastRow - firstRow)),
    // Rows count from the TOP in a decoded PNG, so a small index is high up.
    furthestRoadFromBottom: highestRoadRow < 0 ? 0 : 1 - highestRoadRow / png.height,
    roadBandRows: highestRoadRow < 0 ? 0 : lowestRoadRow - highestRoadRow,
  };
}

/** The five depressions §1 asks for. */
const DEPRESSIONS = [15, 20, 25, 30, 35] as const;

async function bootWithGoku(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await waitForBoot(page);
  await page.waitForFunction(
    () => (window.__snakeWay?.visuals().assetStatus ?? '').indexOf('loading') < 0,
    undefined,
    { timeout: 20_000 },
  );
  await page.evaluate(() => window.__snakeWay?.goToLocation('straightaway'));
  await page.waitForTimeout(800);
}

/**
 * Settles the camera at a trial configuration.
 *
 * The wait is not arbitrary: the camera's position is exponentially smoothed
 * with a 0.12 s half-life, so a changed geometry needs several half-lives
 * before the measured depression is the commanded one rather than somewhere
 * on the way to it. Ten half-lives is 1.2 s and leaves 0.1% of the step.
 */
async function settleTrial(
  page: Page,
  depressionDegrees: number,
  options: { readonly distanceMetres?: number; readonly fieldOfViewDegrees?: number } = {},
): Promise<void> {
  await page.evaluate((trial) => window.__snakeWay?.setCameraTrial(trial), {
    depressionDegrees,
    ...options,
  });
  await page.waitForTimeout(1300);
}

test.describe('M1.4-C1-V camera depression presets', () => {
  test('achieves each requested depression, and reports it measured', async ({ page }) => {
    test.setTimeout(180_000);
    await bootWithGoku(page);

    const rows: string[] = [];
    for (const depression of DEPRESSIONS) {
      await settleTrial(page, depression);
      const trial = await page.evaluate(() => window.__snakeWay?.cameraTrial());
      if (trial === undefined) {
        throw new Error('bridge missing');
      }
      // The commanded angle is achieved to within a tenth of a degree once
      // the smoothing has settled.
      expect(trial.active).toBe(true);
      expect(trial.measuredDepressionDegrees).toBeCloseTo(depression, 1);
      const screenHeight = trial.characterScreenHeightPixels ?? 0;
      expect(screenHeight).toBeGreaterThan(0);
      rows.push(
        `${String(depression).padStart(2)}° → measured ${trial.measuredDepressionDegrees.toFixed(2)}°, ` +
          `height ${trial.followHeightMetres.toFixed(2)} m, distance ${trial.followDistanceMetres.toFixed(1)} m, ` +
          `Goku ${screenHeight.toFixed(1)} px of ${trial.viewportHeightPixels}`,
      );
    }
    console.log(`MEASURED depressions:\n  ${rows.join('\n  ')}`);

    // And the production camera is restored exactly.
    await page.evaluate(() => window.__snakeWay?.setCameraTrial(null));
    await page.waitForTimeout(1300);
    const restored = await page.evaluate(() => window.__snakeWay?.cameraTrial());
    expect(restored?.active).toBe(false);
    // The shipping camera's own line of sight, measured rather than asserted:
    // 8 m back, 6.5 m up, aiming at a point 0.875 m up the character.
    console.log(
      `MEASURED production camera: ${restored?.measuredDepressionDegrees.toFixed(2)}° line of sight, ` +
        `Goku ${(restored?.characterScreenHeightPixels ?? 0).toFixed(1)} px`,
    );
    expect(restored?.measuredDepressionDegrees ?? 0).toBeGreaterThan(30);
  });

  test('screen height falls as the camera rises, which is the whole problem', async ({ page }) => {
    test.setTimeout(180_000);
    await bootWithGoku(page);
    const heights: { depression: number; pixels: number }[] = [];
    for (const depression of DEPRESSIONS) {
      await settleTrial(page, depression);
      const trial = await page.evaluate(() => window.__snakeWay?.cameraTrial());
      heights.push({ depression, pixels: trial?.characterScreenHeightPixels ?? 0 });
    }
    await page.evaluate(() => window.__snakeWay?.setCameraTrial(null));

    // A vertical billboard is foreshortened by cos(depression), so a higher
    // camera draws a shorter character at the same distance. This is the
    // measured form of M1.4-C1's 18% finding.
    const shallow = heights[0]?.pixels ?? 0;
    const steep = heights[heights.length - 1]?.pixels ?? 0;
    expect(shallow).toBeGreaterThan(steep);
    const ratio = steep / shallow;
    // TWO effects compound here, and quoting only the first would mislead:
    // the billboard is foreshortened by cos(depression), AND raising the
    // camera to a steeper angle at a fixed horizontal distance moves it
    // further away. At 8 m horizontal the straight-line distance grows from
    // 8.3 m at 15° to 9.8 m at 35°.
    const near = Math.hypot(8, 8 * Math.tan((15 * Math.PI) / 180));
    const far = Math.hypot(8, 8 * Math.tan((35 * Math.PI) / 180));
    const predicted =
      (Math.cos((35 * Math.PI) / 180) / Math.cos((15 * Math.PI) / 180)) * (near / far);
    console.log(
      `MEASURED foreshortening: 15° ${shallow.toFixed(1)} px → 35° ${steep.toFixed(1)} px ` +
        `(${((1 - ratio) * 100).toFixed(1)}% shorter). Foreshortening and the longer ` +
        `straight-line distance together predict ${((1 - predicted) * 100).toFixed(1)}%`,
    );
    // Monotonic, with no reversals.
    for (let index = 1; index < heights.length; index += 1) {
      expect(heights[index]?.pixels ?? 0).toBeLessThan(heights[index - 1]?.pixels ?? 0);
    }
  });

  test('compares the three sprite height multipliers', async ({ page }) => {
    test.setTimeout(180_000);
    await bootWithGoku(page);
    // §4: compare 1.0, 1.1 and 1.2 — the candidates for cancelling the
    // foreshortening at the production camera.
    const rows: string[] = [];
    for (const multiplier of [1, 1.1, 1.2]) {
      await page.evaluate(
        (scale) => window.__snakeWay?.setSpriteTuning({ quadHeightScale: scale }),
        multiplier,
      );
      await page.waitForTimeout(600);
      const trial = await page.evaluate(() => window.__snakeWay?.cameraTrial());
      const inspection = await page.evaluate(() => window.__snakeWay?.characterInspection());
      rows.push(
        `x${multiplier.toFixed(1)} → drawn body ${(inspection?.drawnBodyHeightMetres ?? 0).toFixed(3)} m, ` +
          `${(trial?.characterScreenHeightPixels ?? 0).toFixed(1)} px on screen`,
      );
      // The multiplier scales the DRAWN body and nothing else.
      expect(inspection?.drawnBodyHeightMetres ?? 0).toBeCloseTo(1.75 * multiplier, 4);
    }
    console.log(`MEASURED sprite multipliers at the production camera:\n  ${rows.join('\n  ')}`);
    await page.evaluate(() => window.__snakeWay?.setSpriteTuning({ quadHeightScale: 1 }));
  });
});

test.describe('M1.4-C1-V road visibility and comfort', () => {
  test('measures road visibility at each depression', async ({ page }) => {
    test.setTimeout(240_000);
    await bootWithGoku(page);
    await page.evaluate(() => window.__snakeWay?.setHudVisible(false));

    // Road visibility, measured in the rendered image rather than described.
    //
    // Two numbers, both taken from the pixels: the share of the viewport the
    // road surface occupies, and how many rows separate the character's feet
    // from the furthest visible road. The second is the one that matters for
    // navigation -- it is how much road ahead the player can actually resolve,
    // and a shallow camera compresses it toward the horizon.
    const rows: string[] = [];
    for (const depression of [...DEPRESSIONS, null] as const) {
      if (depression === null) {
        await page.evaluate(() => window.__snakeWay?.setCameraTrial(null));
        await page.waitForTimeout(1300);
      } else {
        await settleTrial(page, depression);
      }
      // Measured from a SCREENSHOT rather than from `readPixels`.
      //
      // The drawing buffer is not preserved, so reading it back requires
      // re-rendering inside the same task and hoping the compositor has not
      // already discarded it. A screenshot is what the owner will actually
      // look at, decodes deterministically, and needs no assumptions about
      // WebGL buffer lifetime.
      const image = decodePng(await page.screenshot());
      const measured = measureRoad(image);
      if (measured === null) {
        throw new Error('could not read the drawing buffer');
      }
      rows.push(
        `${depression === null ? 'production' : `${depression}°`.padStart(4)} → road covers ` +
          `${(measured.roadFraction * 100).toFixed(1)}% of the viewport, band ${measured.roadBandRows} rows, ` +
          `furthest road at ${(measured.furthestRoadFromBottom * 100).toFixed(1)}% up the screen`,
      );
    }
    console.log(`MEASURED road visibility:\n  ${rows.join('\n  ')}`);
    await page.evaluate(() => window.__snakeWay?.setHudVisible(true));
  });

  test('holds up at 30, 100, 200 and 300 m/s', async ({ page }) => {
    test.setTimeout(240_000);
    await bootWithGoku(page);
    // §7. The camera is `speedAware: false` on the main route, so its geometry
    // does not change with speed -- which makes this a test of what the player
    // can SEE at speed with fixed geometry, not of the camera reacting.
    //
    // Speed is reached by granting experience rather than by running for
    // minutes: the speed ceiling is earned, and this is a developer operation
    // that suspends saving like any other.
    const rows: string[] = [];
    for (const target of [30, 100, 200, 300]) {
      const reached = await page.evaluate((wanted) => {
        const bridge = window.__snakeWay;
        if (bridge === undefined) {
          return null;
        }
        bridge.setExperienceForSpeed(wanted);
        return bridge.snapshot().maxRunSpeedMetresPerSecond;
      }, target);
      expect(reached ?? 0).toBeGreaterThanOrEqual(target - 1);

      // Run until the speed actually arrives, rather than waiting a guess.
      await page.keyboard.down('w');
      await page.keyboard.down('Shift');
      const handle = await page.waitForFunction(
        (wanted) => {
          const state = window.__snakeWay?.snapshot();
          return state !== undefined && state.speedMetresPerSecond >= wanted * 0.92 ? state : null;
        },
        target,
        { timeout: 60_000 },
      );
      const atSpeed = await handle.jsonValue();
      const trial = await page.evaluate(() => window.__snakeWay?.cameraTrial());
      const view = await visuals(page);
      await page.keyboard.up('Shift');
      await page.keyboard.up('w');
      await page.waitForTimeout(400);

      rows.push(
        `${String(target).padStart(3)} m/s → actual ${(atSpeed?.speedMetresPerSecond ?? 0).toFixed(0)} m/s, ` +
          `Goku ${(trial?.characterScreenHeightPixels ?? 0).toFixed(1)} px, ` +
          `camera look-ahead ${atSpeed?.cameraLookAheadMetres.toFixed(0)} m, ` +
          `visible road ${atSpeed?.cameraFarPlaneMetres.toFixed(0)} m, ` +
          `render ${view.renderMedianMs.toFixed(2)} ms`,
      );
      // The character stays on screen and the artwork stays installed at
      // every speed, which is the floor this test defends.
      expect(trial?.characterScreenHeightPixels ?? 0).toBeGreaterThan(10);
      expect(view.hasCharacterArtwork).toBe(true);
    }
    console.log(`MEASURED camera at speed:\n  ${rows.join('\n  ')}`);
  });

  test('re-measures the viewing-angle distribution under a trial camera', async ({ page }) => {
    test.setTimeout(180_000);
    await bootWithGoku(page);
    // §9: re-evaluate the relative viewing-angle distribution if camera
    // behaviour changes. The depression does not enter the relative-angle
    // calculation at all -- it is a function of bearing against heading -- so
    // the prediction is "unchanged", and this checks the prediction rather
    // than assuming it.
    await settleTrial(page, 15);
    const samples: number[] = [];
    await page.keyboard.down('w');
    await page.keyboard.down('Shift');
    await page.waitForTimeout(700);
    for (const key of ['a', 'd'] as const) {
      await page.keyboard.down(key);
      for (let step = 0; step < 12; step += 1) {
        await page.waitForTimeout(90);
        samples.push((await visuals(page)).characterDirectionErrorDegrees);
      }
      await page.keyboard.up(key);
    }
    await page.keyboard.up('Shift');
    await page.keyboard.up('w');
    await page.evaluate(() => window.__snakeWay?.setCameraTrial(null));

    const worst = samples.reduce((most, value) => Math.max(most, Math.abs(value)), 0);
    const pastBoundary = samples.filter((value) => Math.abs(value) > 22.5).length;
    console.log(
      `MEASURED viewing angle at a 15° trial camera: ${samples.length} samples, worst ${worst.toFixed(1)}°, ` +
        `${pastBoundary} past the 22.5° row boundary`,
    );
    // Same conclusion as M1.4-C1 at the production camera: the rear view is
    // what play shows, whatever the depression.
    expect(worst).toBeLessThan(67.5);
  });
});

test.describe('M1.4-C1-V the trial camera cannot touch the game', () => {
  test('changes nothing authoritative', async ({ page }) => {
    test.setTimeout(180_000);
    await bootWithGoku(page);
    const before = await snapshot(page);
    const config = await page.evaluate(() => {
      const full = window.__snakeWay?.getConfig();
      return {
        heightMetres: full?.character.heightMetres,
        radiusMetres: full?.character.radiusMetres,
        roadWidthMetres: full?.route.roadWidthMetres,
      };
    });

    for (const depression of DEPRESSIONS) {
      await settleTrial(page, depression, { distanceMetres: 5, fieldOfViewDegrees: 70 });
    }
    await page.evaluate(() =>
      window.__snakeWay?.setSpriteTuning({
        quadHeightScale: 1.2,
        contactShadowSoftness: 1,
        contactShadowOpacity: 0.5,
      }),
    );
    await page.waitForTimeout(600);

    const after = await page.evaluate(() => {
      const full = window.__snakeWay?.getConfig();
      return {
        heightMetres: full?.character.heightMetres,
        radiusMetres: full?.character.radiusMetres,
        roadWidthMetres: full?.route.roadWidthMetres,
      };
    });
    // The approved physical dimensions, untouched by every camera and sprite
    // control this evaluation added.
    expect(after).toEqual(config);
    expect(after.heightMetres).toBe(1.75);
    expect(after.radiusMetres).toBe(0.35);
    expect(after.roadWidthMetres).toBe(11);

    const settled = await snapshot(page);
    expect(settled.worldSeed).toBe(before.worldSeed);
    expect(settled.routeLengthMetres).toBe(before.routeLengthMetres);
    expect(settled.resetCount).toBe(before.resetCount);

    // And it is all developer-only, so the session is not saving.
    const persistence = await page.evaluate(() => window.__snakeWay?.persistence());
    expect(persistence?.developerSuspended).toBe(true);

    await page.evaluate(() => window.__snakeWay?.setCameraTrial(null));
    await page.evaluate(() =>
      window.__snakeWay?.setSpriteTuning({
        quadHeightScale: 1,
        contactShadowSoftness: 0.55,
        contactShadowOpacity: 0.3,
      }),
    );
  });

  test('leaves the production camera as the default', async ({ page }) => {
    await bootWithGoku(page);
    // §2 and the constraint against permanently selecting a new camera: a
    // fresh boot must be on the shipping geometry, with no trial active.
    const trial = await page.evaluate(() => window.__snakeWay?.cameraTrial());
    expect(trial?.active).toBe(false);
    expect(trial?.followDistanceMetres).toBe(8);
    expect(trial?.followHeightMetres).toBe(6.5);
    expect(trial?.fieldOfViewDegrees).toBe(55);
    // And the default sprite multiplier is still 1.0 — nothing was adopted on
    // the owner's behalf.
    const inspection = await page.evaluate(() => window.__snakeWay?.characterInspection());
    expect(inspection?.drawnBodyHeightMetres ?? 0).toBeCloseTo(1.75, 6);
  });
});
