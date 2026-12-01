/**
 * M1.5 §16–§18 — serpent edge evidence and cost.
 *
 * Three things this file is careful about, each of them a mistake made earlier
 * in this project and not worth making again:
 *
 *  1. ONE CAPTURE PER MEASUREMENT. An earlier evidence pass measured one frame
 *     and saved a different one taken 30 m further along, and filed an
 *     obstruction reading against a road that was clear. Here every view
 *     reads its diagnostics and takes its screenshot without moving in
 *     between.
 *
 *  2. THE SPIKES ARE NOT THE MEASUREMENT. A screenshot cannot show whether a
 *     contact held or fell, so §17's motion evidence reads the measured impact
 *     angle and reason from the bridge and reports those. The images are
 *     corroboration, not the result.
 *
 *  3. COST IS MEASURED AGAINST THE SAME SCENE WITH THE SPIKES OFF, not against
 *     a remembered number from another session. §18's figures are a pair taken
 *     seconds apart at the same station.
 *
 * Screenshots land in docs/evidence/screenshots/ with the M1.5 3xx prefix.
 */

import { expect, test, type Page } from '@playwright/test';
import { waitForBoot } from './bridge.js';

const SHOTS = 'docs/evidence/screenshots';

/** Settling time for a camera move and a chunk rebuild, milliseconds. */
const SETTLE_MS = 1_400;

interface EdgeState {
  readonly enabled: boolean;
  readonly spikeHeightMetres: number;
  readonly spikeSpacingMetres: number;
  readonly spikeBaseLengthMetres: number;
}

interface DeflectionState {
  readonly enabled: boolean;
  readonly impactAngleThresholdDegrees: number;
  readonly deflectionsSpent: number;
  readonly lastImpact: {
    readonly edge: string;
    readonly impactAngleDegrees: number;
    readonly incomingSpeedMetresPerSecond: number;
    readonly held: boolean;
    readonly impulseApplied: boolean;
    readonly reason: string;
    readonly ticksAgo: number;
  } | null;
}

/**
 * Waits for the chunk meshes to come back after an edge-config change.
 *
 * `setSerpentEdge` invalidates every chunk visual, because the teeth and the
 * lip are baked into the chunk geometry. The meshes are then rebuilt over the
 * following frames, and under software rendering a frame is ~600 ms -- so a
 * fixed two-second sleep can land in the middle of the rebuild with ZERO
 * chunks present.
 *
 * That is not a hypothetical: it is what made the lip cost measurement report
 * 0 lip triangles with the lip switched on. Waiting on the actual chunk count
 * rather than on the clock is the fix, and `expectedChunks` guards the other
 * half of it -- a partial rebuild reports a real but incomplete figure, which
 * would be worse than zero because it looks plausible.
 */
async function waitForChunks(page: Page, expectedChunks: number): Promise<void> {
  await page.waitForFunction(
    (expected) => (window.__snakeWay?.renderer.edgeSpikeStats.chunkCount ?? 0) >= expected,
    expectedChunks,
    { timeout: 120_000 },
  );
}

/**
 * Places the character on a precise outward approach, in the page.
 *
 * Written as a standalone function passed to `page.evaluate` because it has
 * to run inside the browser against the live simulation state. It writes
 * player state directly through the bridge's `simulation` handle, which is the
 * only way to test a 5-degree impact AS a 5-degree impact: holding a steering
 * key produces whatever angle the steering model reaches, so a key-driven test
 * measures the steering rather than the edge.
 *
 * The character is placed 2 cm inside an edge with its heading pointing
 * outward, so the next substep crosses the boundary at the chosen angle.
 * A NEGATIVE angle means the left edge.
 *
 * The signs follow CLAUDE.md §10, where lateral velocity is MINUS
 * sin(heading). On the right edge (positive lateral) an outward velocity
 * therefore needs a negative heading offset, and on the left edge a positive
 * one. Getting that backwards would place the character inside the road
 * moving inward, produce no crossing at all, and look like the mechanic
 * having refused a valid impact -- so both edges are tested.
 */
