/**
 * M1.4-C3 §16, in a real browser.
 *
 * The artwork's own properties, the state machine, the apex dead band, the
 * loop modes and the shadow fade are all checked without a browser in
 * `tests/unit/airborneAnimation.test.ts`. What is here needs a real decode, a
 * real simulation and a real jump: that all four delivered atlases actually
 * INSTALL, that a physical jump drives the poses, that the developer preview
 * reaches A07 at all, and that none of it touches a save.
 *
 * The install assertion is the one that earns its keep. Every atlas loaded and
 * validated correctly in M1.4-C3 and none was installed, because the hand
 * written `CHARACTER_ATLAS_ASSETS` list had not been told they existed. The
 * engine reported a clean two-atlas build and drew the standing pose in
 * mid-air. Nothing failed, so only a count could have caught it.
 */

import { expect, test, type Page } from '@playwright/test';
import { collectConsoleErrors, snapshot, visuals, waitForBoot } from './bridge.js';

async function bootWithArtwork(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await waitForBoot(page);
  await page.waitForFunction(
    () => (window.__snakeWay?.visuals().assetStatus ?? '').indexOf('loading') < 0,
    undefined,
    { timeout: 20_000 },
  );
}

/** Jumps and waits for one requested animation state. */
async function jumpFor(page: Page, wanted: string): Promise<void> {
  await page.keyboard.down('Space');
  await page.waitForTimeout(170);
  await page.keyboard.up('Space');
  await page.waitForFunction(
    (state) => window.__snakeWay?.animation().requestedState === state,
    wanted,
    { timeout: 20_000 },
  );
}

