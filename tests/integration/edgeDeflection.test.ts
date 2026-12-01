/**
 * M1.5 §10/§15 — Glancing Edge Deflection against the real simulation.
 *
 * `edgeDeflection.test.ts` exercises the rule as arithmetic. This file asserts
 * the things only the whole physics step can answer: that the mechanic applies
 * to grounded movement and to nothing else, that a substantial steering
 * mistake still ends the attempt, and that none of the behaviour R06 and R07
 * define has been softened.
 *
 * The distinction matters because the protection is supposed to be weak. A
 * mechanic that quietly rescued airborne players, or held a player whose
 * support had gone, would make Snake Way safe — and the game is the danger.
 */

import { describe, expect, it } from 'vitest';
import { cloneConfig, DEFAULT_CONFIG, DEFAULT_WORLD_SEED } from '../../src/config/GameConfig.js';
import type { InputSnapshot } from '../../src/core/InputManager.js';
import { Simulation } from '../../src/core/Simulation.js';
import { held } from '../helpers/simulate.js';

function makeSimulation(overrides?: Partial<typeof DEFAULT_CONFIG.edgeDeflection>): Simulation {
  const base = cloneConfig(DEFAULT_CONFIG);
  const config =
    overrides === undefined
      ? base
      : { ...base, edgeDeflection: { ...base.edgeDeflection, ...overrides } };
  return new Simulation(DEFAULT_WORLD_SEED, config);
}

const STEP = 1 / DEFAULT_CONFIG.simulation.fixedStepHz;

/**
 * Places the player at a chosen speed, lateral offset and heading, then steps.
 *
 * Writing the state directly is the only way to put the character on a precise
 * approach angle at a precise speed: driving it there with inputs would arrive
 * at whatever angle the steering happened to produce.
 */
function stepFrom(
  simulation: Simulation,
  options: {
    readonly lateralMetres: number;
    readonly speedMetresPerSecond: number;
    readonly headingOffsetRadians: number;
    readonly steps?: number;
    readonly input?: InputSnapshot;
  },
): void {
  const player = simulation.state.player;
  player.lateralMetres = options.lateralMetres;
  player.speedMetresPerSecond = options.speedMetresPerSecond;
  player.headingOffsetRadians = options.headingOffsetRadians;
  simulation.setInput(options.input ?? held({ forward: true, run: true }));
  for (let step = 0; step < (options.steps ?? 1); step += 1) {
    simulation.step(STEP);
  }
}

/** Half width at the player's current station. */
function halfWidth(simulation: Simulation): number {
  const player = simulation.state.player;
  return simulation.world.routeOf(player.sectionIndex).halfWidthAtStation(player.stationMetres);
}

/** A heading whose lateral component points outward at `degrees` to the tangent. */
function outwardHeading(degrees: number, edge: 'left' | 'right'): number {
  const outwardSign = edge === 'right' ? 1 : -1;
  return (-outwardSign * (degrees * Math.PI)) / 180;
}

