/**
 * Entry point. Wires the simulation, renderer, input and developer tools, and
 * drives the fixed-timestep loop from requestAnimationFrame.
 *
 * Division of responsibility: everything the simulation needs is computed from
 * fixed steps and the input snapshot. The render loop may run at any rate; it
 * only decides how often `FixedTimestepLoop.advance` is called.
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
import { DevPanel } from './devtools/DevPanel.js';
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

  let config: GameConfig = cloneConfig(DEFAULT_CONFIG);
  const simulation = new Simulation(resolveSeed(), config);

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

  const devPanel = new DevPanel({
    simulation,
    renderer,
    container: overlay,
    getConfig: () => config,
    setConfig: (next) => {
      config = next;
      simulation.config = next;
      renderer.setConfig(next);
    },
  });

  window.addEventListener('keydown', (event) => {
    if (event.code === 'F1') {
      event.preventDefault();
      devPanel.toggle();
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
      hud.update({
        simulation,
        config,
        loopStats: loop.stats,
        rendererStats: renderer.stats,
        renderFps,
        simulationHz: 1 / loop.fixedStepSeconds,
        paused: loop.isPaused,
        inputClearedCount: input.inputClearedCount,
        lastInputClearReason: input.lastInputClearReason,
      });
      devPanel.refresh();
    }

    requestAnimationFrame(frame);
  };

  globalThis.__snakeWay = {
    simulation,
    renderer,
    loop,
    input,
    getConfig: () => config,
    isPaused: () => loop.isPaused,
    setPaused,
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
      inputClearedCount: input.inputClearedCount,
      worldSeed: simulation.route.worldSeed,
      localPosition: {
        x: simulation.currentPose.x,
        y: simulation.currentPose.y,
        z: simulation.currentPose.z,
      },
    }),
  };

  window.addEventListener('beforeunload', () => {
    detachInput();
    renderer.dispose();
  });

  requestAnimationFrame(frame);
}

boot();
