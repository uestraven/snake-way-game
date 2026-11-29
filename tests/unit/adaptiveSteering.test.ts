/**
 * M1.1 §8 — adaptive steering, and §9's running-speed target.
 *
 * The steering curve is DERIVED (constant lateral acceleration above 100 m/s,
 * a linear taper below), so these tests assert the derivation rather than a
 * table of numbers. Where the brief's illustrative table is checked, it is
 * checked as a consequence of the derivation, which is the only reason to
 * believe it.
 */

import { describe, expect, it } from 'vitest';
import {
  cloneConfig,
  DEFAULT_CONFIG,
  DEFAULT_WORLD_SEED,
  PRODUCTION_MAX_RUN_SPEED_METRES_PER_SECOND,
} from '../../src/config/GameConfig.js';
import { createGameState } from '../../src/core/GameState.js';
import { EMPTY_INPUT, InputManager } from '../../src/core/InputManager.js';
import { Simulation } from '../../src/core/Simulation.js';
import { intentFromInput } from '../../src/player/PlayerController.js';
import { HIGH_SPEED_MINIMUM_RADIUS_METRES } from '../../src/world/Formations.js';
import {
  applyRunTargetDelta,
  maxYawRateRadiansPerSecond,
  selectedRunSpeed,
  steeringSensitivityAt,
} from '../../src/player/PlayerPhysics.js';

const movement = DEFAULT_CONFIG.movement;

describe('adaptive steering sensitivity', () => {
  it('holds lateral acceleration constant above the taper', () => {
    // This IS the model. Everything else about the curve follows from it.
    for (const speed of [100, 150, 200, 300, 400, 500]) {
      const omega = maxYawRateRadiansPerSecond(speed, movement, 500);
      expect(omega * speed).toBeCloseTo(
        movement.lateralAccelerationBudgetMetresPerSecondSquared,
        6,
      );
    }
  });

  it("reproduces the brief's illustrative table as a consequence", () => {
    // M1.1 §8 offers these and says not to adopt them blindly. The derived
    // curve lands on them exactly from 100 m/s up, because the table's own
    // sensitivity-times-speed product is constant -- which is what revealed
    // the model. 60 m/s is the one point where the derivation and the table
    // differ (82.9% against 80%), because the taper below 100 m/s is linear.
    const expected: ReadonlyArray<readonly [number, number]> = [
      [30, 1.0],
      [100, 0.6],
      [200, 0.3],
      [300, 0.2],
      [400, 0.15],
      [500, 0.12],
    ];
    for (const [speed, fraction] of expected) {
      expect(steeringSensitivityAt(speed, movement)).toBeCloseTo(fraction, 6);
    }
    expect(steeringSensitivityAt(60, movement)).toBeCloseTo(0.829, 3);
  });

  it('is continuous, including where the two regimes meet', () => {
    // A step in sensitivity would be a step in handling, which §8 forbids
    // ("no abrupt steering discontinuities during acceleration"). Sampled at
    // 0.5 m/s, the largest change between neighbours must be small -- the
    // steepest part of the curve is the taper, whose slope is
    // 0.4 / 70 m/s = 0.0057 per m/s, so 0.5 m/s cannot change it by more than
    // 0.003.
    let previous = steeringSensitivityAt(0, movement);
    let worstJump = 0;
    for (let speed = 0; speed <= 600; speed += 0.5) {
      const value = steeringSensitivityAt(speed, movement);
      worstJump = Math.max(worstJump, Math.abs(value - previous));
      previous = value;
    }
    expect(worstJump).toBeLessThan(0.004);
  });

  it('is monotonically non-increasing in speed', () => {
    let previous = Number.POSITIVE_INFINITY;
    for (let speed = 0; speed <= 600; speed += 1) {
      const value = steeringSensitivityAt(speed, movement);
      expect(value).toBeLessThanOrEqual(previous + 1e-12);
      previous = value;
    }
  });

  it('does not depend on the earned maximum speed', () => {
    // The defect this replaces: the old model scaled authority by
    // `speed / runSpeed`, so a player who had earned a higher maximum steered
    // differently at the SAME speed on the SAME road. Sensitivity must be a
    // function of the actual speed and nothing else.
    for (const earned of [30, 100, 250, 500]) {
      expect(maxYawRateRadiansPerSecond(100, movement, earned)).toBeCloseTo(
        maxYawRateRadiansPerSecond(100, movement, 500),
        9,
      );
    }
  });

  it('scales with the player-facing sensitivity setting', () => {
    const calmer = { ...movement, playerSteeringSensitivity: 0.5 };
    expect(maxYawRateRadiansPerSecond(300, calmer, 500)).toBeCloseTo(
      maxYawRateRadiansPerSecond(300, movement, 500) * 0.5,
      9,
    );
  });

  it('leaves enough authority at the cap for the road built for it', () => {
    // The geometry and the steering are derived from each other: road meant to
    // be run at the cap uses a third of the available authority. If this fails,
    // either the steering got weaker or the road got tighter, and the two are
    // no longer consistent.
    //
    // The expected value is DERIVED here rather than written down, because it
    // moves with the cap and it moves quadratically: holding lateral
    // acceleration constant makes the followable radius `v^2 / budget`, so
    // M1.1's 500 m/s gave 1,736 m and M1.2's 300 m/s gives 625 m. Hard-coding
    // 1,700..1,800 is what made this test fail on a cap change that was
    // entirely intentional.
    const omega = maxYawRateRadiansPerSecond(
      PRODUCTION_MAX_RUN_SPEED_METRES_PER_SECOND,
      movement,
      PRODUCTION_MAX_RUN_SPEED_METRES_PER_SECOND,
    );
    const followableRadius = PRODUCTION_MAX_RUN_SPEED_METRES_PER_SECOND / omega;
    const expected =
      (PRODUCTION_MAX_RUN_SPEED_METRES_PER_SECOND * PRODUCTION_MAX_RUN_SPEED_METRES_PER_SECOND) /
      movement.lateralAccelerationBudgetMetresPerSecondSquared;
    expect(followableRadius).toBeCloseTo(expected, 6);

    // And the road built for the cap must sit between that radius and the
    // threshold at which road stops reading as curved at all -- which is the
    // relationship M1.2 exists to restore. The threshold is a deflection of
    // one road width over a 300 m sight line: 300^2 / (2 * 11) = 4,091 m.
    const straightLookingRadius = (300 * 300) / (2 * DEFAULT_CONFIG.route.roadWidthMetres);
    expect(HIGH_SPEED_MINIMUM_RADIUS_METRES).toBeGreaterThan(followableRadius);
    expect(HIGH_SPEED_MINIMUM_RADIUS_METRES).toBeLessThan(straightLookingRadius);
  });
});

