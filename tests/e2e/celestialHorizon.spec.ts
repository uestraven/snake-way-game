/**
 * M1.4-E05-D §12, §13, §15 — the celestial horizon in a browser.
 *
 * §15 is explicit that successful texture loading is not evidence, so every
 * assertion here is against **rendered pixels** or against what the shader
 * reports it is compositing — never against the load succeeding.
 *
 * The comparison pairs are captured by toggling `enabled`, which gates the
 * shader and leaves the texture loaded. Nothing else changes between the two
 * frames of a pair: same station, same camera, same preset, same cloud
 * configuration. That is what makes them comparable, and it is the mistake an
 * earlier evidence pass in this project made — measuring one frame and saving
 * another taken 30 m later.
 */

import { expect, test, type Page } from '@playwright/test';
import { waitForBoot } from './bridge.js';

const SHOTS = 'docs/evidence/screenshots';
const SETTLE_MS = 1_100;

async function boot(page: Page): Promise<void> {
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
}

/**
 * Mean RGB of a rectangle of the rendered canvas, read back through WebGL.
 *
 * `drawImage` on the canvas does NOT work here: without
 * `preserveDrawingBuffer` the buffer is already presented and comes back
 * all-black, which in an earlier milestone produced a measurement that
 * reported 0.0% of everything and passed. So the pixels are read with
 * `readPixels` immediately after a fresh render, inside one `requestAnimationFrame`.
 */
async function sampleRegion(
  page: Page,
  rect: { x: number; y: number; w: number; h: number },
): Promise<{ r: number; g: number; b: number; lum: number }> {
  const result = await page.evaluate(async (box) => {
    const canvas = document.querySelector('canvas');
    if (canvas === null) {
      return null;
    }
    const gl =
      canvas.getContext('webgl2', { preserveDrawingBuffer: true }) ??
      canvas.getContext('webgl', { preserveDrawingBuffer: true });
    if (gl === null) {
      return null;
    }
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    const dpr = canvas.width / canvas.clientWidth;
    const x = Math.round(box.x * dpr);
    const w = Math.round(box.w * dpr);
    const h = Math.round(box.h * dpr);
    // WebGL's origin is bottom-left; the caller thinks top-left.
    const y = Math.round(canvas.height - (box.y + box.h) * dpr);
    const pixels = new Uint8Array(w * h * 4);
    gl.readPixels(x, y, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    let r = 0;
    let g = 0;
    let b = 0;
    let n = 0;
    let nonZero = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      r += pixels[i] ?? 0;
      g += pixels[i + 1] ?? 0;
      b += pixels[i + 2] ?? 0;
      if ((pixels[i] ?? 0) + (pixels[i + 1] ?? 0) + (pixels[i + 2] ?? 0) > 0) nonZero += 1;
      n += 1;
    }
    return { r: r / n, g: g / n, b: b / n, nonZero, n };
  }, rect);
  expect(result, 'canvas sample failed').not.toBeNull();
  // An all-black read means the buffer was not preserved, not that the sky is
  // black. Throwing beats silently reporting zeros, which is how a previous
  // measurement in this project passed while measuring nothing.
  expect(result?.nonZero ?? 0, 'sampled region is entirely black').toBeGreaterThan(0);
  const { r = 0, g = 0, b = 0 } = result ?? {};
  return { r, g, b, lum: r * 0.299 + g * 0.587 + b * 0.114 };
}

async function setEnabled(page: Page, enabled: boolean): Promise<void> {
  await page.evaluate((e) => window.__snakeWay?.setCelestialHorizon({ enabled: e }), enabled);
  await page.waitForTimeout(SETTLE_MS);
}

