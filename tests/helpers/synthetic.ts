/**
 * Synthetic worlds and drivers used by the movement tests.
 *
 * A synthetic world lets the movement rules be verified against geometry whose
 * answers are known exactly — a straight road, or a constant-radius circle —
 * which separates "is the movement model correct" from "is the generator
 * correct".
 *
 * It implements the full `PhysicsWorld` interface, including the spatial
 * surface query the M0.2 airborne model needs, so the tests exercise the real
 * code path rather than a reduced one. The geometry is closed form:
 *
 *   curvature 0 :  P(s) = (s, 0, 0),                 yaw = 0
 *   curvature k :  P(s) = (sin(ks)/k, 0, (cos(ks)-1)/k),  yaw = k*s
 *
 * Both are unit-speed, so station is exact arc length, matching the generator's
 * defining property.
 */

import {
  cloneConfig,
  DEFAULT_CONFIG,
  ROUTE_LENGTH_METRES,
  type GameConfig,
} from '../../src/config/GameConfig.js';
import { createGameState, type GameState } from '../../src/core/GameState.js';
import { EMPTY_INPUT, type InputSnapshot } from '../../src/core/InputManager.js';
import { intentFromInput, type MovementIntent } from '../../src/player/PlayerController.js';
import { stepPlayer, type PhysicsWorld } from '../../src/player/PlayerPhysics.js';
import { lateralDirection, type Vector3Like } from '../../src/world/Frames.js';
import type { FindSurfaceOptions, SurfaceHit } from '../../src/world/World.js';

export const FIXED_STEP_SECONDS = 1 / DEFAULT_CONFIG.simulation.fixedStepHz;

export interface SyntheticWorldOptions {
  /** Constant curvature, radians of yaw per metre. */
  readonly curvaturePerMetre?: number;
  /** Constant half-width, or a function of station. */
  readonly halfWidthMetres?: number | ((stationMetres: number) => number);
  readonly lengthMetres?: number;
}

/** Closed-form centreline point for a constant-curvature road. */
export function syntheticCentreline(
  stationMetres: number,
  curvaturePerMetre: number,
): { position: Vector3Like; yawRadians: number } {
  if (curvaturePerMetre === 0) {
    return { position: { x: stationMetres, y: 0, z: 0 }, yawRadians: 0 };
  }
  const k = curvaturePerMetre;
  const u = k * stationMetres;
  return {
    position: { x: Math.sin(u) / k, y: 0, z: (Math.cos(u) - 1) / k },
    yawRadians: u,
  };
}

export function syntheticWorld(options: SyntheticWorldOptions = {}): PhysicsWorld {
  const curvature = options.curvaturePerMetre ?? 0;
  const length = options.lengthMetres ?? ROUTE_LENGTH_METRES;
  const halfWidthOption = options.halfWidthMetres ?? DEFAULT_CONFIG.route.roadWidthMetres / 2;
  const halfWidthAt =
    typeof halfWidthOption === 'function' ? halfWidthOption : (): number => halfWidthOption;

  const clamp = (station: number): number => Math.min(length, Math.max(0, station));

  /**
   * Nearest station on the centreline.
   *
   * For a constant-curvature road the projection is closed form: the nearest
   * point on a circle to any point is the one on the ray from the centre, so
   * the `atan2` below is the exact answer, not an approximation. The refine
   * pass exists only to absorb floating-point error in that evaluation and at
   * the clamped ends of the road, so a fixed +/- 2 m window at 5 cm is
   * sufficient and, unlike a window scaled to the half-width, its cost does
   * not depend on the road's width. (The earlier version scanned
   * +/- 3 * halfWidth at 25 cm, which on a 48.5 m half-width meant 1,164
   * centreline evaluations per query -- about 60 million in one test, and 3.7 s
   * of a 5 s timeout.)
   */
  const nearestStation = (point: Vector3Like): number => {
    let guess: number;
    if (curvature === 0) {
      guess = point.x;
    } else {
      const u = Math.atan2(curvature * point.x, curvature * point.z + 1);
      guess = u / curvature;
    }
    guess = clamp(guess);

    const refineWindowMetres = 2;
    const refineStepMetres = 0.05;
    let best = guess;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (
      let offset = -refineWindowMetres;
      offset <= refineWindowMetres;
      offset += refineStepMetres
    ) {
      const station = clamp(guess + offset);
      const sample = syntheticCentreline(station, curvature);
      const d = Math.hypot(point.x - sample.position.x, point.z - sample.position.z);
      if (d < bestDistance) {
        bestDistance = d;
        best = station;
      }
    }
    return best;
  };

  return {
    sectionCount: 1,
    clampStationMetres: (_section, station) => clamp(station),
    halfWidthAtStation: (_section, station) => halfWidthAt(station),
    curvatureAtStation: () => curvature,
    routeStationOffsetMetres: () => 0,
    surfacePointAt: (_section, station) => syntheticCentreline(clamp(station), curvature),
    findSurface: (point: Vector3Like, findOptions: FindSurfaceOptions): SurfaceHit | null => {
      const station = nearestStation(point);
      const sample = syntheticCentreline(station, curvature);
      const normal = lateralDirection(sample.yawRadians);
      const lateral =
        (point.x - sample.position.x) * normal.x + (point.z - sample.position.z) * normal.z;
      const height = point.y - sample.position.y;
      const halfWidth = halfWidthAt(station);
      if (Math.abs(lateral) > halfWidth) {
        return null;
      }
      if (Math.abs(height) > findOptions.verticalRangeMetres) {
        return null;
      }
      return {
        sectionIndex: 0,
        stationMetres: station,
        lateralMetres: lateral,
        heightMetres: height,
        halfWidthMetres: halfWidth,
        yawRadians: sample.yawRadians,
        centrelinePoint: sample.position,
      };
    },
  };
}

export function input(overrides: Partial<InputSnapshot>): InputSnapshot {
  return { ...EMPTY_INPUT, ...overrides };
}

export interface DriveResult {
  readonly state: GameState;
  readonly steps: number;
  readonly fell: boolean;
  readonly totalDisplacementMetres: number;
  readonly eligibleRunningMetres: number;
}

/** Runs the physics for `seconds` of simulated time at the fixed step. */
export function drive(options: {
  road: PhysicsWorld;
  snapshot?: InputSnapshot;
  intent?: MovementIntent;
  seconds: number;
  state?: GameState;
  config?: GameConfig;
  stepSeconds?: number;
  onStep?: (state: GameState, stepIndex: number) => void;
}): DriveResult {
  const config = options.config ?? cloneConfig(DEFAULT_CONFIG);
  const state = options.state ?? createGameState();
  const stepSeconds = options.stepSeconds ?? FIXED_STEP_SECONDS;
  const steps = Math.round(options.seconds / stepSeconds);
  const intent = options.intent ?? intentFromInput(options.snapshot ?? EMPTY_INPUT);

  let fell = false;
  let total = 0;
  let eligible = 0;
  for (let i = 0; i < steps; i += 1) {
    const result = stepPlayer(state, options.road, intent, config, stepSeconds);
    total += result.displacementMetres;
    eligible += result.eligibleRunningMetres;
    state.tick += 1;
    options.onStep?.(state, i);
    if (result.fellBelowThreshold) {
      fell = true;
      break;
    }
  }

  return {
    state,
    steps,
    fell,
    totalDisplacementMetres: total,
    eligibleRunningMetres: eligible,
  };
}