describe('running-speed target', () => {
  it('defaults to the earned maximum, so the control is purely subtractive', () => {
    const state = createGameState();
    state.progression.maxRunSpeedMetresPerSecond = 250;
    expect(state.player.runTargetMetresPerSecond).toBe(0);
    expect(selectedRunSpeed(state, movement)).toBe(250);
  });

  it('steps down from the earned maximum and back up', () => {
    const state = createGameState();
    state.progression.maxRunSpeedMetresPerSecond = 300;
    applyRunTargetDelta(state, movement, -1);
    expect(state.player.runTargetMetresPerSecond).toBe(275);
    applyRunTargetDelta(state, movement, -3);
    expect(state.player.runTargetMetresPerSecond).toBe(200);
    applyRunTargetDelta(state, movement, 2);
    expect(state.player.runTargetMetresPerSecond).toBe(250);
    expect(selectedRunSpeed(state, movement)).toBe(250);
  });

  it('cannot be raised above what has been earned', () => {
    const state = createGameState();
    state.progression.maxRunSpeedMetresPerSecond = 120;
    applyRunTargetDelta(state, movement, 40);
    expect(state.player.runTargetMetresPerSecond).toBe(120);
    expect(selectedRunSpeed(state, movement)).toBe(120);
  });

  it('cannot be lowered below walking speed', () => {
    const state = createGameState();
    state.progression.maxRunSpeedMetresPerSecond = 300;
    applyRunTargetDelta(state, movement, -100);
    expect(state.player.runTargetMetresPerSecond).toBe(movement.walkSpeedMetresPerSecond);
  });

  it('keeps a chosen target as the earned maximum rises', () => {
    // The point of the control: a player who selects 150 keeps 150 when their
    // maximum grows, instead of being dragged back up to the cap.
    const state = createGameState();
    state.progression.maxRunSpeedMetresPerSecond = 200;
    applyRunTargetDelta(state, movement, -2);
    expect(state.player.runTargetMetresPerSecond).toBe(150);
    state.progression.maxRunSpeedMetresPerSecond = 500;
    expect(selectedRunSpeed(state, movement)).toBe(150);
  });

  it('is edge-triggered, so holding the key does not ramp', () => {
    const manager = new InputManager();
    manager.handleKeyDown('BracketLeft');
    manager.handleKeyDown('BracketLeft');
    // Two presses, two notches; reading the snapshot consumes them.
    expect(manager.snapshot.runTargetDelta).toBe(-2);
    expect(manager.snapshot.runTargetDelta).toBe(0);
  });

  it('carries the delta through to the movement intent', () => {
    const intent = intentFromInput({ ...EMPTY_INPUT, runTargetDelta: 3 });
    expect(intent.runTargetDelta).toBe(3);
  });

  it('still requires held forward and Shift to run', () => {
    // §9: the target changes how fast running is, not whether it happens.
    const config = cloneConfig(DEFAULT_CONFIG);
    const shiftOnly = intentFromInput({ ...EMPTY_INPUT, run: true });
    expect(shiftOnly.wantsRun).toBe(false);
    expect(shiftOnly.throttle).toBe(0);
    const running = intentFromInput({ ...EMPTY_INPUT, forward: true, run: true });
    expect(running.wantsRun).toBe(true);
    void config;
  });
});