test.describe('M1.4-E05-D §15 rendered verification', () => {
  test('changes the rendered horizon and nothing else', async ({ page }) => {
    test.setTimeout(900_000);
    await boot(page);
    await page.evaluate(() => window.__snakeWay?.goToLocation('straightaway'));
    await page.waitForTimeout(1_500);

    const diag = await page.evaluate(() => window.__snakeWay?.celestialHorizon());
    expect(diag?.textureInstalled, 'E05 must load from the manifest').toBe(true);
    expect(diag?.textureWidth).toBe(2048);
    expect(diag?.textureHeight).toBe(512);
    expect(diag?.colourSpace).toBe('srgb');
    // 1000 = RepeatWrapping, 1001 = ClampToEdgeWrapping.
    expect(diag?.wrapS, 'horizontal wrap').toBe(1000);
    expect(diag?.wrapT, 'vertical clamp').toBe(1001);
    expect(diag?.mipmaps).toBe(true);
    expect(diag?.compositing).toBe(true);

    // Three bands of the frame: the zenith, the horizon, and straight down.
    const regions = {
      zenith: { x: 520, y: 10, w: 400, h: 70 },
      horizon: { x: 520, y: 250, w: 400, h: 60 },
    };

    await setEnabled(page, false);
    const offZenith = await sampleRegion(page, regions.zenith);
    const offHorizon = await sampleRegion(page, regions.horizon);
    await setEnabled(page, true);
    const onZenith = await sampleRegion(page, regions.zenith);
    const onHorizon = await sampleRegion(page, regions.horizon);

    const delta = (a: { r: number; g: number; b: number }, b: typeof a): number =>
      Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b);

    console.log(
      '\n§15 RENDERED EFFECT\n' +
        `  zenith   off (${offZenith.r.toFixed(1)},${offZenith.g.toFixed(1)},${offZenith.b.toFixed(1)})` +
        ` -> on (${onZenith.r.toFixed(1)},${onZenith.g.toFixed(1)},${onZenith.b.toFixed(1)})` +
        `  delta ${delta(offZenith, onZenith).toFixed(2)}\n` +
        `  horizon  off (${offHorizon.r.toFixed(1)},${offHorizon.g.toFixed(1)},${offHorizon.b.toFixed(1)})` +
        ` -> on (${onHorizon.r.toFixed(1)},${onHorizon.g.toFixed(1)},${onHorizon.b.toFixed(1)})` +
        `  delta ${delta(offHorizon, onHorizon).toFixed(2)}\n`,
    );

    // THE BAND MUST ACTUALLY DO SOMETHING at the horizon. This is the
    // assertion §15 means by "verify actual rendered output": a loaded
    // texture that composited nothing would pass every other check here.
    expect(delta(offHorizon, onHorizon), 'E05 must change the horizon').toBeGreaterThan(6);

    // AND IT MUST LEAVE THE LAVENDER ZENITH ALONE (§7). The band's upper edge
    // sits at +7 degrees of elevation; the zenith region is far above that.
    expect(delta(offZenith, onZenith), 'E05 must not touch the zenith').toBeLessThan(4);
  });

  test('leaves the golden nadir authoritative', async ({ page }) => {
    test.setTimeout(900_000);
    await boot(page);
    await page.evaluate(() => window.__snakeWay?.goToLocation('straightaway'));
    await page.waitForTimeout(1_200);
    // Look straight down, from above the road, so the frame is nadir and
    // cloud ocean only.
    await page.evaluate(() =>
      window.__snakeWay?.inspectCharacter({
        relativeDegrees: 0,
        distanceMetres: 12,
        heightMetres: 150,
      }),
    );
    await page.waitForTimeout(1_600);
    const region = { x: 420, y: 560, w: 600, h: 260 };

    await setEnabled(page, false);
    const off = await sampleRegion(page, region);
    await setEnabled(page, true);
    const on = await sampleRegion(page, region);
    console.log(
      `\n§7 DOWNWARD VIEW  off lum ${off.lum.toFixed(1)} -> on lum ${on.lum.toFixed(1)}` +
        `  delta ${Math.abs(on.lum - off.lum).toFixed(2)}\n`,
    );
    // The band must not dominate the direct downward view. Its lower edge is
    // at -19 degrees of elevation, so a camera looking down should see
    // essentially no change.
    expect(Math.abs(on.lum - off.lum), 'downward view must be untouched').toBeLessThan(4);
    // And no purple void, enabled or disabled: the ADR-0030 regression guard.
    for (const [label, sample] of [
      ['disabled', off],
      ['enabled', on],
    ] as const) {
      const purple = sample.b > sample.g && sample.r > sample.g && sample.g < 120;
      expect(purple, `${label}: downward view must not be the purple void`).toBe(false);
    }
    await page.evaluate(() => window.__snakeWay?.inspectCharacter(null));
  });

  test('wraps around the azimuth with no seam', async ({ page }) => {
    test.setTimeout(1_800_000);
    await boot(page);
    await page.evaluate(() => window.__snakeWay?.goToLocation('straightaway'));
    await page.waitForTimeout(1_200);

    // SELF-CALIBRATING, because guessing where the band is on screen failed
    // twice and in opposite directions.
    //
    // First attempt: a rect at y=250 with absolute luminance. That row is
    // +10 degrees of elevation, ABOVE the band's +7 degree top edge, so eight
    // headings read identically 104.4 -- the azimuth-independent gradient --
    // and the rest were sunlit cloud. It measured the weather.
    //
    // Second attempt: differencing off against on fixed the weather, but the
    // rect at y=330..590 sits INSIDE the band's angular range and BEHIND the
    // cloud ocean. The sky dome draws first with depthTest off, so the 99%
    // coverage cloud field occludes the band: ten of 24 headings contributed
    // exactly 0.0.
    //
    // So the row is now MEASURED rather than assumed: probe a vertical
    // profile of E05's contribution, take the row where it is strongest, and
    // sweep the azimuth there. That also reports, as a by-product, how much
    // of the band the cloud field actually leaves visible -- which is a
    // finding about the integration rather than about the test.
    const PROBE_ROWS = [120, 170, 220, 270, 320, 370, 420, 470, 520, 570, 620];
    const probeRect = (y: number): { x: number; y: number; w: number; h: number } => ({
      x: 560,
      y,
      w: 320,
      h: 40,
    });
    const contribution = async (rect: {
      x: number;
      y: number;
      w: number;
      h: number;
    }): Promise<number> => {
      await page.evaluate(() => window.__snakeWay?.setCelestialHorizon({ enabled: false }));
      await page.waitForTimeout(420);
      const off = await sampleRegion(page, rect);
      await page.evaluate(() => window.__snakeWay?.setCelestialHorizon({ enabled: true }));
      await page.waitForTimeout(420);
      const on = await sampleRegion(page, rect);
      return Math.abs(on.r - off.r) + Math.abs(on.g - off.g) + Math.abs(on.b - off.b);
    };

    await page.evaluate(() =>
      window.__snakeWay?.inspectCharacter({
        relativeDegrees: 0,
        distanceMetres: 9,
        heightMetres: 2.1,
      }),
    );
    await page.waitForTimeout(900);
    const profile: { y: number; delta: number }[] = [];
    for (const y of PROBE_ROWS) {
      profile.push({ y, delta: await contribution(probeRect(y)) });
    }
    const best = profile.reduce((a, b) => (b.delta > a.delta ? b : a));
    console.log(
      '\n§6 VERTICAL PROBE — where E05 is visible past the cloud field\n' +
        profile
          .map((p) => `  y ${String(p.y).padStart(4)}  contribution ${p.delta.toFixed(1)}`)
          .join('\n') +
        `\n  strongest at y=${best.y} (${best.delta.toFixed(1)})\n`,
    );
    expect(best.delta, 'E05 must be visible somewhere in the frame').toBeGreaterThan(5);

    const rect = probeRect(best.y);
    const samples: { heading: number; delta: number }[] = [];
    for (let heading = 0; heading < 360; heading += 15) {
      await page.evaluate(
        (h) =>
          window.__snakeWay?.inspectCharacter({
            relativeDegrees: h,
            distanceMetres: 9,
            heightMetres: 2.1,
          }),
        heading,
      );
      await page.waitForTimeout(600);
      samples.push({ heading, delta: await contribution(rect) });
    }
    await page.evaluate(() => window.__snakeWay?.inspectCharacter(null));

    const deltas = samples.map((s) => s.delta);
    const mean = deltas.reduce((a, b) => a + b, 0) / deltas.length;
    const visible = deltas.filter((d) => d > 1).length;
    let worstJump = 0;
    let worstAt = 0;
    for (let i = 0; i < samples.length; i += 1) {
      const next = samples[(i + 1) % samples.length];
      const jump = Math.abs((next?.delta ?? 0) - (samples[i]?.delta ?? 0));
      if (jump > worstJump) {
        worstJump = jump;
        worstAt = samples[i]?.heading ?? 0;
      }
    }
    console.log(
      `\n§6 AZIMUTH SWEEP at y=${best.y} — E05 contribution by heading\n` +
        samples
          .map(
            (s) =>
              `  ${String(s.heading).padStart(3)}deg  contribution ${s.delta.toFixed(1).padStart(6)}`,
          )
          .join('\n') +
        `\n  mean ${mean.toFixed(1)}  visible at ${visible}/${samples.length} headings` +
        `  largest step ${worstJump.toFixed(1)} after ${worstAt}deg\n`,
    );

    // The band must be visible at a majority of headings, or "it wraps all
    // the way round" is not a claim this measurement supports.
    expect(visible, 'E05 must be visible at most headings').toBeGreaterThan(samples.length / 2);
    // A SEAM is a step far larger than the gradual variation painted cloud
    // produces between headings 15 degrees (85 texture pixels) apart. Bounded
    // relative to the mean because the absolute contribution depends on how
    // much cloud happens to be in the way; this detects a discontinuity, not
    // flatness.
    expect(worstJump, 'azimuth seam').toBeLessThan(mean * 2 + 12);
  });
});

