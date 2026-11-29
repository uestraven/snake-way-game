/**
 * A competent automated driver, for tests and profiling only (M1.1 §16).
 *
 * **This is test infrastructure and must never become gameplay.** It exists
 * because two M1.1 requirements cannot be met by a script that holds W:
 *
 *  - §11 asks for jump diagnostics at up to 500 m/s on the generated route.
 *    A script that does not steer leaves the road long before it reaches
 *    300 m/s, so 58 of the first probe's 112 runs never got airborne.
 *  - §16 asks for sustained traversal profiling "with a documented competent
 *    test controller".
 *
 * What it is allowed to do, and what it is not
 * --------------------------------------------
 * It produces the same `InputSnapshot` a human produces: forward, run, and a
 * steer-left or steer-right flag. It cannot do anything a player cannot. In
 * particular it does **not** reach into the player state, does not reduce
 * lateral drift directly, does not slow the character down for corners by
 * fiat, and does not touch the simulation. If the controller can hold a line
 * at a speed, so can a sufficiently good player.
 *
 * That boundary matters for the credibility of everything measured with it.
 * The architectural defaults forbid automatic steering and magnetic centreline
 * attraction in the *game*; a test driver that steers is not that, as long as
 * it only presses keys. The one thing it must never be is linked into a
 * production build, which `scripts/check-production-build.mjs` asserts.
 *
 * How it steers
 * -------------
 * Proportional control on the lateral offset plus the heading error, which is
 * the standard way to track a path and is deliberately the simplest thing that
 * works:
 *
 *     error = lateral + lookAhead * sin(headingOffset)
 *
 * The look-ahead term is what makes it stable at speed: steering on lateral
 * offset alone oscillates, because the correction arrives after the character
 * has already moved. Look-ahead distance scales with speed, so the controller
 * aims at a point a fixed TIME ahead rather than a fixed distance.
 */

import { EMPTY_INPUT, type InputSnapshot } from '../core/InputManager.js';
import type { GameState } from '../core/GameState.js';

export interface TestControllerOptions {
  /** Hold Shift. */
  readonly run?: boolean;
  /** Seconds of look-ahead. Larger is smoother and slower to correct. */
  readonly lookAheadSeconds?: number;
  /** Lateral metres of error per unit of steer command. */
  readonly errorScaleMetres?: number;
  /** Deadband in metres, so the controller does not chatter on the centre. */
  readonly deadbandMetres?: number;
}

/**
 * Steering input that tracks the road centreline.
 *
 * Returns a full `InputSnapshot` so callers hand the simulation exactly what a
 * human would. The steer flags are booleans, like a keyboard, which means the
 * controller cannot apply a fractional correction -- the same constraint a
 * player has.
 */
export function driveAlongRoad(
  state: GameState,
  options: TestControllerOptions = {},
): InputSnapshot {
  const player = state.player;
  const lookAheadSeconds = options.lookAheadSeconds ?? 0.6;
  const errorScale = options.errorScaleMetres ?? 0.35;
  const deadband = options.deadbandMetres ?? 0.08;

  // Airborne: the controller cannot usefully track a road it is not on, and
  // air steering is a different authority. Hold the line it has.
  if (!player.grounded) {
    return { ...EMPTY_INPUT, forward: false, run: false };
  }

  const speed = Math.max(1, Math.abs(player.speedMetresPerSecond));
  const lookAhead = speed * lookAheadSeconds;
  // `headingOffsetRadians` is relative to the road tangent, and the lateral
  // axis points RIGHT, so a positive offset moves the character left
  // (CLAUDE.md: the lateral component is -sin(headingOffset)).
  const projectedLateral = player.lateralMetres - lookAhead * Math.sin(player.headingOffsetRadians);

  if (Math.abs(projectedLateral) < deadband * Math.max(1, errorScale)) {
    return { ...EMPTY_INPUT, forward: true, run: options.run ?? true };
  }

  // Positive projected lateral means the character is heading right of centre,
  // so steer LEFT to correct, and vice versa.
  const steerLeft = projectedLateral > 0;
  return {
    ...EMPTY_INPUT,
    forward: true,
    run: options.run ?? true,
    steerLeft,
    steerRight: !steerLeft,
  };
}

/**
 * Whether the controller is holding the road acceptably.
 *
 * Used by the profiling runs to assert that a measurement describes a
 * character travelling along the road rather than one scraping its edge: a
 * frame-time measurement taken while falling off is not a measurement of
 * sustained travel.
 */
export function isTrackingWell(state: GameState, halfWidthMetres: number): boolean {
  return state.player.grounded && Math.abs(state.player.lateralMetres) < halfWidthMetres * 0.8;
}