test.describe('M1.4-C3 the airborne atlases in the engine', () => {
  test('installs every delivered atlas, with no refusals', async ({ page }) => {
    const errors = collectConsoleErrors(page);
    await bootWithArtwork(page);
    const state = await visuals(page);
    const animation = await page.evaluate(() => window.__snakeWay?.animation());

    // SIX character atlases: A02 idle, A03 run, A04 ascent, A05 descent,
    // A06 flight and the composited A07. The aura is a seventh installed file
    // but is held outside the character list on purpose, so it can never be
    // resolved as a body -- hence a separate flag rather than a seventh here.
    expect(state.characterAtlasCount).toBe(6);
    expect(animation?.auraInstalled).toBe(true);
    // NINE of sixteen integrated: six character atlases, the aura, and E01
    // and E02 once M1.4-D1 installed the road artwork.
    expect(state.assetStatus).toContain('16 declared');
    expect(state.assetStatus).toContain('9 integrated');
    expect(state.assetStatus).toContain('6 approved');
    expect(state.assetFailures).toBe(0);
    expect(state.assetStatus).not.toContain('REFUSED');
    expect(errors).toEqual([]);
  });

  test('drives the poses from a real jump', async ({ page }) => {
    test.setTimeout(180_000);
    await bootWithArtwork(page);
    await page.evaluate(() => window.__snakeWay?.goToLocation('straightaway'));
    await page.waitForTimeout(700);

    await jumpFor(page, 'ascend');
    const rising = await page.evaluate(() => window.__snakeWay?.animation());
    // A04, by metadata: three frames, a one-shot.
    expect(rising?.atlasId).toBe('character-jump-ascent-rear');
    expect(rising?.frameCount).toBe(3);
    expect(rising?.loops).toBe(false);
    expect(rising?.framesPerSecond).toBeCloseTo(8.3, 6);
    expect((rising?.verticalSpeedMetresPerSecond ?? 0) > 0).toBe(true);

    // Sampled across the rest of the arc inside the page: the apex is where
    // §11 requires no flicker, and a round-trip poll would miss it.
    const arc = await page.evaluate(
      async () =>
        new Promise<string[]>((resolve) => {
          const seen: string[] = [];
          const started = performance.now();
          const tick = (): void => {
            const animation = window.__snakeWay?.animation();
            const state = window.__snakeWay?.snapshot();
            if (animation !== undefined && state !== undefined && !state.grounded) {
              seen.push(animation.requestedState);
            }
            if (performance.now() - started < 4000) {
              requestAnimationFrame(tick);
            } else {
              resolve(seen);
            }
          };
          requestAnimationFrame(tick);
        }),
    );

    // Airborne is only ever ascend or descend -- never a grounded pose, which
    // is §6's prohibition on running in mid-air.
    for (const state of arc) {
      expect(['ascend', 'descend']).toContain(state);
    }
    // And the arc crosses ONCE. The dead band is what makes this one rather
    // than several: at the apex the vertical velocity sits near zero for
    // some frames and a bare sign test alternates across it.
    let changes = 0;
    for (let index = 1; index < arc.length; index += 1) {
      if (arc[index] !== arc[index - 1]) {
        changes += 1;
      }
    }
    expect(arc.length).toBeGreaterThan(20);
    expect(changes).toBeLessThanOrEqual(1);
  });

  test('holds the ascent on its final frame instead of looping', async ({ page }) => {
    test.setTimeout(180_000);
    await bootWithArtwork(page);
    await page.evaluate(() => window.__snakeWay?.goToLocation('straightaway'));
    await page.waitForTimeout(700);
    await jumpFor(page, 'ascend');
    // 8.3 FPS over three frames is 0.36 s of sequence, and the measured rise
    // is 1.15-1.67 s -- so the tuck is held for most of the climb. A looping
    // sequence would have wrapped four times in that window.
    const frames = await page.evaluate(
      async () =>
        new Promise<number[]>((resolve) => {
          const seen: number[] = [];
          const started = performance.now();
          const tick = (): void => {
            const animation = window.__snakeWay?.animation();
            if (animation !== undefined && animation.requestedState === 'ascend') {
              seen.push(animation.frame);
            }
            if (performance.now() - started < 1100) {
              requestAnimationFrame(tick);
            } else {
              resolve(seen);
            }
          };
          requestAnimationFrame(tick);
        }),
    );
    expect(frames.length).toBeGreaterThan(5);
    // Monotonic: never wraps back to an earlier frame.
    for (let index = 1; index < frames.length; index += 1) {
      expect(frames[index] ?? 0).toBeGreaterThanOrEqual(frames[index - 1] ?? 0);
    }
    expect(Math.max(...frames)).toBe(2);
    expect(frames[frames.length - 1]).toBe(2);
    const held = await page.evaluate(() => window.__snakeWay?.animation());
    expect(held?.holdingFinalFrame).toBe(true);
  });

  test('never draws a running pose in mid-air, at speed', async ({ page }) => {
    test.setTimeout(240_000);
    await bootWithArtwork(page);
    await page.evaluate(() => window.__snakeWay?.goToLocation('straightaway'));
    await page.waitForTimeout(700);
    await page.evaluate(() => window.__snakeWay?.setExperienceForSpeed(100));
    await page.keyboard.down('w');
    await page.keyboard.down('Shift');
    await page.waitForFunction(
      () => (window.__snakeWay?.snapshot().speedMetresPerSecond ?? 0) > 80,
      undefined,
      { timeout: 90_000 },
    );
    await page.keyboard.down('Space');
    await page.waitForTimeout(170);
    await page.keyboard.up('Space');
    const drawn = await page.evaluate(
      async () =>
        new Promise<string[]>((resolve) => {
          const seen: string[] = [];
          const started = performance.now();
          const tick = (): void => {
            const animation = window.__snakeWay?.animation();
            const state = window.__snakeWay?.snapshot();
            if (animation !== undefined && state !== undefined && !state.grounded) {
              seen.push(animation.drawnState);
            }
            if (performance.now() - started < 2500) {
              requestAnimationFrame(tick);
            } else {
              resolve(seen);
            }
          };
          requestAnimationFrame(tick);
        }),
    );
    await page.keyboard.up('Shift');
    await page.keyboard.up('w');
    expect(drawn.length).toBeGreaterThan(10);
    // §6, with REAL artwork installed for both halves of the arc now that
    // A05 has been delivered: the drawn pose is an airborne one, and the one
    // case that would be forbidden -- `run` while off the ground -- never
    // appears.
    for (const state of drawn) {
      expect(['ascend', 'descend']).toContain(state);
    }
  });
});

