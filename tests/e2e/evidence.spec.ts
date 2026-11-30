/**
 * Captures the visual evidence requested by the milestone handoff.
 *
 * Output: docs/evidence/screenshots/*.png. Re-running this spec regenerates
 * every image, so the evidence is reproducible rather than hand-collected.
 *
 * Note on the steering helper: holding forward without steering drifts the
 * character off the road (there is no automatic steering), so travelling any
 * distance requires a controller. `steerTowardCentre` is a crude one, driven
 * from the debug bridge, and exists only so the screenshots are repeatable.
 */

import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { snapshot, waitForBoot } from './bridge.js';

const OUTPUT_DIR = 'docs/evidence/screenshots';

async function boot(page: Page): Promise<void> {
  await page.goto('/');
  await waitForBoot(page);
  await page.waitForTimeout(400);
}

async function shoot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: `${OUTPUT_DIR}/${name}.png`, fullPage: false });
}

/** Travels forward for roughly `durationMs`, steering back toward the centre. */
async function steerTowardCentre(page: Page, durationMs: number, run: boolean): Promise<void> {
  await page.keyboard.down('w');
  if (run) {
    await page.keyboard.down('Shift');
  }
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
    await page.waitForTimeout(120);
  }
  if (holding !== null) {
    await page.keyboard.up(holding);
  }
  if (run) {
    await page.keyboard.up('Shift');
  }
  await page.keyboard.up('w');
}

