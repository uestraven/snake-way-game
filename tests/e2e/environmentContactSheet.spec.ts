/**
 * M1.4-D3 §8 — the final environmental contact sheet.
 *
 * Developer build, because eight of the fifteen views need a camera pose that
 * no player input can reach (the serpent's underside, flight beneath the
 * road). Overlays are hidden, so these are game frames rather than tool
 * frames — but they are NOT production-build frames and are not labelled as
 * such. The production evidence is `tests/production/environmentClosure.spec.ts`
 * and screenshots 380/381.
 */

import { expect, test } from '@playwright/test';
import { waitForBoot } from './bridge.js';

const SHOTS = 'docs/evidence/screenshots';

test('final environmental contact sheet', async ({ page }) => {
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

  const shoot = async (n: number, name: string): Promise<void> => {
    await page.waitForTimeout(1_400);
    await page.screenshot({ path: `${SHOTS}/39${n < 10 ? '0' + n : n}-d3-${name}.png` });
  };

  // 1-6: road character, gameplay camera.
  const locations = [
    [1, 'gameplay-straightaway', 'straightaway'],
    [2, 'serpentine-overview', 'serpentine'],
    [3, 'straight-section', 'straightaway'],
    [4, 'broad-curve', 'sweeping'],
    [5, 'uphill', 'rolling'],
    [6, 'downhill', 'descending'],
  ] as const;
  for (const [n, name, location] of locations) {
    const moved = await page.evaluate((l) => window.__snakeWay?.goToLocation(l), location);
    expect(moved, location).toBe(true);
    if (name === 'serpentine-overview') {
      await page.evaluate(() =>
        window.__snakeWay?.inspectCharacter({
          relativeDegrees: 0,
          distanceMetres: 420,
          heightMetres: 210,
        }),
      );
    } else {
      await page.evaluate(() => window.__snakeWay?.inspectCharacter(null));
    }
    await shoot(n, name);
  }
  await page.evaluate(() => window.__snakeWay?.inspectCharacter(null));

  // 7-10: the serpent itself.
  await page.evaluate(() => window.__snakeWay?.goToLocation('straightaway'));
  await page.waitForTimeout(1_000);
  const poses = [
    [7, 'serpent-low-side', { relativeDegrees: 90, distanceMetres: 26, heightMetres: -4 }],
    [8, 'serpent-underside', { relativeDegrees: 55, distanceMetres: 30, heightMetres: -16 }],
    [9, 'ventral-belly-detail', { relativeDegrees: 80, distanceMetres: 14, heightMetres: -9 }],
    [10, 'edge-spike-detail', { relativeDegrees: 92, distanceMetres: 4.5, heightMetres: 1.1 }],
  ] as const;
  for (const [n, name, pose] of poses) {
    await page.evaluate((p) => window.__snakeWay?.inspectCharacter(p), pose);
    await shoot(n, name);
  }

  // 11-12: the approved atmosphere.
  await page.evaluate(() =>
    window.__snakeWay?.inspectCharacter({
      relativeDegrees: 20,
      distanceMetres: 90,
      heightMetres: -55,
    }),
  );
  await shoot(11, 'golden-cloud-ocean');
  await page.evaluate(() =>
    window.__snakeWay?.inspectCharacter({
      relativeDegrees: 0,
      distanceMetres: 16,
      heightMetres: -12,
    }),
  );
  await shoot(12, 'violet-celestial-sky');

  // 13-14: flight above and beneath.
  await page.evaluate(() =>
    window.__snakeWay?.inspectCharacter({
      relativeDegrees: 15,
      distanceMetres: 70,
      heightMetres: 90,
    }),
  );
  await shoot(13, 'flight-above');
  await page.evaluate(() =>
    window.__snakeWay?.inspectCharacter({
      relativeDegrees: 15,
      distanceMetres: 70,
      heightMetres: -120,
    }),
  );
  await shoot(14, 'flight-beneath');
  await page.evaluate(() => window.__snakeWay?.inspectCharacter(null));

  // 15: the three graphics presets, gameplay camera.
  for (const [i, preset] of (['low', 'medium', 'high'] as const).entries()) {
    await page.evaluate((p) => window.__snakeWay?.setGraphicsPreset(p), preset);
    await page.waitForTimeout(2_400);
    const visuals = await page.evaluate(() => window.__snakeWay?.visuals());
    const clouds = await page.evaluate(() => window.__snakeWay?.proceduralClouds());
    const edge = await page.evaluate(() => window.__snakeWay?.renderer.edgeSpikeStats);
    console.log(
      `  §8 ${preset.padEnd(7)} dome=${String(visuals?.skyDomeVisible)}` +
        ` clouds=${clouds?.activeFormationCount ?? 'n/a'} active` +
        ` spikes=${edge?.spikeCount ?? 0} lip=${edge?.lipTriangleCount ?? 0}` +
        ` draws=${visuals?.drawCalls} tris=${visuals?.triangles}`,
    );
    // §9 graphics preset compatibility, asserted rather than eyeballed.
    expect(visuals?.skyDomeVisible, `${preset} sky dome`).toBe(true);
    expect(edge?.spikeCount ?? 0, `${preset} edge spikes`).toBeGreaterThan(0);
    await shoot(15 + i, `preset-${preset}`);
  }
  await page.evaluate(() => window.__snakeWay?.setGraphicsPreset('high'));
});
