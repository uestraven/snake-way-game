/**
 * M1.4-D2-O — cloud density and culling, evidenced and measured in a browser.
 *
 * ## Coverage is measured from geometry, never from colour
 *
 * §8 is explicit about this and it matters: the corrected atmospheric
 * foundation is GOLDEN, so counting golden pixels cannot distinguish cloud
 * from the sky behind it. Every coverage figure here comes from a developer
 * coverage pass that draws cloud geometry in flat magenta — an impossible
 * colour — leaving the road, the character and the sky separately identifiable
 * so they can be excluded rather than guessed at.
 *
 * ## Camera settling
 *
 * Screenshots after a camera change wait 1.4 s, not 0.7 s. The camera smooths
 * toward its pose, and a probe that captured 700 ms after returning from a
 * 300 m-high straight-down inspection caught the character billboard sliding
 * through frame and filed it as a rendering defect. It was not; it was a
 * capture taken mid-transition.
 */

import { expect, test, type Page } from '@playwright/test';
import { collectConsoleErrors, visuals, waitForBoot } from './bridge.js';

const SCREENSHOT_DIRECTORY = 'docs/evidence/screenshots';
/** Long enough for the follow camera to settle after any inspection pose. */
const CAMERA_SETTLE_MS = 1400;

interface CoverageReading {
  /** Fraction of the sampled region covered by cloud GEOMETRY. */
  readonly cloud: number;
  /** Fraction showing the golden atmospheric foundation instead. */
  readonly atmosphere: number;
  /** Largest connected uncovered blob, as a fraction of the region. */
  readonly largestGap: number;
  /** Cloud coverage in the near, middle and far thirds of the frame. */
  readonly byDistance: readonly number[];
}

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
  await page.addStyleTag({
    content: '#controls-hint, .save-indicator { display: none !important; }',
  });
}

/** The nine framings §12 asks for. */
const VIEWS = [
  { id: 'gameplay', inspect: null },
  { id: 'downward', inspect: { relativeDegrees: 0, distanceMetres: 2, heightMetres: 300 } },
  { id: 'overview', inspect: { relativeDegrees: 0, distanceMetres: 700, heightMetres: 420 } },
  { id: 'lowangle', inspect: { relativeDegrees: 90, distanceMetres: 260, heightMetres: 12 } },
  { id: 'horizon', inspect: { relativeDegrees: 135, distanceMetres: 420, heightMetres: 30 } },
  { id: 'roadtops', inspect: { relativeDegrees: 60, distanceMetres: 150, heightMetres: 4 } },
  { id: 'cloudlevel', inspect: { relativeDegrees: 75, distanceMetres: 320, heightMetres: -70 } },
  { id: 'immersed', inspect: { relativeDegrees: 20, distanceMetres: 6, heightMetres: -120 } },
  { id: 'serpent', inspect: { relativeDegrees: 100, distanceMetres: 90, heightMetres: -26 } },
] as const;

async function frame(page: Page, inspect: (typeof VIEWS)[number]['inspect']): Promise<void> {
  await page.evaluate((pose) => window.__snakeWay?.inspectCharacter(pose), inspect);
  await page.waitForTimeout(CAMERA_SETTLE_MS);
}

/**
 * Measures cloud-geometry coverage through the magenta pass.
 *
 * Classifies every sampled pixel, and excludes the ones §8 says to exclude:
 * road, character and the upper sky above the horizon are not failures of
 * cloud coverage. "Atmosphere" is the exposed golden foundation — the thing
 * that should be rare.
 */
