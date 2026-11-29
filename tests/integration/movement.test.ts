/**
 * Movement integration tests. These drive the real `Simulation` over the real
 * procedural route through the real fixed-timestep loop.
 *
 * Tolerances. Speeds are compared against the configured targets with a 2%
 * relative tolerance, which accommodates the acceleration ramp's final step
 * without hiding a regression. Distances are compared as inequalities
 * wherever the exact value depends on prototype tuning.
 */

import { describe, expect, it } from 'vitest';
import { cloneConfig, DEFAULT_CONFIG, DEFAULT_WORLD_SEED } from '../../src/config/GameConfig.js';
import { FixedTimestepLoop } from '../../src/core/GameLoop.js';
import { EMPTY_INPUT, InputManager, type InputSnapshot } from '../../src/core/InputManager.js';
import { Simulation } from '../../src/core/Simulation.js';
import { centreSeekingInput } from '../helpers/simulate.js';

const SPEED_RELATIVE_TOLERANCE = 0.02;

function makeSimulation(overrides?: Partial<ReturnType<typeof cloneConfig>>): Simulation {
  const config = { ...cloneConfig(DEFAULT_CONFIG), ...overrides };
  return new Simulation(DEFAULT_WORLD_SEED, config);
}

function held(overrides: Partial<InputSnapshot>): InputSnapshot {
  return { ...EMPTY_INPUT, ...overrides };
}

/** Runs the simulation through the fixed-timestep loop for `seconds`. */
function run(
  simulation: Simulation,
  snapshot: InputSnapshot,
  seconds: number,
  options?: {
    loop?: FixedTimestepLoop;
    onStep?: (simulation: Simulation) => InputSnapshot | void;
    inputFor?: (simulation: Simulation) => InputSnapshot;
  },
): FixedTimestepLoop {
  const loop = options?.loop ?? new FixedTimestepLoop(simulation.config.simulation);
  const frames = Math.round(seconds * simulation.config.simulation.fixedStepHz);
  let current = snapshot;
  for (let i = 0; i < frames; i += 1) {
    simulation.setInput(options?.inputFor?.(simulation) ?? current);
    loop.advance(1 / simulation.config.simulation.fixedStepHz, (dt) => simulation.step(dt));
    const next = options?.onStep?.(simulation);
    if (next !== undefined) {
      current = next;
    }
  }
  return loop;
}

describe('walking', () => {
  it('moves forward and settles at walking speed', () => {
    const simulation = makeSimulation();
    run(simulation, held({ forward: true }), 3);
    const player = simulation.state.player;
    expect(player.movementState).toBe('walking');
    expect(
      Math.abs(player.speedMetresPerSecond - DEFAULT_CONFIG.movement.walkSpeedMetresPerSecond) /
        DEFAULT_CONFIG.movement.walkSpeedMetresPerSecond,
    ).toBeLessThan(SPEED_RELATIVE_TOLERANCE);
    expect(player.stationMetres).toBeGreaterThan(5);
    expect(player.grounded).toBe(true);
  });
});

describe('running', () => {
  it('reaches a higher speed than walking and covers more ground', () => {
    const walker = makeSimulation();
    const runner = makeSimulation();
    // At the M0.2 default speeds (walk 8 m/s, run 30 m/s) six seconds of
    // unsteered running leaves the road, because the road curves and nothing
    // steers for you. Both runs therefore use the centre-seeking controller,
    // which is what a player does.
    run(walker, held({ forward: true }), 6, {
      inputFor: (sim) => centreSeekingInput(sim, { forward: true }),
    });
    run(runner, held({ forward: true, run: true }), 6, {
      inputFor: (sim) => centreSeekingInput(sim, { forward: true, run: true }),
    });

    expect(runner.state.player.movementState).toBe('running');
    expect(runner.state.player.speedMetresPerSecond).toBeGreaterThan(
      walker.state.player.speedMetresPerSecond + 1,
    );
    expect(runner.state.distances.actualMovementMetres).toBeGreaterThan(
      walker.state.distances.actualMovementMetres,
    );
    expect(
      Math.abs(
        runner.state.player.speedMetresPerSecond - DEFAULT_CONFIG.movement.runSpeedMetresPerSecond,
      ) / DEFAULT_CONFIG.movement.runSpeedMetresPerSecond,
    ).toBeLessThan(SPEED_RELATIVE_TOLERANCE);
  });

  it('does not move at all when Shift is held without forward input (AC08)', () => {
    const simulation = makeSimulation();
    run(simulation, held({ run: true }), 5);
    expect(simulation.state.player.stationMetres).toBe(0);
    expect(simulation.state.player.speedMetresPerSecond).toBe(0);
    expect(simulation.state.player.movementState).toBe('idle');
    expect(simulation.state.distances.actualMovementMetres).toBe(0);
    expect(simulation.state.distances.lifetimeRunningMetres).toBe(0);
  });
});

