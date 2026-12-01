/**
 * M1.5 §13 — the edge diagnostic the developer panel reads.
 *
 * The panel itself needs a browser, but the thing it displays does not, and
 * the thing it displays is where the value is: "why did I fall off there?"
 * is answered by a measured angle and a reason, not by a screenshot.
 *
 * What is asserted is that the diagnostic reports BOTH outcomes. An earlier
 * version only surfaced the saves, which made the panel actively misleading:
 * a steep departure left the last-impact line showing a successful 3-degree
 * glance from thirty seconds earlier, so the one case a tuning session most
 * wants to understand was the one case it could not see.
 */

import { describe, expect, it } from 'vitest';
import { cloneConfig, DEFAULT_CONFIG, DEFAULT_WORLD_SEED } from '../../src/config/GameConfig.js';
import { Simulation } from '../../src/core/Simulation.js';
import { held } from '../helpers/simulate.js';

const STEP = 1 / DEFAULT_CONFIG.simulation.fixedStepHz;

function makeSimulation(): Simulation {
  return new Simulation(DEFAULT_WORLD_SEED, cloneConfig(DEFAULT_CONFIG));
}

/** A heading whose lateral component points outward at `degrees` to the tangent. */
function outwardHeading(degrees: number): number {
  return -(degrees * Math.PI) / 180;
}

function crossAt(simulation: Simulation, degrees: number, steps = 1): void {
  const player = simulation.state.player;
  const width = simulation.world
    .routeOf(player.sectionIndex)
    .halfWidthAtStation(player.stationMetres);
  player.lateralMetres = width - 0.02;
  player.speedMetresPerSecond = 60;
  player.headingOffsetRadians = outwardHeading(degrees);
  simulation.setInput(held({ forward: true, run: true }));
  for (let step = 0; step < steps; step += 1) {
    simulation.step(STEP);
  }
}

describe('M1.5 §13 edge diagnostics', () => {
  it('reports nothing before any contact', () => {
    const simulation = makeSimulation();
    simulation.setInput(held({ forward: true }));
    for (let step = 0; step < 10; step += 1) {
      simulation.step(STEP);
    }
    expect(simulation.lastEdgeDeflection).toBeNull();
  });

  it('reports the angle and reason for a glance that was held', () => {
    const simulation = makeSimulation();
    crossAt(simulation, 6);
    const last = simulation.lastEdgeDeflection;
    expect(last).not.toBeNull();
    expect(last?.outcome.held).toBe(true);
    expect(last?.outcome.reason).toBe('deflected');
    // The angle the diagnostic reports must be the angle that was actually
    // measured, not the configured threshold: 6 degrees in, 6 degrees out.
    // A tenth of a degree of slack, which is far tighter than the one degree
    // of steering a player can perceive.
    expect(last?.outcome.impact?.impactAngleDegrees).toBeCloseTo(6, 1);
    expect(last?.outcome.impact?.edge).toBe('right');
  });

  it('reports the angle and reason for a departure that fell', () => {
    const simulation = makeSimulation();
    crossAt(simulation, 45);
    const last = simulation.lastEdgeDeflection;
    expect(last).not.toBeNull();
    expect(last?.outcome.held).toBe(false);
    expect(last?.outcome.reason).toBe('angle-too-steep');
    expect(last?.outcome.impact?.impactAngleDegrees).toBeCloseTo(45, 1);
    expect(simulation.state.player.grounded).toBe(false);
  });

  it('stamps the tick, so a stale impact cannot read as current', () => {
    const simulation = makeSimulation();
    crossAt(simulation, 6);
    const contactTick = simulation.lastEdgeDeflection?.tick ?? -1;
    expect(contactTick).toBeGreaterThanOrEqual(0);
    // Steer back inboard and run on. The latched impact must stay put while
    // the tick count moves away from it.
    simulation.state.player.headingOffsetRadians = 0;
    simulation.state.player.lateralMetres = 0;
    simulation.setInput(held({ forward: true }));
    for (let step = 0; step < 30; step += 1) {
      simulation.step(STEP);
    }
    expect(simulation.lastEdgeDeflection?.tick).toBe(contactTick);
    expect(simulation.state.tick - contactTick).toBeGreaterThan(25);
  });

  it('keeps the budget readout in step with the physics', () => {
    const simulation = makeSimulation();
    crossAt(simulation, 6);
    // One deflection granted, so one spent out of the configured budget.
    expect(simulation.state.player.edgeDeflectionCount).toBe(1);
    expect(simulation.state.player.edgeDeflectionSuppressionSeconds).toBeGreaterThan(0);
  });
});