async function measureCoverage(page: Page, excludeUpperSky: boolean): Promise<CoverageReading> {
  await page.evaluate(() =>
    window.__snakeWay?.setProceduralClouds({ coverageVisualisation: true }),
  );
  await page.waitForTimeout(600);
  const png = await page.screenshot();
  const result = await page.evaluate(
    async ([url, skipSky]) => {
      const response = await fetch(String(url));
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
      const step = 4;
      const columns = Math.floor(scratch.width / step);
      const rows = Math.floor(scratch.height / step);
      // 0 unclassified/excluded, 1 cloud, 2 exposed atmosphere.
      const grid = new Uint8Array(columns * rows);
      let cloud = 0;
      let atmosphere = 0;
      let counted = 0;
      const thirds = [0, 0, 0];
      const thirdTotals = [0, 0, 0];
      for (let row = 0; row < rows; row += 1) {
        for (let column = 0; column < columns; column += 1) {
          const x = column * step;
          const y = row * step;
          const offset = (y * scratch.width + x) * 4;
          const r = data[offset] ?? 0;
          const g = data[offset + 1] ?? 0;
          const b = data[offset + 2] ?? 0;
          const isCloud = r > 200 && g < 70 && b > 200;
          // Road: ivory/grey, channels close together. Character: saturated
          // orange or near-black hair. Both are excluded.
          const isRoad = !isCloud && r > 120 && b > 80 && Math.abs(r - g) < 40;
          const isCharacter = !isCloud && r > 180 && g > 50 && g < 170 && b < 100;
          // The upper sky is excluded for landscape views: §8 requires the
          // lavender sky above the clouds to stay visible, so it is not a
          // coverage failure. Detected by being cool -- blue at or above red.
          const isSky = !isCloud && b >= r - 10;
          const excluded = isRoad || isCharacter || (skipSky === 1 && isSky);
          const index = row * columns + column;
          if (excluded) {
            grid[index] = 0;
            continue;
          }
          counted += 1;
          const third = Math.min(2, Math.floor((row / rows) * 3));
          thirdTotals[third] = (thirdTotals[third] ?? 0) + 1;
          if (isCloud) {
            cloud += 1;
            thirds[third] = (thirds[third] ?? 0) + 1;
            grid[index] = 1;
          } else {
            atmosphere += 1;
            grid[index] = 2;
          }
        }
      }

      // Largest connected uncovered region, by flood fill over the grid. This
      // is what distinguishes "a scatter of small gaps" from "one big hole",
      // which the percentage alone cannot.
      let largest = 0;
      const seen = new Uint8Array(grid.length);
      const stack: number[] = [];
      for (let start = 0; start < grid.length; start += 1) {
        if (grid[start] !== 2 || seen[start] === 1) {
          continue;
        }
        let size = 0;
        stack.length = 0;
        stack.push(start);
        seen[start] = 1;
        while (stack.length > 0) {
          const index = stack.pop() ?? 0;
          size += 1;
          const row = Math.floor(index / columns);
          const column = index % columns;
          for (const [dx, dy] of [
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
          ] as const) {
            const nextColumn = column + dx;
            const nextRow = row + dy;
            if (nextColumn < 0 || nextColumn >= columns || nextRow < 0 || nextRow >= rows) {
              continue;
            }
            const next = nextRow * columns + nextColumn;
            if (grid[next] === 2 && seen[next] === 0) {
              seen[next] = 1;
              stack.push(next);
            }
          }
        }
        largest = Math.max(largest, size);
      }

      return { cloud, atmosphere, counted, largest, thirds, thirdTotals };
    },
    [`data:image/png;base64,${png.toString('base64')}`, excludeUpperSky ? 1 : 0] as const,
  );
  await page.evaluate(() =>
    window.__snakeWay?.setProceduralClouds({ coverageVisualisation: false }),
  );
  await page.waitForTimeout(400);
  if (result === null || result.counted === 0) {
    throw new Error('could not sample the coverage pass');
  }
  return {
    cloud: result.cloud / result.counted,
    atmosphere: result.atmosphere / result.counted,
    largestGap: result.largest / result.counted,
    byDistance: result.thirds.map((value, index) =>
      (result.thirdTotals[index] ?? 0) === 0 ? 0 : value / (result.thirdTotals[index] ?? 1),
    ),
  };
}