describe('steering', () => {
  it('is driven by the player, not by the road', () => {
    const left = makeSimulation();
    const right = makeSimulation();
    run(left, held({ forward: true, steerLeft: true }), 1.5);
    run(right, held({ forward: true, steerRight: true }), 1.5);
    expect(right.state.player.lateralMetres).toBeGreaterThan(0.2);
    expect(left.state.player.lateralMetres).toBeLessThan(-0.2);
  });

  it('does not re-centre the character when steering stops', () => {
    const simulation = makeSimulation();
    run(simulation, held({ forward: true, steerRight: true }), 0.5);
    const lateralAfterSteering = simulation.state.player.lateralMetres;
    expect(lateralAfterSteering).toBeGreaterThan(0);
    run(simulation, held({}), 2);
    // The character coasts to a stop. It must not drift back to the centre.
    expect(simulation.state.player.lateralMetres).toBeGreaterThanOrEqual(lateralAfterSteering);
  });
});

describe('deceleration', () => {
  it('stops after forward input is released, with some residual movement', () => {
    const simulation = makeSimulation();
    run(simulation, held({ forward: true, run: true }), 4);
    const stationAtRelease = simulation.state.player.stationMetres;
    const speedAtRelease = simulation.state.player.speedMetresPerSecond;
    expect(speedAtRelease).toBeGreaterThan(5);

    run(simulation, held({}), 3);
    expect(simulation.state.player.speedMetresPerSecond).toBe(0);
    expect(simulation.state.player.movementState).toBe('idle');

    const residual = simulation.state.player.stationMetres - stationAtRelease;
    expect(residual).toBeGreaterThan(0);
    // Bounded by the kinematic braking distance v^2 / (2a), plus a step.
    const bound =
      (speedAtRelease * speedAtRelease) /
        (2 * DEFAULT_CONFIG.movement.decelerationMetresPerSecondSquared) +
      speedAtRelease / DEFAULT_CONFIG.simulation.fixedStepHz;
    expect(residual).toBeLessThanOrEqual(bound);
  });
});

describe('losing focus', () => {
  it('clears held inputs so the character stops', () => {
    const simulation = makeSimulation();
    const input = new InputManager();
    input.handleKeyDown('KeyW');
    input.handleKeyDown('ShiftLeft');

    const loop = new FixedTimestepLoop(simulation.config.simulation);
    for (let i = 0; i < 240; i += 1) {
      simulation.setInput(input.snapshot);
      loop.advance(1 / 60, (dt) => simulation.step(dt));
    }
    expect(simulation.state.player.speedMetresPerSecond).toBeGreaterThan(5);

    input.clearHeldInputs('window blur');
    for (let i = 0; i < 240; i += 1) {
      simulation.setInput(input.snapshot);
      loop.advance(1 / 60, (dt) => simulation.step(dt));
    }
    expect(simulation.state.player.speedMetresPerSecond).toBe(0);
    expect(input.inputClearedCount).toBe(1);
  });
});

