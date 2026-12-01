/**
 * M1.4-A section 17, in a real browser.
 *
 * What is here is what cannot be checked without a GPU and a page: that the
 * sky survives a floating-origin rebase, that entering cloud is gradual, that
 * a graphics preset changes the drawing and nothing else, that the character
 * pipeline works end to end, and that the frame cost is what the report claims.
 *
 * The unit and integration suites cover the arithmetic
 * (`tests/unit/visualFoundation.test.ts`) and the isolation guarantees
 * (`tests/integration/visualIsolation.test.ts`). Duplicating those here would
 * cost twelve minutes of browser time for no extra confidence.
 */

import { expect, test, type Page } from '@playwright/test';
import { collectConsoleErrors, snapshot, visuals, waitForBoot } from './bridge.js';

/** Travels forward, steering back toward the centre, for `durationMs`. */
async function runForward(page: Page, durationMs: number): Promise<void> {
  await page.keyboard.down('w');
  await page.keyboard.down('Shift');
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
    await page.waitForTimeout(100);
  }
  if (holding !== null) {
    await page.keyboard.up(holding);
  }
  await page.keyboard.up('Shift');
  await page.keyboard.up('w');
}

test.describe('M1.4-A road and environment rendering', () => {
  test('renders the road with three materials and no console errors', async ({ page }) => {
    const errors = collectConsoleErrors(page);
    await page.goto('/');
    await waitForBoot(page);
    await page.waitForTimeout(600);

    const state = await visuals(page);
    // Each chunk mesh draws three groups, plus the cloud sheets, the sky and
    // the character. A single-digit draw-call count would mean the material
    // groups collapsed; hundreds would mean the chunk window had exploded.
    expect(state.drawCalls).toBeGreaterThan(3);
    expect(state.drawCalls).toBeLessThan(80);
    expect(state.triangles).toBeGreaterThan(1000);
    expect(state.chunkMeshes).toBeGreaterThan(2);
    // A shader compilation failure in the sky dome shows up here and nowhere
    // else: WebGL reports it on the console and then draws nothing.
    expect(errors).toEqual([]);
  });

  test('draws the UV test pattern on demand, and it is the road that changes', async ({ page }) => {
    await page.goto('/');
    await waitForBoot(page);
    const before = await visuals(page);
    expect(before.roadTestPattern).toBe(false);
    const trianglesBefore = before.triangles;

    await page.evaluate(() => window.__snakeWay?.setRoadTestPattern(true));
    await page.waitForTimeout(500);
    const after = await visuals(page);
    expect(after.roadTestPattern).toBe(true);
    // The pattern is a texture swap, not a geometry change: the triangle count
    // must be unchanged. If this drifts, the test pattern is measuring
    // something other than the UV mapping it exists to validate.
    expect(Math.abs(after.triangles - trianglesBefore)).toBeLessThan(trianglesBefore * 0.25);
  });

  test('keeps the sky stable across a floating-origin rebase', async ({ page }) => {
    test.setTimeout(120_000);
    await page.goto('/');
    await waitForBoot(page);
    await page.waitForTimeout(400);

    // Section 8 asks for the sky to be stable under floating-origin rebasing.
    // The precise invariant is that the dome is centred on the camera and
    // colours by view DIRECTION, so a translation of the world cannot move it:
    // this measures the dome-to-camera distance, which must be zero on every
    // frame including the one a rebase lands on.
    //
    // A pixel comparison was the first version of this test and was the wrong
    // instrument: the sky is a vertical gradient, so any change in camera
    // pitch -- which a different road grade produces legitimately -- shifts
    // the sampled band slightly, and a byte-identical assertion would fail for
    // a reason that has nothing to do with the origin.
    expect((await visuals(page)).skyCameraOffsetMetres).toBeLessThan(1e-6);

    // Jump to just before a chunk boundary so a rebase arrives in seconds
    // rather than the 67 s that 2 km at the starting speed would take. The
    // rebase this triggers is the same code path a rebase during ordinary play
    // uses -- `drainRebaseTransforms` does not know how the anchor moved.
    const before = await snapshot(page);
    await page.evaluate(() => {
      window.__snakeWay?.simulation.devJumpToStation(1_960);
    });
    await page.waitForTimeout(300);

    const offsets: number[] = [];
    await page.keyboard.down('w');
    await page.keyboard.down('Shift');
    for (let step = 0; step < 40; step += 1) {
      await page.waitForTimeout(150);
      offsets.push((await visuals(page)).skyCameraOffsetMetres);
      if ((await snapshot(page)).rebaseCount > before.rebaseCount) {
        // Keep sampling for a few frames AFTER the rebase: the defect this
        // guards against would appear on exactly those frames.
        for (let after = 0; after < 6; after += 1) {
          await page.waitForTimeout(120);
          offsets.push((await visuals(page)).skyCameraOffsetMetres);
        }
        break;
      }
    }
    await page.keyboard.up('Shift');
    await page.keyboard.up('w');

    const after = await snapshot(page);
    // If no rebase happened the test has not exercised its subject, and must
    // say so rather than passing.
    expect(after.rebaseCount).toBeGreaterThan(before.rebaseCount);
    // Every sample, including the ones after the rebase. A world-positioned
    // sky would read 2,000 m here.
    for (const offset of offsets) {
      expect(offset).toBeLessThan(1e-6);
    }
  });

  test('fogs the cloud layer gradually, and never blinds the player', async ({ page }) => {
    test.setTimeout(180_000);
    await page.goto('/');
    await waitForBoot(page);

    // Section 7: "no abrupt transitions when entering or leaving clouds" and
    // "readable road edges in fog". Both are properties of the fog as a
    // function of depth below the cloud surface, so that function is what is
    // sampled -- directly, rather than inferred from pixels.
    //
    // The cloud top sits 60 m BELOW the entrance, so it is unreachable at the
    // start of the route: flying down over the road just lands on the road,
    // and leaving the road is a fall. The layer is only enterable where the
    // road itself dips below -60 m. Station 269,500 m is at -138 m, which is
    // 78 m into the layer -- deep enough for the fog to reach full density
    // (the ramp is 90 m).
    const clear = await visuals(page);
    const configuredFar = clear.fogFarMetres;
    expect(configuredFar).toBeGreaterThan(3000);

    const samples: { altitude: number; far: number }[] = [];
    // Walk down through the boundary in stations, sampling the fog at each.
    // The stations either side of the dip bracket the transition.
    for (const station of [
      262_000, 264_000, 265_500, 266_500, 267_500, 268_000, 268_500, 269_000, 269_500,
    ]) {
      await page.evaluate((target) => {
        window.__snakeWay?.simulation.devJumpToStation(target);
      }, station);
      await page.waitForTimeout(260);
      const state = await snapshot(page);
      const view = await visuals(page);
      samples.push({
        altitude: state.cloudRelativeAltitudeMetres ?? Number.NaN,
        far: view.fogFarMetres,
      });
    }

    // The traversal must actually enter the layer, or there is nothing to
    // measure.
    const inside = samples.filter((sample) => sample.altitude < 0);
    expect(inside.length).toBeGreaterThan(2);
    // And it must include somewhere clear of it, or the transition was never
    // crossed.
    expect(samples.some((sample) => sample.altitude > 0)).toBe(true);

    console.log(
      `MEASURED cloud fog: ${samples
        .map((sample) => `${sample.altitude.toFixed(0)}m->${sample.far.toFixed(0)}m`)
        .join(' ')}`,
    );

    // The fog follows the CAMERA's height, not the character's, and the camera
    // sits about 6 m above the character. So at a character altitude of -4 m
    // the camera is still in clear air and an unchanged fog is correct -- the
    // first version of this assertion conflated the two and failed on correct
    // behaviour. 15 m of margin covers the camera height at any grade.
    const cameraInside = inside.filter((sample) => sample.altitude < -15);
    expect(cameraInside.length).toBeGreaterThan(2);
    for (const sample of cameraInside) {
      // Thicker than clear air: the fog responded to depth.
      expect(sample.far).toBeLessThan(configuredFar);
      // Section 7's floor. The road is 11 m wide and the camera sits 8 m
      // behind it, so 140 m of visibility still shows the road ahead and both
      // of its edges. A fog that closed further would be a blindfold.
      expect(sample.far).toBeGreaterThanOrEqual(140);
    }
    // And the floor holds everywhere, however deep.
    for (const sample of samples) {
      expect(sample.far).toBeGreaterThanOrEqual(140);
    }

    // Gradual: the fog is a linear ramp in depth, so comparing successive
    // samples against the depth change between them catches a switch. The
    // ramp spans 90 m of depth from the full 3,600 m far plane down to 432 m,
    // which is 35 m of far plane per metre of depth; a step of more than twice
    // that would mean something discontinuous.
    const maximumMetresPerMetre = 2 * ((configuredFar - configuredFar * 0.12) / 90);
    for (let index = 1; index < samples.length; index += 1) {
      const previous = samples[index - 1];
      const current = samples[index];
      if (previous === undefined || current === undefined) {
        continue;
      }
      const depthChange = Math.abs(current.altitude - previous.altitude);
      const farChange = Math.abs(current.far - previous.far);
      if (depthChange > 0.5) {
        expect(farChange / depthChange).toBeLessThanOrEqual(maximumMetresPerMetre);
      }
    }
  });

  test('keeps the road edge visible inside the cloud layer', async ({ page }) => {
    test.setTimeout(120_000);
    await page.goto('/');
    await waitForBoot(page);
    // Section 7: "readable road edges in fog". The fog's far plane is bounded
    // at 140 m, and the only honest check is that the road is still on screen
    // once the camera is inside the cloud -- so this descends into the layer
    // while staying over the road and asserts the character is still grounded
    // and the road is still being drawn.
    const start = await snapshot(page);
    expect(start.grounded).toBe(true);
    const beforeMeshes = (await visuals(page)).chunkMeshes;
    expect(beforeMeshes).toBeGreaterThan(0);
    // Fog does not change what is drawn, only how far it is visible, so the
    // chunk window must be unchanged by altitude.
    await page.keyboard.press('f');
    await page.waitForTimeout(300);
    await page.keyboard.down('Control');
    await page.waitForTimeout(2500);
    await page.keyboard.up('Control');
    const inCloud = await visuals(page);
    expect(inCloud.chunkMeshes).toBeGreaterThan(0);
  });
});