/** Coarse pixel fingerprint, for proving culling does not change the picture. */
async function fingerprint(page: Page): Promise<number[]> {
  const png = await page.screenshot();
  return page.evaluate(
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
      const { data } = context.getImageData(0, 0, scratch.width, scratch.height);
      const out: number[] = [];
      for (let y = 0; y < scratch.height; y += 4) {
        for (let x = 0; x < scratch.width; x += 4) {
          const offset = (y * scratch.width + x) * 4;
          out.push(data[offset] ?? 0, data[offset + 1] ?? 0, data[offset + 2] ?? 0);
        }
      }
      return out;
    },
    `data:image/png;base64,${png.toString('base64')}`,
  );
}

test.describe('M1.4-D2-O §4 frustum culling', () => {
  test('cuts submitted geometry without changing the picture', async ({ page }) => {
    test.setTimeout(900_000);
    const errors = collectConsoleErrors(page);
    await boot(page);
    await page.evaluate(() => window.__snakeWay?.goToLocation('straightaway'));
    await page.waitForTimeout(1000);
    // The approved P1 baseline, which has culling OFF, so the comparison is
    // against exactly what the owner evaluated.
    await page.evaluate(() => window.__snakeWay?.restoreP1Baseline());
    await page.evaluate(() => window.__snakeWay?.setCloudSheetsVisible(false));
    await page.waitForTimeout(1600);

    const before = await fingerprint(page);
    const off = await page.evaluate(() => window.__snakeWay?.proceduralClouds());
    await page.evaluate(() => window.__snakeWay?.setProceduralClouds({ cullingEnabled: true }));
    await page.waitForTimeout(900);
    const after = await fingerprint(page);
    const on = await page.evaluate(() => window.__snakeWay?.proceduralClouds());

    let changed = 0;
    const samples = Math.min(before.length, after.length);
    for (let index = 0; index < samples; index += 1) {
      // 2 levels: below any visible difference, above nothing. The claim is
      // that culling is INVISIBLE, so the tolerance has to be this tight.
      if (Math.abs((before[index] ?? 0) - (after[index] ?? 0)) > 2) {
        changed += 1;
      }
    }
    const changedFraction = samples === 0 ? 1 : changed / samples;
    console.log(
      `CULL off  active ${off?.activeFormationCount} submitted ${off?.submittedTriangles}` +
        ` instances ${off?.submittedInstances} visibility ${off?.visibilityMilliseconds.toFixed(3)} ms`,
    );
    console.log(
      `CULL on   active ${on?.activeFormationCount} submitted ${on?.submittedTriangles}` +
        ` instances ${on?.submittedInstances} culled ${on?.culledTriangles}` +
        ` visibility ${on?.visibilityMilliseconds.toFixed(3)} ms refusals ${on?.capacityRefusals}`,
    );
    console.log(`CULL image changed ${(changedFraction * 100).toFixed(3)}% of samples`);

    // The active population is IDENTICAL: culling decides what is submitted,
    // never what exists. §4 forbids camera-dependent population generation.
    expect(on?.activeFormationCount).toBe(off?.activeFormationCount);
    // And it really does cut submission.
    expect(on?.submittedTriangles ?? 0).toBeLessThan((off?.submittedTriangles ?? 0) * 0.5);
    // The picture is unchanged. Not "similar" -- unchanged.
    expect(changedFraction).toBeLessThan(0.001);
    expect(on?.capacityRefusals).toBe(0);
    expect(errors).toEqual([]);
  });
});