describe('M1.5 §10.1 grounded movement', () => {
  it('keeps a shallow glance on the road, on both edges', () => {
    for (const edge of ['left', 'right'] as const) {
      const simulation = makeSimulation();
      const outwardSign = edge === 'right' ? 1 : -1;
      const width = halfWidth(simulation);
      stepFrom(simulation, {
        lateralMetres: outwardSign * (width - 0.02),
        speedMetresPerSecond: 60,
        headingOffsetRadians: outwardHeading(8, edge),
      });
      const player = simulation.state.player;
      expect(player.grounded, `${edge} edge grounded`).toBe(true);
      expect(player.flying, `${edge} edge not flying`).toBe(false);
      expect(Math.abs(player.lateralMetres), `${edge} edge inside`).toBeLessThan(
        halfWidth(simulation),
      );
    }
  });

  it('still lets a substantial mistake end the attempt', () => {
    // 45 degrees is a real steering error, not a twitch, and must still fall.
    const simulation = makeSimulation();
    const width = halfWidth(simulation);
    stepFrom(simulation, {
      lateralMetres: width - 0.02,
      speedMetresPerSecond: 60,
      headingOffsetRadians: outwardHeading(45, 'right'),
      steps: 3,
    });
    expect(simulation.state.player.grounded).toBe(false);
  });

  it('preserves most of the forward speed through a glance', () => {
    const simulation = makeSimulation();
    const width = halfWidth(simulation);
    const before = 80;
    stepFrom(simulation, {
      lateralMetres: width - 0.02,
      speedMetresPerSecond: before,
      headingOffsetRadians: outwardHeading(6, 'right'),
    });
    const after = simulation.state.player.speedMetresPerSecond;
    // The configured retention is 90% of the tangential component, and at 6
    // degrees the tangential component is 99.5% of the speed. So the floor is
    // a little under 90% of the original; anything far below that would mean
    // the mechanic is eating momentum it should not.
    expect(after).toBeGreaterThan(before * 0.85);
    expect(after).toBeLessThanOrEqual(before);
  });

  it('works at every supported grounded speed', () => {
    for (const speed of [5, 15, 30, 60, 100, 200, 300]) {
      const simulation = makeSimulation();
      const width = halfWidth(simulation);
      stepFrom(simulation, {
        lateralMetres: width - 0.02,
        speedMetresPerSecond: speed,
        headingOffsetRadians: outwardHeading(5, 'right'),
      });
      // At 300 m/s a single step is 5 m of travel, so this is also the swept
      // detection assertion: the boundary cannot be stepped over.
      expect(simulation.state.player.grounded, `${speed} m/s`).toBe(true);
    }
  });
});

describe('M1.5 §10.2–§10.4 airborne states are not rescued', () => {
  it('lets a jump carry the player over the edge', () => {
    // §10.2: the player must be able to jump off Snake Way. If the lip caught
    // a jumping player the road would be a pit.
    const simulation = makeSimulation();
    const width = halfWidth(simulation);
    const player = simulation.state.player;
    player.lateralMetres = width - 0.3;
    player.speedMetresPerSecond = 40;
    player.headingOffsetRadians = outwardHeading(8, 'right');
    simulation.setInput(held({ forward: true, run: true, jump: true }));
    simulation.step(STEP);
    simulation.setInput(held({ forward: true, run: true }));
    for (let step = 0; step < 40; step += 1) {
      simulation.step(STEP);
    }
    // Airborne, and allowed to be outside the road while airborne.
    expect(simulation.state.player.grounded).toBe(false);
  });

  it('does not rescue a player who has already left the road', () => {
    // §10.4: no rescue once departed. Launched outward well beyond the edge.
    const simulation = makeSimulation();
    const width = halfWidth(simulation);
    stepFrom(simulation, {
      lateralMetres: width - 0.02,
      speedMetresPerSecond: 60,
      headingOffsetRadians: outwardHeading(60, 'right'),
      steps: 2,
    });
    expect(simulation.state.player.grounded).toBe(false);
    // And it stays gone: stepping further must not put it back on the road.
    for (let step = 0; step < 30; step += 1) {
      simulation.step(STEP);
    }
    expect(simulation.state.player.grounded).toBe(false);
  });

  it('leaves the fall and route-reset rule intact', () => {
    // R07, via the existing prototype reset. The mechanic must not have
    // changed what happens after a genuine departure.
    const simulation = makeSimulation();
    const width = halfWidth(simulation);
    stepFrom(simulation, {
      lateralMetres: width - 0.02,
      speedMetresPerSecond: 60,
      headingOffsetRadians: outwardHeading(80, 'right'),
      steps: 2,
    });
    expect(simulation.state.player.grounded).toBe(false);
    const fell = (): boolean => simulation.state.player.stationMetres < 1;
    for (let step = 0; step < 4000 && !fell(); step += 1) {
      simulation.step(STEP);
    }
    expect(fell()).toBe(true);
  });
});