test.describe('M1.4-C3 the developer preview (§9, §14)', () => {
  test('reaches accelerated flight, which gameplay cannot', async ({ page }) => {
    test.setTimeout(180_000);
    await bootWithArtwork(page);
    await page.evaluate(() => window.__snakeWay?.goToLocation('straightaway'));
    await page.waitForTimeout(700);

    // §9: no authoritative accelerated-flight state exists, so this is the
    // only route to A07. Checked for real rather than assumed: flying
    // normally must NOT produce it.
    await page.evaluate(() => window.__snakeWay?.setStamina(Number.MAX_SAFE_INTEGER));
    await page.keyboard.press('f');
    await page.keyboard.down('w');
    await page.waitForFunction(
      () => window.__snakeWay?.animation().requestedState === 'flight',
      undefined,
      { timeout: 20_000 },
    );
    const flying = await page.evaluate(() => window.__snakeWay?.animation());
    expect(flying?.requestedState).toBe('flight');
    expect(flying?.auraVisible).toBe(false);
    await page.keyboard.up('w');
    await page.keyboard.press('f');

    // The independent approach: A06 body, aura drawn behind it.
    await page.evaluate(() => window.__snakeWay?.setAnimation({ state: 'flight-accelerated' }));
    await page.waitForTimeout(400);
    const independent = await page.evaluate(() => window.__snakeWay?.animation());
    expect(independent?.atlasId).toBe('character-flight-rear');
    expect(independent?.auraVisible).toBe(true);
    expect(independent?.drawsDuplicateAura).toBe(false);

    // The composited approach: A07 alone, aura off.
    await page.evaluate(() => window.__snakeWay?.setAnimation({ compositedAura: true }));
    await page.waitForTimeout(400);
    const composited = await page.evaluate(() => window.__snakeWay?.animation());
    expect(composited?.atlasId).toBe('character-flight-accelerated-rear');
    // The ki field exactly once, either way. Both at once is the §11 defect.
    expect(composited?.auraVisible).toBe(false);
    expect(composited?.drawsDuplicateAura).toBe(false);

    await page.evaluate(() =>
      window.__snakeWay?.setAnimation({ state: null, compositedAura: false }),
    );
  });

  test('the dev panel buttons reach every approved animation', async ({ page }) => {
    test.setTimeout(180_000);
    await bootWithArtwork(page);
    await page.keyboard.press('F1');
    await page.waitForTimeout(400);
    const button = page.getByTestId('dev-anim-state');
    await expect(button).toBeVisible();
    // §14 asks for a control that selects any approved animation. A
    // console-only control is a weak answer when the owner has to perform a
    // visual evaluation, and accelerated flight is unreachable otherwise.
    // Reads `forcedState`, which the click sets synchronously, rather than
    // `requestedState`, which is whatever the last RENDERED frame asked for.
    // The first version sampled the rendered state after a fixed 220 ms and
    // read stale values on two of six clicks -- the button was right and the
    // measurement was racing it.
    const expected = ['idle', 'run', 'ascend', 'descend', 'flight', 'flight-accelerated'];
    const reached: (string | null)[] = [];
    for (const wanted of expected) {
      await button.click();
      await page.waitForFunction(
        (state) => window.__snakeWay?.animation().forcedState === state,
        wanted,
        { timeout: 5_000 },
      );
      reached.push(await page.evaluate(() => window.__snakeWay?.animation().forcedState ?? null));
    }
    expect(reached).toEqual(expected);

    // And the forced state really does reach the renderer: the last one is
    // accelerated flight, which §9 makes unreachable in play, so the aura
    // being drawn is proof the preview works end to end.
    await page.waitForFunction(
      () => window.__snakeWay?.animation().auraVisible === true,
      undefined,
      {
        timeout: 5_000,
      },
    );
    // And one more click returns to following actual movement.
    await button.click();
    await page.waitForTimeout(220);
    expect(await page.evaluate(() => window.__snakeWay?.animation().forcedState)).toBeNull();
  });
});