/** The §5 comparison set, plus the structural candidates that beat it. */
const DENSITY_CONFIGURATIONS = [
  {
    id: 'p1-baseline',
    label: 'P1 approved 1.0x',
    options: { populationMultiplier: 1, lowerFormationsPerCell: 0, footprintScale: 1 },
  },
  {
    id: 'pop-1-5x',
    label: '1.5x population',
    options: { populationMultiplier: 1.5, lowerFormationsPerCell: 0, footprintScale: 1 },
  },
  {
    id: 'pop-2-0x',
    label: '2.0x population',
    options: { populationMultiplier: 2, lowerFormationsPerCell: 0, footprintScale: 1 },
  },
  {
    id: 'pop-2-5x',
    label: '2.5x population',
    options: { populationMultiplier: 2.5, lowerFormationsPerCell: 0, footprintScale: 1 },
  },
  {
    id: 'pop-3-0x',
    label: '3.0x population',
    options: { populationMultiplier: 3, lowerFormationsPerCell: 0, footprintScale: 1 },
  },
  {
    id: 'layered-2-0x',
    label: '2.0x + lower layer',
    options: { populationMultiplier: 2, lowerFormationsPerCell: 2, footprintScale: 1 },
  },
  {
    id: 'recommended',
    label: 'earlier recommendation lower2 -230 foot1.15',
    options: {
      populationMultiplier: 2,
      lowerFormationsPerCell: 2,
      lowerVerticalOffsetMetres: -230,
      footprintScale: 1.15,
    },
  },
  {
    id: 'selected',
    label: 'SELECTED lower3 at -200 foot1.30',
    options: {
      populationMultiplier: 2,
      lowerFormationsPerCell: 3,
      lowerVerticalOffsetMetres: -200,
      footprintScale: 1.3,
    },
  },
] as const;