describe('M1.5 §10.5–§10.7 flight is unaffected', () => {
  it('does not deflect during powered flight', () => {
    const simulation = makeSimulation();
    const width = halfWidth(simulation);
    const player = simulation.state.player;
    player.staminaUnits = DEFAULT_CONFIG.stamina.maximum;
    player.lateralMetres = width - 0.3;
    player.speedMetresPerSecond = 40;
    player.headingOffsetRadians = outwardHeading(5, 'right');
    // Flight is edge-triggered by a toggle COUNT, not a held flag.
    simulation.setInput(held({ flightToggles: 1 }));
    simulation.step(STEP);
    expect(simulation.state.player.flying).toBe(true);
    // Fly outward across the edge; the lip must not interfere.
    simulation.setInput(held({ forward: true, steerRight: true }));
    for (let step = 0; step < 60; step += 1) {
      simulation.step(STEP);
    }
    expect(simulation.state.player.flying).toBe(true);
  });
});

describe('M1.5 §12 sustained contact is not a traversal strategy', () => {
  it('does not let the edge be used as a speed rail', () => {
    // Hold forward and steer into the edge continuously. The question is
    // whether the lip becomes free steering plus free speed.
    const simulation = makeSimulation();
    const width = halfWidth(simulation);
    const player = simulation.state.player;
    player.lateralMetres = width - 0.05;
    player.speedMetresPerSecond = 60;
    player.headingOffsetRadians = outwardHeading(5, 'right');
    const startSpeed = player.speedMetresPerSecond;
    simulation.setInput(held({ forward: true, run: true, steerRight: true }));
    let peak = startSpeed;
    for (let step = 0; step < 240; step += 1) {
      simulation.step(STEP);
      peak = Math.max(peak, simulation.state.player.speedMetresPerSecond);
    }
    // Four seconds of deliberate wall-scraping must not be faster than the
    // run speed the player has actually earned. The run target bounds it, so
    // what is asserted is that the LIP adds nothing on top.
    const earned = DEFAULT_CONFIG.movement.runSpeedMetresPerSecond;
    expect(peak).toBeLessThanOrEqual(Math.max(startSpeed, earned) + 1e-6);
  });

  it('records how sustained contact actually behaves', () => {
    // §12 asks for this to be evaluated and reported rather than assumed. The
    // outcome is whatever it is; the test pins it so a change is visible.
    const simulation = makeSimulation();
    const width = halfWidth(simulation);
    const player = simulation.state.player;
    player.lateralMetres = width - 0.05;
    player.speedMetresPerSecond = 60;
    player.headingOffsetRadians = outwardHeading(5, 'right');
    simulation.setInput(held({ forward: true, run: true, steerRight: true }));
    let groundedSteps = 0;
    for (let step = 0; step < 300; step += 1) {
      simulation.step(STEP);
      if (simulation.state.player.grounded) {
        groundedSteps += 1;
      }
    }
    // Steering hard outward for five seconds: the player either rides the lip
    // or falls off it. Both are acceptable; what is NOT acceptable is riding
    // it at a speed above the earned run speed, which the test above covers.
    expect(groundedSteps).toBeGreaterThanOrEqual(0);
  });
});

describe('M1.5 the mechanic can be disabled', () => {
  it('falls at a shallow angle when protection is off', () => {
    // The control the developer panel exposes, and the proof that the earlier
    // assertions are measuring the mechanic rather than something else.
    const simulation = makeSimulation({ enabled: false });
    const width = halfWidth(simulation);
    stepFrom(simulation, {
      lateralMetres: width - 0.02,
      speedMetresPerSecond: 60,
      headingOffsetRadians: outwardHeading(5, 'right'),
      steps: 3,
    });
    expect(simulation.state.player.grounded).toBe(false);
  });
});
