/**
 * Entry point. Wires the simulation, renderer, input and developer tools, and
 * drives the fixed-timestep loop from requestAnimationFrame.
 *
 * Division of responsibility: everything the simulation needs is computed from
 * fixed steps and the input snapshot. The render loop may run at any rate; it
 * only decides how often `FixedTimestepLoop.advance` is called.
 *
 * Developer-tools isolation (M0.1 §11): the developer panel, the speed
 * fixtures and the `window.__snakeWay` debug bridge are all behind
 * `DEVTOOLS_ENABLED`, which a production build replaces with a literal
 * `false`. The developer module is reached through a DYNAMIC import inside
 * that branch, so the bundler drops it entirely rather than merely never
 * calling it. `npm run check:production` asserts that.
 */

import {
  cloneConfig,
  DEFAULT_CONFIG,
  DEFAULT_WORLD_SEED,
  ROUTE_LENGTH_METRES,
  WORLD_GENERATION_VERSION,
  type GameConfig,
} from './config/GameConfig.js';
import { FixedTimestepLoop } from './core/GameLoop.js';
import { InputManager } from './core/InputManager.js';
import { Simulation } from './core/Simulation.js';
import { DEVTOOLS_ENABLED } from './devtools/devtoolsEnabled.js';
import { hashSeedString } from './core/Rng.js';
import { steeringSensitivityAt } from './player/PlayerPhysics.js';
import { formationForStation } from './world/Formations.js';
import { loadRouteManifest } from './world/RouteManifestLoader.js';
import { Renderer } from './rendering/Renderer.js';
import { Hud } from './ui/Hud.js';
import { GameMenus, type SaveSummary, type StorageReport } from './ui/Menus.js';
import { SaveIndicator } from './ui/SaveIndicator.js';
import { IndexedDbSaveRepository } from './persistence/IndexedDbSaveRepository.js';
import { InMemorySaveRepository, type SaveRepository } from './persistence/SaveRepository.js';
import { SaveManager } from './persistence/SaveManager.js';
import { SessionCoordinator } from './persistence/SessionCoordinator.js';
import { SessionOwnership } from './persistence/SessionOwnership.js';
import { assessCompatibility, migrateSaveRecord } from './persistence/SaveCompatibility.js';
import { describeProblems, validateSaveRecord } from './persistence/SaveValidator.js';
import { restoreSave } from './persistence/SaveSerializer.js';
import {
  buildSaveFile,
  compareToCurrent,
  parseSaveFile,
  serialiseSaveFile,
  suggestedFilename,
} from './persistence/SaveTransfer.js';
import type { SaveRecord, SaveWorldIdentity } from './persistence/SaveSchema.js';
import { worldIdentityHash } from './world/RouteManifest.js';

/** Test and tooling bridge. Read-only use only; not a gameplay API. */
export interface SnakeWayDebugBridge {
  readonly simulation: Simulation;
  readonly renderer: Renderer;
  readonly loop: FixedTimestepLoop;
  readonly input: InputManager;
  getConfig(): GameConfig;
  isPaused(): boolean;
  setPaused(paused: boolean): void;
  snapshot(): Record<string, unknown>;
  /**
   * Sets stamina directly, for tests that need an empty or full bar.
   *
   * A write, unlike everything else on this bridge, and deliberately narrow:
   * the alternative is a test that runs for 16 simulated minutes to empty the
   * bar by running. It is developer-only code and a production build does not
   * contain it.
   */
  setStamina(units: number): void;
  /** Persistence state, for the M1.3 browser tests. Read-only. */
  persistence(): {
    readonly status: string;
    readonly statusDetail: string;
    readonly revision: number;
    readonly attemptEpoch: number;
    readonly lastSavedAtIso: string | null;
    readonly blocked: boolean;
    readonly developerSuspended: boolean;
    readonly ownership: string;
    readonly storageAvailable: boolean;
    readonly lastSaveBytes: number;
    readonly lastCommitMilliseconds: number;
    readonly commitCount: number;
    readonly menuVisible: boolean;
  };
  /** Awaits every queued write. Lets a test assert on a committed state. */
  drainSaves(): Promise<void>;
}