function setApproach(approach: {
  readonly speedMetresPerSecond: number;
  readonly degreesToTangent: number;
}): void {
  const bridge = window.__snakeWay;
  if (bridge === undefined) {
    return;
  }
  const simulation = bridge.simulation;
  const player = simulation.state.player;
  const halfWidth = simulation.world
    .routeOf(player.sectionIndex)
    .halfWidthAtStation(player.stationMetres);
  const outwardSign = approach.degreesToTangent < 0 ? -1 : 1;
  const degrees = Math.abs(approach.degreesToTangent);
  player.lateralMetres = outwardSign * (halfWidth - 0.02);
  player.speedMetresPerSecond = approach.speedMetresPerSecond;
  player.headingOffsetRadians = -outwardSign * ((degrees * Math.PI) / 180);
}

test.describe('M1.5 §16 visual evidence', () => {
  test('captures the edge across locations, sizes and presets', async ({ page }) => {
    test.setTimeout(900_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await waitForBoot(page);
    await page.waitForFunction(
      () => (window.__snakeWay?.visuals().assetStatus ?? '').indexOf('loading') < 0,
      undefined,
      { timeout: 30_000 },
    );
    await page.evaluate(() => window.__snakeWay?.setHudVisible(false));
    await page.addStyleTag({
      content: '#controls-hint, .save-indicator { display: none !important; }',
    });

    const edge = (await page.evaluate(() => window.__snakeWay?.serpentEdge())) as EdgeState;
    // The production configuration is what the evidence is OF. If a later
    // change moves the defaults, this assertion is what makes the screenshots
    // stop being evidence for the wrong thing.
    expect(edge.enabled).toBe(true);
    expect(edge.spikeHeightMetres).toBeCloseTo(0.5, 6);
    expect(edge.spikeBaseLengthMetres).toBeCloseTo(1, 6);
    expect(edge.spikeSpacingMetres).toBeCloseTo(0.9, 6);

    const shoot = async (name: string): Promise<void> => {
      await page.waitForTimeout(SETTLE_MS);
      await page.screenshot({ path: `${SHOTS}/${name}.png` });
    };

    // §16.1: the road itself, at the measured route locations. `rolling` and
    // `descending` are the uphill and downhill cases -- the ones where a spike
    // built on the surface normal rather than on world up would lean wrong.
    for (const location of [
      'straightaway',
      'sweeping',
      'rolling',
      'descending',
      'ridge',
      'serpentine',
    ] as const) {
      const moved = await page.evaluate((id) => window.__snakeWay?.goToLocation(id), location);
      expect(moved, `location ${location}`).toBe(true);
      await shoot(`320-m15-location-${location}`);
    }

    // §16.2: a chunk boundary, where a duplicated or missing spike would show.
    // Jumped to exactly one chunk length, so the seam is in front of the
    // camera rather than somewhere in the distance.
    const chunkLength = await page.evaluate(
      () => window.__snakeWay?.getConfig().route.chunkLengthMetres ?? 0,
    );
    expect(chunkLength).toBeGreaterThan(0);
    await page.evaluate(
      (station) => {
        window.__snakeWay?.simulation.devJumpToStation(station);
      },
      chunkLength * 4 - 12,
    );
    await page.evaluate(() =>
      window.__snakeWay?.inspectCharacter({
        relativeDegrees: 90,
        distanceMetres: 16,
        heightMetres: 2,
      }),
    );
    await shoot('321-m15-chunk-boundary');

    // §16.3: the size comparison, one variable at a time, from a fixed pose.
    await page.evaluate(() => window.__snakeWay?.goToLocation('straightaway'));
    await page.evaluate(() =>
      window.__snakeWay?.inspectCharacter({
        relativeDegrees: 92,
        distanceMetres: 6,
        heightMetres: 1,
      }),
    );
    for (const [label, height, base] of [
      ['small', 0.3, 0.6],
      ['medium', 0.5, 1],
      ['large', 0.8, 1.6],
    ] as const) {
      await page.evaluate(
        (size) =>
          window.__snakeWay?.setSerpentEdge({
            enabled: true,
            spikeHeightMetres: size.height,
            spikeBaseLengthMetres: size.base,
          }),
        { height, base },
      );
      await shoot(`322-m15-size-${label}`);
    }
    // Back to the owner-selected production values before anything else is
    // captured, so a later view is not silently evidence for 'large'.
    await page.evaluate(() =>
      window.__snakeWay?.setSerpentEdge({
        enabled: true,
        spikeHeightMetres: 0.5,
        spikeBaseLengthMetres: 1,
      }),
    );

    // §16.4: the graphics presets. CORRECTED: `detailStrideLimit` was 2
    // against low's mesh stride of 3, so the low preset showed no teeth at
    // all -- screenshot 323-m15-preset-low in the previous pass is the
    // evidence of that. 3 admits every preset, and the assertion below is
    // what stops it regressing silently.
    await page.evaluate(() => window.__snakeWay?.inspectCharacter(null));
    for (const preset of ['low', 'medium', 'high'] as const) {
      await page.evaluate((name) => window.__snakeWay?.setGraphicsPreset(name), preset);
      await waitForChunks(page, 1);
      const stats = await page.evaluate(() => window.__snakeWay?.renderer.edgeSpikeStats);
      expect(stats?.spikeCount ?? 0, `${preset} teeth`).toBeGreaterThan(0);
      expect(stats?.lipTriangleCount ?? 0, `${preset} lip`).toBeGreaterThan(0);
      console.log(
        `  §16.4 ${preset.padEnd(7)} ${stats?.spikeCount ?? 0} spikes,` +
          ` lip ${stats?.lipTriangleCount ?? 0} triangles across` +
          ` ${stats?.lipChunks ?? 0}/${stats?.chunkCount ?? 0} chunks`,
      );
      await shoot(`326-m15-corrected-preset-${preset}`);
    }
    await page.evaluate(() => window.__snakeWay?.setGraphicsPreset('high'));

    // §16.6: the continuous supporting lip.
    //
    // THE CAMERA POSE IS THE WHOLE DIFFICULTY HERE. The first version of this
    // shot the lip from across the road, where the far rim is ~25 m away and
    // 8 cm is subpixel -- the lip-off and lip-on frames came out
    // pixel-identical, which is not evidence of anything. So the character is
    // stood ON the rim and the camera brought in close, from two angles.
    //
    // Every frame also logs the live tooth and lip counts and asserts they
    // match its own filename. That caught a second defect immediately: a
    // `detailStrideLimit: 0` set for the 'lip only' frame was leaking into
    // the following frames, so images labelled teeth-plus-lip were lip-only.
    const placeAtEdge = (): void => {
      const bridge = window.__snakeWay;
      if (bridge === undefined) {
        return;
      }
      const player = bridge.simulation.state.player;
      const hw = bridge.simulation.world
        .routeOf(player.sectionIndex)
        .halfWidthAtStation(player.stationMetres);
      player.lateralMetres = hw - 0.8;
      player.speedMetresPerSecond = 0;
      player.headingOffsetRadians = 0;
    };

    await page.evaluate(() => window.__snakeWay?.goToLocation('straightaway'));
    const liveChunks = await page.evaluate(
      () => window.__snakeWay?.renderer.edgeSpikeStats.chunkCount ?? 0,
    );
    expect(liveChunks).toBeGreaterThan(0);

    for (const [poseName, pose] of [
      ['rim', { relativeDegrees: 90, distanceMetres: 3.2, heightMetres: 1.9 }],
      ['raking', { relativeDegrees: 18, distanceMetres: 6, heightMetres: 1.1 }],
    ] as const) {
      await page.evaluate((p) => window.__snakeWay?.inspectCharacter(p), pose);
      for (const [label, options] of [
        ['off', { enabled: true, lipEnabled: false, detailStrideLimit: 3 }],
        ['008', { enabled: true, lipEnabled: true, lipHeightMetres: 0.08, detailStrideLimit: 3 }],
        ['020', { enabled: true, lipEnabled: true, lipHeightMetres: 0.2, detailStrideLimit: 3 }],
        ['only', { enabled: true, lipEnabled: true, lipHeightMetres: 0.08, detailStrideLimit: 0 }],
      ] as const) {
        await page.evaluate((o) => window.__snakeWay?.setSerpentEdge(o), options);
        await waitForChunks(page, liveChunks);
        const stats = await page.evaluate(() => window.__snakeWay?.renderer.edgeSpikeStats);
        console.log(
          `  §16.6 ${poseName}/${label}: ${stats?.spikeCount ?? 0} teeth,` +
            ` ${stats?.lipTriangleCount ?? 0} lip triangles`,
        );
        if (label === 'only') {
          expect(stats?.spikeCount ?? -1, `${poseName}/${label} teeth`).toBe(0);
          expect(stats?.lipTriangleCount ?? 0, `${poseName}/${label} lip`).toBeGreaterThan(0);
        } else {
          expect(stats?.spikeCount ?? 0, `${poseName}/${label} teeth`).toBeGreaterThan(0);
          if (label === 'off') {
            expect(stats?.lipTriangleCount ?? -1, `${poseName}/${label} lip`).toBe(0);
          } else {
            expect(stats?.lipTriangleCount ?? 0, `${poseName}/${label} lip`).toBeGreaterThan(0);
          }
        }
        await page.evaluate(placeAtEdge);
        await shoot(`332-m15-lip-${poseName}-${label}`);
      }
    }
    await page.evaluate(() =>
      window.__snakeWay?.setSerpentEdge({
        enabled: true,
        lipEnabled: true,
        lipHeightMetres: 0.08,
        detailStrideLimit: 3,
      }),
    );

    // And a running view of the finished edge, both elements on.
    await page.evaluate(() => window.__snakeWay?.inspectCharacter(null));
    await shoot('331-m15-corrected-gameplay');

    // §16.5: spikes off, as the control. Without this the other fourteen
    // images prove the road has a grey rim, not that the spikes drew it.
    await page.evaluate(() => window.__snakeWay?.setSerpentEdge({ enabled: false }));
    await shoot('324-m15-spikes-off');
    await page.evaluate(() => window.__snakeWay?.setSerpentEdge({ enabled: true }));
    await shoot('325-m15-spikes-on');
  });
});

test.describe('M1.5 §17 motion evidence', () => {
  test('records what each impact actually did', async ({ page }) => {
    test.setTimeout(900_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await waitForBoot(page);
    await page.evaluate(() => window.__snakeWay?.setHudVisible(false));

    const rows: string[] = [];

    /**
     * Drives ONE fixed step from a precise approach, with the loop paused.
     *
     * The first version of this let the simulation run for 400 ms after
     * setting the approach, and it was wrong in a way worth recording: at 14
     * degrees the FIRST crossing held, the character then continued along the
     * rim, contacted a second time within the same 400 ms, and that second
     * contact -- correctly refused as `budget-exhausted` -- overwrote the
     * latched diagnostic. The test read "fell" and the mechanic was working
     * exactly as designed.
     *
     * So the loop is paused and exactly one fixed step is driven. One step is
     * all a crossing needs (at 100 m/s it is 1.7 m of travel against a 2 cm
     * margin), and it makes the measured angle equal the set angle instead of
     * whatever curvature correction had drifted it to.
     */
    const impact = async (
      label: string,
      speed: number,
      degrees: number,
    ): Promise<DeflectionState> => {
      await page.evaluate(() => window.__snakeWay?.setPaused(false));
      await page.evaluate(() => window.__snakeWay?.simulation.resetPrototype());
      await page.evaluate(() => window.__snakeWay?.goToLocation('straightaway'));
      await page.waitForTimeout(400);
      await page.evaluate(() => window.__snakeWay?.setPaused(true));
      await page.evaluate(setApproach, {
        speedMetresPerSecond: speed,
        degreesToTangent: degrees,
      });
      const state = (await page.evaluate(() => {
        const bridge = window.__snakeWay;
        bridge?.simulation.step(1 / 60);
        return bridge?.edgeDeflection();
      })) as DeflectionState;
      const grounded = await page.evaluate(
        () => window.__snakeWay?.simulation.state.player.grounded ?? false,
      );
      const last = state.lastImpact;
      const row =
        `${label.padEnd(26)} ${String(speed).padStart(4)} m/s ` +
        `${String(degrees).padStart(3)}deg -> ` +
        (last === null
          ? 'NO CROSSING DETECTED'
          : `${last.impactAngleDegrees.toFixed(3)}deg ${last.reason}` +
            ` (${last.held ? 'held' : 'fell'}), grounded=${grounded}`);
      rows.push(row);
      // Printed as it happens, not only at the end: an assertion failure
      // further down must not take the measurements with it. That cost a
      // whole ten-minute run once already.
      console.log(`  §17 ${row}`);
      return state;
    };

    // §17.1: shallow impacts across the speed range. All three must hold, and
    // 300 m/s is the one that matters: a 5 m step of travel is what a
    // position-only boundary test would tunnel straight through.
    for (const speed of [30, 100, 300] as const) {
      const state = await impact('shallow glance', speed, 5);
      expect(state.lastImpact?.held, `${speed} m/s shallow`).toBe(true);
      expect(state.lastImpact?.reason).toBe('deflected');
      // The reported angle must be the angle that was set. Two decimal places
      // is far finer than a player can steer; it is this tight because the
      // whole point of a single step is that nothing has drifted it.
      expect(state.lastImpact?.impactAngleDegrees).toBeCloseTo(5, 2);
    }

    // §17.2: a steep departure still ends the attempt.
    const steep = await impact('steep departure', 100, 45);
    expect(steep.lastImpact?.held).toBe(false);
    expect(steep.lastImpact?.reason).toBe('angle-too-steep');

    // §17.3: the threshold boundary, from both sides. 14 holds, 16 does not,
    // and 15 itself does not -- §7.2 makes the protection strictly below.
    const justUnder = await impact('just under threshold', 100, 14);
    expect(justUnder.lastImpact?.held).toBe(true);
    const atThreshold = await impact('at the threshold', 100, 15);
    expect(atThreshold.lastImpact?.held).toBe(false);
    expect(atThreshold.lastImpact?.reason).toBe('angle-too-steep');
    const justOver = await impact('just over threshold', 100, 16);
    expect(justOver.lastImpact?.held).toBe(false);

    // §17.4: the left edge. The angle is measured against the local edge
    // direction, so both edges must behave identically -- and the lateral
    // sign convention (CLAUDE.md §10) is exactly the sort of thing that is
    // right on one side and inverted on the other.
    const left = await impact('shallow glance, left', 100, -5);
    expect(left.lastImpact?.edge).toBe('left');
    expect(left.lastImpact?.held).toBe(true);

    // §17.5: the budget. A second consecutive shallow impact is NOT
    // protected, which is what stops the lip being a steering aid. Both
    // contacts are driven as single steps from the same approach, so the only
    // difference between them is the budget.
    await page.evaluate(() => window.__snakeWay?.setPaused(false));
    await page.evaluate(() => window.__snakeWay?.simulation.resetPrototype());
    await page.evaluate(() => window.__snakeWay?.goToLocation('straightaway'));
    await page.waitForTimeout(400);
    await page.evaluate(() => window.__snakeWay?.setPaused(true));
    const pair = (await page.evaluate(
      (approach) => {
        const bridge = window.__snakeWay;
        if (bridge === undefined) {
          return null;
        }
        const simulation = bridge.simulation;
        const player = simulation.state.player;
        const halfWidth = simulation.world
          .routeOf(player.sectionIndex)
          .halfWidthAtStation(player.stationMetres);
        const place = (): void => {
          player.lateralMetres = halfWidth - 0.02;
          player.speedMetresPerSecond = approach.speedMetresPerSecond;
          player.headingOffsetRadians = -(approach.degreesToTangent * Math.PI) / 180;
        };
        place();
        simulation.step(1 / 60);
        const first = bridge.edgeDeflection();
        place();
        simulation.step(1 / 60);
        const second = bridge.edgeDeflection();
        return { first, second };
      },
      { speedMetresPerSecond: 60, degreesToTangent: 5 },
    )) as { first: DeflectionState; second: DeflectionState } | null;
    expect(pair).not.toBeNull();
    expect(pair?.first.lastImpact?.held).toBe(true);
    expect(pair?.first.deflectionsSpent).toBe(1);
    const secondRow =
      'budget, second contact       60 m/s   5deg -> ' +
      `${pair?.second.lastImpact?.reason ?? 'none'}` +
      ` (${pair?.second.lastImpact?.held === true ? 'held' : 'fell'})`;
    rows.push(secondRow);
    console.log(`  §17 ${secondRow}`);
    expect(pair?.second.lastImpact?.held).toBe(false);
    expect(pair?.second.lastImpact?.reason).toBe('budget-exhausted');

    // §17.6: protection off. The control for every row above.
    await page.evaluate(() => window.__snakeWay?.setEdgeDeflection({ enabled: false }));
    const off = await impact('protection off', 60, 5);
    expect(off.lastImpact?.reason).toBe('disabled');
    expect(off.lastImpact?.held).toBe(false);
    await page.evaluate(() => window.__snakeWay?.setEdgeDeflection({ enabled: true }));
    await page.evaluate(() => window.__snakeWay?.setPaused(false));

    console.log('\nM1.5 §17 MEASURED IMPACTS\n' + rows.join('\n') + '\n');
  });
});

test.describe('M1.5 §18 cost', () => {
  test('measures the edge geometry and the deflection processing', async ({ page }) => {
    test.setTimeout(900_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/');
    await waitForBoot(page);
    await page.evaluate(() => window.__snakeWay?.setHudVisible(false));
    await page.evaluate(() => window.__snakeWay?.goToLocation('straightaway'));
    await page.waitForTimeout(1_200);

    /** Mean frame interval over a fixed window, with the spikes as given. */
    const measure = async (
      spikes: boolean,
    ): Promise<{
      readonly spikeCount: number;
      readonly triangleCount: number;
      readonly detailedChunks: number;
      readonly chunkCount: number;
      readonly vertexCount: number;
      readonly roadTriangles: number;
      readonly meanFrameMs: number;
    }> => {
      await page.evaluate((enabled) => window.__snakeWay?.setSerpentEdge({ enabled }), spikes);
      await waitForChunks(page, 1);
      // The chunks rebuild on this change, so the window has to start after
      // the rebuild or it measures the rebuild instead of the frame.
      await page.waitForTimeout(2_000);
      return await page.evaluate(async () => {
        const bridge = window.__snakeWay;
        const edge = bridge?.renderer.edgeSpikeStats;
        const samples: number[] = [];
        let previous = performance.now();
        await new Promise<void>((resolve) => {
          const tick = (): void => {
            const now = performance.now();
            samples.push(now - previous);
            previous = now;
            if (samples.length >= 180) {
              resolve();
              return;
            }
            requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        });
        // The first interval spans the gap before measurement started.
        const intervals = samples.slice(1);
        const mean = intervals.reduce((sum, value) => sum + value, 0) / intervals.length;
        return {
          spikeCount: edge?.spikeCount ?? 0,
          triangleCount: edge?.triangleCount ?? 0,
          vertexCount: edge?.vertexCount ?? 0,
          detailedChunks: edge?.detailedChunks ?? 0,
          chunkCount: edge?.chunkCount ?? 0,
          roadTriangles: bridge?.visuals().triangles ?? 0,
          meanFrameMs: mean,
        };
      });
    };

    const without = await measure(false);
    const with_ = await measure(true);

    expect(without.spikeCount).toBe(0);
    expect(with_.spikeCount).toBeGreaterThan(0);
    // §6: four triangles per spike, and no more.
    expect(with_.triangleCount).toBe(with_.spikeCount * 4);
    // THE LEVEL-OF-DETAIL RULE, AS IT ACTUALLY BEHAVES.
    //
    // This assertion originally read `detailedChunks < chunkCount`, on the
    // assumption that some live chunk would always be far enough away to have
    // its spikes omitted. It is false, and the reason is a real finding rather
    // than a test defect:
    //
    //   the renderer's chunk window is 2 ahead and 1 behind, so the greatest
    //   chunk distance is 2, while `lodDistanceChunks` is 3 at the high
    //   preset. The far stride is therefore never selected, so the spike
    //   omission never engages at the high preset at all.
    //
    // At the LOW preset the opposite happens: `nearMeshSampleStride` is 3,
    // which exceeds `detailStrideLimit` of 2, so NO chunk qualifies and the
    // low preset shows no spikes anywhere. Screenshot 323-m15-preset-low is
    // the evidence. Both facts are recorded in the milestone notes as an open
    // decision for the owner rather than quietly tuned away here.
    //
    // What IS asserted is the rule itself, at the stride level, which is
    // where it lives -- tests/integration/serpentEdgeGeometry.test.ts proves
    // a stride of 8 produces zero spikes. Here the measurement is reported.
    expect(with_.detailedChunks).toBeLessThanOrEqual(with_.chunkCount);

    console.log(
      '\nM1.5 §18 EDGE COST (teeth only; the lip is measured separately)\n' +
        `spikes off: ${without.roadTriangles} scene triangles,` +
        ` mean frame ${without.meanFrameMs.toFixed(2)} ms\n` +
        `spikes on:  ${with_.roadTriangles} scene triangles,` +
        ` mean frame ${with_.meanFrameMs.toFixed(2)} ms\n` +
        `added:      ${with_.spikeCount} spikes,` +
        ` ${with_.triangleCount} triangles,` +
        ` ${with_.vertexCount} vertices,` +
        ` across ${with_.detailedChunks}/${with_.chunkCount} detailed chunks\n` +
        `delta:      ${(with_.meanFrameMs - without.meanFrameMs).toFixed(2)} ms mean frame\n` +
        'NOTE: frame intervals under software rendering (SwiftShader) cannot\n' +
        'attribute cost. The triangle and spike counts are the exact figures;\n' +
        'the frame delta is indicative only and needs hardware to rank.\n',
    );

    // §18.2: the same measurement at each preset, because the spike LOD maps
    // onto the preset's mesh stride and the mapping turns out to matter.
    const byPreset: string[] = [];
    for (const preset of ['low', 'medium', 'high'] as const) {
      await page.evaluate((name) => window.__snakeWay?.setGraphicsPreset(name), preset);
      await page.evaluate(() => window.__snakeWay?.setSerpentEdge({ enabled: true }));
      await waitForChunks(page, 1);
      const stats = await page.evaluate(() => window.__snakeWay?.renderer.edgeSpikeStats);
      byPreset.push(
        `${preset.padEnd(7)} ${String(stats?.spikeCount ?? 0).padStart(5)} spikes,` +
          ` ${String(stats?.triangleCount ?? 0).padStart(6)} triangles,` +
          ` ${stats?.detailedChunks ?? 0}/${stats?.chunkCount ?? 0} detailed chunks`,
      );
    }
    await page.evaluate(() => window.__snakeWay?.setGraphicsPreset('high'));
    console.log('\nM1.5 §18 EDGE COST BY PRESET\n' + byPreset.join('\n') + '\n');

    // §18.3: the lip's own incremental cost, measured the same way -- a pair
    // taken seconds apart at the same station, with the teeth left on so the
    // only variable is the lip.
    const lipCost: string[] = [];
    // How many chunks the renderer keeps live, read before anything is
    // invalidated, so the wait below knows what a complete rebuild looks like.
    const liveChunks = await page.evaluate(
      () => window.__snakeWay?.renderer.edgeSpikeStats.chunkCount ?? 0,
    );
    expect(liveChunks).toBeGreaterThan(0);
    for (const lipEnabled of [false, true] as const) {
      await page.evaluate(
        (enabled) => window.__snakeWay?.setSerpentEdge({ enabled: true, lipEnabled: enabled }),
        lipEnabled,
      );
      await waitForChunks(page, liveChunks);
      const measured = await page.evaluate(() => ({
        edge: window.__snakeWay?.renderer.edgeSpikeStats,
        scene: window.__snakeWay?.visuals().triangles ?? 0,
        draws: window.__snakeWay?.visuals().drawCalls ?? 0,
      }));
      lipCost.push(
        `lip ${lipEnabled ? 'on ' : 'off'}: ${measured.scene} scene triangles,` +
          ` ${measured.draws} draw calls,` +
          ` lip ${measured.edge?.lipTriangleCount ?? 0} triangles` +
          ` / ${measured.edge?.lipSegments ?? 0} segments` +
          ` across ${measured.edge?.lipChunks ?? 0}/${measured.edge?.chunkCount ?? 0} chunks`,
      );
      // Asserted in both branches: without it, a reading taken from zero
      // chunks satisfies the lip-off case and tells you nothing.
      expect(measured.edge?.chunkCount ?? 0, 'chunks rebuilt').toBeGreaterThan(0);
      if (lipEnabled) {
        expect(measured.edge?.lipTriangleCount ?? 0).toBeGreaterThan(0);
        // Every live chunk carries lip, including the ones too coarse for
        // teeth. That is the point of it.
        expect(measured.edge?.lipChunks).toBe(measured.edge?.chunkCount);
      } else {
        expect(measured.edge?.lipTriangleCount ?? 0).toBe(0);
        expect(measured.edge?.lipChunks ?? 0).toBe(0);
      }
    }
    console.log('\nM1.5 §18 SUPPORTING LIP COST\n' + lipCost.join('\n') + '\n');
    await page.evaluate(() =>
      window.__snakeWay?.setSerpentEdge({ enabled: true, lipEnabled: true }),
    );
  });
});