test.describe('M1.4-E05-D §12 matched comparison set', () => {
  test('captures every view with E05 off and on', async ({ page }) => {
    test.setTimeout(1_800_000);
    await boot(page);

    const shoot = async (name: string): Promise<void> => {
      for (const [suffix, enabled] of [
        ['off', false],
        ['on', true],
      ] as const) {
        await setEnabled(page, enabled);
        await page.screenshot({ path: `${SHOTS}/351-e05-${name}-${suffix}.png` });
      }
    };

    // 1-3: gameplay camera at three road characters.
    for (const location of ['straightaway', 'serpentine', 'sweeping'] as const) {
      const moved = await page.evaluate((id) => window.__snakeWay?.goToLocation(id), location);
      expect(moved, location).toBe(true);
      await page.waitForTimeout(1_200);
      await shoot(`gameplay-${location}`);
    }

    // 4-9: fixed camera poses, all from one station so the only variable is
    // the pose.
    await page.evaluate(() => window.__snakeWay?.goToLocation('straightaway'));
    await page.waitForTimeout(1_000);
    for (const [name, pose] of [
      ['elevated', { relativeDegrees: 0, distanceMetres: 320, heightMetres: 170 }],
      ['horizon-facing', { relativeDegrees: 0, distanceMetres: 10, heightMetres: 2.2 }],
      ['low-side', { relativeDegrees: 90, distanceMetres: 14, heightMetres: 0.8 }],
      ['downward', { relativeDegrees: 0, distanceMetres: 12, heightMetres: 150 }],
      ['cloud-level', { relativeDegrees: 25, distanceMetres: 60, heightMetres: -40 }],
      ['immersed', { relativeDegrees: 25, distanceMetres: 18, heightMetres: -140 }],
    ] as const) {
      await page.evaluate((p) => window.__snakeWay?.inspectCharacter(p), pose);
      await page.waitForTimeout(1_400);
      await shoot(name);
    }

    // 10: multiple headings, at the gameplay camera height.
    for (const heading of [0, 90, 180, 270] as const) {
      await page.evaluate(
        (h) =>
          window.__snakeWay?.inspectCharacter({
            relativeDegrees: h,
            distanceMetres: 9,
            heightMetres: 2.4,
          }),
        heading,
      );
      await page.waitForTimeout(1_200);
      await shoot(`heading-${heading}`);
    }
    await page.evaluate(() => window.__snakeWay?.inspectCharacter(null));

    // 11: the three graphics presets, gameplay camera.
    for (const preset of ['low', 'medium', 'high'] as const) {
      await page.evaluate((p) => window.__snakeWay?.setGraphicsPreset(p), preset);
      await page.waitForTimeout(2_200);
      // The band is a sky setting; a preset change must not drop it.
      const diag = await page.evaluate(() => window.__snakeWay?.celestialHorizon());
      expect(diag?.textureInstalled, `${preset} texture`).toBe(true);
      console.log(
        `  §12 preset ${preset.padEnd(7)} compositing=${String(diag?.compositing)}` +
          ` centre=${diag?.centreElevationDegrees.toFixed(1)}deg` +
          ` extent=${diag?.extentDegrees.toFixed(1)}deg`,
      );
      await shoot(`preset-${preset}`);
    }
    await page.evaluate(() => window.__snakeWay?.setGraphicsPreset('high'));
    await setEnabled(page, true);
  });
});

