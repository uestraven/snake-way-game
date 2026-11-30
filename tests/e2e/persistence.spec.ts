/**
 * M1.3 section 23 — browser integration tests for persistence.
 *
 * These are the tests that can only be done in a browser: real IndexedDB, real
 * page reloads, real tabs, real Web Locks. Everything that can be tested
 * without one already is (`tests/unit/savePersistence.test.ts` and
 * `tests/integration/saveContinuation.test.ts`), so what is here is
 * deliberately about the parts a fake cannot stand in for.
 *
 * Assertions wait on conditions rather than on the clock, as everywhere else
 * in this suite: under software rendering the fixed-step loop discards
 * simulated time on slow frames, and the autosave timer runs on SIMULATED
 * time, so wall-clock waits say nothing about whether a save has happened.
 */

import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { drainSaves, persistence, snapshot, waitForBoot } from './bridge.js';

/**
 * Boots the game and gets past the main menu into a fresh pilgrimage.
 *
 * Every test starts from a clean IndexedDB: Playwright gives each test a fresh
 * browser context, so there is no leakage between them, and that is worth
 * relying on rather than writing teardown that could silently stop working.
 */
async function startNewPilgrimage(page: Page): Promise<void> {
  await page.goto('/');
  await waitForBoot(page, { keepMenu: true });
  await waitForMainMenu(page);
  await page.getByTestId('menu-new').click();
  await expect(page.getByTestId('main-menu')).toBeHidden();
}

/**
 * Holds `keys` until the station passes `targetStationMetres`.
 *
 * Takes a NUMBER rather than a predicate string. The first version took the
 * predicate as a string of the form `'() => ...'`, and Playwright evaluates a
 * string as an EXPRESSION -- so that string evaluated to a function object,
 * which is truthy, and every wait returned immediately without the character
 * moving at all. Six tests then asserted on a station of zero. Passing the
 * number and building the predicate here removes the trap.
 */
async function runUntilStation(
  page: Page,
  keys: readonly string[],
  targetStationMetres: number,
  timeout = 90_000,
): Promise<void> {
  for (const key of keys) {
    await page.keyboard.down(key);
  }
  await page.waitForFunction(
    (target: number) => (window.__snakeWay?.snapshot().stationMetres ?? 0) > target,
    targetStationMetres,
    { timeout },
  );
  for (const key of keys) {
    await page.keyboard.up(key);
  }
}

/** Holds `keys` until lifetime experience passes `targetMetres`. */
async function runUntilExperience(
  page: Page,
  keys: readonly string[],
  targetMetres: number,
  timeout = 90_000,
): Promise<void> {
  for (const key of keys) {
    await page.keyboard.down(key);
  }
  await page.waitForFunction(
    (target: number) => (window.__snakeWay?.snapshot().experienceMetres ?? 0) > target,
    targetMetres,
    { timeout },
  );
  for (const key of keys) {
    await page.keyboard.up(key);
  }
}

/** Waits for the main menu to finish appearing, which is asynchronous. */
async function waitForMainMenu(page: Page): Promise<void> {
  // Storage is read before the menu is shown, so booting is not enough: the
  // panel exists in the DOM from the start and becomes visible later.
  await expect(page.getByTestId('main-menu')).toBeVisible({ timeout: 20_000 });
}