test.describe('M1.4-D2-O §5-§8 density comparison and coverage', () => {
  test('measures coverage for every density configuration', async ({ page }) => {
    test.setTimeout(1_800_000);
    await boot(page);
    await page.evaluate(() => window.__snakeWay?.goToLocation('straightaway'));
    await page.waitForTimeout(1000);
    await page.evaluate(() => window.__snakeWay?.setProceduralClouds({ enabled: true }));
    await page.evaluate(() => window.__snakeWay?.setCloudSheetsVisible(false));
    await page.waitForTimeout(1600);

    let index = 200;
    const rows: string[] = [];
    for (const configuration of DENSITY_CONFIGURATIONS) {
      await page.evaluate(async (options) => window.__snakeWay?.setProceduralClouds(options), {
        enabled: true,
        cullingEnabled: true,
        ...configuration.options,
      });
      await page.waitForTimeout(1800);

      // Downward landscape view: contains no sky, so it is the figure the
      // 95-99% target applies to.
      await frame(page, VIEWS[1].inspect);
      const downward = await measureCoverage(page, false);
      await page.screenshot({
        path: `${SCREENSHOT_DIRECTORY}/${index}-m14d2o-${configuration.id}-downward.png`,
      });
      index += 1;

      // Elevated overview: a landscape view that legitimately includes sky, so
      // the upper sky is excluded from its denominator.
      await frame(page, VIEWS[2].inspect);
      const overview = await measureCoverage(page, true);
      await page.screenshot({
        path: `${SCREENSHOT_DIRECTORY}/${index}-m14d2o-${configuration.id}-overview.png`,
      });
      index += 1;

      await frame(page, null);
      await page.screenshot({
        path: `${SCREENSHOT_DIRECTORY}/${index}-m14d2o-${configuration.id}-gameplay.png`,
      });
      index += 1;

      const stats = await page.evaluate(() => window.__snakeWay?.proceduralClouds());
      rows.push(
        `DENSITY ${configuration.label.padEnd(36)}` +
          ` down ${(downward.cloud * 100).toFixed(1).padStart(5)}%` +
          ` gap ${(downward.largestGap * 100).toFixed(1).padStart(5)}%` +
          ` thirds ${downward.byDistance.map((v) => (v * 100).toFixed(0).padStart(3)).join('/')}` +
          ` | over ${(overview.cloud * 100).toFixed(1).padStart(5)}%` +
          ` | active ${String(stats?.activeFormationCount).padStart(5)}` +
          ` submitted ${String(stats?.submittedTriangles).padStart(8)}` +
          ` draws ${String(stats?.drawCalls).padStart(3)}` +
          ` geomKB ${Math.round((stats?.geometryBytes ?? 0) / 1024)}` +
          ` refusals ${stats?.capacityRefusals}`,
      );
    }
    for (const row of rows) {
      console.log(row);
    }
    expect(rows).toHaveLength(DENSITY_CONFIGURATIONS.length);
  });

  test('the selected production configuration closes the ocean', async ({ page }) => {
    test.setTimeout(900_000);
    await boot(page);
    await page.evaluate(() => window.__snakeWay?.goToLocation('straightaway'));
    await page.waitForTimeout(1000);
    await page.evaluate(() => window.__snakeWay?.setProceduralClouds({ enabled: true }));
    await page.evaluate(() => window.__snakeWay?.setCloudSheetsVisible(false));
    await page.waitForTimeout(1800);

    await frame(page, VIEWS[1].inspect);
    const downward = await measureCoverage(page, false);
    console.log(
      `SELECTED downward coverage ${(downward.cloud * 100).toFixed(1)}%` +
        ` exposed atmosphere ${(downward.atmosphere * 100).toFixed(1)}%` +
        ` largest gap ${(downward.largestGap * 100).toFixed(2)}%` +
        ` by distance ${downward.byDistance.map((v) => (v * 100).toFixed(1)).join(' / ')}`,
    );
    await frame(page, null);

    // The §8 exploratory band, as a diagnostic and not a substitute for the
    // owner's judgement. The P1 baseline measured 27.7% here.
    expect(downward.cloud).toBeGreaterThan(0.95);
    // No single large hole: a 95% figure made of one big gap would look worse
    // than 85% made of many small ones, which the percentage alone cannot say.
    expect(downward.largestGap).toBeLessThan(0.02);
    // And coverage holds at every distance, not just underfoot.
    for (const third of downward.byDistance) {
      expect(third).toBeGreaterThan(0.85);
    }
  });

  test('coverage is stable across locations and during traversal', async ({ page }) => {
    test.setTimeout(1_800_000);
    await boot(page);
    await page.evaluate(() => window.__snakeWay?.setProceduralClouds({ enabled: true }));
    await page.evaluate(() => window.__snakeWay?.setCloudSheetsVisible(false));
    await page.waitForTimeout(1600);

    const readings: number[] = [];
    for (const location of [
      'straightaway',
      'sweeping',
      'rolling',
      'ridge',
      'cloud',
      'descending',
      'serpentine',
    ] as const) {
      const moved = await page.evaluate((id) => window.__snakeWay?.goToLocation(id), location);
      if (moved !== true) {
        continue;
      }
      await page.waitForTimeout(1400);
      await frame(page, VIEWS[1].inspect);
      const coverage = await measureCoverage(page, false);
      readings.push(coverage.cloud);
      console.log(
        `LOCATION ${location.padEnd(13)} coverage ${(coverage.cloud * 100).toFixed(1)}%` +
          ` largest gap ${(coverage.largestGap * 100).toFixed(2)}%`,
      );
    }
    await frame(page, null);

    expect(readings.length).toBeGreaterThanOrEqual(5);
    // Every location, not just the average: a cloud ocean with a bare patch
    // somewhere along the route is still a bare patch.
    for (const reading of readings) {
      expect(reading).toBeGreaterThan(0.9);
    }

    // During traversal. The field repopulates as cells change, and coverage
    // must not dip while it does.
    await page.evaluate(() => window.__snakeWay?.goToLocation('straightaway'));
    await page.waitForTimeout(1200);
    await page.evaluate(() => window.__snakeWay?.setExperienceForSpeed(100));
    await frame(page, VIEWS[1].inspect);
    await page.keyboard.down('w');
    await page.keyboard.down('Shift');
    const travelling: number[] = [];
    for (let sample = 0; sample < 5; sample += 1) {
      await page.waitForTimeout(1100);
      travelling.push((await measureCoverage(page, false)).cloud);
    }
    await page.keyboard.up('Shift');
    await page.keyboard.up('w');
    console.log(
      `TRAVERSAL coverage ${travelling.map((v) => (v * 100).toFixed(1) + '%').join(' ')}`,
    );
    for (const reading of travelling) {
      expect(reading).toBeGreaterThan(0.9);
    }
  });
});