declare global {
  var __snakeWay: SnakeWayDebugBridge | undefined;
}

function resolveSeed(): string {
  const params = new URLSearchParams(globalThis.location?.search ?? '');
  const seed = params.get('seed');
  return seed !== null && seed.length > 0 ? seed : DEFAULT_WORLD_SEED;
}

function boot(): void {
  const canvas = document.getElementById('viewport');
  const overlay = document.getElementById('overlay');
  const pauseOverlay = document.getElementById('pause-overlay');
  if (!(canvas instanceof HTMLCanvasElement) || overlay === null || pauseOverlay === null) {
    throw new Error('Expected #viewport, #overlay and #pause-overlay in the document');
  }

  const baseConfig: GameConfig = cloneConfig(DEFAULT_CONFIG);
  let config: GameConfig = baseConfig;
  const simulation = new Simulation(resolveSeed(), config);

  /**
   * Cross-section collision on the generated route (M1 section 12).
   *
   * Loaded asynchronously and installed when it arrives. Until then the game
   * is fully playable with collision against the chunk window, which is every
   * surface a player can reach in the first seconds of a session; what the
   * table adds is road that is near in space but far along the route, and a
   * player cannot be airborne over such a place before this resolves.
   *
   * A missing or mismatched manifest is reported, not fatal. The HUD shows
   * which state the world is in.
   */
  const worldSeedWord = hashSeedString(resolveSeed());
  let devPanelTick: () => void = () => {};
  let manifestStatus = 'loading...';
  /**
   * The world a save is bound to (M1.3 section 8).
   *
   * The manifest identity is filled in once the manifest loads; the rest is
   * known synchronously, because it is a function of the seed and the config.
   * A save written before the manifest arrives therefore carries an empty
   * manifest identity, which `assessCompatibility` treats as a reportable
   * difference rather than a mismatch -- the manifest is a derived index and
   * the world identity is the authority.
   */
  let worldIdentity: SaveWorldIdentity = {
    generationVersion: WORLD_GENERATION_VERSION,
    worldSeed: resolveSeed(),
    worldIdentityHash: worldIdentityHash(resolveSeed(), WORLD_GENERATION_VERSION, config.route),
    manifestIdentity: '',
  };
  void (async () => {
    const loaded = await loadRouteManifest(resolveSeed(), config.route);
    if (loaded === null) {
      manifestStatus = 'absent (run npm run build:manifest) — no cross-section collision';
      return;
    }
    if (!loaded.verification.ok) {
      manifestStatus = `MISMATCHED: ${loaded.verification.problems.join('; ')}`;
      return;
    }
    simulation.world.setProximityIndex(loaded.foreignChunkIndex);
    manifestStatus = `${loaded.manifest.proximityPairs.length} pairs, identity ${loaded.manifest.contentHash}`;
    worldIdentity = { ...worldIdentity, manifestIdentity: loaded.manifest.contentHash };
  })();

  let renderer: Renderer;
  try {
    renderer = new Renderer(canvas, simulation, config);
  } catch (error) {
    const message = document.createElement('div');
    message.className = 'hud';
    message.dataset.testid = 'webgl-error';
    message.textContent = `WebGL initialisation failed: ${String(error)}`;
    overlay.appendChild(message);
    throw error;
  }

  const hud = new Hud(overlay);
  const loop = new FixedTimestepLoop(config.simulation);

  const setPaused = (paused: boolean): void => {
    loop.setPaused(paused);
    simulation.state.paused = paused;
    pauseOverlay.hidden = !paused;
    if (paused) {
      input.clearHeldInputs('paused');
    }
  };

  const input = new InputManager({
    onPauseToggle: () => {
      // Esc opens the pause MENU now rather than only pausing: section 11
      // asks for a functional pause menu, and a pause with no menu would
      // leave Save and Save-and-quit unreachable.
      if (menus.anyVisible) {
        menus.hideAll();
        setPaused(false);
        return;
      }
      setPaused(true);
      menus.showPauseMenu();
      // Refresh so the journal and the save status describe now, not the last
      // manual save.
      void refreshSummary();
    },
  });
  const detachInput = input.attach(window);

  /**
   * Mouse wheel adjusts the running-speed target (M1.1 section 9).
   *
   * The brief suggests the wheel, and it is bound here rather than inside the
   * InputManager because the wheel is a pointer event rather than a key, and
   * because the camera may want it later -- keeping it at the composition root
   * makes the conflict visible when that happens. The bracket keys are bound
   * in the InputManager and do the same thing, so the wheel is never the only
   * way to use the feature.
   *
   * `passive: false` and `preventDefault` stop the page scrolling.
   */
  const onWheel = (event: WheelEvent): void => {
    if (event.deltaY === 0) {
      return;
    }
    event.preventDefault();
    input.adjustRunTarget(event.deltaY < 0 ? 1 : -1);
  };
  window.addEventListener('wheel', onWheel, { passive: false });

  const applyConfig = (next: GameConfig): void => {
    config = next;
    simulation.config = next;
    renderer.setConfig(next);
  };

  /** Set by the developer panel when a speed fixture is active. */
  let fixtureLabel: string | null = null;
  let refreshDevPanel: () => void = () => undefined;

  if (DEVTOOLS_ENABLED) {
    void (async () => {
      const { DevPanel } = await import('./devtools/DevPanel.js');
      const devPanel = new DevPanel({
        simulation,
        renderer,
        container: overlay,
        baseConfig,
        getConfig: () => config,
        setConfig: applyConfig,
        setFixtureLabel: (label) => {
          fixtureLabel = label;
        },
        // Section 21: developer operations must not contaminate the player's
        // persistent progress. The moment one happens, this session stops
        // saving -- for the rest of the session, because there is no way back
        // to a state that is purely the result of play. A reload starts clean
        // from the last legitimate save.
        onDeveloperStateChange: (operation) => {
          manager.suspendForDeveloperUse(operation);
        },
      });
      refreshDevPanel = () => devPanel.refresh();
      // The route inspector describes where the player IS, so it has to
      // refresh as they move, not only when a config value changes.
      devPanelTick = () => devPanel.refreshLive();
      window.addEventListener('keydown', (event) => {
        if (event.code === 'F1') {
          event.preventDefault();
          devPanel.toggle();
        }
      });
    })();
  }

  // F2 switches the HUD between the gameplay rows and the full technical
  // readout (M1.2 section 22). Not developer-only: the technical rows report
  // production simulation state, and a player who wants to see their curvature
  // and braking distance is welcome to.
  window.addEventListener('keydown', (event) => {
    if (event.code === 'F2') {
      event.preventDefault();
      hud.toggleTechnical();
    }
  });

  // ---- persistence (M1.3) --------------------------------------------------
  //
  // The session starts PAUSED behind the main menu, and nothing is written
  // until the player either continues a save or starts a new pilgrimage.
  // Section 12: "After loading, the simulation must remain paused until the
  // player explicitly resumes."
  const PROFILE_ID = 'default';
  const indexedDbRepository = new IndexedDbSaveRepository();
  let repository: SaveRepository = indexedDbRepository;
  let storageReport: StorageReport = {
    persistent: null,
    usageBytes: null,
    quotaBytes: null,
    available: true,
    detail: 'checking',
  };

  const saveIndicator = new SaveIndicator(overlay);

  const manager = new SaveManager({
    repository,
    profileId: PROFILE_ID,
    world: worldIdentity,
    gameVersion: WORLD_GENERATION_VERSION.toString(),
    events: {
      onStatus: (status, detail) => saveIndicator.set(status, detail),
      onFailureUncommitted: (detail) => {
        // Section 13: prevent ambiguous continuation. The session stops.
        setPaused(true);
        menus.showPauseMenu();
        saveIndicator.set('blocked', `the failed attempt could not be recorded — ${detail}`);
      },
      onOwnershipLost: () => {
        setPaused(true);
        menus.showPauseMenu();
      },
    },
  });

  const coordinator = new SessionCoordinator({
    simulation,
    manager,
    config: () => config,
  });

  const ownership = new SessionOwnership(PROFILE_ID, {
    onStateChange: (state, detail) => {
      manager.setOwnsWrites(state === 'owner' || state === 'unsupported');
      if (state === 'observer') {
        saveIndicator.set('blocked', detail);
      }
    },
  });

  /** The save the main menu is describing, and the history behind it. */
  let currentSummary: SaveSummary | null = null;

  async function readStorageReport(): Promise<StorageReport> {
    const available = await repository.isAvailable();
    const usage = await repository.estimateUsage();
    let persistent: boolean | null = null;
    const storage = globalThis.navigator?.storage;
    if (storage?.persisted !== undefined) {
      try {
        persistent = await storage.persisted();
      } catch {
        persistent = null;
      }
    }
    return {
      persistent,
      usageBytes: usage.usageBytes,
      quotaBytes: usage.quotaBytes,
      available,
      detail: available ? 'IndexedDB' : 'IndexedDB is unavailable in this context',
    };
  }

  /**
   * Loads the stored save and decides whether it can be continued.
   *
   * Four outcomes, and none of them is "load it and hope": absent, valid,
   * invalid (with recovery attempted), or incompatible (retained and
   * explained).
   */
  async function refreshSummary(): Promise<void> {
    storageReport = await readStorageReport();
    menus.setStorage(storageReport);

    // During a SESSION, the summary describes the live journey.
    //
    // The journal reads it, and section 20 asks the journal for the current
    // journey -- so using the stored record would show the player figures
    // from their last manual save. Autosaves do not refresh this, so the lag
    // could be the whole session. The stored record is still the right thing
    // at the main menu, where it is what Continue would load.
    if (sessionStarted) {
      const history = await repository.attemptHistory(PROFILE_ID).catch(() => []);
      currentSummary = {
        record: coordinator.captureForExport(),
        history,
        blockedReason: null,
      };
      menus.setSummary(currentSummary);
      return;
    }
    if (!storageReport.available) {
      // Section 18: never present an unsaved session as persistent. The
      // in-memory repository keeps the session playable and the menu says
      // plainly that nothing will be kept.
      repository = new InMemorySaveRepository();
      currentSummary = null;
      menus.setSummary(null);
      return;
    }

    const stored = await repository.load(PROFILE_ID).catch(() => null);
    if (stored === null) {
      currentSummary = null;
      menus.setSummary(null);
      return;
    }

    const history = await repository.attemptHistory(PROFILE_ID).catch(() => []);
    const candidates: SaveRecord[] = [stored.record, ...stored.recovery];
    for (const [index, candidate] of candidates.entries()) {
      const validation = validateSaveRecord(candidate, {
        maximumStamina: config.stamina.maximum,
        sectionCount: simulation.world.sections.length,
      });
      if (!validation.valid) {
        continue;
      }
      const compatibility = assessCompatibility(candidate, worldIdentity);
      if (
        compatibility.verdict === 'world-mismatch' ||
        compatibility.verdict === 'schema-too-new'
      ) {
        currentSummary = {
          record: candidate,
          history,
          blockedReason: compatibility.message,
        };
        menus.setSummary(currentSummary);
        return;
      }
      if (compatibility.verdict === 'migratable') {
        const migrated = migrateSaveRecord(
          JSON.parse(JSON.stringify(candidate)) as Record<string, unknown>,
        );
        if (!migrated.ok) {
          continue;
        }
        const revalidated = validateSaveRecord(migrated.record, {
          maximumStamina: config.stamina.maximum,
        });
        if (!revalidated.valid) {
          continue;
        }
        currentSummary = {
          record: migrated.record as unknown as SaveRecord,
          history,
          blockedReason: null,
        };
        menus.setSummary(currentSummary);
        return;
      }
      currentSummary = {
        record: candidate,
        history,
        // A recovery copy is usable, and the player is told that is what it
        // is: section 15 requires recovery to be explicit rather than silent.
        blockedReason: null,
      };
      if (index > 0) {
        saveIndicator.set(
          'failed',
          `the latest save was unreadable; recovered the previous one (${index} back)`,
        );
      }
      menus.setSummary(currentSummary);
      return;
    }

    // Nothing was usable. Section 15: never silently delete an unrecoverable
    // save. It is retained and reported.
    const validation = validateSaveRecord(stored.record, {
      maximumStamina: config.stamina.maximum,
    });
    currentSummary = {
      record: stored.record,
      history,
      blockedReason:
        'Your save could not be read: ' +
        `${describeProblems(validation.problems)}. It has been kept and can be exported.`,
    };
    menus.setSummary(currentSummary);
  }

  /**
   * True once the player has continued a save or started a pilgrimage.
   *
   * Export needs to know. A session in progress should export the journey AS
   * IT IS, not the last state that happened to be written -- the first
   * version exported `currentSummary`, which is only refreshed on a save, so
   * exporting after running 300 m produced a file at kilometre zero. A browser
   * test caught it, and the same bug made the older-backup comparison
   * meaningless because both exports were identical.
   *
   * At the main menu there is no session, and the live simulation is a fresh
   * zeroed state, so the stored record is the right thing to export there.
   */
  let sessionStarted = false;

  async function downloadCurrentSave(): Promise<void> {
    // A live session exports its current state; the menu exports what is
    // stored. Capturing does not modify gameplay state (section 16): it is the
    // same frozen snapshot an autosave takes.
    const record = sessionStarted
      ? coordinator.captureForExport()
      : (currentSummary?.record ?? coordinator.captureForExport());
    // Read the history now rather than using the summary's copy, which is
    // only as fresh as the last refresh and would miss a failure recorded
    // since.
    const history = await repository.attemptHistory(PROFILE_ID).catch(() => []);
    const now = new Date();
    const text = serialiseSaveFile(buildSaveFile(record, history, now.toISOString()));
    const blob = new Blob([text], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = suggestedFilename(record, now);
    link.click();
    URL.revokeObjectURL(url);
  }

  async function importSaveFile(file: File): Promise<void> {
    const text = await file.text();
    const parsed = parseSaveFile(text, {
      maximumStamina: config.stamina.maximum,
      routeLengthMetres: ROUTE_LENGTH_METRES,
    });
    if (!parsed.ok) {
      menus.showImportRejection(
        `${parsed.rejection}: ${parsed.detail}` +
          (parsed.problems === undefined ? '' : ` (${describeProblems(parsed.problems)})`),
      );
      return;
    }
    const compatibility = assessCompatibility(parsed.file.save, worldIdentity);
    if (compatibility.verdict === 'world-mismatch' || compatibility.verdict === 'schema-too-new') {
      menus.showImportRejection(compatibility.message);
      return;
    }
    // Compare against what is STORED, read now -- not against `currentSummary`.
    //
    // The summary is only refreshed on a manual save and at boot, so during a
    // session it lags behind the autosaves. Comparing against it meant a
    // backup was measured against a stale record: in the browser test it was
    // measured against the station-zero record written at New pilgrimage, so a
    // backup from 300 m looked NEWER than the current save and section 17's
    // warning never appeared. Reading storage here is the question the player
    // is actually asking -- "is this older than my save?" -- and it does not
    // depend on when anything was last refreshed.
    const storedNow = await repository.load(PROFILE_ID).catch(() => null);
    const comparison = compareToCurrent(parsed.file.save, storedNow?.record ?? null);
    const summary = parsed.summary;
    menus.showImportConfirmation({
      lines: [
        `Route position: ${(summary.routePositionMetres / 1000).toFixed(3)} km`,
        `Lifetime experience: ${(summary.experienceMetres / 1000).toFixed(3)} km`,
        `Attempt #${summary.attemptNumber}, save revision ${summary.revision}`,
        `Saved: ${summary.savedAtIso}`,
        `World: ${summary.worldSeed} (${summary.worldIdentityHash})`,
        `Failed attempts in this backup: ${summary.attemptHistoryCount}`,
      ],
      warning: comparison.age === 'older' ? comparison.message : null,
      onConfirm: () => {
        void (async () => {
          // An import ENDS the live session, and must do so before the write.
          //
          // Two things went wrong when it did not. The session's queued
          // autosaves carry a revision stamped from the pre-import save, so
          // one landing after the replace would beat the restored record on
          // the ordering rule and silently undo the restore; draining first
          // closes that window. And `refreshSummary` describes the LIVE
          // journey while a session is running, so it rebuilt the summary
          // from the running simulation -- Continue then reloaded the state
          // the player had just asked to roll back. Clearing the flag makes
          // the summary read storage, which is what Continue will load.
          setPaused(true);
          await coordinator.drain();
          sessionStarted = false;
          const outcome = await repository.replaceProfile(
            parsed.file.save,
            parsed.file.attemptHistory,
          );
          if (!outcome.committed) {
            // Section 17: preserve the current save if import fails -- and
            // the live session with it. Nothing was written, so the journey
            // in memory is still the journey, and the summary must describe
            // it again.
            sessionStarted = true;
            menus.showImportRejection(
              `The import could not be written (${outcome.rejection}: ${outcome.detail}). ` +
                'Your existing save has not been changed.',
            );
            return;
          }
          await refreshSummary();
          menus.showMainMenu();
        })();
      },
      onCancel: () => menus.showSaveManagement(() => menus.showMainMenu()),
    });
  }

  /** Puts a validated record into the live simulation and starts paused. */
  function continueFromSave(record: SaveRecord): void {
    const result = restoreSave(record, simulation.state, config);
    simulation.restoreAnchor(result.anchor.sectionIndex, result.anchor.chunkIndex);
    manager.adoptLoadedSave(record);
    coordinator.resynchronise();
    // Section 12: clear held input and pending control events. A key the
    // player is not holding must not still be held after a reload.
    input.clearHeldInputs('restored from a save');
    setPaused(true);
    renderer.render(0, 0);
  }

  const menus = new GameMenus(overlay, {
    onContinue: () => {
      const record = currentSummary?.record;
      if (record === undefined) {
        return;
      }
      continueFromSave(record);
      sessionStarted = true;
      menus.hideAll();
      setPaused(false);
    },
    onNewPilgrimage: () => {
      simulation.resetPrototype();
      manager.beginNewPilgrimage();
      coordinator.resynchronise();
      sessionStarted = true;
      input.clearHeldInputs('new pilgrimage');
      void manager.saveNow(simulation.state, simulation.anchor).then(() => {
        void refreshSummary();
      });
      setPaused(false);
    },
    onExport: () => {
      void downloadCurrentSave();
    },
    onImport: (file) => importSaveFile(file),
    onDeleteSave: async () => {
      await repository.deleteProfile(PROFILE_ID);
      await refreshSummary();
    },
    onRequestPersistentStorage: async () => {
      const storage = globalThis.navigator?.storage;
      if (storage?.persist === undefined) {
        return false;
      }
      try {
        const granted = await storage.persist();
        storageReport = await readStorageReport();
        menus.setStorage(storageReport);
        return granted;
      } catch {
        return false;
      }
    },
    onResume: () => setPaused(false),
    onSave: async () => {
      const outcome = await coordinator.saveNow();
      await refreshSummary();
      return outcome;
    },
    onSaveAndQuit: async () => {
      setPaused(true);
      sessionStarted = false;
      const outcome = await coordinator.saveNow();
      await coordinator.drain();
      if (outcome.committed) {
        await refreshSummary();
      }
      return outcome;
    },
  });

  void (async () => {
    // PAUSE FIRST.
    //
    // Section 12: "the simulation must remain paused until the player
    // explicitly resumes". The main menu appears only after storage has been
    // read, which is asynchronous, so without this the simulation runs behind
    // the menu for however long that takes -- and a browser test caught it
    // reporting `paused: false` at the main menu. Nothing visible moves,
    // because the menu covers the viewport, which is exactly why it would have
    // been easy to miss.
    setPaused(true);
    const owned = await ownership.claim();
    // Apply the RESOLVED state rather than relying on the change event.
    //
    // `onStateChange` only fires on a change, and `observer` is the initial
    // value -- so a second tab that resolves to `observer` never fired it and
    // the manager still believed it owned writes. The ordering rule would have
    // rejected its writes anyway, so no save could be lost, but the player
    // would have had no warning that the pilgrimage was open elsewhere, which
    // section 14 requires. A browser test caught it.
    manager.setOwnsWrites(owned === 'owner' || owned === 'unsupported');
    await refreshSummary();
    menus.showMainMenu();
  })();

  /**
   * Best-effort save when the page is being hidden or closed (section 11).
   *
   * `visibilitychange` to `hidden` is the last reliably delivered event, and
   * even then an asynchronous IndexedDB transaction may not complete before
   * the process is gone. So this is explicitly best-effort and the
   * documentation says so rather than claiming close-time persistence.
   */
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && !loop.isPaused) {
      void coordinator.saveNow();
    }
  });
  window.addEventListener('pagehide', () => {
    if (!loop.isPaused) {
      void coordinator.saveNow();
    }
  });

  window.addEventListener('resize', () => renderer.resize());

  // Returning to a hidden tab must not replay the elapsed wall-clock time.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      loop.discardPendingTime();
      lastFrameMs = performance.now();
    }
  });

  let lastFrameMs = performance.now();
  let fpsAccumulator = 0;
  let fpsFrames = 0;
  let renderFps = 0;
  let hudAccumulator = 0;

  const frame = (nowMs: number): void => {
    const frameDeltaSeconds = Math.min(0.5, Math.max(0, (nowMs - lastFrameMs) / 1000));
    lastFrameMs = nowMs;

    simulation.setInput(input.snapshot);
    const stepsBefore = loop.stats.totalSteps;
    loop.advance(frameDeltaSeconds, (fixedDeltaSeconds) => simulation.step(fixedDeltaSeconds));

    // Persistence runs AFTER the fixed steps and before rendering, so a
    // snapshot is always taken at a step boundary (section 7). The time it is
    // given is SIMULATED -- steps actually run times the fixed step -- so a
    // slow or suspended frame cannot advance the autosave timer.
    const simulatedThisFrame = (loop.stats.totalSteps - stepsBefore) * loop.fixedStepSeconds;
    if (simulatedThisFrame > 0) {
      coordinator.afterFrame(simulatedThisFrame);
    }

    renderer.render(loop.stats.interpolationAlpha, frameDeltaSeconds);

    fpsAccumulator += frameDeltaSeconds;
    fpsFrames += 1;
    if (fpsAccumulator >= 0.5) {
      renderFps = fpsFrames / fpsAccumulator;
      fpsAccumulator = 0;
      fpsFrames = 0;
    }

    hudAccumulator += frameDeltaSeconds;
    if (hudAccumulator >= 0.1) {
      hudAccumulator = 0;
      devPanelTick();
      hud.update({
        simulation,
        config,
        manifestStatus,
        runTargetMetresPerSecond: simulation.state.player.runTargetMetresPerSecond,
        formationLabel: formationForStation(
          worldSeedWord,
          simulation.state.player.stationMetres,
          config.route,
        ).label,
        loopStats: loop.stats,
        rendererStats: renderer.stats,
        renderFps,
        simulationHz: 1 / loop.fixedStepSeconds,
        paused: loop.isPaused,
        inputClearedCount: input.inputClearedCount,
        lastInputClearReason: input.lastInputClearReason,
        cameraSettings: renderer.cameraSettings,
        fixtureLabel,
        spriteDiagnostics: renderer.spriteDiagnostics,
      });
      refreshDevPanel();
    }

    requestAnimationFrame(frame);
  };

  if (DEVTOOLS_ENABLED) {
    globalThis.__snakeWay = {
      simulation,
      renderer,
      loop,
      input,
      getConfig: () => config,
      isPaused: () => loop.isPaused,
      setPaused,
      persistence: () => ({
        status: manager.status,
        statusDetail: manager.statusMessage,
        revision: manager.revision,
        attemptEpoch: manager.attemptEpoch,
        lastSavedAtIso: manager.lastSavedAtIso,
        blocked: manager.isBlocked,
        developerSuspended: manager.isDeveloperSuspended,
        ownership: ownership.state,
        storageAvailable: storageReport.available,
        lastSaveBytes: manager.metrics.lastSaveBytes,
        lastCommitMilliseconds: manager.metrics.lastCommitMilliseconds,
        commitCount: manager.metrics.commitCount,
        menuVisible: menus.anyVisible,
      }),
      drainSaves: () => coordinator.drain(),
      setStamina: (units: number) => {
        // A developer write, like every other: it stops this session saving.
        manager.suspendForDeveloperUse('set stamina directly');
        simulation.state.player.staminaUnits = Math.max(0, Math.min(config.stamina.maximum, units));
      },
      snapshot: () => ({
        tick: simulation.state.tick,
        paused: loop.isPaused,
        movementState: simulation.state.player.movementState,
        speedMetresPerSecond: simulation.state.player.speedMetresPerSecond,
        stationMetres: simulation.state.player.stationMetres,
        lateralMetres: simulation.state.player.lateralMetres,
        heightMetres: simulation.state.player.heightMetres,
        grounded: simulation.state.player.grounded,
        routePositionMetres: simulation.state.distances.routePositionMetres,
        actualMovementMetres: simulation.state.distances.actualMovementMetres,
        lifetimeRunningMetres: simulation.state.distances.lifetimeRunningMetres,
        furthestRoutePositionMetres: simulation.state.distances.furthestRoutePositionMetres,
        attemptNumber: simulation.state.attemptNumber,
        fallCount: simulation.state.fallCount,
        resetCount: simulation.resetCount,
        rebaseCount: simulation.floatingOrigin.rebaseCount,
        anchorChunkIndex: simulation.floatingOrigin.anchorChunkIndex,
        totalSteps: loop.stats.totalSteps,
        substeps: simulation.lastSubstepCount,
        inputClearedCount: input.inputClearedCount,
        worldSeed: simulation.route.worldSeed,
        routeLabel: simulation.route.label,
        routeLengthMetres: simulation.route.lengthMetres,
        halfWidthMetres: simulation.route.halfWidthAtStation(simulation.state.player.stationMetres),
        runSpeedMetresPerSecond: config.movement.runSpeedMetresPerSecond,
        cameraLookAheadMetres: renderer.cameraSettings.lookAheadMetres,
        cameraFarPlaneMetres: renderer.cameraSettings.farPlaneMetres,
        spriteDirectionCount: renderer.spriteDiagnostics?.directionCount ?? null,
        // M0.2 additions.
        sectionCount: simulation.world.sections.length,
        sectionIndex: simulation.state.player.sectionIndex,
        airborneCartesian: simulation.state.player.airborneCartesian,
        jumpArmed: simulation.state.player.jumpArmed,
        experienceMetres: simulation.state.progression.experienceMetres,
        attemptExperienceMetres: simulation.state.progression.attemptExperienceMetres,
        eligibleRunningMetres: simulation.state.progression.eligibleRunningMetres,
        maxRunSpeedMetresPerSecond: simulation.state.progression.maxRunSpeedMetresPerSecond,
        // M1.1 additions.
        runTargetMetresPerSecond: simulation.state.player.runTargetMetresPerSecond,
        steeringSensitivity: steeringSensitivityAt(
          simulation.state.player.speedMetresPerSecond,
          config.movement,
        ),
        // M1.2 additions.
        staminaUnits: simulation.state.player.staminaUnits,
        flying: simulation.state.player.flying,
        attemptFailed: simulation.state.player.attemptFailed,
        poweredFlightMetres: simulation.state.distances.poweredFlightMetres,
        flightActivations: simulation.state.distances.flightActivations,
        flightRecoveries: simulation.state.distances.flightRecoveries,
        roadElevationMetres: simulation.roadElevationMetres,
        cloudRelativeAltitudeMetres: simulation.cloudRelativeAltitudeMetres,
        successfulLandings: simulation.state.distances.successfulLandings,
        crossSectionJumps: simulation.state.distances.crossSectionJumps,
        failedJumps: simulation.state.distances.failedJumps,
        bypassedForwardMetres: simulation.state.distances.bypassedForwardMetres,
        bypassedBackwardMetres: simulation.state.distances.bypassedBackwardMetres,
        localPosition: {
          x: simulation.currentPose.x,
          y: simulation.currentPose.y,
          z: simulation.currentPose.z,
        },
      }),
    };
  }

  window.removeEventListener('wheel', onWheel);
  window.addEventListener('beforeunload', () => {
    detachInput();
    renderer.dispose();
  });

  requestAnimationFrame(frame);
}

boot();
