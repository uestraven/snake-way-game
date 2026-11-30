/**
 * M1.4-D1 §5 — repeated configuration changes must not uninstall artwork.
 *
 * This file exists because the same defect has now happened twice, in two
 * different subsystems, and neither time did anything fail:
 *
 *  - M1.4-C3: `CharacterSprite.setConfig` rebuilt from `entries`, which
 *    deliberately excludes the A07 aura, so the first config change dropped
 *    the ki field permanently. Every developer control goes through
 *    `setConfig`, so in practice it vanished the moment anything was touched.
 *  - M1.4-D1: `Renderer.setConfig` rebuilds the road materials from the
 *    PROCEDURAL technical textures whenever any road value changes, so
 *    changing a texture repeat distance silently replaced E01 and E02 with
 *    the placeholder. The owner would have been comparing brick sizes on a
 *    generated texture.
 *
 * The shared shape: a rebuild that starts from defaults and forgets what was
 * installed on top. A load-time assertion cannot catch it, because loading
 * succeeded both times. So this asserts INSTALLED state, after the kind of
 * config churn a real inspection session produces.
 *
 * Tolerances: none on identity. Counts are compared exactly; a leak of one
 * texture per change is the signature being hunted, and a tolerance would
 * hide exactly that.
 */

import { expect, test, type Page } from '@playwright/test';
import { collectConsoleErrors, visuals, waitForBoot } from './bridge.js';

/** Everything that should be installed once the manifest has loaded. */
interface Installed {
  readonly characterAtlases: number;
  readonly auraInstalled: boolean;
  readonly haloBaked: boolean;
  readonly drawsDuplicateHalo: boolean;
  readonly drawsDuplicateAura: boolean;
  readonly surfaceSource: string;
  readonly sideSource: string;
  readonly undersideSource: string;
  readonly hasCharacterArtwork: boolean;
  readonly assetFailures: number;
}

async function readInstalled(page: Page): Promise<Installed> {
  const view = await visuals(page);
  const animation = await page.evaluate(() => window.__snakeWay?.animation());
  const road = await page.evaluate(() => window.__snakeWay?.roadMaterials());
  const inspection = await page.evaluate(() => window.__snakeWay?.characterInspection());
  return {
    characterAtlases: view.characterAtlasCount,
    auraInstalled: animation?.auraInstalled ?? false,
    haloBaked: inspection?.haloBaked ?? false,
    drawsDuplicateHalo: inspection?.drawsDuplicateHalo ?? true,
    drawsDuplicateAura: animation?.drawsDuplicateAura ?? true,
    surfaceSource: road?.surfaceSource ?? 'unknown',
    sideSource: road?.sideSource ?? 'unknown',
    undersideSource: road?.undersideSource ?? 'unknown',
    hasCharacterArtwork: view.hasCharacterArtwork,
    assetFailures: view.assetFailures,
  };
}