test.describe('M1.4-D2-O §12 evidence for the selected configuration', () => {
  test('captures all nine views, and motion', async ({ page }) => {
    test.setTimeout(1_800_000);
    const errors = collectConsoleErrors(page);
    await boot(page);
    await page.evaluate(() => window.__snakeWay?.goToLocation('straightaway'));
    await page.waitForTimeout(1000);
    await page.evaluate(() => window.__snakeWay?.setProceduralClouds({ enabled: true }));
    await page.evaluate(() => window.__snakeWay?.setCloudSheetsVisible(false));
    await page.waitForTimeout(1800);

    let index = 230;
    for (const view of VIEWS) {
      await frame(page, view.inspect);
      await page.screenshot({
        path: `${SCREENSHOT_DIRECTORY}/${index}-m14d2o-selected-${view.id}.png`,
      });
      index += 1;
    }
    await frame(page, null);

    // Motion, at a speed that crosses cells quickly.
    await page.evaluate(() => window.__snakeWay?.setExperienceForSpeed(300));
    await page.evaluate(() =>
      window.__snakeWay?.inspectCharacter({
        relativeDegrees: 70,
        distanceMetres: 140,
        heightMetres: 8,
      }),
    );
    await page.waitForTimeout(CAMERA_SETTLE_MS);
    const prints: number[][] = [];
    await page.keyboard.down('w');
    await page.keyboard.down('Shift');
    for (let step = 0; step < 6; step += 1) {
      await page.waitForTimeout(1000);
      prints.push(await fingerprint(page));
      await page.screenshot({
        path: `${SCREENSHOT_DIRECTORY}/${index}-m14d2o-selected-motion-${step}.png`,
      });
    }
    await page.keyboard.up('Shift');
    await page.keyboard.up('w');
    await frame(page, null);

    const steps: string[] = [];
    for (let step = 1; step < prints.length; step += 1) {
      const a = prints[step - 1] ?? [];
      const b = prints[step] ?? [];
      let changed = 0;
      const samples = Math.min(a.length, b.length);
      for (let i = 0; i < samples; i += 1) {
        if (Math.abs((a[i] ?? 0) - (b[i] ?? 0)) > 8) {
          changed += 1;
        }
      }
      const fraction = samples === 0 ? 0 : changed / samples;
      steps.push(`${(fraction * 100).toFixed(1)}%`);
      // The dense field must still re-compose under motion rather than read
      // as a moving wall of yellow.
      expect(fraction, `motion step ${step}`).toBeGreaterThan(0.1);
    }
    console.log(`MOTION changed per step ${steps.join(' ')}`);
    expect(errors).toEqual([]);
  });
});

