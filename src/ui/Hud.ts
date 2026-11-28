/**
 * Minimal technical HUD (M0-I).
 *
 * This is instrumentation, not the production journey interface (M10). It
 * exists so that a human validator can see the authoritative numbers without
 * reading the source.
 */

import type { GameConfig } from '../config/GameConfig.js';
import { ROUTE_LENGTH_METRES, WORLD_GENERATION_VERSION } from '../config/GameConfig.js';
import type { FixedTimestepStats } from '../core/GameLoop.js';
import type { Simulation } from '../core/Simulation.js';
import type { RendererStats } from '../rendering/Renderer.js';

export interface HudInputs {
  readonly simulation: Simulation;
  readonly config: GameConfig;
  readonly loopStats: FixedTimestepStats;
  readonly rendererStats: RendererStats;
  readonly renderFps: number;
  readonly simulationHz: number;
  readonly paused: boolean;
  readonly inputClearedCount: number;
  readonly lastInputClearReason: string;
}

function formatMetresAsKilometres(metres: number, fractionDigits = 3): string {
  return `${(metres / 1000).toLocaleString('en-US', {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  })} km`;
}

export class Hud {
  private readonly root: HTMLElement;
  private readonly rows = new Map<string, HTMLElement>();

  constructor(container: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'hud';
    this.root.setAttribute('data-testid', 'hud');
    container.appendChild(this.root);

    const title = document.createElement('div');
    title.className = 'hud-title';
    title.textContent = 'SNAKE WAY — M0 TECHNICAL PROTOTYPE';
    this.root.appendChild(title);

    for (const key of [
      'state',
      'speed',
      'routePosition',
      'routeRemaining',
      'furthest',
      'actualMovement',
      'lifetimeRunning',
      'ground',
      'simHz',
      'renderFps',
      'seed',
      'localPosition',
      'routeCoordinates',
      'rebases',
      'inputCleared',
      'attempt',
    ]) {
      const row = document.createElement('div');
      row.className = 'hud-row';
      row.dataset.testid = `hud-${key}`;
      this.root.appendChild(row);
      this.rows.set(key, row);
    }
  }

  private set(key: string, label: string, value: string): void {
    const row = this.rows.get(key);
    if (row === undefined) {
      return;
    }
    row.textContent = `${label.padEnd(18, ' ')} ${value}`;
  }

  update(inputs: HudInputs): void {
    const { simulation, loopStats, rendererStats } = inputs;
    const player = simulation.state.player;
    const distances = simulation.state.distances;
    const pose = simulation.currentPose;
    const chunkLength = simulation.route.config.chunkLengthMetres;
    const chunkIndex = simulation.route.chunkIndexForStation(player.stationMetres);
    const localStation = player.stationMetres - chunkIndex * chunkLength;

    this.set(
      'state',
      'movement',
      `${player.movementState}${inputs.paused ? '  [PAUSED]' : ''}${
        player.stationFrozen ? '  [station frozen]' : ''
      }`,
    );
    this.set(
      'speed',
      'speed',
      `${player.speedMetresPerSecond.toFixed(2)} m/s  (vert ${player.verticalSpeedMetresPerSecond.toFixed(
        2,
      )} m/s)`,
    );
    this.set('routePosition', 'route position', formatMetresAsKilometres(player.stationMetres, 6));
    this.set(
      'routeRemaining',
      'route remaining',
      `${formatMetresAsKilometres(ROUTE_LENGTH_METRES - player.stationMetres, 0)}  (${(
        (player.stationMetres / ROUTE_LENGTH_METRES) *
        100
      ).toExponential(3)} %)`,
    );
    this.set(
      'furthest',
      'furthest route',
      formatMetresAsKilometres(distances.furthestRoutePositionMetres, 6),
    );
    this.set(
      'actualMovement',
      'actual movement',
      formatMetresAsKilometres(distances.actualMovementMetres, 6),
    );
    this.set(
      'lifetimeRunning',
      'lifetime running',
      formatMetresAsKilometres(distances.lifetimeRunningMetres, 6),
    );
    this.set(
      'ground',
      'contact',
      `${player.grounded ? 'GROUNDED' : 'AIRBORNE'}   lateral ${player.lateralMetres.toFixed(
        2,
      )} m / ±${simulation.route
        .halfWidthAtStation(player.stationMetres)
        .toFixed(2)} m   height ${player.heightMetres.toFixed(2)} m`,
    );
    this.set(
      'simHz',
      'simulation',
      `${inputs.simulationHz.toFixed(0)} Hz fixed   steps ${loopStats.totalSteps}   last frame ${
        loopStats.stepsLastFrame
      }   discarded ${loopStats.discardedSeconds.toFixed(2)} s`,
    );
    this.set(
      'renderFps',
      'render',
      `${inputs.renderFps.toFixed(0)} fps   draws ${rendererStats.drawCalls}   tris ${
        rendererStats.triangles
      }   chunk meshes ${rendererStats.chunkVisualCount}`,
    );
    this.set(
      'seed',
      'world seed',
      `"${simulation.route.worldSeed}" (0x${simulation.route.worldSeedWord
        .toString(16)
        .padStart(8, '0')})  genv${WORLD_GENERATION_VERSION}`,
    );
    this.set(
      'localPosition',
      'local position',
      `x ${pose.x.toFixed(2)}  y ${pose.y.toFixed(2)}  z ${pose.z.toFixed(2)}  yaw ${(
        (pose.yawRadians * 180) /
        Math.PI
      ).toFixed(1)}°`,
    );
    this.set(
      'routeCoordinates',
      'route coords',
      `chunk ${chunkIndex} / ${simulation.route.chunkCount}  local s ${localStation.toFixed(
        3,
      )} m  curvature ${simulation.route.curvatureAtStation(player.stationMetres).toExponential(2)} 1/m`,
    );
    this.set(
      'rebases',
      'origin rebases',
      `${simulation.floatingOrigin.rebaseCount}   anchor chunk ${simulation.floatingOrigin.anchorChunkIndex}   chunks built ${simulation.route.builtChunkCount}`,
    );
    this.set(
      'inputCleared',
      'input cleared',
      `${inputs.inputClearedCount}x  last: ${inputs.lastInputClearReason}`,
    );
    this.set(
      'attempt',
      'attempt',
      `#${simulation.state.attemptNumber}   falls ${simulation.state.fallCount}   resets ${simulation.resetCount}`,
    );
  }
}