test.describe('visual evidence', () => {
  test('captures the required screenshots', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await boot(page);

    // 1. Initial scene: sky, cloud layer, suspended pathway, placeholder
    //    character with its heading plate, technical HUD.
    await shoot(page, '01-initial-scene');

    // 2. Collision boundary and route centreline, while grounded at the start.
    await page.keyboard.press('F1');
    await page.getByTestId('dev-toggle-centreline').click();
    await page.getByTestId('dev-toggle-collision').click();
    await page.waitForTimeout(400);
    await shoot(page, '02-collision-and-centreline');

    // 3. The developer panel's precision probe output.
    await page.getByTestId('dev-run-probe').click();
    await expect(page.getByTestId('dev-precision')).toContainText('station(km)');
    await shoot(page, '03-dev-panel-precision');

    await page.getByTestId('dev-toggle-centreline').click();
    await page.getByTestId('dev-toggle-collision').click();
    await page.keyboard.press('F1');

    // 4. Walking.
    await page.keyboard.down('w');
    await page.waitForTimeout(1800);
    await shoot(page, '04-walking');
    await page.keyboard.up('w');
    await page.waitForTimeout(600);

    // 5. Running, on a straight stretch.
    await page.keyboard.down('w');
    await page.keyboard.down('Shift');
    await page.waitForTimeout(2500);
    await shoot(page, '05-running');
    await page.keyboard.up('Shift');
    await page.keyboard.up('w');

    // 6. Curved pathway, reached by travelling with corrective steering.
    await steerTowardCentre(page, 14_000, true);
    await shoot(page, '06-curved-pathway');

    const travelled = await snapshot(page);
    expect(travelled.stationMetres).toBeGreaterThan(50);

    // 7. Leaving the road, with the edge still in frame.
    await page.keyboard.down('w');
    await page.keyboard.down('Shift');
    await page.keyboard.down('d');
    await page.waitForFunction(() => window.__snakeWay?.snapshot().grounded === false, {
      timeout: 25_000,
    });
    await page.keyboard.up('d');
    await page.waitForTimeout(250);
    await shoot(page, '07-leaving-the-road');

    // 8. Mid-fall, well below the road. Waiting on height rather than on a
    //    timer keeps the shot deterministic regardless of frame rate.
    await page.waitForFunction(() => (window.__snakeWay?.snapshot().heightMetres ?? 0) < -45, {
      timeout: 25_000,
    });
    await shoot(page, '08-falling');
    await page.keyboard.up('Shift');
    await page.keyboard.up('w');

    // 9. Paused overlay, after the reset has returned us to station zero.
    await page.waitForFunction(() => (window.__snakeWay?.snapshot().fallCount ?? 0) > 0, {
      timeout: 25_000,
    });
    await page.waitForTimeout(400);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('pause-overlay')).toBeVisible();
    await shoot(page, '09-paused-after-reset');
    await page.keyboard.press('Escape');

    // 10. The far end of the route: same geometry, same scale, station 999,999 km.
    await page.keyboard.press('F1');
    await page.getByTestId('dev-jump-999999').click();
    await page.waitForTimeout(800);
    await shoot(page, '10-station-999999km');
  });

  // -------------------------------------------------------------------------
  // M0.1 evidence
  // -------------------------------------------------------------------------
  test('captures the speed fixture screenshots', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await boot(page);
    await page.keyboard.press('F1');

    /** Loads a fixture, drives it for a while, and shoots it at speed. */
    const shootFixture = async (
      fixture: string,
      preset: 'narrow' | 'balanced' | 'broad',
      name: string,
      driveMs: number,
    ): Promise<void> => {
      await page.getByTestId(`dev-preset-${preset}`).click();
      await page.getByTestId(`dev-fixture-${fixture}`).click();
      await page.waitForTimeout(300);
      await page.keyboard.down('w');
      await page.keyboard.down('Shift');
      await page.waitForTimeout(driveMs);
      await shoot(page, name);
      await page.keyboard.up('Shift');
      await page.keyboard.up('w');
      await page.waitForTimeout(200);
    };

    // The fixture geometry readout, before driving anywhere.
    await page.getByTestId('dev-preset-balanced').click();
    await page.getByTestId('dev-fixture-F07').click();
    await expect(page.getByTestId('dev-fixture-geometry')).toContainText('F07');
    await shoot(page, '11-fixture-geometry-readout');

    await shootFixture('F02', 'balanced', '12-fixture-F02-100kmh', 2500);
    await shootFixture('F04', 'balanced', '13-fixture-F04-1000kmh', 3000);
    await shootFixture('F07', 'balanced', '14-fixture-F07-10000kmh', 3000);
    await shootFixture('F10', 'balanced', '15-fixture-F10-100000kmh', 3000);
    await shootFixture('F10', 'broad', '16-fixture-F10-broad-preset', 3000);

    // The sprite experiment, at a speed where the character is visible.
    await page.getByTestId('dev-preset-balanced').click();
    await page.getByTestId('dev-fixture-F02').click();
    await page.waitForTimeout(300);
    // The sprite experiment is a dynamically imported chunk, so enabling it
    // requires a fetch. Under software rendering on a loaded machine that can
    // take a while, so the click is retried rather than waited on once.
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const enabled = await page.evaluate(
        () => (window.__snakeWay?.snapshot().spriteDirectionCount ?? 0) > 0,
      );
      if (enabled) {
        break;
      }
      await page.getByTestId('dev-toggle-sprite').click();
      await page.waitForTimeout(1500);
    }
    await page.waitForFunction(
      () => (window.__snakeWay?.snapshot().spriteDirectionCount ?? 0) > 0,
      undefined,
      { timeout: 20_000 },
    );
    // A short steer burst only, so the character is still on the road and the
    // billboard is shown grounded with a non-zero heading offset.
    await page.keyboard.down('w');
    await page.waitForTimeout(900);
    await page.keyboard.down('d');
    await page.waitForTimeout(250);
    await page.keyboard.up('d');
    await page.waitForTimeout(150);
    await shoot(page, '17-sprite-experiment-16-directions');
    await page.keyboard.up('w');

    // Collision boundary on a wide fixture, to show the edge test at scale.
    await page.getByTestId('dev-toggle-sprite').click();
    await page.waitForTimeout(200);
    await page.getByTestId('dev-toggle-sprite').click();
    await page.waitForTimeout(200);
    await page.getByTestId('dev-fixture-F09').click();
    await page.getByTestId('dev-toggle-collision').click();
    await page.getByTestId('dev-toggle-centreline').click();
    await page.waitForTimeout(400);
    await shoot(page, '18-fixture-F09-collision-boundary');
  });

  // -------------------------------------------------------------------------
  // M0.2 evidence
  // -------------------------------------------------------------------------
  test('captures the jumping and endpoint screenshots', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await boot(page);
    await page.keyboard.press('F1');

    // 19. The jump laboratory, from the spawn pad.
    await page.getByTestId('dev-world-jump-lab').click();
    await expect(page.getByTestId('dev-world-readout')).toContainText('Jump laboratory');
    await page.waitForTimeout(500);
    await shoot(page, '19-jump-lab-spawn');

    // 20. A running jump, mid-air, with the projected landing shadow.
    await page.keyboard.down('w');
    await page.keyboard.down('Shift');
    await page.waitForTimeout(2200);
    await page.keyboard.down('Space');
    await page.waitForFunction(() => window.__snakeWay?.snapshot().grounded === false, undefined, {
      timeout: 10_000,
    });
    await page.keyboard.up('Space');
    await page.waitForTimeout(250);
    await shoot(page, '20-running-jump-airborne');
    await page.waitForFunction(() => window.__snakeWay?.snapshot().grounded === true, undefined, {
      timeout: 15_000,
    });
    await page.keyboard.up('Shift');
    await page.keyboard.up('w');
    await page.waitForTimeout(200);
    await shoot(page, '21-after-landing');

    // 22. The parallel sections, seen from the main run.
    await page.keyboard.down('w');
    await page.keyboard.down('Shift');
    await page.waitForFunction(
      () => (window.__snakeWay?.snapshot().stationMetres ?? 0) > 330,
      undefined,
      { timeout: 25_000 },
    );
    await page.keyboard.up('Shift');
    await page.keyboard.up('w');
    await page.waitForTimeout(400);
    await shoot(page, '22-parallel-sections');

    // 23. The developer panel: speed presets, progression and test worlds.
    await page.getByTestId('dev-progression-accelerated').click();
    await page.waitForTimeout(300);
    await shoot(page, '23-dev-panel-speed-and-progression');

    // 24. The endpoint fixture with the planet placeholder.
    await page.getByTestId('dev-world-endpoint').click();
    await page.waitForTimeout(600);
    await shoot(page, '24-endpoint-and-planet');

    // 25. Looking at the planet from the end of the road.
    await page.keyboard.down('w');
    await page.keyboard.down('Shift');
    await page.waitForTimeout(4500);
    await page.keyboard.up('Shift');
    await page.keyboard.up('w');
    await page.waitForTimeout(400);
    await shoot(page, '25-endpoint-road-terminates');
  });

  /**
   * M1: one screenshot per generated formation type, plus the landmarks.
   *
   * Reproducible by construction: each shot is taken after the developer
   * panel's "go to next <type>" button, which walks forward through formation
   * cells to the first of that type. The same seed gives the same place.
   */
  test('captures each generated formation type', async ({ page }) => {
    await page.goto('/');
    await waitForBoot(page);
    await page.keyboard.press('F1');
    await expect(page.getByTestId('dev-panel')).toBeVisible();

    // The inspector readout, at the entrance reservation.
    await shoot(page, '26-route-inspector-entrance');

    const types = [
      ['straightaway', '27-formation-straightaway'],
      ['sweeping', '28-formation-sweeping'],
      ['serpentine', '29-formation-serpentine'],
      ['coil', '30-formation-coil-not-jumpable'],
      ['coil-gate', '31-formation-parallel-legs'],
      ['hairpins', '32-formation-switchback'],
      ['vertical-stack', '33-formation-vertical-stack'],
    ] as const;

    for (const [type, name] of types) {
      await page.getByTestId(`dev-goto-${type}`).click();
      // Let the renderer rebuild the chunk window at the new station.
      await page.waitForTimeout(700);
      await shoot(page, name);
    }

    // Landmarks.
    await page.getByTestId('dev-goto-palace-site').click();
    await page.waitForTimeout(700);
    await shoot(page, '34-princess-snake-reservation');

    await page.getByTestId('dev-goto-endpoint').click();
    await page.waitForTimeout(700);
    await shoot(page, '35-endpoint-reservation');

    // A closely coiled section seen while moving, which is what the owner's
    // feedback was about.
    await page.getByTestId('dev-goto-hairpins').click();
    await page.waitForTimeout(500);
    await page.keyboard.down('w');
    await page.waitForFunction(
      () => (window.__snakeWay?.snapshot().speedMetresPerSecond ?? 0) > 7,
      undefined,
      { timeout: 20_000 },
    );
    await page.keyboard.up('w');
    await page.waitForTimeout(300);
    await shoot(page, '36-switchback-from-the-road');
  });

  /** M1.1: the new terrain, the speed controls and the palace. */
  test('captures the M1.1 terrain, controls and landmark', async ({ page }) => {
    // Accelerating to the 300 m/s ceiling is 19 seconds of simulated time at
    // the fixed 16 m/s^2, and software rendering makes a simulated second cost
    // several wall seconds.
    test.setTimeout(240_000);
    await page.goto('/');
    await waitForBoot(page);
    await page.keyboard.press('F1');
    await expect(page.getByTestId('dev-panel')).toBeVisible();

    // The new rolling terrain, which is what the owner asked for.
    await page.getByTestId('dev-goto-rolling').click();
    await page.waitForTimeout(800);
    await shoot(page, '37-m11-rolling-terrain');

    // A straightaway, which is what 500 m/s is for.
    await page.getByTestId('dev-goto-straightaway').click();
    await page.waitForTimeout(800);
    await shoot(page, '38-m11-straightaway');

    // Running at the experimental cap on it.
    await page.getByTestId('dev-speed-300').click();
    await page.keyboard.down('w');
    await page.keyboard.down('Shift');
    await page.waitForFunction(
      () => (window.__snakeWay?.snapshot().speedMetresPerSecond ?? 0) > 250,
      undefined,
      { timeout: 200_000 },
    );
    await shoot(page, '39-m12-250-metres-per-second');
    await page.keyboard.up('Shift');
    await page.keyboard.up('w');

    // The speed target lowered, which is how a curve is taken.
    for (let i = 0; i < 14; i += 1) {
      await page.keyboard.press('BracketLeft');
    }
    // The notches are applied by fixed steps, not by the key events, so this
    // waits for the target to settle rather than for the clock.
    await page.waitForFunction(
      () => {
        const value = window.__snakeWay?.snapshot().runTargetMetresPerSecond ?? 0;
        return value > 0 && value < 200;
      },
      undefined,
      { timeout: 20_000 },
    );
    await shoot(page, '40-m11-speed-target-lowered');

    // Princess Snake, seen from the road at the reserved station.
    await page.getByTestId('dev-goto-palace-site').click();
    await page.waitForTimeout(900);
    await shoot(page, '41-m11-palace-from-the-road');

    // And the navigable branch.
    await page.getByTestId('dev-world-palace').click();
    await page.waitForTimeout(900);
    await shoot(page, '42-m11-palace-branch');
  });

  /** M1.3: the persistence interface (section 28 K). */
  test('captures the M1.3 persistence screens', async ({ page, context }) => {
    test.setTimeout(240_000);
    await page.goto('/');
    await waitForBoot(page, { keepMenu: true });

    // The main menu on a fresh browser: no save, so no Continue. It appears
    // once storage has been read, which is asynchronous.
    await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 20_000 });
    await shoot(page, '43-m13-main-menu-no-save');

    await page.getByTestId('menu-new').click();
    // Run far enough that the summary has something to report.
    await page.keyboard.down('w');
    await page.keyboard.down('Shift');
    await page.waitForFunction(
      () => (window.__snakeWay?.snapshot().stationMetres ?? 0) > 400,
      undefined,
      { timeout: 90_000 },
    );
    await page.keyboard.up('Shift');
    await page.keyboard.up('w');

    // The pause menu, with every save action.
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('pause-menu')).toBeVisible();
    await shoot(page, '44-m13-pause-menu');

    // A manual save, confirmed.
    await page.getByTestId('pause-save').click();
    await expect(page.getByTestId('pause-save-status')).toHaveText('Saved.');
    await shoot(page, '45-m13-save-confirmed');

    // The journal.
    await page.getByTestId('pause-journal').click();
    await expect(page.getByTestId('journal-panel')).toBeVisible();
    await shoot(page, '46-m13-journey-journal');
    await page.getByTestId('journal-back').click();

    // Save management, including the storage caveat and report.
    await page.getByTestId('pause-manage').click();
    await expect(page.getByTestId('save-management')).toBeVisible();
    await shoot(page, '47-m13-save-management');

    // Export, then import the same file, which is necessarily not newer --
    // enough to photograph the confirmation.
    const download = page.waitForEvent('download');
    await page.getByTestId('manage-export').click();
    const file = await download;
    const backupPath = await file.path();
    await page.getByTestId('manage-import-input').setInputFiles(backupPath ?? '');
    await expect(page.getByTestId('confirm-import')).toBeVisible();
    await shoot(page, '48-m13-import-confirmation');
    await page.getByTestId('confirm-cancel').click();

    // The Continue summary, after a reload.
    await page.keyboard.press('Escape');
    await page.reload();
    await waitForBoot(page, { keepMenu: true });
    await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('main-menu-summary')).toBeVisible();
    await shoot(page, '49-m13-continue-summary');

    // The multiple-tab warning, from the second tab's point of view.
    await page.getByTestId('menu-continue').click();
    const second = await context.newPage();
    await second.goto('/');
    await waitForBoot(second, { keepMenu: true });
    await second.waitForTimeout(600);
    await second.screenshot({ path: `${OUTPUT_DIR}/50-m13-second-tab.png` });
    await second.close();
  });
});

