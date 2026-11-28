/**
 * Leaving the road, falling, and the M0 prototype reset (M0-G).
 *
 * This is the technical demonstration of the failure rule, not the production
 * failure system. What is asserted is the shape of the rule: route position
 * returns to zero, and the ledger entries representing permanent progression
 * are preserved.
 */

import { describe, expect, it } from 'vitest';
import { cloneConfig, DEFAULT_CONFIG, DEFAULT_WORLD_SEED } from '../../src/config/GameConfig.js';
import type { InputSnapshot } from '../../src/core/InputManager.js';
import { Simulation } from '../../src/core/Simulation.js';
import { held, travel } from '../helpers/simulate.js';

function makeSimulation(): Simulation {
  return new Simulation(DEFAULT_WORLD_SEED, cloneConfig(DEFAULT_CONFIG));
}

/** Steps until `predicate` holds, returning the number of steps taken. */
function stepUntil(
  simulation: Simulation,
  snapshot: InputSnapshot,
  predicate: (simulation: Simulation) => boolean,
  maxSteps = 5000,
): number {
  const dt = 1 / simulation.config.simulation.fixedStepHz;
  simulation.setInput(snapshot);
  for (let i = 0; i < maxSteps; i += 1) {
    simulation.step(dt);
    if (predicate(simulation)) {
      return i + 1;
    }
  }
  throw new Error(`stepUntil: predicate never held within ${maxSteps} steps`);
}

describe('leaving the road', () => {
  it('has no invisible wall: steering off the edge works', () => {
    const simulation = makeSimulation();
    const halfWidth = simulation.route.halfWidthAtStation(0);
    stepUntil(
      simulation,
      held({ forward: true, run: true, steerRight: true }),
      (sim) => !sim.state.player.grounded,
    );
    expect(Math.abs(simulation.state.player.lateralMetres)).toBeGreaterThan(halfWidth);
    expect(simulation.state.player.grounded).toBe(false);
    expect(simulation.state.player.movementState).toBe('airborne');
  });

  it('accelerates downward under gravity once airborne', () => {
    const simulation = makeSimulation();
    stepUntil(
      simulation,
      held({ forward: true, run: true, steerRight: true }),
      (sim) => !sim.state.player.grounded,
    );

    const dt = 1 / simulation.config.simulation.fixedStepHz;
    simulation.setInput(held({}));
    const heights: number[] = [];
    const verticals: number[] = [];
    for (let i = 0; i < 20; i += 1) {
      simulation.step(dt);
      heights.push(simulation.state.player.heightMetres);
      verticals.push(simulation.state.player.verticalSpeedMetresPerSecond);
    }

    // Strictly monotonic descent and strictly increasing downward speed.
    for (let i = 1; i < heights.length; i += 1) {
      expect(heights[i]).toBeLessThan(heights[i - 1] ?? 0);
      expect(verticals[i]).toBeLessThan(verticals[i - 1] ?? 0);
    }
    // Gravity magnitude, measured from the simulation itself.
    const first = verticals[0] ?? 0;
    const last = verticals[verticals.length - 1] ?? 0;
    const measured = (first - last) / (dt * (verticals.length - 1));
    expect(Math.abs(measured - DEFAULT_CONFIG.movement.gravityMetresPerSecondSquared)).toBeLessThan(
      1e-9,
    );
  });

  it('freezes route position once far enough off the road', () => {
    const simulation = makeSimulation();
    stepUntil(
      simulation,
      held({ forward: true, run: true, steerRight: true }),
      (sim) => sim.state.player.stationFrozen,
    );
    const frozenStation = simulation.state.player.stationMetres;
    const dt = 1 / simulation.config.simulation.fixedStepHz;
    simulation.setInput(held({ forward: true, run: true, steerRight: true }));
    for (let i = 0; i < 10; i += 1) {
      simulation.step(dt);
    }
    expect(simulation.state.player.stationMetres).toBe(frozenStation);
  });
});

