/**
 * Translates raw input into movement intent.
 *
 * Kept separate from the physics so that the control rules (R04, R05) can be
 * tested without running an integration step, and so that a future input
 * source (gamepad, replay) can produce the same intent.
 */

import type { InputSnapshot } from '../core/InputManager.js';

export interface MovementIntent {
  /** +1 forward, -1 backward, 0 none. */
  readonly throttle: -1 | 0 | 1;
  /** +1 steer right, -1 steer left, 0 none. */
  readonly steer: -1 | 0 | 1;
  /**
   * True only when the run modifier is held AND the player is asking to move
   * forward. R05: holding Shift on its own must never produce movement, and
   * must never count as running.
   */
  readonly wantsRun: boolean;
  readonly wantsJump: boolean;
  /** Notches of change requested to the running-speed target this step. */
  readonly runTargetDelta: number;
  /**
   * Ctrl held: brake while grounded, descend while flying (M1.2 §11, §14).
   *
   * One intent for both, because the two states are mutually exclusive and the
   * player's meaning is the same in each: go down, or stop going.
   */
  readonly wantsBrake: boolean;
  /** Flight toggles requested this step. Edge-triggered (M1.2 §14). */
  readonly flightToggles: number;
}

export const IDLE_INTENT: MovementIntent = {
  throttle: 0,
  steer: 0,
  wantsRun: false,
  wantsJump: false,
  runTargetDelta: 0,
  wantsBrake: false,
  flightToggles: 0,
};

export function intentFromInput(input: InputSnapshot): MovementIntent {
  let throttle: -1 | 0 | 1 = 0;
  if (input.forward && !input.backward) {
    throttle = 1;
  } else if (input.backward && !input.forward) {
    throttle = -1;
  }

  let steer: -1 | 0 | 1 = 0;
  if (input.steerRight && !input.steerLeft) {
    steer = 1;
  } else if (input.steerLeft && !input.steerRight) {
    steer = -1;
  }

  return {
    throttle,
    steer,
    wantsRun: input.run && throttle === 1,
    wantsJump: input.jump,
    runTargetDelta: input.runTargetDelta,
    wantsBrake: input.brake,
    flightToggles: input.flightToggles,
  };
}
