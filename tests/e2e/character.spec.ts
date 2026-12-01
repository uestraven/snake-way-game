/**
 * M1.4-C1 §12, in a real browser.
 *
 * What is here is what cannot be checked without a GPU, a page and a real
 * image decode: that the delivered PNG loads and renders, that it survives a
 * floating-origin rebase, that the three character sources can be compared,
 * that a graphics preset changes nothing about it, and that every inspection
 * tool isolates itself from saved progress.
 *
 * The artwork's own properties — dimensions, frame layout, body height,
 * direction ordering, anchor, alpha configuration — are checked by reading the
 * file in `tests/unit/characterArtwork.test.ts`, without a browser. Repeating
 * them here would cost browser time for no extra confidence.
 */

import { expect, test, type Page } from '@playwright/test';
import { collectConsoleErrors, snapshot, visuals, waitForBoot } from './bridge.js';

/** Boots, then waits for the manifest fetch and asset integration to settle. */
async function bootWithArtwork(page: Page): Promise<void> {
  await page.goto('/');
  await waitForBoot(page);
  await page.waitForFunction(
    () => (window.__snakeWay?.visuals().assetStatus ?? '').indexOf('loading') < 0,
    undefined,
    { timeout: 20_000 },
  );
}

test.describe('M1.4-C1 the delivered artwork loads and renders', () => {
  test('integrates the delivered atlases with no refusals and no console errors', async ({
    page,
  }) => {
    const errors = collectConsoleErrors(page);
    await bootWithArtwork(page);
    const state = await visuals(page);

    expect(state.hasCharacterArtwork).toBe(true);
    // SIX since M1.4-C3: A02 idle, A03 run, A04 ascent, A05 descent, A06
    // flight and the composited A07. This figure is the count of atlases the
    // sprite holds, and it rises with each delivered package (ADR-0025). The
    // A07 aura is installed too but held outside this list, so it can never be
    // resolved as a character atlas (ADR-0029).
    expect(state.characterAtlasCount).toBe(6);
    // Still four, because DIRECTIONS come from A02. A03 supplies one.
    expect(state.characterDirectionCount).toBe(4);
    // NINE integrated as of M1.4-D1: six character atlases, the A07 aura, and
    // E01 and E02 on the road. This count has changed with every delivery and
    // is deliberately exact -- a ranged assertion would let a delivery land
    // without anyone confirming the number was intended.
    expect(state.assetStatus).toContain('9 integrated');
    expect(state.assetStatus).toContain('0 approved');
    expect(state.assetFailures).toBe(0);
    expect(state.assetStatus).not.toContain('REFUSED');
    // A decode or sampler failure shows up on the console and nowhere else.
    expect(errors).toEqual([]);
  });

  test('draws the body at the physical character height, from the built geometry', async ({
    page,
  }) => {
    await bootWithArtwork(page);
    const inspection = await page.evaluate(() => window.__snakeWay?.characterInspection());
    if (inspection === undefined) {
      throw new Error('bridge missing');
    }
    // 1.75 m of Goku, measured from what was actually built rather than
    // recomputed from config.
    expect(inspection.drawnBodyHeightMetres ?? 0).toBeCloseTo(1.75, 6);
    // The quad is taller, because it carries the baked halo and the padding.
    expect(inspection.quadHeightMetres ?? 0).toBeGreaterThan(1.75);
    expect(inspection.quadHeightMetres ?? 0).toBeLessThan(2.2);
    expect(inspection.haloBaked).toBe(true);
    expect(inspection.drawsDuplicateHalo).toBe(false);
    expect(inspection.source).toBe('production');
  });

  test('uses the artwork for every movement state, and says it is substituting', async ({
    page,
  }) => {
    await bootWithArtwork(page);
    // §7: the package is idle poses only, used during ordinary movement for
    // this evaluation. The engine must report that rather than pretend it has
    // a run cycle.
    // Polled until the character is genuinely RUNNING rather than waited on
    // for a fixed time: acceleration from a standstill spends the first
    // second or so below the walk threshold, so a fixed wait sampled 'walk'
    // and the assertion was about the wrong state.
    await page.keyboard.down('w');
    await page.keyboard.down('Shift');
    const handle = await page.waitForFunction(
      () => {
        const state = window.__snakeWay?.visuals();
        return state !== undefined && state.characterRequestedState === 'run' ? state : null;
      },
      undefined,
      { timeout: 20_000 },
    );
    const running = await handle.jsonValue();
    await page.keyboard.up('Shift');
    await page.keyboard.up('w');

    if (running === null) {
      throw new Error('the character never reached running speed');
    }
    expect(running.hasCharacterArtwork).toBe(true);
    // Since M1.4-C2 a run request draws a REAL run: A03 supplies the state, so
    // nothing is substituted and nothing needs reporting.
    expect(running.characterRequestedState).toBe('run');
    expect(running.characterDrawnState).toBe('run');
    expect(running.characterStateSubstituted).toBe(false);

    // The property this test was written to defend is still the live one, just
    // for a different state. A03 contains `run` and nothing else, so FLIGHT
    // has no artwork, falls back to the run cycle, and must SAY so -- §7
    // requires the incompleteness documented rather than disguised, and the
    // developer HUD shows it.
    // Flight is toggled with F, edge-triggered (`src/core/InputManager.ts`),
    // and costs stamina -- so stamina is topped up first, as a developer write
    // that suspends saving like any other.
    await page.evaluate(() => window.__snakeWay?.setStamina(Number.MAX_SAFE_INTEGER));
    await page.keyboard.press('f');
    await page.keyboard.down('w');
    const inFlight = await page.waitForFunction(
      () => {
        const state = window.__snakeWay?.visuals();
        return state !== undefined && state.characterRequestedState === 'flight' ? state : null;
      },
      undefined,
      { timeout: 30_000 },
    );
    const flight = await inFlight.jsonValue();
    await page.keyboard.up('w');
    await page.keyboard.press('f');
    if (flight === null) {
      throw new Error('the character never reached flight');
    }
    expect(flight.characterRequestedState).toBe('flight');
    // Draws REAL flight artwork now. A06 arrived in M1.4-C3, so flight no
    // longer substitutes and the "flying Goku visibly pedals" limitation this
    // assertion documented is gone.
    expect(flight.characterDrawnState).toBe('flight');
    expect(flight.characterStateSubstituted).toBe(false);
  });

  test('keeps the character on the road across a floating-origin rebase', async ({ page }) => {
    test.setTimeout(120_000);
    await bootWithArtwork(page);
    const before = await snapshot(page);

    // Jump to just before a chunk boundary so a rebase arrives in seconds
    // rather than the 67 s that 2 km at the starting speed would take. This
    // is a developer operation and suspends saving, which a later test
    // asserts.
    await page.evaluate(() => {
      window.__snakeWay?.simulation.devJumpToStation(1_960);
    });
    await page.waitForTimeout(300);

    await page.keyboard.down('w');
    await page.keyboard.down('Shift');
    const handle = await page.waitForFunction(
      (previous) => {
        const bridge = window.__snakeWay;
        if (bridge === undefined) {
          return null;
        }
        const state = bridge.snapshot();
        if (state.rebaseCount <= previous) {
          return null;
        }
        return { grounded: state.grounded, visuals: bridge.visuals() };
      },
      before.rebaseCount,
      { timeout: 40_000 },
    );
    const afterRebase = await handle.jsonValue();
    // Keep running for a moment so the frames AFTER the rebase are the ones
    // being judged.
    await page.waitForTimeout(600);
    const settled = await visuals(page);
    await page.keyboard.up('Shift');
    await page.keyboard.up('w');

    if (afterRebase === null) {
      throw new Error('no rebase happened, so the test did not exercise its subject');
    }
    // The artwork is still installed and still drawing after the origin moved.
    expect(afterRebase.visuals.hasCharacterArtwork).toBe(true);
    expect(afterRebase.visuals.characterAtlasCount).toBe(6);
    expect(settled.hasCharacterArtwork).toBe(true);
    // And the character is still on the road rather than left behind at the
    // old origin — which is what a rebase bug would look like.
    expect(afterRebase.grounded).toBe(true);
    expect((await snapshot(page)).grounded).toBe(true);
  });
});

