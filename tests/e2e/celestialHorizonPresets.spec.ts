/**
 * M1.4-E05-D review §3 — zenith and nadir equivalence, per graphics preset.
 *
 * The main spec measured these once, at the high preset. The review asks for
 * it across every supported preset, and that is not a formality: each preset
 * builds its own `SkyDome` from its own `SkyRenderConfig`, and `skyDomeEnabled`
 * is itself a per-preset graphics flag that was FALSE at the low preset until
 * M1.4-D2-R — which is precisely how the purple void survived at low after it
 * had been fixed everywhere else.
 *
 * So the claim under test is per-preset: at every preset, switching E05 on
 * must leave the lavender zenith and the golden nadir alone, and must still
 * change the horizon.
 *
 * In its own file rather than appended to `celestialHorizon.spec.ts` because
 * that file was mid-run when this was written, and editing a spec Playwright
 * has already loaded is a good way to produce results that belong to neither
 * version.
 */

import { expect, test, type Page } from '@playwright/test';
import { waitForBoot } from './bridge.js';

const SHOTS = 'docs/evidence/screenshots';
const SETTLE_MS = 1_200;

/** Mean colour of a screen rectangle, read back from the GL buffer. */
async function sampleRegion(
  page: Page,
  rect: { x: number; y: number; w: number; h: number },
): Promise<{ r: number; g: number; b: number; lum: number }> {
  const result = await page.evaluate(async (box) => {
    const canvas = document.querySelector('canvas');
    if (canvas === null) return null;
    const gl =
      canvas.getContext('webgl2', { preserveDrawingBuffer: true }) ??
      canvas.getContext('webgl', { preserveDrawingBuffer: true });
    if (gl === null) return null;
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    const dpr = canvas.width / canvas.clientWidth;
    const x = Math.round(box.x * dpr);
    const w = Math.round(box.w * dpr);
    const h = Math.round(box.h * dpr);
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
    return { r: r / n, g: g / n, b: b / n, nonZero };
  }, rect);
  expect(result, 'canvas sample failed').not.toBeNull();
  // All-black means the buffer was not preserved, not that the sky is black.
  expect(result?.nonZero ?? 0, 'sampled region is entirely black').toBeGreaterThan(0);
  const { r = 0, g = 0, b = 0 } = result ?? {};
  return { r, g, b, lum: r * 0.299 + g * 0.587 + b * 0.114 };
}

const delta = (
  a: { r: number; g: number; b: number },
  b: { r: number; g: number; b: number },
): number => Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b);