/**
 * D-18, found by the M1.1 browser suite: a target notch pressed during a frame
 * that ran no fixed step was silently dropped, and one pressed during a frame
 * that ran two steps was applied twice.
 *
 * The cause was that `setInput` stored the delta on the intent, which the
 * frame overwrites, while the number of fixed steps per frame is 0, 1 or
 * several. The delta is an event count, not held state, so the simulation now
 * accumulates it and consumes it in exactly one step.
 */
describe('running-speed target notches survive the frame/step mismatch', () => {
  /**
   * Progression off, so the earned maximum is the configured run speed and the
   * arithmetic below is exact rather than a function of distance run. The run
   * speed is raised to the ceiling because the target floors at the walk speed:
   * at the default 30 m/s a single 25 m/s notch would hit the floor and two
   * notches would be indistinguishable from one.
   */
  function simulationAtRest(): Simulation {
    const config = cloneConfig(DEFAULT_CONFIG);
    return new Simulation(DEFAULT_WORLD_SEED, {
      ...config,
      progression: { ...config.progression, enabled: false },
      movement: {
        ...config.movement,
        runSpeedMetresPerSecond: PRODUCTION_MAX_RUN_SPEED_METRES_PER_SECOND,
      },
    });
  }

  it('applies a notch pressed on a frame that ran no step', () => {
    const simulation = simulationAtRest();
    const earned = simulation.config.movement.runSpeedMetresPerSecond;

    // Frame 1: the key is pressed, the accumulator has not filled, no step.
    simulation.setInput({ ...EMPTY_INPUT, runTargetDelta: -1 });
    expect(simulation.state.player.runTargetMetresPerSecond).toBe(0);

    // Frame 2: nothing pressed, and this time a step runs.
    simulation.setInput(EMPTY_INPUT);
    simulation.step(1 / 60);

    const step = simulation.config.movement.runTargetStepMetresPerSecond;
    expect(simulation.state.player.runTargetMetresPerSecond).toBeCloseTo(earned - step, 6);
  });

  it('applies a notch exactly once across several steps in one frame', () => {
    const simulation = simulationAtRest();
    const earned = simulation.config.movement.runSpeedMetresPerSecond;
    const step = simulation.config.movement.runTargetStepMetresPerSecond;

    simulation.setInput({ ...EMPTY_INPUT, runTargetDelta: -1 });
    // One frame, three fixed steps -- what a slow frame does.
    simulation.step(1 / 60);
    simulation.step(1 / 60);
    simulation.step(1 / 60);

    expect(simulation.state.player.runTargetMetresPerSecond).toBeCloseTo(earned - step, 6);
  });

  it('keeps a flight toggle pressed on a frame that ran no step', () => {
    // D-18 again, in a new control. The flight toggle is an event count and
    // was stored on the intent, which the frame overwrites -- so a press on a
    // frame too short to run a fixed step was dropped. Under software
    // rendering that is the common case, and a browser test caught it after
    // every unit test (which always steps immediately after setting input)
    // had passed.
    const simulation = simulationAtRest();
    expect(simulation.state.player.flying).toBe(false);

    // Frame 1: the key is pressed, no step runs.
    simulation.setInput({ ...EMPTY_INPUT, flightToggles: 1 });
    expect(simulation.state.player.flying).toBe(false);

    // Frame 2: nothing pressed, and this time a step runs.
    simulation.setInput(EMPTY_INPUT);
    simulation.step(1 / 60);
    expect(simulation.state.player.flying).toBe(true);
  });

  it('applies a flight toggle exactly once across several steps in one frame', () => {
    const simulation = simulationAtRest();
    simulation.setInput({ ...EMPTY_INPUT, flightToggles: 1 });
    simulation.step(1 / 60);
    simulation.step(1 / 60);
    simulation.step(1 / 60);
    // One activation, not three: three would have charged three activation
    // costs and left flight off (odd/even flipping).
    expect(simulation.state.player.flying).toBe(true);
    const spent = simulation.config.stamina.maximum - simulation.state.player.staminaUnits;
    expect(spent).toBeLessThan(simulation.config.stamina.flightActivationCost + 1);
  });

  it('keeps both notches when two frames pass with no step between them', () => {
    const simulation = simulationAtRest();
    const earned = simulation.config.movement.runSpeedMetresPerSecond;
    const step = simulation.config.movement.runTargetStepMetresPerSecond;

    simulation.setInput({ ...EMPTY_INPUT, runTargetDelta: -1 });
    simulation.setInput({ ...EMPTY_INPUT, runTargetDelta: -1 });
    simulation.step(1 / 60);

    // Two notches, not one: the second press is not lost to the first frame's
    // snapshot being overwritten.
    expect(simulation.state.player.runTargetMetresPerSecond).toBeCloseTo(earned - 2 * step, 6);
  });
});