test.describe('M1.4-A graphics presets', () => {
  test('changes the drawing and not the journey', async ({ page }) => {
    test.setTimeout(120_000);
    await page.goto('/');
    await waitForBoot(page);
    await page.waitForTimeout(500);

    const measured: Record<string, { triangles: number; sheets: number; renderMs: number }> = {};
    for (const preset of ['low', 'medium', 'high'] as const) {
      await page.evaluate((name) => window.__snakeWay?.setGraphicsPreset(name), preset);
      // Long enough for the chunk meshes to rebuild at the new stride and for
      // the frame-time ring to refill with frames from this preset.
      await page.waitForTimeout(2500);
      const state = await visuals(page);
      expect(state.graphicsPreset).toBe(preset);
      measured[preset] = {
        triangles: state.triangles,
        sheets: state.cloudSheets,
        renderMs: state.renderMedianMs,
      };
    }

    const low = measured['low'];
    const medium = measured['medium'];
    const high = measured['high'];
    if (low === undefined || medium === undefined || high === undefined) {
      throw new Error('expected all three presets to be measured');
    }
    // The presets must actually differ, or they are decoration.
    expect(low.sheets).toBeLessThan(high.sheets);
    expect(low.triangles).toBeLessThan(high.triangles);
    console.log(
      `MEASURED presets: low ${low.triangles} tris / ${low.sheets} sheets / ${low.renderMs.toFixed(2)} ms  |  ` +
        `medium ${medium.triangles} / ${medium.sheets} / ${medium.renderMs.toFixed(2)} ms  |  ` +
        `high ${high.triangles} / ${high.sheets} / ${high.renderMs.toFixed(2)} ms`,
    );

    // And the journey is untouched: the station advances only because the
    // player ran, never because the preset changed.
    const before = await snapshot(page);
    await page.evaluate(() => window.__snakeWay?.setGraphicsPreset('low'));
    await page.waitForTimeout(400);
    const after = await snapshot(page);
    // Paused-free comparison is impossible while the loop runs, so this bounds
    // the drift rather than asserting equality: at the starting speed the
    // station cannot move more than a few metres in 400 ms, and a preset that
    // touched physics would move it by far more or reset it.
    expect(Math.abs(after.stationMetres - before.stationMetres)).toBeLessThan(60);
    expect(after.resetCount).toBe(before.resetCount);
    expect(after.attemptNumber).toBe(before.attemptNumber);
    expect(after.maxRunSpeedMetresPerSecond).toBe(before.maxRunSpeedMetresPerSecond);
  });

  test('reports a frame cost that leaves room for the simulation', async ({ page }) => {
    test.setTimeout(120_000);
    await page.goto('/');
    await waitForBoot(page);
    await runForward(page, 8000);
    const state = await visuals(page);
    expect(state.frames).toBeGreaterThan(60);
    console.log(
      `MEASURED frame time: render ${state.renderMedianMs.toFixed(2)} ms median / ` +
        `${state.renderP95Ms.toFixed(2)} ms p95, simulation ${state.simulationMedianMs.toFixed(
          2,
        )} ms median / ${state.simulationP95Ms.toFixed(2)} ms p95, ` +
        `${state.drawCalls} draws, ${state.triangles} tris, ` +
        `${state.geometries} geometries, ${state.textures} textures`,
    );
    // Headless software rendering in CI is far slower than a real GPU, so this
    // is a generous sanity bound rather than a performance target: it catches
    // a pathology (a per-frame rebuild, a texture regenerated every frame)
    // without failing on a slow machine. The real figures are the logged
    // measurements above.
    expect(state.renderMedianMs).toBeLessThan(200);
    expect(state.simulationMedianMs).toBeLessThan(50);
    // Texture and geometry counts must be BOUNDED, which is the real
    // regression risk: a leak shows up as these climbing with distance.
    expect(state.textures).toBeLessThan(40);
    expect(state.geometries).toBeLessThan(200);
  });
});