test.describe('M1.4-D2-O §10 performance', () => {
  test('measures each configuration independently, warmed up', async ({ page }) => {
    test.setTimeout(1_800_000);
    await boot(page);
    await page.evaluate(() => window.__snakeWay?.goToLocation('straightaway'));
    await page.waitForTimeout(1000);

    const backend = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
      if (gl === null) {
        return 'no webgl';
      }
      const info = gl.getExtension('WEBGL_debug_renderer_info');
      return info === null ? 'unknown' : String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL));
    });
    const canvasSize = await page.evaluate(() => {
      const canvas = document.querySelector('canvas');
      return `${canvas?.width ?? 0}x${canvas?.height ?? 0} dpr ${window.devicePixelRatio}`;
    });
    console.log(`PERF backend ${backend}`);
    console.log(`PERF resolution ${canvasSize}`);

    const configurations = [
      {
        label: 'P1 without culling',
        options: {
          populationMultiplier: 1,
          lowerFormationsPerCell: 0,
          footprintScale: 1,
          cullingEnabled: false,
        },
      },
      {
        label: 'P1 with culling',
        options: {
          populationMultiplier: 1,
          lowerFormationsPerCell: 0,
          footprintScale: 1,
          cullingEnabled: true,
        },
      },
      {
        label: 'selected with culling',
        options: {
          populationMultiplier: 2,
          lowerFormationsPerCell: 3,
          lowerVerticalOffsetMetres: -200,
          footprintScale: 1.3,
          cullingEnabled: true,
        },
      },
      {
        label: 'selected without culling',
        options: {
          populationMultiplier: 2,
          lowerFormationsPerCell: 3,
          lowerVerticalOffsetMetres: -200,
          footprintScale: 1.3,
          cullingEnabled: false,
        },
      },
      {
        label: '3.0x + lower with culling',
        options: {
          populationMultiplier: 3,
          lowerFormationsPerCell: 3,
          footprintScale: 1.15,
          cullingEnabled: true,
        },
      },
    ] as const;

    for (const configuration of configurations) {
      await page.evaluate(async (options) => window.__snakeWay?.setProceduralClouds(options), {
        enabled: true,
        ...configuration.options,
      });
      await page.evaluate(() => window.__snakeWay?.setCloudSheetsVisible(false));
      // WARM UP after the settings change, and never sample across it: a
      // rebuild stall inside a sampling window is what made the M1.4-D2-R
      // numbers self-contradictory.
      await page.waitForTimeout(3000);
      await page.keyboard.down('w');
      await page.keyboard.down('Shift');
      await page.waitForTimeout(6000);
      const view = await visuals(page);
      const clouds = await page.evaluate(() => window.__snakeWay?.proceduralClouds());
      await page.keyboard.up('Shift');
      await page.keyboard.up('w');
      await page.waitForTimeout(600);

      console.log(
        `PERF ${configuration.label.padEnd(28)}` +
          ` active ${String(clouds?.activeFormationCount).padStart(5)}` +
          ` visible ${String(clouds?.visibleFormationCount).padStart(5)}` +
          ` instances ${String(clouds?.submittedInstances).padStart(5)}` +
          ` subTris ${String(clouds?.submittedTriangles).padStart(8)}` +
          ` culledTris ${String(clouds?.culledTriangles).padStart(8)}` +
          ` draws ${String(view.drawCalls).padStart(3)}` +
          ` geomKB ${Math.round((clouds?.geometryBytes ?? 0) / 1024)}` +
          ` vis ${clouds?.visibilityMilliseconds.toFixed(3)} ms` +
          ` upload ${clouds?.uploadMilliseconds.toFixed(3)} ms` +
          ` submit ${view.renderMedianMs.toFixed(2)} ms` +
          ` frame ${view.frameIntervalMedianMs.toFixed(1)}/${view.frameIntervalP95Ms.toFixed(1)} ms` +
          ` refusals ${clouds?.capacityRefusals}`,
      );

      // Backend-independent, and the assertions that matter: visibility
      // determination is cheap, and nothing is being refused for capacity.
      expect(clouds?.visibilityMilliseconds ?? 99, configuration.label).toBeLessThan(3);
      expect(clouds?.capacityRefusals, configuration.label).toBe(0);
    }
  });
});