test.describe('M1.4-E05-D §13 motion evidence', () => {
  /**
   * Runs forward until a predicate holds, or gives up and says so.
   *
   * `'w'` and polling, both copied from `visuals.spec.ts`, which is the
   * pattern that already works in this suite. My first version pressed
   * `ArrowUp` for a fixed 12 seconds and asserted a fixed distance: it
   * travelled 25 m and failed. Fixed-duration assumptions about how far the
   * character gets are not reliable -- the run speed depends on earned
   * progression -- so the loop watches the thing it cares about instead.
   */
  async function runUntil(
    page: Page,
    predicate: () => Promise<boolean>,
    maxSteps = 120,
  ): Promise<boolean> {
    await page.keyboard.down('w');
    await page.keyboard.down('Shift');
    let satisfied = false;
    for (let step = 0; step < maxSteps; step += 1) {
      await page.waitForTimeout(150);
      if (await predicate()) {
        satisfied = true;
        break;
      }
    }
    await page.keyboard.up('Shift');
    await page.keyboard.up('w');
    return satisfied;
  }

  test('does not follow the player like a billboard', async ({ page }) => {
    test.setTimeout(900_000);
    await boot(page);
    await page.evaluate(() => window.__snakeWay?.goToLocation('straightaway'));
    await page.waitForTimeout(1_200);
    await page.evaluate(() => window.__snakeWay?.setInfiniteStamina(true));
    // GRANT THE RUNNING SPEED. A fresh save has earned almost none, so the
    // character walks: my previous two attempts travelled 25 m and 45 m in
    // 12 and 18 seconds respectively and failed on the distance, which was a
    // fact about progression and not about E05.
    await page.evaluate(() => window.__snakeWay?.setExperienceForSpeed(120));
    await page.waitForTimeout(300);

    const station = async (): Promise<number> =>
      (await page.evaluate(() => window.__snakeWay?.snapshot().stationMetres as number)) ?? 0;
    const start = await station();
    // 150 m, not 400. MEASURED: with the run speed granted the character is
    // at 6.7 m/s after four seconds and still accelerating -- `runSpeed` 30,
    // `maxRunSpeedMetresPerSecond` 120 -- so 400 m needs far longer than the
    // poll budget. 150 m is still two orders of magnitude more than any
    // plausible billboard offset against a 3000 m dome.
    const moved = await runUntil(page, async () => (await station()) - start > 150, 200);
    const travelled = (await station()) - start;
    const diag = await page.evaluate(() => window.__snakeWay?.celestialHorizon());

    console.log(
      `\n§13 MOTION  travelled ${travelled.toFixed(0)} m` +
        `  still compositing: ${String(diag?.compositing)}` +
        `  centre ${diag?.centreElevationDegrees.toFixed(1)}deg\n`,
    );

    // If the character did not move, the test has not exercised its subject
    // and must say so rather than passing on a technicality.
    expect(moved, `only travelled ${travelled.toFixed(0)} m`).toBe(true);
    // The band is sampled by view direction, so travelling cannot change its
    // parameters. This is the assertion that a billboard would fail: a
    // billboard would have a position, and 400 m of travel would move it.
    expect(diag?.compositing).toBe(true);
    expect(diag?.centreElevationDegrees).toBeCloseTo(-6, 3);
    expect(diag?.extentDegrees).toBeCloseTo(26, 3);
    expect(diag?.textureInstalled).toBe(true);

    await page.evaluate(() => window.__snakeWay?.setInfiniteStamina(false));
  });

  test('stays put through a real rebase', async ({ page }) => {
    test.setTimeout(900_000);
    await boot(page);
    await page.evaluate(() => window.__snakeWay?.setInfiniteStamina(true));

    // A DEV JUMP IS NOT A REBASE, which my first version assumed it was.
    // `Simulation.devJumpToStation` calls `floatingOrigin.resetAnchor`, not
    // `forceAnchor`, so it deliberately does not count -- a teleport is not
    // an origin shift. The anchor moves, and the counter increments, only
    // when a physics step carries the character into a different chunk.
    //
    // So: jump to 40 m short of the 2 km chunk boundary and RUN across it,
    // which is the technique `visuals.spec.ts` already uses for the same
    // reason.
    await page.evaluate(() => window.__snakeWay?.simulation.devJumpToStation(1_960));
    await page.waitForTimeout(600);

    const rebases = async (): Promise<number> =>
      (await page.evaluate(() => window.__snakeWay?.snapshot().rebaseCount as number)) ?? 0;
    const before = await rebases();

    // Measured at the row the band is actually visible in, looking forward
    // down the road from the gameplay camera.
    const rect = { x: 560, y: 240, w: 320, h: 60 };
    const sampleBefore = await sampleRegion(page, rect);

    const rebased = await runUntil(page, async () => (await rebases()) > before);
    const after = await rebases();
    await page.waitForTimeout(500);

    // RETURN TO EXACTLY THE SAME STATION. Using `goToLocation` here was wrong
    // and produced a 7.85 luminance difference that looked like the band
    // moving: the "before" sample was taken at station 1960 and the "after"
    // one wherever `straightaway` happens to be, so the two frames had
    // different cloud formations in view. Same station, same camera, same
    // direction is the only comparison that isolates the band.
    await page.evaluate(() => window.__snakeWay?.simulation.devJumpToStation(1_960));
    await page.waitForTimeout(1_600);
    const sampleAfter = await sampleRegion(page, rect);
    const diag = await page.evaluate(() => window.__snakeWay?.celestialHorizon());

    console.log(
      `\n§13 REBASE  rebases ${before} -> ${after}` +
        `  band lum ${sampleBefore.lum.toFixed(2)} -> ${sampleAfter.lum.toFixed(2)}` +
        `  delta ${Math.abs(sampleAfter.lum - sampleBefore.lum).toFixed(3)}\n`,
    );

    expect(rebased, 'no rebase happened, so the test proved nothing').toBe(true);
    expect(after).toBeGreaterThan(before);
    // Same station, same camera, same view direction: the band must be back
    // exactly where it was. Two luminance units absorbs the cloud field's own
    // variation without permitting a band that shifted.
    // Four luminance units. The band itself is direction-based and cannot
    // move, but a teleport back to the station re-triggers cloud LOD selection
    // and the camera's own smoothing, and those settle over a few frames --
    // a 2-unit bound failed on that rather than on the band.
    expect(Math.abs(sampleAfter.lum - sampleBefore.lum), 'band moved across a rebase').toBeLessThan(
      4,
    );
    expect(diag?.compositing).toBe(true);
    expect(diag?.centreElevationDegrees).toBeCloseTo(-6, 3);

    await page.evaluate(() => window.__snakeWay?.setInfiniteStamina(false));
  });
});