test.describe('M1.4-C1 developer comparison and inspection (§4, §9)', () => {
  test('switches between the artwork, the placeholder and the primitive', async ({ page }) => {
    await bootWithArtwork(page);

    for (const source of ['placeholder', 'primitive', 'production'] as const) {
      await page.evaluate(async (name) => {
        await window.__snakeWay?.setCharacterSource(name);
      }, source);
      await page.waitForTimeout(300);
      const inspection = await page.evaluate(() => window.__snakeWay?.characterInspection());
      expect(inspection?.source).toBe(source);
      if (source === 'placeholder') {
        // TWO, not six. The labelled developer atlas has two files; six is the
        // PRODUCTION count. An earlier blanket replace of `toBe(2)` to
        // `toBe(6)` changed this one too, which is how a careless global edit
        // turns a correct assertion into a wrong one.
        expect(inspection?.atlasCount).toBe(2);
        // And it does NOT bake a halo, so the comparison is honest about that
        // difference too.
        expect(inspection?.haloBaked).toBe(false);
      }
      if (source === 'production') {
        expect(inspection?.atlasCount).toBe(6);
        expect(inspection?.haloBaked).toBe(true);
        expect(inspection?.drawnBodyHeightMetres ?? 0).toBeCloseTo(1.75, 6);
      }
    }
  });

  test('presents each of the four views on demand', async ({ page }) => {
    await bootWithArtwork(page);
    // The production camera sits behind the character's heading, so the
    // relative angle is ~0 in play and the front view is unreachable. The
    // inspection camera orbits instead, which is the only way to see all four.
    const rows: { degrees: number; index: number }[] = [
      { degrees: 0, index: 0 },
      { degrees: 45, index: 1 },
      { degrees: -45, index: 2 },
      { degrees: 180, index: 3 },
    ];
    for (const row of rows) {
      await page.evaluate((degrees) => {
        window.__snakeWay?.inspectCharacter({ relativeDegrees: degrees, distanceMetres: 3.4 });
      }, row.degrees);
      await page.waitForTimeout(250);
      const state = await visuals(page);
      expect(state.characterDirectionIndex, `${row.degrees}° should select row ${row.index}`).toBe(
        row.index,
      );
      // At each of the four supplied angles the error is essentially zero;
      // between them it is not, which the gap test below measures.
      expect(Math.abs(state.characterDirectionErrorDegrees)).toBeLessThan(2);
    }
    await page.evaluate(() => window.__snakeWay?.inspectCharacter(null));
    const restored = await page.evaluate(() => window.__snakeWay?.characterInspection());
    expect(restored?.inspecting).toBe(false);
  });

  test('reports the real direction error in the gaps between views', async ({ page }) => {
    await bootWithArtwork(page);
    // §5: evaluate how selection behaves across the missing angular ranges.
    // 112.5° is the worst case the four-view package can be asked for.
    const measured: { degrees: number; index: number; error: number; coarse: boolean }[] = [];
    for (const degrees of [22.5, 67.5, 112.5, 157.5, -67.5, -112.5]) {
      await page.evaluate((value) => {
        window.__snakeWay?.inspectCharacter({ relativeDegrees: value, distanceMetres: 3.4 });
      }, degrees);
      await page.waitForTimeout(220);
      const state = await visuals(page);
      measured.push({
        degrees,
        index: state.characterDirectionIndex,
        error: state.characterDirectionErrorDegrees,
        coarse: state.characterDirectionCoarse,
      });
    }
    console.log(
      `MEASURED direction gaps: ${measured
        .map(
          (entry) =>
            `${entry.degrees}°→row ${entry.index} (${entry.error.toFixed(1)}° err${entry.coarse ? ', COARSE' : ''})`,
        )
        .join('  ')}`,
    );
    const worst = measured.find((entry) => entry.degrees === 112.5);
    expect(Math.abs(worst?.error ?? 0)).toBeGreaterThan(60);
    // The HUD must be flagging it rather than hiding it.
    expect(worst?.coarse).toBe(true);
    await page.evaluate(() => window.__snakeWay?.inspectCharacter(null));
  });

  test('measures how far the relative angle actually departs from the rear view', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await bootWithArtwork(page);
    // §5 asks how the selection system behaves across the missing angular
    // ranges. The gaps only matter to the extent that ordinary play visits
    // them, and whether it does is a property of the CAMERA rather than of the
    // artwork: the production camera sits behind the character's heading, so
    // the relative angle is zero whenever the two agree. It departs only while
    // the camera's smoothing lags a turn.
    //
    // So this measures the departure during the hardest turning the game
    // allows at low speed, which is where the yaw rate is highest.
    const samples: number[] = [];
    await page.keyboard.down('w');
    await page.keyboard.down('Shift');
    await page.waitForTimeout(800);
    for (const key of ['a', 'd', 'a'] as const) {
      await page.keyboard.down(key);
      for (let step = 0; step < 12; step += 1) {
        await page.waitForTimeout(90);
        samples.push((await visuals(page)).characterDirectionErrorDegrees);
      }
      await page.keyboard.up(key);
    }
    await page.keyboard.up('Shift');
    await page.keyboard.up('w');

    const grounded = samples.reduce((most, value) => Math.max(most, Math.abs(value)), 0);

    // Flight has far more steering authority than grounded movement at speed
    // (1.2 rad/s), so it is the plausible worst case for the camera lagging a
    // turn. Measured separately rather than assumed to be the same.
    const flightSamples: number[] = [];
    await page.keyboard.press('f');
    await page.waitForTimeout(400);
    await page.keyboard.down('w');
    for (const key of ['a', 'd'] as const) {
      await page.keyboard.down(key);
      for (let step = 0; step < 12; step += 1) {
        await page.waitForTimeout(90);
        flightSamples.push((await visuals(page)).characterDirectionErrorDegrees);
      }
      await page.keyboard.up(key);
    }
    await page.keyboard.up('w');
    const flying = flightSamples.reduce((most, value) => Math.max(most, Math.abs(value)), 0);

    const all = [...samples, ...flightSamples];
    const worst = Math.max(grounded, flying);
    const coarse = all.filter((value) => Math.abs(value) > 24).length;
    const offRear = all.filter((value) => Math.abs(value) > 22.5).length;
    console.log(
      `MEASURED relative angle in play: ${all.length} samples; worst grounded ${grounded.toFixed(1)}°, ` +
        `worst in flight ${flying.toFixed(1)}°; ${offRear} sample(s) past the 22.5° row boundary, ` +
        `${coarse} past the 24° coarse threshold`,
    );
    // The assertion is deliberately weak, because the INTERESTING result is
    // the logged number: this is a measurement, and bounding it tightly would
    // turn a finding into a brittle test. What must hold is that the error
    // never exceeds the worst case the four-view package can produce.
    expect(worst).toBeLessThanOrEqual(67.5 + 0.5);
  });

  test('reaches all six inspection locations', async ({ page }) => {
    test.setTimeout(120_000);
    await bootWithArtwork(page);
    for (const id of ['straightaway', 'sweeping', 'rolling', 'ridge', 'cloud', 'serpentine']) {
      const found = await page.evaluate(async (name) => window.__snakeWay?.goToLocation(name), id);
      expect(found, `location ${id} should exist`).toBe(true);
      await page.waitForTimeout(400);
      const state = await snapshot(page);
      // Arrived somewhere real, on the road, with the artwork still drawing.
      expect(state.stationMetres).toBeGreaterThan(1000);
      expect(Number.isFinite(state.stationMetres)).toBe(true);
      expect((await visuals(page)).hasCharacterArtwork).toBe(true);
    }
    // An unknown id is reported rather than throwing.
    expect(await page.evaluate(async () => window.__snakeWay?.goToLocation('nowhere'))).toBe(false);
  });

  test('every inspection tool suspends saving (§9)', async ({ page }) => {
    await bootWithArtwork(page);
    const before = await page.evaluate(() => window.__snakeWay?.persistence());
    expect(before?.developerSuspended).toBe(false);

    await page.evaluate(async () => window.__snakeWay?.goToLocation('rolling'));
    await page.waitForTimeout(200);
    const afterJump = await page.evaluate(() => window.__snakeWay?.persistence());
    // Legitimate progress must not be contaminated by a developer jump.
    expect(afterJump?.developerSuspended).toBe(true);
    expect(afterJump?.blocked).toBe(true);
  });

  test('the inspection camera also suspends saving', async ({ page }) => {
    await bootWithArtwork(page);
    expect((await page.evaluate(() => window.__snakeWay?.persistence()))?.developerSuspended).toBe(
      false,
    );
    await page.evaluate(() => window.__snakeWay?.inspectCharacter({ relativeDegrees: 180 }));
    await page.waitForTimeout(200);
    expect((await page.evaluate(() => window.__snakeWay?.persistence()))?.developerSuspended).toBe(
      true,
    );
    await page.evaluate(() => window.__snakeWay?.inspectCharacter(null));
  });
});

