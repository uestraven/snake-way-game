/**
 * M1.4-D3 §8, §9 — final environmental evidence from the PRODUCTION build.
 *
 * No `window.__snakeWay`: this bundle has no bridge, so every frame here is
 * reached the way a player reaches it — through the menu and the keyboard.
 * That is the point. It is the only evidence that proves the approved sky and
 * the Golden Sea appear for someone who cannot switch anything on.
 *
 * The camera poses the contact sheet needs (the underside, flight) are NOT
 * reachable without the bridge, so those live in the developer-build sheet and
 * are labelled as such rather than passed off as production frames.
 */

import { expect, test, type Page } from '@playwright/test';

const SHOTS = 'docs/evidence/screenshots';

async function startPlaying(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  const newRun = page.getByTestId('menu-new');
  await newRun.waitFor({ state: 'visible', timeout: 60_000 });
  await newRun.click();
  await page.waitForTimeout(6000);
}

/** Classifies the frame by colour family, from the real screenshot bytes. */
async function classify(page: Page): Promise<{
  violet: number;
  pink: number;
  golden: number;
  ivory: number;
  dark: number;
}> {
  const png = await page.screenshot();
  const stats = await page.evaluate(async (bytes) => {
    const blob = new Blob([new Uint8Array(bytes)], { type: 'image/png' });
    const bitmap = await createImageBitmap(blob);
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext('2d');
    if (context === null) return null;
    context.drawImage(bitmap, 0, 0);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    let violet = 0;
    let pink = 0;
    let golden = 0;
    let ivory = 0;
    let dark = 0;
    const total = data.length / 4;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i] ?? 0;
      const g = data[i + 1] ?? 0;
      const b = data[i + 2] ?? 0;
      const lum = r * 0.299 + g * 0.587 + b * 0.114;
      if (lum < 60) dark += 1;
      else if (b > g + 25 && r > g + 15) violet += 1;
      else if (r > 200 && b > 170 && g < r - 10) pink += 1;
      else if (r > 200 && g > 170 && b < g - 40) golden += 1;
      else if (r > 200 && g > 190 && b > 160) ivory += 1;
    }
    return {
      violet: violet / total,
      pink: pink / total,
      golden: golden / total,
      ivory: ivory / total,
      dark: dark / total,
    };
  }, Array.from(png));
  expect(stats, 'frame classification failed').not.toBeNull();
  return stats ?? { violet: 0, pink: 0, golden: 0, ivory: 0, dark: 0 };
}

test.describe('M1.4-D3 production environment', () => {
  test('renders the approved sky and Golden Sea for a player', async ({ page }) => {
    const errors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    page.on('pageerror', (error) => errors.push(String(error)));

    await startPlaying(page);
    await page.screenshot({ path: `${SHOTS}/380-d3-production-gameplay.png` });
    const idle = await classify(page);
    console.log(
      `\n§8 PRODUCTION GAMEPLAY  violet ${(idle.violet * 100).toFixed(1)}%` +
        ` pink ${(idle.pink * 100).toFixed(1)}%` +
        ` golden ${(idle.golden * 100).toFixed(1)}%` +
        ` ivory ${(idle.ivory * 100).toFixed(1)}%` +
        ` dark ${(idle.dark * 100).toFixed(1)}%`,
    );

    // THE APPROVED SKY IS VISIBLE TO A PLAYER. The violet gradient is the
    // thing M1.4-E05-F added, and the whole point of placing its stops inside
    // 18 degrees of elevation was that the running camera reveals them.
    expect(idle.violet, 'approved violet sky must be visible in gameplay').toBeGreaterThan(0.02);
    // The Golden Sea owns the lower world.
    expect(idle.golden, 'golden cloud ocean must be visible').toBeGreaterThan(0.1);
    // The road is there.
    expect(idle.ivory, 'roadway must be visible').toBeGreaterThan(0.05);
    // No purple void beneath, and nothing rendering black.
    expect(idle.dark, 'nothing should render dark').toBeLessThan(0.05);

    // Running. The environment has to hold up in motion, and this also proves
    // the chunk streaming keeps up in a production build.
    await page.keyboard.down('w');
    await page.keyboard.down('Shift');
    await page.waitForTimeout(8000);
    await page.screenshot({ path: `${SHOTS}/381-d3-production-running.png` });
    const running = await classify(page);
    await page.keyboard.up('Shift');
    await page.keyboard.up('w');
    console.log(
      `§8 PRODUCTION RUNNING   violet ${(running.violet * 100).toFixed(1)}%` +
        ` golden ${(running.golden * 100).toFixed(1)}%` +
        ` ivory ${(running.ivory * 100).toFixed(1)}%` +
        ` dark ${(running.dark * 100).toFixed(1)}%`,
    );
    expect(running.golden, 'cloud ocean while running').toBeGreaterThan(0.1);
    expect(running.dark, 'nothing dark while running').toBeLessThan(0.05);

    // §9: no console errors from the production build.
    const ignorable = errors.filter(
      (text) => !/favicon|ResizeObserver|Download the React/i.test(text),
    );
    console.log(`§9 CONSOLE ERRORS       ${ignorable.length}`);
    for (const error of ignorable) {
      console.log(`   ${error}`);
    }
    expect(ignorable, 'production build must log no console errors').toEqual([]);
  });

  test('ships no E05 compositing and no developer surface', async ({ page }) => {
    await startPlaying(page);
    // §5: E05 is disabled in normal production rendering. Without a bridge the
    // only honest check is that the developer surface does not exist at all --
    // so nothing could have switched it on.
    const exposed = await page.evaluate(() => ({
      bridge: typeof (window as unknown as Record<string, unknown>)['__snakeWay'],
      panel: document.querySelector('[data-testid="dev-panel"]') !== null,
      horizonControl: document.querySelector('[data-testid="dev-horizon-enabled"]') !== null,
      skyPalette: document.querySelector('[data-testid="dev-sky-palette-anime"]') !== null,
    }));
    console.log(`§9 DEVELOPER SURFACE    ${JSON.stringify(exposed)}`);
    expect(exposed.bridge).toBe('undefined');
    expect(exposed.panel).toBe(false);
    expect(exposed.horizonControl).toBe(false);
    expect(exposed.skyPalette).toBe(false);
  });
});