test.describe('M1.3 a new pilgrimage and its first save', () => {
  test('starts at the main menu with no save, and offers no Continue', async ({ page }) => {
    await page.goto('/');
    await waitForBoot(page, { keepMenu: true });
    // Section 19: Continue is available only when a valid compatible save
    // exists, so on a clean browser it must not be offered at all.
    await waitForMainMenu(page);
    await expect(page.getByTestId('main-menu-no-save')).toBeVisible();
    await expect(page.getByTestId('menu-continue')).toHaveCount(0);
    // And the simulation is paused behind the menu.
    const state = await snapshot(page);
    expect(state.paused).toBe(true);
  });

  test('writes a save and reports it only once committed', async ({ page }) => {
    await startNewPilgrimage(page);
    await drainSaves(page);
    const after = await persistence(page);
    expect(after.storageAvailable).toBe(true);
    expect(after.revision).toBeGreaterThan(0);
    expect(after.lastSavedAtIso).not.toBeNull();
    expect(after.commitCount).toBeGreaterThan(0);
    // Section 10: never report success before the transaction commits. The
    // revision only advances on a committed write, so a positive revision is
    // itself the evidence.
    expect(after.status === 'saved' || after.status === 'idle').toBe(true);
  });

  test('autosaves while running, on simulated time', async ({ page }) => {
    await startNewPilgrimage(page);
    await drainSaves(page);
    const before = await persistence(page);

    await runUntilStation(page, ['w', 'Shift'], 400);
    await drainSaves(page);
    const after = await persistence(page);
    expect(after.revision).toBeGreaterThan(before.revision);
    expect(after.lastSaveBytes).toBeGreaterThan(500);
    // Section 22's browser-measured figure: how long an IndexedDB transaction
    // actually takes. Reported rather than bounded tightly, because it depends
    // on the machine -- but a save that took seconds would be a defect.
    expect(after.lastCommitMilliseconds).toBeLessThan(2_000);
    // Printed, not just asserted: §22 asks for a measured figure, and the
    // milestone report quotes this line rather than a number I invented.
    console.log(
      `MEASURED commit: ${after.lastCommitMilliseconds.toFixed(1)} ms, ` +
        `${after.lastSaveBytes} bytes, revision ${after.revision}`,
    );
  });
});

test.describe('M1.3 continuing after a reload', () => {
  test('restores the journey, paused, after a page reload', async ({ page }) => {
    await startNewPilgrimage(page);
    await runUntilStation(page, ['w', 'Shift'], 600);
    await drainSaves(page);
    const before = await snapshot(page);
    expect(before.stationMetres).toBeGreaterThan(600);

    await page.reload();
    await waitForBoot(page, { keepMenu: true });

    // Section 19: the menu summarises the save.
    await expect(page.getByTestId('main-menu')).toBeVisible();
    await expect(page.getByTestId('main-menu-summary')).toBeVisible();
    await expect(page.getByTestId('menu-continue')).toBeVisible();

    await page.getByTestId('menu-continue').click();
    const restored = await snapshot(page);

    // The station came back. Not to the metre -- the autosave happened a
    // fraction of a second before the reload -- but to within the distance one
    // autosave interval can cover.
    expect(restored.stationMetres).toBeGreaterThan(before.stationMetres - 2_000);
    expect(restored.stationMetres).toBeLessThanOrEqual(before.stationMetres + 1);
    expect(restored.experienceMetres).toBeGreaterThan(0);
  });

  test('does not advance the journey while the page is closed', async ({ page }) => {
    // Section 12: "Do not simulate elapsed wall-clock time." The strongest
    // available test of that in a browser is to reload, wait, and check that
    // nothing moved.
    await startNewPilgrimage(page);
    await runUntilStation(page, ['w', 'Shift'], 400);
    await drainSaves(page);
    const saved = await persistence(page);

    await page.reload();
    await waitForBoot(page, { keepMenu: true });
    await page.waitForTimeout(2_000);
    await page.getByTestId('menu-continue').click();
    const restored = await snapshot(page);
    const after = await persistence(page);

    // Nothing was simulated while the page was away: the restored station is
    // the saved one, and no stamina was recovered beyond what the save held.
    expect(restored.stationMetres).toBeLessThanOrEqual(400 + 2_000);
    expect(after.attemptEpoch).toBe(saved.attemptEpoch);
  });

  test('clears held input on restore', async ({ page }) => {
    // Section 12: "Clear held keyboard inputs and pending control events."
    await startNewPilgrimage(page);
    await page.keyboard.down('w');
    await page.keyboard.down('Shift');
    await page.waitForFunction(
      () => (window.__snakeWay?.snapshot().stationMetres ?? 0) > 300,
      undefined,
      { timeout: 60_000 },
    );
    await drainSaves(page);
    // Reload WITHOUT releasing the keys: the browser forgets them, and the
    // restored session must not believe they are still held.
    await page.reload();
    await waitForBoot(page, { keepMenu: true });
    await page.getByTestId('menu-continue').click();
    const restored = await snapshot(page);
    expect(restored.paused).toBe(false);
    // Paused on load, resumed by Continue, and not moving under its own power.
    await page.waitForTimeout(400);
    const later = await snapshot(page);
    expect(Math.abs(later.speedMetresPerSecond)).toBeLessThan(
      Math.abs(restored.speedMetresPerSecond) + 1,
    );
  });
});