test.describe('M1.4-C1 the artwork does not touch the game (§11, §12)', () => {
  test('renders identically at every graphics preset', async ({ page }) => {
    await bootWithArtwork(page);
    const bodies: number[] = [];
    for (const preset of ['low', 'medium', 'high'] as const) {
      await page.evaluate((name) => window.__snakeWay?.setGraphicsPreset(name), preset);
      await page.waitForTimeout(900);
      const inspection = await page.evaluate(() => window.__snakeWay?.characterInspection());
      const state = await visuals(page);
      expect(state.graphicsPreset).toBe(preset);
      expect(state.hasCharacterArtwork).toBe(true);
      bodies.push(inspection?.drawnBodyHeightMetres ?? -1);
    }
    // The character's drawn size is a property of the artwork, not of the
    // preset.
    expect(new Set(bodies).size).toBe(1);
    expect(bodies[0]).toBeCloseTo(1.75, 6);
  });

  test('leaves the character physically unchanged (§4, §11)', async ({ page }) => {
    await bootWithArtwork(page);
    const config = await page.evaluate(() => {
      const bridge = window.__snakeWay;
      if (bridge === undefined) {
        return null;
      }
      const full = bridge.getConfig();
      return {
        heightMetres: full.character.heightMetres,
        radiusMetres: full.character.radiusMetres,
        roadWidthMetres: full.route.roadWidthMetres,
      };
    });
    // The approved physical dimensions, unchanged by the artwork: §4 requires
    // that "the artwork must not alter authoritative character dimensions or
    // movement physics".
    expect(config?.heightMetres).toBe(1.75);
    expect(config?.radiusMetres).toBe(0.35);
    expect(config?.roadWidthMetres).toBe(11);

    // And the visual tuning knobs §6 asks for cannot reach them.
    await page.evaluate(() =>
      window.__snakeWay?.setSpriteTuning({ quadHeightScale: 2.5, verticalOffsetMetres: 0.4 }),
    );
    await page.waitForTimeout(400);
    const after = await page.evaluate(() => {
      const full = window.__snakeWay?.getConfig();
      return {
        heightMetres: full?.character.heightMetres,
        radiusMetres: full?.character.radiusMetres,
      };
    });
    expect(after?.heightMetres).toBe(1.75);
    expect(after?.radiusMetres).toBe(0.35);
    // The DRAWING did change, which is the point of the knob. This assertion
    // found that it did NOT: `setConfig` rebuilt the road, clouds, sky and
    // effects and never the character, so every §6 tuning control was inert.
    const inspection = await page.evaluate(() => window.__snakeWay?.characterInspection());
    expect(inspection?.drawnBodyHeightMetres ?? 0).toBeCloseTo(1.75 * 2.5, 4);
    // Put it back, so a later test in this file is not looking at a 4.4 m Goku.
    await page.evaluate(() =>
      window.__snakeWay?.setSpriteTuning({ quadHeightScale: 1, verticalOffsetMetres: 0 }),
    );
  });

  test('keeps the world identity and existing saves intact (§11)', async ({ page }) => {
    await bootWithArtwork(page);
    // Make progress and save, with production artwork installed.
    await page.keyboard.down('w');
    await page.keyboard.down('Shift');
    await page.waitForTimeout(1500);
    await page.keyboard.up('Shift');
    await page.keyboard.up('w');
    await page.evaluate(async () => {
      await window.__snakeWay?.drainSaves();
    });
    const saved = await page.evaluate(() => window.__snakeWay?.persistence());
    expect(saved?.developerSuspended).toBe(false);
    expect(saved?.revision ?? 0).toBeGreaterThan(0);

    const before = await snapshot(page);
    expect(before.worldSeed).toBe('snake-way-0006');

    // Reload and continue: a save written with the artwork present must load
    // with the artwork present, and the journey must be where it was.
    await page.reload();
    await waitForBoot(page, { keepMenu: true });
    await page.getByTestId('menu-continue').click();
    await page.waitForFunction(
      () => (window.__snakeWay?.visuals().assetStatus ?? '').indexOf('loading') < 0,
      undefined,
      { timeout: 20_000 },
    );
    const restored = await snapshot(page);
    expect(restored.worldSeed).toBe('snake-way-0006');
    expect(restored.stationMetres).toBeGreaterThan(before.stationMetres - 60);
    expect((await visuals(page)).hasCharacterArtwork).toBe(true);
  });
});