describe('pause and resume', () => {
  it('prevents progression while paused and does not bank elapsed time', () => {
    const simulation = makeSimulation();
    const loop = new FixedTimestepLoop(simulation.config.simulation);
    run(simulation, held({ forward: true }), 2, { loop });
    const stationBeforePause = simulation.state.player.stationMetres;
    const stepsBeforePause = loop.stats.totalSteps;

    loop.setPaused(true);
    for (let i = 0; i < 600; i += 1) {
      simulation.setInput(held({ forward: true, run: true }));
      loop.advance(1 / 60, (dt) => simulation.step(dt));
    }
    expect(simulation.state.player.stationMetres).toBe(stationBeforePause);
    expect(loop.stats.totalSteps).toBe(stepsBeforePause);

    loop.setPaused(false);
    simulation.setInput(held({ forward: true }));
    loop.advance(1 / 60, (dt) => simulation.step(dt));
    expect(loop.stats.totalSteps).toBe(stepsBeforePause + 1);
    expect(simulation.state.player.stationMetres).toBeGreaterThan(stationBeforePause);
  });
});

describe('continuous collision across chunk boundaries', () => {
  it('stays grounded and advances smoothly over several chunk transitions', () => {
    const simulation = makeSimulation();
    const chunkLength = DEFAULT_CONFIG.route.chunkLengthMetres;
    // The bound is computed from the speed actually REACHED, not from the
    // configured base run speed. M1.1's progression curve raises the maximum
    // run speed measurably within this test's own traversal -- it covers about
    // 19 km, which the anchor curve rewards with roughly 33.8 m/s against the
    // 30 m/s base -- so a bound derived from the base speed fails for a reason
    // that has nothing to do with collision continuity, which is what this
    // test is about.
    //
    // The 1.1 allowance is the Frenet arc-length factor `1 + lateral *
    // curvature`: on the outside of a curve a step covers more route than
    // `speed / hz`. Over the opening kilometres the tightest radius is about
    // 2,000 m and the half-width is 5.5 m, so the true factor is under 1.003;
    // 1.1 is generous and still catches a step that advances by a chunk.
    let previousStation = 0;
    let airborneSteps = 0;
    let maxDelta = 0;
    let maxRunSpeedReached = DEFAULT_CONFIG.movement.runSpeedMetresPerSecond;

    const simulationConfig = simulation.config.simulation;
    const loop = new FixedTimestepLoop(simulationConfig);
    const totalSteps = Math.round((chunkLength * 3.5) / (11 / 60));
    for (let i = 0; i < totalSteps; i += 1) {
      simulation.setInput(centreSeekingInput(simulation, { forward: true, run: true }));
      loop.advance(1 / simulationConfig.fixedStepHz, (dt) => simulation.step(dt));
      const station = simulation.state.player.stationMetres;
      maxDelta = Math.max(maxDelta, Math.abs(station - previousStation));
      previousStation = station;
      maxRunSpeedReached = Math.max(
        maxRunSpeedReached,
        simulation.state.progression.maxRunSpeedMetresPerSecond,
      );
      if (!simulation.state.player.grounded) {
        airborneSteps += 1;
      }
    }

    const maxStationDelta = (maxRunSpeedReached / DEFAULT_CONFIG.simulation.fixedStepHz) * 1.1;
    expect(simulation.state.player.stationMetres).toBeGreaterThan(chunkLength * 3);
    expect(airborneSteps).toBe(0);
    expect(maxDelta).toBeLessThanOrEqual(maxStationDelta);
    expect(simulation.floatingOrigin.rebaseCount).toBeGreaterThanOrEqual(3);
  });

  it('detects leaving the road in a single step even at absurd speed', () => {
    // 2 km/s: at 60 Hz that is 33 m per step, three times the road width.
    // Because the surface test is an inequality on lateral offset rather than
    // a raycast, it cannot be tunnelled through.
    const config = cloneConfig(DEFAULT_CONFIG);
    const fast = new Simulation(DEFAULT_WORLD_SEED, {
      ...config,
      movement: { ...config.movement, runSpeedMetresPerSecond: 2000 },
    });
    fast.state.player.speedMetresPerSecond = 2000;
    fast.state.player.headingOffsetRadians = Math.PI / 2;
    fast.setInput(held({ forward: true, run: true }));
    fast.step(1 / 60);
    expect(fast.state.player.grounded).toBe(false);
    expect(Math.abs(fast.state.player.lateralMetres)).toBeGreaterThan(
      fast.route.halfWidthAtStation(0),
    );
  });
});