async function bootWithEverything(page: Page): Promise<void> {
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

test.describe('M1.4-D1 §5 installed artwork survives configuration churn', () => {
  test('every delivered asset is installed to begin with', async ({ page }) => {
    const errors = collectConsoleErrors(page);
    await bootWithEverything(page);
    const installed = await readInstalled(page);

    // SIX character atlases -- A02 idle, A03 run, A04 ascent, A05 descent,
    // A06 flight, composited A07 -- plus the aura held separately, plus E01
    // and E02 on the road. This is the baseline the churn test compares
    // against, so it is spelled out rather than captured.
    expect(installed.characterAtlases).toBe(6);
    expect(installed.auraInstalled).toBe(true);
    expect(installed.hasCharacterArtwork).toBe(true);
    expect(installed.surfaceSource).toBe('production');
    expect(installed.sideSource).toBe('production');
    // E03 has not been produced, so the underside must still be the
    // placeholder. §14 of the original brief, and §5's "preserve
    // missing-asset status where an asset has not yet been supplied".
    expect(installed.undersideSource).toBe('placeholder');
    expect(installed.assetFailures).toBe(0);
    expect(errors).toEqual([]);
  });

  test('survives graphics preset changes, including a round trip', async ({ page }) => {
    test.setTimeout(180_000);
    await bootWithEverything(page);
    const before = await readInstalled(page);

    for (const preset of ['low', 'high', 'medium', 'low', 'medium'] as const) {
      await page.evaluate((name) => window.__snakeWay?.setGraphicsPreset(name), preset);
      await page.waitForTimeout(350);
      const after = await readInstalled(page);
      expect(after, `after preset ${preset}`).toEqual(before);
    }
  });

  test('survives texture repeat changes, including the §4 comparison set', async ({ page }) => {
    test.setTimeout(180_000);
    await bootWithEverything(page);
    const before = await readInstalled(page);

    // The approved §4 comparison values, applied in sequence and then
    // restored. Each one rebuilds the road materials.
    for (const surface of [4, 5, 8, 10, 8] as const) {
      await page.evaluate(
        (metres) => window.__snakeWay?.setRoadMaterials({ surfaceTileLengthMetres: metres }),
        surface,
      );
      await page.waitForTimeout(300);
      const after = await readInstalled(page);
      expect(after, `after surface repeat ${surface} m`).toEqual(before);
    }
    for (const side of [2, 2.5, 4, 5, 4] as const) {
      await page.evaluate(
        (metres) => window.__snakeWay?.setRoadMaterials({ sideTileLengthMetres: metres }),
        side,
      );
      await page.waitForTimeout(300);
      const after = await readInstalled(page);
      expect(after, `after side repeat ${side} m`).toEqual(before);
    }
  });

  test('survives lighting changes and the restoration of production', async ({ page }) => {
    test.setTimeout(180_000);
    await bootWithEverything(page);
    const before = await readInstalled(page);
    for (const lighting of [
      'neutral',
      'balanced',
      'production',
      'balanced',
      'production',
    ] as const) {
      await page.evaluate((name) => window.__snakeWay?.setLighting(name), lighting);
      await page.waitForTimeout(300);
      const after = await readInstalled(page);
      expect(after, `after lighting ${lighting}`).toEqual(before);
      expect(await page.evaluate(() => window.__snakeWay?.roadMaterials().lighting)).toBe(lighting);
    }
  });

  test('accumulates no textures, geometries or programs across heavy churn', async ({ page }) => {
    test.setTimeout(240_000);
    await bootWithEverything(page);
    // One full cycle first, so anything allocated lazily on the first use of
    // each path is already allocated and does not look like a leak.
    const cycle = async (): Promise<void> => {
      await page.evaluate(() => window.__snakeWay?.setGraphicsPreset('high'));
      await page.evaluate(() =>
        window.__snakeWay?.setRoadMaterials({ surfaceTileLengthMetres: 4 }),
      );
      await page.evaluate(() => window.__snakeWay?.setLighting('balanced'));
      await page.evaluate(() => window.__snakeWay?.setAnimation({ state: 'flight-accelerated' }));
      await page.evaluate(() => window.__snakeWay?.setRoadMaterials({ sideTileLengthMetres: 2 }));
      await page.evaluate(() => window.__snakeWay?.setGraphicsPreset('medium'));
      await page.evaluate(() =>
        window.__snakeWay?.setRoadMaterials({ surfaceTileLengthMetres: 8 }),
      );
      await page.evaluate(() => window.__snakeWay?.setLighting('production'));
      await page.evaluate(() => window.__snakeWay?.setAnimation({ state: null }));
      await page.evaluate(() => window.__snakeWay?.setRoadMaterials({ sideTileLengthMetres: 4 }));
      await page.waitForTimeout(500);
    };
    await cycle();
    const baseline = await page.evaluate(() => window.__snakeWay?.visuals());

    // Four more identical cycles. A per-rebuild leak of even one texture
    // would show as a monotonic rise; the counts come from the WebGL
    // renderer's own bookkeeping, not from our own.
    for (let round = 0; round < 4; round += 1) {
      await cycle();
    }
    const after = await page.evaluate(() => window.__snakeWay?.visuals());
    expect(after?.textures).toBe(baseline?.textures);
    expect(after?.geometries).toBe(baseline?.geometries);
    expect(after?.programs).toBe(baseline?.programs);

    // And nothing is drawn twice.
    const installed = await readInstalled(page);
    expect(installed.drawsDuplicateHalo).toBe(false);
    expect(installed.drawsDuplicateAura).toBe(false);
    expect(installed.surfaceSource).toBe('production');
    expect(installed.sideSource).toBe('production');
    expect(installed.undersideSource).toBe('placeholder');
    expect(installed.characterAtlases).toBe(6);
    expect(installed.auraInstalled).toBe(true);
  });

  test('restores the shipping defaults exactly', async ({ page }) => {
    test.setTimeout(180_000);
    await bootWithEverything(page);
    const defaults = await page.evaluate(() => window.__snakeWay?.roadMaterials());
    await page.evaluate(() =>
      window.__snakeWay?.setRoadMaterials({
        surfaceTileLengthMetres: 5,
        sideTileLengthMetres: 2,
        sideHeightRepeats: 1,
        sideTextureFlipped: true,
        anisotropy: 1,
      }),
    );
    await page.evaluate(() => window.__snakeWay?.setLighting('neutral'));
    await page.waitForTimeout(400);
    await page.evaluate(() =>
      window.__snakeWay?.setRoadMaterials({
        surfaceTileLengthMetres: 8,
        sideTileLengthMetres: 4,
        sideHeightRepeats: null,
        sideTextureFlipped: false,
        anisotropy: 4,
      }),
    );
    await page.evaluate(() => window.__snakeWay?.setLighting('production'));
    await page.waitForTimeout(400);
    const restored = await page.evaluate(() => window.__snakeWay?.roadMaterials());
    // The provisional production defaults, back exactly: 8 m surface, 4 m
    // side, derived square texels, unflipped, and the medium preset's
    // anisotropy.
    expect(restored).toEqual(defaults);
    expect(restored?.sideTextureFlipped).toBe(false);
    expect(restored?.surfaceTileLengthMetres).toBe(8);
    expect(restored?.sideTileLengthMetres).toBe(4);
    expect(restored?.lighting).toBe('production');
  });
});
