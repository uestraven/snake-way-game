/**
 * Synthetic roads and drivers used by the movement tests.
 *
 * A synthetic road lets the movement rules be verified against geometry whose
 * answers are known exactly (a straight, or a constant-radius circle), which
 * separates "is the movement model correct" from "is the generator correct".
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
import { stepPlayer, type RouteQuery } from '../../src/player/PlayerPhysics.js';

export const FIXED_STEP_SECONDS = 1 / DEFAULT_CONFIG.simulation.fixedStepHz;

export function syntheticRoad(options: {
  curvaturePerMetre?: number;
  halfWidthMetres?: number;
  lengthMetres?: number;
}): RouteQuery {
  const curvature = options.curvaturePerMetre ?? 0;
  const halfWidth = options.halfWidthMetres ?? DEFAULT_CONFIG.route.roadWidthMetres / 2;
  const length = options.lengthMetres ?? ROUTE_LENGTH_METRES;
  return {
    clampStationMetres: (station) => Math.min(length, Math.max(0, station)),
    halfWidthAtStation: () => halfWidth,
    curvatureAtStation: () => curvature,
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
}

/** Runs the physics for `seconds` of simulated time at the fixed step. */
export function drive(options: {
  road: RouteQuery;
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
  for (let i = 0; i < steps; i += 1) {
    const result = stepPlayer(state, options.road, intent, config, stepSeconds);
    total += result.displacementMetres;
    state.tick += 1;
    options.onStep?.(state, i);
    if (result.fellBelowThreshold) {
      fell = true;
      break;
    }
  }

  return { state, steps, fell, totalDisplacementMetres: total };
}