test.describe('M1.4-A visual evidence (section 18)', () => {
  test('captures the visual foundation screenshots', async ({ page }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await boot(page);

    // 51. The road's UV test pattern, which is how UV mapping is validated by
    //     eye as well as arithmetically: letters run across the road, numbers
    //     along it, and one red tile border per 8 m repeat.
    await page.evaluate(() => window.__snakeWay?.setRoadTestPattern(true));
    await page.waitForTimeout(700);
    await shoot(page, '51-m14a-road-uv-test-pattern');

    // 52. The same stretch with the production-shaped material: pale ivory
    //     surface, serpent-scale sides, bright rim along each physical edge.
    await page.evaluate(() => window.__snakeWay?.setRoadTestPattern(false));
    await page.waitForTimeout(700);
    await shoot(page, '52-m14a-road-surface-and-sides');

    // 53. The road's side wall, on the outside of a switchback, where a
    //     following camera actually frames it.
    //
    //     Four attempts at a from-underneath photograph failed, and the
    //     reasons are recorded rather than hidden because they are facts about
    //     the game rather than about the test:
    //
    //       - flight collides with the road exactly as running does, so
    //         holding Ctrl over the deck lands on it;
    //       - flight cannot descend below the deck even clear of the edge --
    //         `heightMetres` never goes below zero while flying, so there is no
    //         altitude under Snake Way that a player can reach under power;
    //       - a vertical-stack formation separates its decks by about 6.7 km of
    //         route, past the 3.6 km fog distance, so the deck overhead is not
    //         visible from the one below;
    //       - during a fall the camera follows the character's heading, which
    //         points away from the road, so the road leaves the frame.
    //
    //     So the underside is reachable only by falling, and it is not framed
    //     when you do. Its geometry is asserted by test instead -- three
    //     non-empty material groups, and the underside exactly one thickness
    //     below the surface (`visualIsolation.test.ts`). What a player can
    //     actually see of the slab is its side, which a switchback presents
    //     broadside.
    //     Station 1,270,500 m is 150 m before the tightest curve in that
    //     switchback -- a 19.4 m radius, measured rather than guessed -- so the
    //     road turns through itself just ahead and presents its outer wall
    //     broadside to a following camera.
    await page.evaluate(() => {
      window.__snakeWay?.simulation.devJumpToStation(1_270_500);
    });
    await page.waitForTimeout(900);
    await shoot(page, '53-m14a-road-side-wall');

    // 54. The layered cloud ocean seen from above it.
    await page.keyboard.down('Space');
    await page.waitForTimeout(4000);
    await page.keyboard.up('Space');
    await page.waitForTimeout(600);
    await shoot(page, '54-m14a-cloud-ocean-from-above');

    // 55. The sky: lavender zenith, warm pink horizon, golden light off the
    //     cloud ocean. HUD hidden, because this one is about the view.
    await page.evaluate(() => window.__snakeWay?.setHudVisible(false));
    await page.waitForTimeout(400);
    await shoot(page, '55-m14a-sky-and-horizon');
    await page.evaluate(() => window.__snakeWay?.setHudVisible(true));

    // 56. Distant road geometry with atmospheric haze, from altitude.
    await page.waitForTimeout(400);
    await shoot(page, '56-m14a-distant-road-and-haze');
  });

  test('captures the character placeholder and the minimal HUD', async ({ page }) => {
    test.setTimeout(240_000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await boot(page);

    // 57. The directional character placeholder, running through the
    //     PRODUCTION sprite path. Every frame is stamped PLACEHOLDER: this is
    //     a pipeline demonstration, not artwork (R13, section 15).
    await page.evaluate(async () => {
      await window.__snakeWay?.installSampleAtlas();
    });
    await page.waitForTimeout(500);
    await steerTowardCentre(page, 2500, true);
    await shoot(page, '57-m14a-directional-character-placeholder');

    // 58. The minimal gameplay HUD: speed, stamina, speed target, journey
    //     distance and save status, with the technical rows hidden.
    await shoot(page, '58-m14a-minimal-hud');

    // 59. And with the HUD hidden entirely (F3), which is how the scene is
    //     meant to be looked at.
    await page.keyboard.press('F3');
    await page.waitForTimeout(400);
    await shoot(page, '59-m14a-hud-hidden');
  });
});

test.describe('M1.4-C1 character evidence (section 10)', () => {
  /** Boots and waits for the A02 atlas to be loaded and installed. */
  async function bootWithGoku(page: Page): Promise<void> {
    await page.setViewportSize({ width: 1440, height: 900 });
    await boot(page);
    await page.waitForFunction(
      () => (window.__snakeWay?.visuals().assetStatus ?? '').indexOf('loading') < 0,
      undefined,
      { timeout: 20_000 },
    );
  }

  /**
   * Frames the character at the artwork's own camera depression.
   *
   * The A02 specification asks for frames drawn at 15° looking down, so a
   * close inspection shot uses the same angle: height / distance = tan 15°.
   * The gameplay camera is far steeper (6.5 m up at 8 m back, about 39°),
   * which is a finding in its own right and is recorded in the report rather
   * than fixed by moving the production camera (§6 forbids that).
   */
  async function inspectAt(page: Page, degrees: number, distance = 3.4): Promise<void> {
    await page.evaluate(
      ([relativeDegrees, distanceMetres]) => {
        window.__snakeWay?.inspectCharacter({
          relativeDegrees: relativeDegrees ?? 0,
          distanceMetres: distanceMetres ?? 3.4,
          heightMetres: (distanceMetres ?? 3.4) * Math.tan((15 * Math.PI) / 180),
        });
      },
      [degrees, distance],
    );
    await page.waitForTimeout(400);
  }

  test('captures Goku on the road, and the four directional views', async ({ page }) => {
    test.setTimeout(240_000);
    await bootWithGoku(page);

    // 60. Standing on a straight section, from the ordinary gameplay camera.
    await page.evaluate(() => window.__snakeWay?.goToLocation('straightaway'));
    await page.waitForTimeout(900);
    await shoot(page, '60-m14c1-goku-straightaway-gameplay-camera');

    // 61. Scale against the road: the same shot with the HUD out of the way,
    //     so the 1.75 m character can be judged against the 11 m road.
    await page.evaluate(() => window.__snakeWay?.setHudVisible(false));
    await page.waitForTimeout(300);
    await shoot(page, '61-m14c1-goku-scale-against-road-width');

    // 62-65. The four supplied directions, at the artwork's own depression
    //        angle. These need the inspection camera: the production camera
    //        sits behind the character's heading, so the front view is
    //        unreachable in ordinary play.
    await inspectAt(page, 0);
    await shoot(page, '62-m14c1-view-rear-0deg');
    await inspectAt(page, 45);
    await shoot(page, '63-m14c1-view-rear-left-45deg');
    await inspectAt(page, -45);
    await shoot(page, '64-m14c1-view-rear-right-45deg');
    await inspectAt(page, 180);
    await shoot(page, '65-m14c1-view-front-180deg');

    // 66. A close-up for inspecting alpha edges and costume detail.
    await inspectAt(page, 0, 1.6);
    await shoot(page, '66-m14c1-closeup-alpha-and-costume');

    // 67. The worst angle the four-view package can be asked for: 112.5°,
    //     which is 67.5° from the nearest view it has. This is what the
    //     stepping costs, photographed rather than described.
    await inspectAt(page, 112.5, 3.4);
    await shoot(page, '67-m14c1-worst-case-direction-error');
    await page.evaluate(() => window.__snakeWay?.inspectCharacter(null));
    await page.evaluate(() => window.__snakeWay?.setHudVisible(true));
  });

  test('captures Goku across the route and the graphics presets', async ({ page }) => {
    test.setTimeout(240_000);
    await bootWithGoku(page);
    await page.evaluate(() => window.__snakeWay?.setHudVisible(false));

    // 68. A winding road.
    await page.evaluate(() => window.__snakeWay?.goToLocation('serpentine'));
    await page.waitForTimeout(900);
    await shoot(page, '68-m14c1-goku-winding-road');

    // 69. Rolling hills.
    await page.evaluate(() => window.__snakeWay?.goToLocation('rolling'));
    await page.waitForTimeout(900);
    await shoot(page, '69-m14c1-goku-rolling-hills');

    // 70. Inside the cloud layer — the road dips 25 m below the cloud top
    //     here, which is the only way to be inside it.
    await page.evaluate(() => window.__snakeWay?.goToLocation('cloud'));
    await page.waitForTimeout(1100);
    await shoot(page, '70-m14c1-goku-inside-cloud-layer');

    // 71-73. The three graphics presets, same place, same framing.
    await page.evaluate(() => window.__snakeWay?.goToLocation('ridge'));
    await page.waitForTimeout(900);
    for (const preset of ['low', 'medium', 'high'] as const) {
      await page.evaluate((name) => window.__snakeWay?.setGraphicsPreset(name), preset);
      await page.waitForTimeout(1200);
      await shoot(
        page,
        `7${preset === 'low' ? '1' : preset === 'medium' ? '2' : '3'}-m14c1-preset-${preset}`,
      );
    }
    await page.evaluate(() => window.__snakeWay?.setGraphicsPreset('medium'));

    // 74. With the ordinary gameplay HUD.
    await page.evaluate(() => window.__snakeWay?.setHudVisible(true));
    await page.waitForTimeout(400);
    await shoot(page, '74-m14c1-goku-with-gameplay-hud');

    // 75. And with it hidden.
    await page.evaluate(() => window.__snakeWay?.setHudVisible(false));
    await page.waitForTimeout(400);
    await shoot(page, '75-m14c1-goku-hud-hidden');
    await page.evaluate(() => window.__snakeWay?.setHudVisible(true));
  });

  test('captures the production artwork beside the previous placeholder', async ({ page }) => {
    test.setTimeout(240_000);
    await bootWithGoku(page);
    await page.evaluate(() => window.__snakeWay?.goToLocation('straightaway'));
    await page.waitForTimeout(900);
    await page.evaluate(() => window.__snakeWay?.setHudVisible(false));

    // 76-78. The same camera, the same place, three character sources: §9's
    //        comparison between the delivered artwork and what came before it.
    for (const source of ['production', 'placeholder', 'primitive'] as const) {
      await page.evaluate(async (name) => {
        await window.__snakeWay?.setCharacterSource(name);
      }, source);
      await page.waitForTimeout(500);
      const index = source === 'production' ? '76' : source === 'placeholder' ? '77' : '78';
      await shoot(page, `${index}-m14c1-comparison-${source}`);
    }
    await page.evaluate(async () => {
      await window.__snakeWay?.setCharacterSource('production');
    });
    await page.evaluate(() => window.__snakeWay?.setHudVisible(true));
  });
});

test.describe('M1.4-C1-V camera evaluation evidence', () => {
  /** Identical start conditions for every camera comparison. */
  async function bootForCamera(page: Page, location = 'straightaway'): Promise<void> {
    await page.setViewportSize({ width: 1440, height: 900 });
    await boot(page);
    await page.waitForFunction(
      () => (window.__snakeWay?.visuals().assetStatus ?? '').indexOf('loading') < 0,
      undefined,
      { timeout: 20_000 },
    );
    // Medium preset explicitly, so graphics settings are identical across
    // every shot in this set (§5).
    await page.evaluate(() => window.__snakeWay?.setGraphicsPreset('medium'));
    await page.evaluate((id) => window.__snakeWay?.goToLocation(id), location);
    await page.waitForTimeout(900);
    await page.evaluate(() => window.__snakeWay?.setHudVisible(false));
    await page.waitForTimeout(300);
  }

  /**
   * Settles a trial camera.
   *
   * 1.3 s is ten half-lives of the camera's 0.12 s position smoothing, so the
   * framing is the commanded one rather than somewhere on the way to it.
   */
  async function settle(page: Page, depressionDegrees: number | null): Promise<void> {
    await page.evaluate(
      (degrees) =>
        window.__snakeWay?.setCameraTrial(degrees === null ? null : { depressionDegrees: degrees }),
      depressionDegrees,
    );
    await page.waitForTimeout(1300);
  }

  test('captures the five camera depressions', async ({ page }) => {
    test.setTimeout(240_000);
    await bootForCamera(page);
    // 79-83. Identical route position, heading and graphics; only the
    // camera's line-of-sight depression differs.
    const shots: [number, string][] = [
      [15, '79-m14c1v-depression-15deg'],
      [20, '80-m14c1v-depression-20deg'],
      [25, '81-m14c1v-depression-25deg'],
      [30, '82-m14c1v-depression-30deg'],
      [35, '83-m14c1v-depression-35deg'],
    ];
    for (const [degrees, name] of shots) {
      await settle(page, degrees);
      await shoot(page, name);
    }
    // 84. The production camera, for reference. It measures 35.11°, so this
    //     should be indistinguishable from the 35° trial — and if it is not,
    //     the trial is not reproducing the production geometry.
    await settle(page, null);
    await shoot(page, '84-m14c1v-production-camera');
  });

  test('captures the three sprite height multipliers', async ({ page }) => {
    test.setTimeout(240_000);
    await bootForCamera(page);
    // 85-87. At the PRODUCTION camera, which is where the multiplier would be
    // used if the owner chooses to cancel the foreshortening rather than move
    // the camera.
    for (const [scale, name] of [
      [1, '85-m14c1v-sprite-scale-1_0'],
      [1.1, '86-m14c1v-sprite-scale-1_1'],
      [1.2, '87-m14c1v-sprite-scale-1_2'],
    ] as const) {
      await page.evaluate(
        (value) => window.__snakeWay?.setSpriteTuning({ quadHeightScale: value }),
        scale,
      );
      await page.waitForTimeout(600);
      await shoot(page, name);
    }
    await page.evaluate(() => window.__snakeWay?.setSpriteTuning({ quadHeightScale: 1 }));
  });

  test('captures the six scenes at the recommended camera', async ({ page }) => {
    test.setTimeout(300_000);
    // 88-93. The six scenes §6 lists, all at 25° — the compromise the report
    // recommends as the alternative to keeping the production camera.
    const scenes: [string, string][] = [
      ['straightaway', '88-m14c1v-scene-straightaway'],
      ['sweeping', '89-m14c1v-scene-sweeping-curve'],
      ['rolling', '90-m14c1v-scene-rolling-hill'],
      ['descending', '91-m14c1v-scene-descending-road'],
      ['cloud', '92-m14c1v-scene-cloud-covered'],
      ['serpentine', '93-m14c1v-scene-serpentine'],
    ];
    await bootForCamera(page, 'straightaway');
    await settle(page, 25);
    for (const [id, name] of scenes) {
      await page.evaluate((location) => window.__snakeWay?.goToLocation(location), id);
      await page.waitForTimeout(1200);
      await shoot(page, name);
    }
    await settle(page, null);
  });

  test('captures the character at four running speeds', async ({ page }) => {
    test.setTimeout(300_000);
    await bootForCamera(page);
    // 94-97. At the PRODUCTION camera, because §7 asks about comfort and road
    // visibility as the game ships. The character shrinks with speed because
    // the camera's position smoothing lags a moving subject — the effective
    // follow distance grows, and the look-ahead does not.
    for (const [speed, name] of [
      [30, '94-m14c1v-speed-30'],
      [100, '95-m14c1v-speed-100'],
      [200, '96-m14c1v-speed-200'],
      [300, '97-m14c1v-speed-300'],
    ] as const) {
      await page.evaluate((target) => window.__snakeWay?.setExperienceForSpeed(target), speed);
      await page.keyboard.down('w');
      await page.keyboard.down('Shift');
      await page.waitForFunction(
        (target) => (window.__snakeWay?.snapshot().speedMetresPerSecond ?? 0) >= target * 0.9,
        speed,
        { timeout: 60_000 },
      );
      await shoot(page, name);
      await page.keyboard.up('Shift');
      await page.keyboard.up('w');
      await page.waitForTimeout(500);
    }
  });
});

test.describe('M1.4-C2 running animation evidence (section 11)', () => {
  async function bootRunning(page: Page, location = 'straightaway'): Promise<void> {
    await page.setViewportSize({ width: 1440, height: 900 });
    await boot(page);
    await page.waitForFunction(
      () => (window.__snakeWay?.visuals().assetStatus ?? '').indexOf('loading') < 0,
      undefined,
      { timeout: 20_000 },
    );
    await page.evaluate(() => window.__snakeWay?.setGraphicsPreset('medium'));
    await page.evaluate((id) => window.__snakeWay?.goToLocation(id), location);
    await page.waitForTimeout(900);
    await page.evaluate(() => window.__snakeWay?.setHudVisible(false));
  }

  /** Runs until the animation state is `run`, then holds the keys down. */
  async function startRunning(page: Page): Promise<void> {
    await page.keyboard.down('w');
    await page.keyboard.down('Shift');
    await page.waitForFunction(
      () => (window.__snakeWay?.animation().drawnState ?? '') === 'run',
      undefined,
      { timeout: 30_000 },
    );
  }

  test('captures the idle pose and each of the six running frames', async ({ page }) => {
    test.setTimeout(300_000);
    await bootRunning(page);

    // 100. Standing, at the same close framing, for the idle/running
    //      comparison that section 8 asks for.
    await page.evaluate(() =>
      window.__snakeWay?.inspectCharacter({
        relativeDegrees: 0,
        distanceMetres: 3.4,
        heightMetres: 0.91,
      }),
    );
    await page.waitForTimeout(400);
    await shoot(page, '100-m14c2-idle-pose');
    await page.evaluate(() => window.__snakeWay?.inspectCharacter(null));

    // 101-106. The six frames, stepped one at a time with the animation
    //          paused, at the CLOSE inspection camera.
    //
    //          Close deliberately: captured at the gameplay camera while
    //          accelerating, each frame came out about 55 px tall and the
    //          cycle could not be judged at all. The inspection camera holds a
    //          fixed 3.4 m at the artwork's own 15 degree depression, so the
    //          six images are directly comparable and large enough to see the
    //          limbs.
    await startRunning(page);
    await page.evaluate(() =>
      window.__snakeWay?.inspectCharacter({
        relativeDegrees: 0,
        distanceMetres: 3.4,
        heightMetres: 0.91,
      }),
    );
    for (let frame = 0; frame < 6; frame += 1) {
      await page.evaluate(
        (index) => window.__snakeWay?.setAnimation({ paused: true, frame: index }),
        frame,
      );
      await page.waitForTimeout(300);
      await shoot(page, `10${frame + 1}-m14c2-run-frame-${frame + 1}-of-6`);
    }
    await page.evaluate(() => window.__snakeWay?.inspectCharacter(null));
    await page.evaluate(() => window.__snakeWay?.setAnimation({ paused: false, frame: null }));
    await page.keyboard.up('Shift');
    await page.keyboard.up('w');
  });

  test('captures running at representative speeds and places', async ({ page }) => {
    test.setTimeout(420_000);
    await bootRunning(page);

    // 107-110. Low to maximum speed, at the production camera.
    for (const [speed, name] of [
      [30, '107-m14c2-running-30'],
      [100, '108-m14c2-running-100'],
      [200, '109-m14c2-running-200'],
      [300, '110-m14c2-running-300'],
    ] as const) {
      await page.evaluate((target) => window.__snakeWay?.setExperienceForSpeed(target), speed);
      await page.keyboard.down('w');
      await page.keyboard.down('Shift');
      // Waits for the SPEED, not a fixed time: reaching 300 m/s takes over
      // twenty seconds of acceleration.
      await page.waitForFunction(
        (target) => (window.__snakeWay?.snapshot().speedMetresPerSecond ?? 0) >= target * 0.9,
        speed,
        { timeout: 90_000 },
      );
      await shoot(page, name);
      await page.keyboard.up('Shift');
      await page.keyboard.up('w');
      await page.waitForTimeout(600);
    }

    // 111-113. Running on a hill, a curve and inside the cloud layer.
    await page.evaluate(() => window.__snakeWay?.setExperienceForSpeed(60));
    for (const [id, name] of [
      ['rolling', '111-m14c2-running-rolling-hill'],
      ['sweeping', '112-m14c2-running-sweeping-curve'],
      ['cloud', '113-m14c2-running-cloud-layer'],
    ] as const) {
      await page.evaluate((location) => window.__snakeWay?.goToLocation(location), id);
      await page.waitForTimeout(800);
      await startRunning(page);
      await page.waitForTimeout(500);
      await shoot(page, name);
      await page.keyboard.up('Shift');
      await page.keyboard.up('w');
      await page.waitForTimeout(400);
    }
  });

  test('captures the playback-rate comparison', async ({ page }) => {
    test.setTimeout(300_000);
    await bootRunning(page);
    await startRunning(page);
    // 114-118. The five rates section 5 asks to compare. A static image cannot
    //          show cadence, so each is captured on the SAME frame index --
    //          the value of these is the contact sheet's labels and the
    //          recording below.
    for (const [fps, name] of [
      [6, '114-m14c2-rate-6fps'],
      [9, '115-m14c2-rate-9fps'],
      [12.5, '116-m14c2-rate-12_5fps'],
      [15, '117-m14c2-rate-15fps'],
      [18, '118-m14c2-rate-18fps'],
    ] as const) {
      await page.evaluate(
        (rate) =>
          window.__snakeWay?.setAnimation({ framesPerSecond: rate, paused: true, frame: 2 }),
        fps,
      );
      await page.waitForTimeout(250);
      await shoot(page, name);
    }
    await page.evaluate(() =>
      window.__snakeWay?.setAnimation({ framesPerSecond: null, paused: false, frame: null }),
    );
    await page.keyboard.up('Shift');
    await page.keyboard.up('w');
  });
});

/**
 * M1.4-C3 §15 — the airborne animation packages, in engine.
 *
 * Captured with the close inspection camera wherever the subject is the
 * ARTWORK, and with the gameplay camera wherever the subject is how it reads
 * in play. M1.4-C2 learned that the hard way: its first frame sheet was shot
 * at the gameplay camera mid-acceleration, Goku was about 55 px tall, and the
 * frames were indistinguishable from each other.
 */
test.describe('M1.4-C3 airborne animation evidence', () => {
  const INSPECT = { relativeDegrees: 0, distanceMetres: 3.4, heightMetres: 0.91 };

  async function bootReady(page: Page): Promise<void> {
    await page.setViewportSize({ width: 1440, height: 900 });
    await boot(page);
    await page.waitForFunction(
      () => (window.__snakeWay?.visuals().assetStatus ?? '').indexOf('loading') < 0,
      undefined,
      { timeout: 20_000 },
    );
  }

  test('every approved animation, at inspection scale', async ({ page }) => {
    test.setTimeout(240_000);
    await bootReady(page);
    await page.evaluate(() => window.__snakeWay?.goToLocation('straightaway'));
    await page.waitForTimeout(700);
    await page.evaluate(() => window.__snakeWay?.setHudVisible(false));
    await page.evaluate((view) => window.__snakeWay?.inspectCharacter(view), INSPECT);
    await page.waitForTimeout(500);

    // A02 idle, A03 run and the three airborne packages, one shot each, at a
    // scale where the pose is actually legible.
    for (const [state, name] of [
      ['idle', '121-m14c3-state-idle'],
      ['run', '122-m14c3-state-run'],
      ['ascend', '123-m14c3-state-ascend'],
      ['descend', '124-m14c3-state-descend'],
      ['flight', '125-m14c3-state-flight'],
      ['flight-accelerated', '126-m14c3-state-accelerated-independent'],
    ] as const) {
      await page.evaluate((s) => window.__snakeWay?.setAnimation({ state: s }), state);
      await page.waitForTimeout(450);
      await shoot(page, name);
    }

    // §8: the composited atlas, for the comparison the brief asks for.
    await page.evaluate(() =>
      window.__snakeWay?.setAnimation({ state: 'flight-accelerated', compositedAura: true }),
    );
    await page.waitForTimeout(450);
    await shoot(page, '127-m14c3-state-accelerated-composited');

    // Each of A04's three ascent frames, held, so the one-shot can be read.
    await page.evaluate(() =>
      window.__snakeWay?.setAnimation({ state: 'ascend', compositedAura: false }),
    );
    for (let frame = 0; frame < 3; frame += 1) {
      await page.evaluate(
        (f) => window.__snakeWay?.setAnimation({ paused: true, frame: f }),
        frame,
      );
      await page.waitForTimeout(300);
      await shoot(page, `${128 + frame}-m14c3-ascent-frame-${frame + 1}-of-3`);
    }
    // And A06's four flight frames, to show how little moves (§7).
    await page.evaluate(() => window.__snakeWay?.setAnimation({ state: 'flight' }));
    for (let frame = 0; frame < 4; frame += 1) {
      await page.evaluate(
        (f) => window.__snakeWay?.setAnimation({ paused: true, frame: f }),
        frame,
      );
      await page.waitForTimeout(300);
      await shoot(page, `${131 + frame}-m14c3-flight-frame-${frame + 1}-of-4`);
    }
    await page.evaluate(() =>
      window.__snakeWay?.setAnimation({ state: null, paused: false, frame: null }),
    );
    await page.evaluate(() => window.__snakeWay?.inspectCharacter(null));
    await page.evaluate(() => window.__snakeWay?.setHudVisible(true));
  });

  /**
   * Jumps, waits for one animation state, and shoots it.
   *
   * ONE JUMP PER SCREENSHOT, deliberately. The first version chained waits
   * through a single arc -- apex, then descent, then landing -- with a
   * screenshot between each. Screenshots take long enough that a wait placed
   * after one can start looking for a state the arc has already left: the
   * airborne phase is about 2.3 s in total and `descend` lasts 1.4 s of it,
   * measured. One jump per shot is slower and does not race.
   */
  async function jumpAndShoot(
    page: Page,
    wanted: 'ascend' | 'descend' | 'land',
    name: string,
    afterMs = 0,
  ): Promise<void> {
    await page.keyboard.down('Space');
    await page.waitForTimeout(170);
    await page.keyboard.up('Space');
    await page.waitForFunction(
      (state) => window.__snakeWay?.animation().requestedState === state,
      wanted,
      { timeout: 20_000 },
    );
    if (afterMs > 0) {
      await page.waitForTimeout(afterMs);
    }
    await shoot(page, name);
    // Back on the ground before the next jump, so each starts from rest.
    await page.waitForFunction(() => window.__snakeWay?.snapshot().grounded === true, undefined, {
      timeout: 20_000,
    });
    await page.waitForTimeout(350);
  }

  test('a real jump, from standing and from a run', async ({ page }) => {
    test.setTimeout(300_000);
    await bootReady(page);
    await page.evaluate(() => window.__snakeWay?.goToLocation('straightaway'));
    await page.waitForTimeout(700);
    await page.evaluate(() => window.__snakeWay?.setHudVisible(false));

    // STANDING jump, at the gameplay camera: the subject is how the arc reads
    // in play, not the artwork.
    await jumpAndShoot(page, 'ascend', '135-m14c3-jump-standing-ascent', 260);
    // The apex is where §10's dead band holds the ascent's final tucked frame
    // and §11 requires no flicker. Shot as `descend` is entered, which is the
    // moment the band is crossed.
    await jumpAndShoot(page, 'descend', '136-m14c3-jump-standing-apex');
    await jumpAndShoot(page, 'descend', '137-m14c3-jump-standing-descent', 600);
    await jumpAndShoot(page, 'land', '138-m14c3-jump-standing-landed');

    // RUNNING jump at the earned ceiling: the arc the player actually makes.
    await page.evaluate(() => window.__snakeWay?.setExperienceForSpeed(100));
    await page.keyboard.down('w');
    await page.keyboard.down('Shift');
    await page.waitForFunction(
      () => (window.__snakeWay?.snapshot().speedMetresPerSecond ?? 0) > 80,
      undefined,
      { timeout: 60_000 },
    );
    await page.keyboard.down('Space');
    await page.waitForTimeout(170);
    await page.keyboard.up('Space');
    await page.waitForFunction(
      () => window.__snakeWay?.animation().requestedState === 'ascend',
      undefined,
      { timeout: 20_000 },
    );
    await page.waitForTimeout(220);
    await shoot(page, '139-m14c3-jump-running-ascent');
    // Waits for the ascent to END rather than for `descend` specifically.
    //
    // A jump taken at 100 m/s is not a controlled experiment: the road curves,
    // nothing steers for the player while airborne, and leaving the road
    // triggers the R07 reset -- after which the character is grounded at
    // kilometre zero and `descend` never arrives. Waiting for it timed out on
    // behaviour that is entirely correct.
    await page.waitForFunction(
      () => window.__snakeWay?.animation().requestedState !== 'ascend',
      undefined,
      { timeout: 20_000 },
    );
    const afterAscent = await page.evaluate(() => window.__snakeWay?.animation());
    console.log(
      `MEASURED running jump, after the ascent: state ${afterAscent?.requestedState}, ` +
        `vertical ${afterAscent?.verticalSpeedMetresPerSecond.toFixed(1)} m/s, ` +
        `altitude ${afterAscent?.altitudeMetres.toFixed(1)} m`,
    );
    await shoot(page, '140-m14c3-jump-running-apex');
    await page.waitForTimeout(500);
    await shoot(page, '141-m14c3-jump-running-descent');
    await page.keyboard.up('Shift');
    await page.keyboard.up('w');
    await page.evaluate(() => window.__snakeWay?.setHudVisible(true));
  });

  test('flight, the ki field, and the fall out of it', async ({ page }) => {
    test.setTimeout(300_000);
    await bootReady(page);
    await page.evaluate(() => window.__snakeWay?.goToLocation('straightaway'));
    await page.waitForTimeout(700);
    await page.evaluate(() => window.__snakeWay?.setHudVisible(false));
    await page.evaluate(() => window.__snakeWay?.setStamina(Number.MAX_SAFE_INTEGER));

    // Powered flight, close to the road: the aura has to read against the
    // pale ivory surface as well as against the sky.
    await page.keyboard.press('f');
    await page.keyboard.down('w');
    await page.waitForTimeout(900);
    await shoot(page, '142-m14c3-flight-low-over-road');
    await page.evaluate(() => window.__snakeWay?.setAnimation({ state: 'flight-accelerated' }));
    await page.waitForTimeout(500);
    await shoot(page, '143-m14c3-aura-near-the-road');

    // Climb, then the same two shots against the golden cloud ocean, which is
    // the background §8 singles out as the hard case for a white-blue field.
    //
    // SPACE climbs in powered flight, not Shift. Shift is `run`, and holding
    // it in flight does nothing at all -- the first version of this did that
    // and shot the "against golden clouds" frames at 0.6 m above the road,
    // which is not a cloud background. Ctrl is the descent counterpart.
    await page.keyboard.down('Space');
    await page.waitForFunction(
      () => (window.__snakeWay?.animation().altitudeMetres ?? 0) > 60,
      undefined,
      { timeout: 30_000 },
    );
    await page.keyboard.up('Space');
    await page.waitForTimeout(400);
    await shoot(page, '144-m14c3-aura-against-golden-clouds');
    await page.evaluate(() => window.__snakeWay?.setAnimation({ compositedAura: true }));
    await page.waitForTimeout(500);
    await shoot(page, '145-m14c3-aura-composited-against-clouds');
    await page.evaluate(() =>
      window.__snakeWay?.setAnimation({ state: null, compositedAura: false }),
    );
    await page.waitForTimeout(400);
    await shoot(page, '146-m14c3-flight-high-plain');

    // §11: flight to falling.
    //
    // Ctrl FIRST, to be descending before flight is cancelled. Cancelling
    // powered flight does not drop the character -- it hands him back to
    // gravity carrying whatever vertical velocity he already had. MEASURED:
    // cancelling at 67.6 m while climbing at +25.3 m/s leaves him RISING
    // ballistically and requesting `ascend`, with gravity bleeding the
    // velocity off over the next second. So "cancel flight and fall" is not a
    // thing that happens; descending first is what makes this shot the
    // transition it claims to be.
    // Ctrl is held to descend first, but NOT waited on: in testing it did not
    // reliably bring the vertical velocity negative within fifteen seconds,
    // and a staged descent is not worth an unbounded wait. The transition is
    // evidenced by the measurement in the report instead, and the state
    // actually reached is logged below rather than asserted.
    await page.keyboard.down('Control');
    await page.waitForTimeout(1200);
    await page.keyboard.press('f');
    await page.keyboard.up('Control');
    await page.keyboard.up('w');
    // Waits for flight to END, whatever it ends as, rather than for one
    // specific successor state.
    //
    // Cancelling powered flight has several legitimate outcomes depending on
    // height: a long fall (`descend`), an immediate touchdown (`land`), or a
    // fall long enough to leave the road and trigger the R07 reset, after
    // which the character is grounded at kilometre zero and the state is
    // `idle`. Waiting for `descend` alone timed out on correct behaviour. The
    // screenshot plus the state logged below is the evidence; the state is
    // reported rather than asserted because which one is right depends on
    // where the flight happened to end.
    await page.waitForFunction(
      () => window.__snakeWay?.animation().requestedState !== 'flight',
      undefined,
      { timeout: 30_000 },
    );
    const ended = await page.evaluate(() => window.__snakeWay?.animation());
    console.log(
      `MEASURED flight exit: state ${ended?.requestedState}, drawn ${ended?.drawnState}, ` +
        `vertical ${ended?.verticalSpeedMetresPerSecond.toFixed(1)} m/s, ` +
        `altitude ${ended?.altitudeMetres.toFixed(1)} m`,
    );
    await shoot(page, '147-m14c3-flight-to-falling');
    await page.evaluate(() => window.__snakeWay?.setHudVisible(true));
  });

  test('the contact shadow through a jump (§13)', async ({ page }) => {
    test.setTimeout(240_000);
    await bootReady(page);
    await page.evaluate(() => window.__snakeWay?.goToLocation('straightaway'));
    await page.waitForTimeout(700);
    await page.evaluate(() => window.__snakeWay?.setHudVisible(false));
    // A camera looking down the road from behind and above, so the shadow on
    // the surface is visible at all -- the production camera's shallow angle
    // puts it largely behind the character.
    await page.evaluate(() =>
      window.__snakeWay?.setCameraTrial({ depressionDegrees: 32, distanceMetres: 9 }),
    );
    await page.waitForTimeout(1400);
    await shoot(page, '148-m14c3-shadow-grounded');
    await page.keyboard.down('Space');
    await page.waitForTimeout(170);
    await page.keyboard.up('Space');
    await page.waitForTimeout(350);
    await shoot(page, '149-m14c3-shadow-mid-ascent');
    await page.waitForFunction(
      () => Math.abs(window.__snakeWay?.animation().verticalSpeedMetresPerSecond ?? 99) < 1.2,
      undefined,
      { timeout: 10_000 },
    );
    await shoot(page, '150-m14c3-shadow-at-apex');
    await page.evaluate(() => window.__snakeWay?.setCameraTrial(null));
    await page.evaluate(() => window.__snakeWay?.setHudVisible(true));
  });
});

/**
 * M1.4-C3 §15 — the side-by-side comparison sheet.
 *
 * Composited in the browser rather than in a script: laying the captures out
 * as HTML gives real text rendering for the labels, which a hand-rolled bitmap
 * font does not. The tiles are the in-engine PNGs captured above, unretouched
 * and unscaled apart from CSS fitting; nothing here is drawn or redrawn.
 *
 * It runs last in this file because it reads the files the tests above write,
 * and Playwright runs tests within a file in order.
 */
test.describe('M1.4-C3 contact sheet', () => {
  test('composites idle, run, ascend, descend, flight and accelerated', async ({ page }) => {
    test.setTimeout(180_000);
    const tiles: readonly { readonly file: string; readonly label: string }[] = [
      { file: '121-m14c3-state-idle.png', label: 'IDLE — A02, 1 frame' },
      { file: '122-m14c3-state-run.png', label: 'RUN — A03, 6 frames, speed curve' },
      { file: '123-m14c3-state-ascend.png', label: 'ASCEND — A04, 3 frames, one-shot 8.3 FPS' },
      { file: '124-m14c3-state-descend.png', label: 'DESCEND — A05, 1 frame, held' },
      { file: '125-m14c3-state-flight.png', label: 'FLIGHT — A06, 4 frames, loop 7 FPS' },
      {
        file: '126-m14c3-state-accelerated-independent.png',
        label: 'ACCELERATED — A06 body + A07-FX aura (preferred)',
      },
      {
        file: '127-m14c3-state-accelerated-composited.png',
        label: 'ACCELERATED — composited A07 (comparison)',
      },
      { file: '130-m14c3-ascent-frame-3-of-3.png', label: 'ASCENT frame 3 — the held apex tuck' },
    ];

    const encoded = await Promise.all(
      tiles.map(async (tile) => ({
        label: tile.label,
        data: (await readFile(`${OUTPUT_DIR}/${tile.file}`)).toString('base64'),
      })),
    );

    await page.setViewportSize({ width: 1600, height: 536 });
    await page.setContent(
      `<!doctype html><meta charset="utf-8"><style>
        body { margin: 0; background: #14101c; font-family: ui-monospace, monospace; }
        h1 { color: #f3ead9; font-size: 19px; margin: 16px 18px 4px; font-weight: 600; }
        p { color: #a79cc0; font-size: 13px; margin: 0 18px 12px; }
        .grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; padding: 0 12px 12px; }
        figure { margin: 0; background: #1e1830; border-radius: 6px; overflow: hidden; }
        /* Cropped to the character band. The full 1440x900 capture is mostly
           empty sky and two HUD strips; at a quarter width the figure would be
           about forty pixels tall and the comparison would prove nothing --
           which is the mistake M1.4-C2's first frame sheet made. */
        .crop { height: 186px; overflow: hidden; }
        img { display: block; width: 100%; height: auto; margin-top: -58px; }
        figcaption { color: #f3ead9; font-size: 12px; padding: 7px 9px; line-height: 1.35; }
      </style>
      <h1>M1.4-C3 — Goku's airborne animation states, in engine</h1>
      <p>Close inspection camera, 1440 x 900 captures. Unretouched. Walking and braking still borrow the run cycle; everything here is its own artwork.</p>
      <div class="grid">${encoded
        .map(
          (tile) =>
            `<figure><div class="crop">` +
            `<img src="data:image/png;base64,${tile.data}"></div>` +
            `<figcaption>${tile.label}</figcaption></figure>`,
        )
        .join('')}</div>`,
    );
    await page.waitForTimeout(700);
    await page.screenshot({ path: `${OUTPUT_DIR}/151-m14c3-contact-sheet-states.png` });
  });
});