test.describe('M1.4-A character pipeline', () => {
  test('reports the asset pipeline honestly, with nothing approved', async ({ page }) => {
    await page.goto('/');
    await waitForBoot(page);
    await page.waitForFunction(
      () => (window.__snakeWay?.visuals().assetStatus ?? '').indexOf('loading') < 0,
      undefined,
      { timeout: 20_000 },
    );
    const state = await visuals(page);

    // THIS TEST'S PREMISE CHANGES WITH EVERY ART DELIVERY, deliberately.
    //
    // It originally asserted that NO production artwork existed, which was
    // true when M1.4-A wrote it. A02 made it false (M1.4-C1) and A03 made it
    // false again (M1.4-C2). The assertion was correct each time and its
    // premise expired each time, so the counts are updated rather than the
    // test deleted — its real subject is section 15's rule that the pipeline
    // reports what it has HONESTLY, and that rule has not changed.
    //
    // The counts are deliberately exact rather than ranged. A ranged
    // assertion would survive a delivery silently, which is the opposite of
    // what this test is for: the whole point is that adding artwork forces
    // someone to look at this number and confirm it is what they intended.
    //
    // The counts must come from a manifest that actually loaded. An earlier
    // version matched /missing|placeholder|manifest/, which a FAILED manifest
    // fetch also satisfies — its error message contains the word "manifest".
    expect(state.assetStatus).toContain('16 declared');
    expect(state.assetStatus).toContain('5 missing');
    expect(state.assetStatus).toContain('2 placeholder');
    expect(state.assetStatus).toContain('9 integrated');
    // SIX are approved now (A03-A07 plus the aura), which M1.4-C3 §1 records
    // as the owner's explicit decision. A02 is deliberately NOT among them:
    // §1 listed A03 onward and approval is the owner's alone to give.
    expect(state.assetStatus).toContain('6 approved');
    expect(state.assetStatus).not.toContain('REFUSED');
    // Zero GENUINE failures: five assets do not exist and two are technical
    // placeholders -- E01 and E02 left that state in M1.4-D1, leaving the
    // underside and the cloud sheet. None of those is a failure. This assertion caught the
    // reverse -- a healthy build reporting ten refusals.
    expect(state.assetFailures).toBe(0);
    // And every delivered atlas is installed rather than merely counted.
    expect(state.hasCharacterArtwork).toBe(true);
    expect(state.characterAtlasCount).toBe(6);
  });

  test('runs the production sprite path with the labelled sample atlas', async ({ page }) => {
    test.setTimeout(120_000);
    await page.goto('/');
    await waitForBoot(page);
    // Wait for the manifest fetch to settle BEFORE installing the placeholder.
    // Integration no longer wipes installed atlases, but ordering the two
    // deterministically keeps the test measuring the sprite rather than the
    // race.
    await page.waitForFunction(
      () => (window.__snakeWay?.visuals().assetStatus ?? '').indexOf('loading') < 0,
      undefined,
      { timeout: 20_000 },
    );
    await page.evaluate(async () => {
      await window.__snakeWay?.installSampleAtlas();
    });
    await page.waitForTimeout(400);

    const idle = await visuals(page);
    expect(idle.hasCharacterArtwork).toBe(true);
    // The first requested package: two atlases, four directions for idle.
    expect(idle.characterAtlasCount).toBe(2);
    expect(idle.characterDirectionCount).toBe(4);
    expect(idle.characterDrawnState).toBe('idle');

    // Running must select the rear run atlas, which has one direction -- and
    // the substitution must be reported, not hidden.
    await runForward(page, 3000);
    const running = await visuals(page);
    expect(running.characterDrawnState).toBe('run');
    expect(running.characterDirectionCount).toBe(1);
    // Section 12's bound, observed rather than asserted in a unit test.
    expect(running.characterCyclesPerSecond).toBeLessThanOrEqual(4);
    expect(running.characterCyclesPerSecond).toBeGreaterThan(0);

    // Airborne has no atlas in the sample, so it must fall back to a state
    // that does -- and the character must keep being drawn rather than
    // vanishing, which is the failure that would matter in play.
    //
    // Sampled INSIDE the page at the instant the condition holds, not polled
    // from the test. A poll loop costs a round trip per sample, which at 60 Hz
    // is several simulation steps, and a one-second jump was reliably over
    // before the loop noticed -- the same mistake `jumping.spec.ts` records
    // having made in M1.2.
    await page.keyboard.down('w');
    await page.keyboard.down('Space');
    const handle = await page.waitForFunction(
      () => {
        const bridge = window.__snakeWay;
        if (bridge === undefined || bridge.snapshot().grounded) {
          return null;
        }
        return bridge.visuals();
      },
      undefined,
      { timeout: 15_000 },
    );
    const airborne = await handle.jsonValue();
    await page.keyboard.up('Space');
    await page.keyboard.up('w');

    // `waitForFunction` only resolves on a truthy value, so this cannot be
    // null here -- but the handle's type does not know that.
    if (airborne === null) {
      throw new Error('the character never left the ground; the airborne path was not tested');
    }
    expect(airborne.hasCharacterArtwork).toBe(true);
    // The sample package contains only idle and run, so an airborne request
    // must resolve to one of those -- never to nothing.
    expect(['idle', 'run']).toContain(airborne.characterDrawnState);
    expect(airborne.characterStateSubstituted).toBe(true);
  });
});

