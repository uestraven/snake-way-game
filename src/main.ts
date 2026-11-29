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
    onPauseToggle: () => setPaused(!loop.isPaused),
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
    loop.advance(frameDeltaSeconds, (fixedDeltaSeconds) => simulation.step(fixedDeltaSeconds));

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
      setStamina: (units: number) => {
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