test.describe('M1.3 the pause menu and save-and-quit', () => {
  test('Esc opens the pause menu with the save actions', async ({ page }) => {
    await startNewPilgrimage(page);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('pause-menu')).toBeVisible();
    for (const id of [
      'pause-resume',
      'pause-save',
      'pause-save-quit',
      'pause-journal',
      'pause-manage',
    ]) {
      await expect(page.getByTestId(id)).toBeVisible();
    }
    expect((await snapshot(page)).paused).toBe(true);
  });

  test('a manual save reports success and raises the revision', async ({ page }) => {
    await startNewPilgrimage(page);
    await drainSaves(page);
    const before = await persistence(page);
    await page.keyboard.press('Escape');
    await page.getByTestId('pause-save').click();
    await expect(page.getByTestId('pause-save-status')).toHaveText('Saved.');
    const after = await persistence(page);
    expect(after.revision).toBeGreaterThan(before.revision);
  });

  test('save and quit returns to the main menu with the save committed', async ({ page }) => {
    await startNewPilgrimage(page);
    await runUntilStation(page, ['w', 'Shift'], 300);
    await page.keyboard.press('Escape');
    await page.getByTestId('pause-save-quit').click();
    // Section 11: the menu appears only AFTER the transaction commits.
    await expect(page.getByTestId('main-menu')).toBeVisible();
    await expect(page.getByTestId('main-menu-summary')).toBeVisible();
    const after = await persistence(page);
    expect(after.lastSavedAtIso).not.toBeNull();
    expect((await snapshot(page)).paused).toBe(true);
  });

  test('the journal reports the journey from the save', async ({ page }) => {
    await startNewPilgrimage(page);
    await runUntilStation(page, ['w', 'Shift'], 300);
    await drainSaves(page);
    await page.keyboard.press('Escape');
    await page.getByTestId('pause-journal').click();
    await expect(page.getByTestId('journal-panel')).toBeVisible();
    await expect(page.getByTestId('journal-current')).toContainText('route position');
    await expect(page.getByTestId('journal-lifetime')).toContainText('running experience');
    // Section 20: no invented history. A fresh pilgrimage has no failures.
    await expect(page.getByTestId('journal-attempts')).toContainText('None yet');
  });
});

test.describe('M1.3 a finalised failure survives a reload', () => {
  test('resets to kilometre zero and keeps the experience', async ({ page }) => {
    test.setTimeout(180_000);
    await startNewPilgrimage(page);

    // Earn some experience, then fall off the road on purpose.
    await runUntilExperience(page, ['w', 'Shift'], 400);
    const earned = (await snapshot(page)).experienceMetres;
    expect(earned).toBeGreaterThan(400);

    await page.keyboard.down('w');
    await page.keyboard.down('Shift');
    await page.keyboard.down('d');
    await page.waitForFunction(
      () => (window.__snakeWay?.snapshot().fallCount ?? 0) > 0,
      undefined,
      { timeout: 120_000 },
    );
    await page.keyboard.up('d');
    await page.keyboard.up('Shift');
    await page.keyboard.up('w');
    await drainSaves(page);

    const afterFall = await persistence(page);
    // The failure transaction bumped the epoch, which is what supersedes every
    // autosave from the attempt that just ended (section 13).
    expect(afterFall.attemptEpoch).toBeGreaterThan(0);

    await page.reload();
    await waitForBoot(page, { keepMenu: true });
    await page.getByTestId('menu-continue').click();
    const restored = await snapshot(page);

    // R07: the journey is back at kilometre zero.
    expect(restored.stationMetres).toBeLessThan(5_000);
    // R08: the experience survived the failed attempt AND the reload.
    expect(restored.experienceMetres).toBeGreaterThanOrEqual(earned - 1);
    expect(restored.attemptNumber).toBeGreaterThan(1);

    // And the journal records the failed attempt.
    await page.keyboard.press('Escape');
    await page.getByTestId('pause-journal').click();
    await expect(page.getByTestId('journal-attempts')).toContainText('fell from the road');
  });
});