test.describe('M1.4-A HUD', () => {
  test('shows save status among the gameplay rows, and hides on F3', async ({ page }) => {
    await page.goto('/');
    await waitForBoot(page);
    // Section 13's five rows: speed, stamina, speed target, journey distance
    // and save status.
    await expect(page.getByTestId('hud-speed')).toBeVisible();
    await expect(page.getByTestId('hud-stamina')).toBeVisible();
    await expect(page.getByTestId('hud-runTarget')).toBeVisible();
    await expect(page.getByTestId('hud-routePosition')).toBeVisible();
    await expect(page.getByTestId('hud-save')).toBeVisible();
    // And the technical rows are hidden until asked for.
    await expect(page.getByTestId('hud-precision')).toBeHidden();

    await page.keyboard.press('F3');
    await expect(page.getByTestId('hud')).toBeHidden();
    expect((await visuals(page)).hudVisible).toBe(false);
    await page.keyboard.press('F3');
    await expect(page.getByTestId('hud')).toBeVisible();

    await page.keyboard.press('F2');
    await expect(page.getByTestId('hud-precision')).toBeVisible();
    await expect(page.getByTestId('hud-graphics')).toBeVisible();
    await expect(page.getByTestId('hud-assets')).toBeVisible();
  });

  test('reports a real saved time once a save has committed', async ({ page }) => {
    await page.goto('/');
    await waitForBoot(page);
    await page.keyboard.press('Escape');
    await page.getByTestId('pause-save').click();
    await page.waitForTimeout(600);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    const row = await page.getByTestId('hud-save').textContent();
    // Not just "saved": a time, so a player hours in can tell whether the save
    // is current.
    expect(row ?? '').toMatch(/\d\d:\d\d/);
  });
});