test.describe('M1.4-D2-O §11 roadway interaction at the dense configuration', () => {
  test('leaves the navigable path readable', async ({ page }) => {
    test.setTimeout(1_800_000);
    await boot(page);
    await page.evaluate(() => window.__snakeWay?.setProceduralClouds({ enabled: true }));
    await page.evaluate(() => window.__snakeWay?.setCloudSheetsVisible(false));
    await page.waitForTimeout(1800);

    // §11: the previous milestone found no obstruction, but density may change
    // that, so the same measurement is repeated at the recommended density.
    // The centreline strip from the vanishing point down to the camera.
    const sample = async (): Promise<{ cloud: number; road: number }> => {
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
          const fromY = Math.floor(scratch.height * 0.48);
          const toY = Math.floor(scratch.height * 0.99);
          const fromX = Math.floor(scratch.width * 0.46);
          const toX = Math.floor(scratch.width * 0.54);
          const { data } = context.getImageData(fromX, fromY, toX - fromX, toY - fromY);
          let cloud = 0;
          let road = 0;
          let counted = 0;
          for (let i = 0; i < data.length; i += 4) {
            const r = data[i] ?? 0;
            const g = data[i + 1] ?? 0;
            const b = data[i + 2] ?? 0;
            counted += 1;
            if (r > 180 && g > 150 && b < g - 60) {
              cloud += 1;
            } else if (r > 120 && b > 80 && Math.abs(r - g) < 40) {
              road += 1;
            }
          }
          return { cloud: cloud / counted, road: road / counted };
        },
        `data:image/png;base64,${png.toString('base64')}`,
      );
      if (result === null) {
        throw new Error('could not sample the path');
      }
      return result;
    };

    let worst = 0;
    for (const location of [
      'straightaway',
      'sweeping',
      'rolling',
      'ridge',
      'cloud',
      'descending',
      'serpentine',
    ] as const) {
      const moved = await page.evaluate((id) => window.__snakeWay?.goToLocation(id), location);
      if (moved !== true) {
        continue;
      }
      await page.waitForTimeout(1500);
      const reading = await sample();
      worst = Math.max(worst, reading.cloud);
      console.log(
        `PATH ${location.padEnd(13)} cloud over centreline ${(reading.cloud * 100).toFixed(1).padStart(5)}%` +
          ` road ${(reading.road * 100).toFixed(1).padStart(5)}%`,
      );
    }
    console.log(`PATH worst ${(worst * 100).toFixed(1)}% at the recommended density`);

    // Same bound as M1.4-D2-R, now at more than three times the population.
    // §11 wants to know whether density changed the earlier finding.
    expect(worst, 'worst cloud over the immediate path').toBeLessThan(0.1);
  });
});

test.describe('M1.4-D2-P §7 graphics presets', () => {
  test('keeps the procedural cloud ocean on low, medium and high', async ({ page }) => {
    test.setTimeout(900_000);
    await boot(page);
    await page.evaluate(() => window.__snakeWay?.goToLocation('straightaway'));
    await page.waitForTimeout(1200);

    // §7 forbids a lower preset restoring the purple void, disabling the sky
    // dome, falling back to the rejected horizontal sheets, or making the
    // landscape conspicuously sparse.
    //
    // Verified here rather than in the production suite because there is no
    // PLAYER-FACING preset control in the game: the preset is reachable only
    // through the developer bridge, so a player always gets the default. That
    // is itself worth stating -- §7's requirement is satisfied by every preset
    // being correct, and by the fact that nothing a player can press changes
    // it.
    const rows: string[] = [];
    for (const preset of ['low', 'medium', 'high'] as const) {
      await page.evaluate((name) => window.__snakeWay?.setGraphicsPreset(name), preset);
      await page.waitForTimeout(1600);

      // The sky dome must be drawn at every preset: it was disabled on `low`
      // until M1.4-D2-R, which left the purple void in place for anyone on low
      // settings.
      expect(
        await page.evaluate(() => window.__snakeWay?.visuals().skyDomeVisible),
        `sky dome at ${preset}`,
      ).toBe(true);

      // The procedural clouds must be the renderer, and the retired sheets
      // must stay retired.
      const clouds = await page.evaluate(() => window.__snakeWay?.proceduralClouds());
      expect(clouds?.enabled, `procedural clouds at ${preset}`).toBe(true);
      expect(
        await page.evaluate(() => window.__snakeWay?.cloudSheetsVisible()),
        `sheets retired at ${preset}`,
      ).toBe(false);

      await frame(page, VIEWS[1].inspect);
      const coverage = await measureCoverage(page, false);
      await frame(page, null);
      rows.push(
        `PRESET ${preset.padEnd(7)} coverage ${(coverage.cloud * 100).toFixed(1)}%` +
          ` largest gap ${(coverage.largestGap * 100).toFixed(2)}%` +
          ` active ${clouds?.activeFormationCount}` +
          ` submitted ${clouds?.submittedTriangles}`,
      );
      // Not conspicuously sparse at any preset. The P1 field the owner called
      // sparse measured 28.3% here.
      expect(coverage.cloud, `coverage at ${preset}`).toBeGreaterThan(0.9);
    }
    await page.evaluate(() => window.__snakeWay?.setGraphicsPreset('medium'));
    for (const row of rows) {
      console.log(row);
    }
  });
});