test.describe('M1.4-E05-D review §3 per-preset equivalence', () => {
  test('preserves the zenith and nadir at low, medium and high', async ({ page }) => {
    test.setTimeout(1_800_000);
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

    const rows: string[] = [];

    for (const preset of ['low', 'medium', 'high'] as const) {
      await page.evaluate((p) => window.__snakeWay?.setGraphicsPreset(p), preset);
      await page.evaluate(() => window.__snakeWay?.goToLocation('straightaway'));
      await page.waitForTimeout(2_400);

      // The sky dome must be on at every preset. It was not, at low, until
      // M1.4-D2-R, and E05 lives inside its shader -- so if the dome is off
      // the band cannot be drawn at all and every other measurement here
      // would be meaningless.
      const visuals = await page.evaluate(() => window.__snakeWay?.visuals());
      expect(visuals?.skyDomeVisible, `${preset} sky dome`).toBe(true);

      const diag = await page.evaluate(() => window.__snakeWay?.celestialHorizon());
      expect(diag?.textureInstalled, `${preset} texture`).toBe(true);

      // ---- horizon-facing: zenith and horizon in one frame ----------------
      await page.evaluate(() =>
        window.__snakeWay?.inspectCharacter({
          relativeDegrees: 0,
          distanceMetres: 10,
          heightMetres: 2.2,
        }),
      );
      await page.waitForTimeout(SETTLE_MS);
      const zenithRect = { x: 520, y: 8, w: 400, h: 70 };
      const horizonRect = { x: 520, y: 250, w: 400, h: 60 };

      await page.evaluate(() => window.__snakeWay?.setCelestialHorizon({ enabled: false }));
      await page.waitForTimeout(SETTLE_MS);
      const zenithOff = await sampleRegion(page, zenithRect);
      const horizonOff = await sampleRegion(page, horizonRect);
      await page.screenshot({ path: `${SHOTS}/352-e05-preset-${preset}-horizon-off.png` });

      await page.evaluate(() => window.__snakeWay?.setCelestialHorizon({ enabled: true }));
      await page.waitForTimeout(SETTLE_MS);
      const zenithOn = await sampleRegion(page, zenithRect);
      const horizonOn = await sampleRegion(page, horizonRect);
      await page.screenshot({ path: `${SHOTS}/352-e05-preset-${preset}-horizon-on.png` });

      // ---- straight down: the nadir ---------------------------------------
      await page.evaluate(() =>
        window.__snakeWay?.inspectCharacter({
          relativeDegrees: 0,
          distanceMetres: 12,
          heightMetres: 150,
        }),
      );
      await page.waitForTimeout(1_600);
      const nadirRect = { x: 420, y: 560, w: 600, h: 260 };
      await page.evaluate(() => window.__snakeWay?.setCelestialHorizon({ enabled: false }));
      await page.waitForTimeout(SETTLE_MS);
      const nadirOff = await sampleRegion(page, nadirRect);
      await page.screenshot({ path: `${SHOTS}/352-e05-preset-${preset}-nadir-off.png` });
      await page.evaluate(() => window.__snakeWay?.setCelestialHorizon({ enabled: true }));
      await page.waitForTimeout(SETTLE_MS);
      const nadirOn = await sampleRegion(page, nadirRect);
      await page.screenshot({ path: `${SHOTS}/352-e05-preset-${preset}-nadir-on.png` });

      const zenithDelta = delta(zenithOff, zenithOn);
      const horizonDelta = delta(horizonOff, horizonOn);
      const nadirDelta = delta(nadirOff, nadirOn);
      rows.push(
        `  ${preset.padEnd(7)} zenith delta ${zenithDelta.toFixed(2).padStart(7)}` +
          `   nadir delta ${nadirDelta.toFixed(2).padStart(7)}` +
          `   horizon delta ${horizonDelta.toFixed(2).padStart(7)}` +
          `   nadir lum ${nadirOn.lum.toFixed(1)}`,
      );

      // THE EQUIVALENCE CLAIM, per preset. 4 of 255 summed across three
      // channels is below a perceptible step and well above float noise; the
      // measured values at high were exactly 0.00, so this has real headroom
      // rather than being fitted to the result.
      expect(zenithDelta, `${preset} zenith must be untouched`).toBeLessThan(4);
      expect(nadirDelta, `${preset} nadir must be untouched`).toBeLessThan(4);
      // And the band must still be doing its job at this preset, or the two
      // assertions above would pass trivially.
      expect(horizonDelta, `${preset} horizon must change`).toBeGreaterThan(6);
      // No purple void beneath the clouds, at any preset, either way.
      for (const [label, sample] of [
        ['off', nadirOff],
        ['on', nadirOn],
      ] as const) {
        const purple = sample.b > sample.g && sample.r > sample.g && sample.g < 120;
        expect(purple, `${preset} ${label}: nadir must not be the purple void`).toBe(false);
      }

      await page.evaluate(() => window.__snakeWay?.inspectCharacter(null));
    }

    await page.evaluate(() => window.__snakeWay?.setGraphicsPreset('high'));
    console.log('\nreview §3 PER-PRESET ZENITH / NADIR EQUIVALENCE\n' + rows.join('\n') + '\n');
  });
});