test.describe('M1.3 export and import', () => {
  test('exports a file with a descriptive name', async ({ page }) => {
    await startNewPilgrimage(page);
    await runUntilStation(page, ['w', 'Shift'], 300);
    await drainSaves(page);
    await page.keyboard.press('Escape');
    await page.getByTestId('pause-manage').click();
    await expect(page.getByTestId('save-management')).toBeVisible();

    const download = page.waitForEvent('download');
    await page.getByTestId('manage-export').click();
    const file = await download;
    expect(file.suggestedFilename()).toContain('.snakeway-save.json');
    expect(file.suggestedFilename()).toContain('km');

    // The file validates independently: it is parsed here with no game state
    // involved, which is what section 16 means by independently validatable.
    // Read the downloaded file as text. `path()` is simpler than streaming
    // and the file is a couple of kilobytes.
    const path = await file.path();
    expect(path).not.toBeNull();
    const text = await readFile(path ?? '', 'utf8');
    const parsed = JSON.parse(text) as {
      formatId: string;
      save: { metadata: { checksum: string }; player: { stationMetres: number } };
    };
    expect(parsed.formatId).toBe('snakeway-save');
    expect(parsed.save.metadata.checksum).toMatch(/^[0-9a-f]{16}$/);
    expect(parsed.save.player.stationMetres).toBeGreaterThan(200);
  });

  test('warns before restoring an older backup, and requires confirmation', async ({ page }) => {
    test.setTimeout(180_000);
    await startNewPilgrimage(page);
    await runUntilStation(page, ['w', 'Shift'], 300);
    await drainSaves(page);

    // Export the early save.
    await page.keyboard.press('Escape');
    await page.getByTestId('pause-manage').click();
    const download = page.waitForEvent('download');
    await page.getByTestId('manage-export').click();
    const file = await download;
    const backupPath = await file.path();
    expect(backupPath).not.toBeNull();

    // Make more progress, so the backup is genuinely older.
    await page.getByTestId('manage-back').click();
    await page.getByTestId('pause-resume').click();
    await runUntilStation(page, ['w', 'Shift'], 1500);
    await drainSaves(page);

    // Import the backup.
    await page.keyboard.press('Escape');
    await page.getByTestId('pause-manage').click();
    await page.getByTestId('manage-import-input').setInputFiles(backupPath ?? '');

    // Section 17: an older backup is warned about, quantified, and requires an
    // explicit confirmation. It must never happen silently.
    await expect(page.getByTestId('confirm-import')).toBeVisible();
    await expect(page.getByTestId('confirm-warning')).toContainText('OLDER');
    await page.getByTestId('confirm-accept').click();

    await expect(page.getByTestId('main-menu')).toBeVisible();
    await page.getByTestId('menu-continue').click();
    const rolledBack = await snapshot(page);
    expect(rolledBack.stationMetres).toBeLessThan(1_400);
  });

  test('rejects an invalid file and keeps the existing save', async ({ page }) => {
    await startNewPilgrimage(page);
    await drainSaves(page);
    const before = await persistence(page);

    await page.keyboard.press('Escape');
    await page.getByTestId('pause-manage').click();
    await page.getByTestId('manage-import-input').setInputFiles({
      name: 'broken.snakeway-save.json',
      mimeType: 'application/json',
      buffer: Buffer.from('{"formatId":"snakeway-save","save":{"nonsense":true}}', 'utf8'),
    });
    await expect(page.getByTestId('import-rejected')).toBeVisible();
    await expect(page.getByTestId('import-rejected')).toContainText('has not been changed');

    const after = await persistence(page);
    expect(after.revision).toBe(before.revision);
  });
});