describe('prototype reset', () => {
  it('fires once when the fall passes the threshold and returns to station zero', () => {
    const simulation = makeSimulation();

    // Travel a while so there is progress to lose.
    travel(simulation, 3000);
    const furthestBeforeFall = simulation.state.distances.furthestRoutePositionMetres;
    const runningBeforeFall = simulation.state.distances.lifetimeRunningMetres;
    const movementBeforeFall = simulation.state.distances.actualMovementMetres;
    expect(furthestBeforeFall).toBeGreaterThan(100);
    expect(simulation.state.fallCount).toBe(0);

    // Deliberately steer off the edge and keep falling until the reset fires.
    const steps = stepUntil(
      simulation,
      held({ forward: true, run: true, steerRight: true }),
      (sim) => sim.resetCount > 0,
    );
    expect(steps).toBeGreaterThan(10);

    expect(simulation.resetCount).toBe(1);
    expect(simulation.state.player.stationMetres).toBe(0);
    expect(simulation.state.player.lateralMetres).toBe(0);
    expect(simulation.state.player.heightMetres).toBe(0);
    expect(simulation.state.player.grounded).toBe(true);
    expect(simulation.state.player.speedMetresPerSecond).toBe(0);
    expect(simulation.state.player.stationFrozen).toBe(false);
    expect(simulation.state.distances.routePositionMetres).toBe(0);
    expect(simulation.state.attemptNumber).toBe(2);
    expect(simulation.state.fallCount).toBe(1);

    // R08 shape: permanent progression survives the failed attempt.
    expect(simulation.state.distances.furthestRoutePositionMetres).toBeGreaterThanOrEqual(
      furthestBeforeFall,
    );
    expect(simulation.state.distances.lifetimeRunningMetres).toBeGreaterThanOrEqual(
      runningBeforeFall,
    );
    expect(simulation.state.distances.actualMovementMetres).toBeGreaterThan(movementBeforeFall);

    // And the floating origin is back at the start.
    expect(simulation.floatingOrigin.anchorChunkIndex).toBe(0);
  });

  it('leaves the route geometry itself untouched', () => {
    const simulation = makeSimulation();
    const sampleBefore = simulation.route.sampleAtStation(1234, 0);
    travel(simulation, 5000);
    simulation.resetAfterFall();
    const sampleAfter = simulation.route.sampleAtStation(1234, 0);
    expect(sampleAfter).toEqual(sampleBefore);
  });

  it('developer reset clears the whole ledger, unlike a fall', () => {
    const simulation = makeSimulation();
    travel(simulation, 1200);
    expect(simulation.state.distances.lifetimeRunningMetres).toBeGreaterThan(0);
    simulation.resetPrototype();
    expect(simulation.state.distances.lifetimeRunningMetres).toBe(0);
    expect(simulation.state.distances.furthestRoutePositionMetres).toBe(0);
    expect(simulation.state.distances.actualMovementMetres).toBe(0);
    expect(simulation.state.attemptNumber).toBe(1);
  });
});

describe('jump feasibility experiment', () => {
  it('leaves the ground, keeps advancing the route, and lands back on the road', () => {
    const simulation = makeSimulation();
    travel(simulation, 120, { forward: true });
    const stationBefore = simulation.state.player.stationMetres;

    simulation.setInput(held({ forward: true, jump: true }));
    simulation.step(1 / 60);
    expect(simulation.state.player.grounded).toBe(false);

    let airborneSteps = 0;
    simulation.setInput(held({ forward: true }));
    for (let i = 0; i < 300 && !simulation.state.player.grounded; i += 1) {
      simulation.step(1 / 60);
      airborneSteps += 1;
    }

    expect(simulation.state.player.grounded).toBe(true);
    expect(airborneSteps).toBeGreaterThan(5);
    expect(simulation.state.player.heightMetres).toBe(0);
    expect(simulation.state.player.stationMetres).toBeGreaterThan(stationBefore);
  });
});