test.describe('M1.4-C3 the animation cannot touch the game (§16, §17)', () => {
  test('changes no authoritative value under any control', async ({ page }) => {
    test.setTimeout(180_000);
    await bootWithArtwork(page);
    await page.evaluate(() => window.__snakeWay?.goToLocation('straightaway'));
    await page.waitForTimeout(700);

    const before = await page.evaluate(() => {
      const full = window.__snakeWay?.getConfig();
      return {
        heightMetres: full?.character.heightMetres,
        radiusMetres: full?.character.radiusMetres,
        roadWidthMetres: full?.route.roadWidthMetres,
        gravity: full?.movement.gravityMetresPerSecondSquared,
        jumpImpulse: full?.movement.jumpImpulseMetresPerSecond,
      };
    });

    // Every M1.4-C3 control, at extremes.
    await page.evaluate(() =>
      window.__snakeWay?.setAnimation({
        state: 'flight-accelerated',
        compositedAura: true,
        auraFramesPerSecond: 60,
        apexToleranceMetresPerSecond: 20,
        contactShadowAltitudeFadeMetres: 0.1,
        framesPerSecond: 60,
        paused: true,
        frame: 3,
      }),
    );
    await page.waitForTimeout(500);

    const after = await page.evaluate(() => {
      const full = window.__snakeWay?.getConfig();
      return {
        heightMetres: full?.character.heightMetres,
        radiusMetres: full?.character.radiusMetres,
        roadWidthMetres: full?.route.roadWidthMetres,
        gravity: full?.movement.gravityMetresPerSecondSquared,
        jumpImpulse: full?.movement.jumpImpulseMetresPerSecond,
      };
    });
    // §17's scope freeze, as an assertion: gravity, jump speed, the
    // character's dimensions and the road's width are all untouched.
    expect(after).toEqual(before);
    expect(after.heightMetres).toBe(1.75);
    expect(after.radiusMetres).toBe(0.35);

    await page.evaluate(() =>
      window.__snakeWay?.setAnimation({
        state: null,
        compositedAura: false,
        auraFramesPerSecond: null,
        framesPerSecond: null,
        paused: false,
        frame: null,
      }),
    );
    const world = await snapshot(page);
    expect(world.worldSeed).toBe('snake-way-0006');
  });

  test('a save written with the airborne atlases reloads with them', async ({ page }) => {
    test.setTimeout(240_000);
    await bootWithArtwork(page);
    await page.keyboard.down('w');
    await page.waitForTimeout(1500);
    await page.keyboard.up('w');
    await page.evaluate(async () => {
      await window.__snakeWay?.drainSaves();
    });
    const saved = await page.evaluate(() => window.__snakeWay?.persistence());
    expect(saved?.developerSuspended).toBe(false);
    expect(saved?.revision ?? 0).toBeGreaterThan(0);
    const before = await snapshot(page);

    await page.reload();
    await waitForBoot(page, { keepMenu: true });
    await page.getByTestId('menu-continue').click();
    await page.waitForFunction(
      () => (window.__snakeWay?.visuals().assetStatus ?? '').indexOf('loading') < 0,
      undefined,
      { timeout: 20_000 },
    );
    const restored = await snapshot(page);
    const animation = await page.evaluate(() => window.__snakeWay?.animation());
    // The journey survived and so did every atlas. The save schema is
    // untouched by this milestone (§17), which is why this passes without a
    // migration.
    expect(restored.stationMetres).toBeGreaterThan(before.stationMetres - 60);
    expect(animation?.atlasCount).toBe(6);
    expect(animation?.auraInstalled).toBe(true);
    // And nothing animation-related is persisted: a restored session is
    // standing, so it comes back at the idle pose rather than mid-stride.
    expect(animation?.drawnState).toBe('idle');
  });
});