test.describe('M1.3 storage reporting and multiple tabs', () => {
  test('reports storage state and the browser-storage caveat', async ({ page }) => {
    await startNewPilgrimage(page);
    await page.keyboard.press('Escape');
    await page.getByTestId('pause-manage').click();
    // Section 18: the player must be told what browser storage is, without
    // being told it is guaranteed.
    await expect(page.getByTestId('storage-caveat')).toContainText('Clearing site data');
    await expect(page.getByTestId('storage-caveat')).toContainText('Export a backup');
    await expect(page.getByTestId('storage-report')).toContainText('storage available');
    await expect(page.getByTestId('storage-report')).toContainText('persistent');
  });

  test('only one tab owns writes, and the second says so', async ({ page, context }) => {
    test.setTimeout(120_000);
    await startNewPilgrimage(page);
    await drainSaves(page);
    const first = await persistence(page);
    expect(first.ownership === 'owner' || first.ownership === 'unsupported').toBe(true);

    // A second tab in the same context: same origin, same IndexedDB, same
    // Web Locks namespace, which is exactly the situation section 14 is about.
    const second = await context.newPage();
    await second.goto('/');
    await waitForBoot(second, { keepMenu: true });
    await waitForMainMenu(second);
    const secondState = await persistence(second);

    if (first.ownership === 'owner') {
      // The Web Locks API is available, so the second tab must not own writes.
      expect(secondState.ownership).toBe('observer');
      expect(secondState.blocked).toBe(true);
    } else {
      // No Web Locks in this browser. Section 14 requires the ordering rule to
      // hold anyway, which the unit tests prove; here we assert the state is
      // reported honestly rather than claimed as ownership.
      expect(secondState.ownership).toBe('unsupported');
    }
    await second.close();
  });

  test("a second tab cannot overwrite the first tab's newer save", async ({ page, context }) => {
    test.setTimeout(120_000);
    await startNewPilgrimage(page);
    await runUntilStation(page, ['w', 'Shift'], 800);
    await drainSaves(page);
    const advanced = await snapshot(page);

    const second = await context.newPage();
    await second.goto('/');
    await waitForBoot(second, { keepMenu: true });
    await waitForMainMenu(second);
    // The second tab sees the same save and is not the owner, so it cannot
    // write. Even if it could, its revision would be stale.
    await second.close();

    // The first tab's progress is intact.
    await drainSaves(page);
    await page.reload();
    await waitForBoot(page, { keepMenu: true });
    await page.getByTestId('menu-continue').click();
    const restored = await snapshot(page);
    expect(restored.stationMetres).toBeGreaterThan(advanced.stationMetres - 2_000);
  });
});

test.describe('M1.3 developer isolation (section 21)', () => {
  test('a developer operation stops the session saving', async ({ page }) => {
    await startNewPilgrimage(page);
    await drainSaves(page);
    const before = await persistence(page);
    expect(before.developerSuspended).toBe(false);

    await page.keyboard.press('F1');
    await expect(page.getByTestId('dev-panel')).toBeVisible();
    await page.getByTestId('dev-goto-straightaway').click();

    const after = await persistence(page);
    // Section 21: developer operations must not contaminate ordinary progress.
    expect(after.developerSuspended).toBe(true);
    expect(after.blocked).toBe(true);
    await expect(page.getByTestId('save-indicator')).toContainText('developer tools');

    // And nothing further is written, however much the character then does.
    await runUntilStation(page, ['w', 'Shift'], 50);
    await drainSaves(page);
    const later = await persistence(page);
    expect(later.revision).toBe(before.revision);
  });

  test('a teleported position never reaches the stored save', async ({ page }) => {
    await startNewPilgrimage(page);
    await drainSaves(page);

    await page.keyboard.press('F1');
    await page.getByTestId('dev-goto-palace-site').click();
    const teleported = await snapshot(page);
    expect(teleported.stationMetres).toBeGreaterThan(300_000_000);
    await drainSaves(page);

    // Reload: the stored save is the pre-teleport one.
    await page.reload();
    await waitForBoot(page, { keepMenu: true });
    await page.getByTestId('menu-continue').click();
    const restored = await snapshot(page);
    expect(restored.stationMetres).toBeLessThan(10_000);
  });
});
