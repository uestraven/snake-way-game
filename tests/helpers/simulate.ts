/**
 * Helpers for driving the real `Simulation` in tests.
 *
 * `centreSeekingInput` deserves a note: holding forward with no steering on a
 * curving road makes the character drift to the outside edge and fall off,
 * which is the intended behaviour (there is no automatic steering). Tests that
 * want to travel a long way therefore have to steer, exactly as a player
 * would. This is a test harness, not game code.
 */

import { FixedTimestepLoop } from '../../src/core/GameLoop.js';
import { EMPTY_INPUT, type InputSnapshot } from '../../src/core/InputManager.js';
import type { Simulation } from '../../src/core/Simulation.js';

export function held(overrides: Partial<InputSnapshot>): InputSnapshot {
  return { ...EMPTY_INPUT, ...overrides };
}

/**
 * A simple proportional controller that aims the character at the centreline.
 *
 * Signs matter here. The lateral velocity is `-speed * sin(headingOffset)`, so
 * reducing a POSITIVE lateral offset needs a POSITIVE heading offset. Steering
 * right LOWERS the heading offset, so an offset that is too low is corrected
 * by steering left.
 */
export function centreSeekingInput(
  simulation: Simulation,
  base: Partial<InputSnapshot> = {},
): InputSnapshot {
  const player = simulation.state.player;
  const desiredHeading = Math.atan2(player.lateralMetres, 12);
  const error = desiredHeading - player.headingOffsetRadians;
  return held({
    ...base,
    steerLeft: error > 0.01,
    steerRight: error < -0.01,
  });
}

export interface RunOptions {
  readonly loop?: FixedTimestepLoop;
  /** Called before each frame to choose the input for that frame. */
  readonly inputFor?: (simulation: Simulation, frameIndex: number) => InputSnapshot;
  /** Called after each frame; return true to stop early. */
  readonly stopWhen?: (simulation: Simulation, frameIndex: number) => boolean;
}

export interface RunResult {
  readonly loop: FixedTimestepLoop;
  readonly frames: number;
  readonly stoppedEarly: boolean;
}

/** Advances the simulation through the fixed-timestep loop, one step per frame. */
export function runFrames(
  simulation: Simulation,
  frames: number,
  snapshot: InputSnapshot,
  options: RunOptions = {},
): RunResult {
  const loop = options.loop ?? new FixedTimestepLoop(simulation.config.simulation);
  const stepSeconds = 1 / simulation.config.simulation.fixedStepHz;
  for (let i = 0; i < frames; i += 1) {
    simulation.setInput(options.inputFor?.(simulation, i) ?? snapshot);
    loop.advance(stepSeconds, (dt) => simulation.step(dt));
    if (options.stopWhen?.(simulation, i) === true) {
      return { loop, frames: i + 1, stoppedEarly: true };
    }
  }
  return { loop, frames, stoppedEarly: false };
}

/** Travels forward while actively steering back to the centreline. */
export function travel(
  simulation: Simulation,
  frames: number,
  base: Partial<InputSnapshot> = { forward: true, run: true },
  options: RunOptions = {},
): RunResult {
  return runFrames(simulation, frames, held(base), {
    ...options,
    inputFor: (sim) => centreSeekingInput(sim, base),
  });
}
