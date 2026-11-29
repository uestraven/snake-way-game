/**
 * M1.2 section 19 — collision across every movement state.
 *
 * Section 19 lists fifteen states that must all land reliably and still fall
 * legitimately. Most are covered where they belong: jumping and high-speed
 * landing in `sweptCollision.test.ts`, flight activation through landing in
 * `flight.test.ts`, cross-section and vertically separated surfaces in
 * `jumping.test.ts`.
 *
 * What is here is the rest, and the two halves of section 19's requirement are
 * tested as a pair in each case: **a valid landing must succeed** and **a
 * genuine miss must remain capable of causing failure**. A test suite that
 * only asserted the first would pass trivially on a build with safety
 * snapping, which is the defect D-21 was.
 */

import { describe, expect, it } from 'vitest';
import {
  cloneConfig,
  DEFAULT_CONFIG,
  DEFAULT_WORLD_SEED,
  type GameConfig,
} from '../../src/config/GameConfig.js';
import { EMPTY_INPUT, type InputSnapshot } from '../../src/core/InputManager.js';
import { Simulation } from '../../src/core/Simulation.js';
import { hashSeedString } from '../../src/core/Rng.js';
import {
  FORMATION_CELL_LENGTH_METRES,
  formationForCell,
  FORMATION_CATEGORY,
} from '../../src/world/Formations.js';
import { driveAlongRoad } from '../../src/devtools/TestController.js';
import type { VerticalCharacter } from '../../src/world/VerticalProfiles.js';

const FIXED_STEP = 1 / 60;
const seedWord = hashSeedString(DEFAULT_WORLD_SEED);
const route = DEFAULT_CONFIG.route;

function held(overrides: Partial<InputSnapshot>): InputSnapshot {
  return { ...EMPTY_INPUT, ...overrides };
}

function simulationAt(stationMetres: number, overrides?: Partial<GameConfig>): Simulation {
  const base = cloneConfig(DEFAULT_CONFIG);
  const config: GameConfig = {
    ...base,
    progression: { ...base.progression, enabled: false },
    ...overrides,
  };
  const simulation = new Simulation(DEFAULT_WORLD_SEED, config);
  simulation.devJumpToStation(stationMetres);
  return simulation;
}

function run(simulation: Simulation, input: InputSnapshot, seconds: number): void {
  const steps = Math.round(seconds / FIXED_STEP);
  for (let i = 0; i < steps; i += 1) {
    simulation.setInput(input);
    simulation.step(FIXED_STEP);
  }
}

/**
 * Drives along the road with the competent automated controller.
 *
 * Holding forward with no steering does NOT follow the road -- that is R04 and
 * M0.1's measured "holding forward without steering departs the pathway", and
 * on M1.2's continuously winding road it departs within a few seconds. The
 * first version of these tests held forward for thirty seconds and measured
 * the subsequent fall, which is the road working rather than collision
 * failing.
 *
 * Returns the number of steps spent airborne, which for grounded running over
 * crest-safe terrain must be zero.
 */
function driveFor(
  simulation: Simulation,
  seconds: number,
  extra: Partial<InputSnapshot> = {},
): { airborneSteps: number; stationCovered: number } {
  const steps = Math.round(seconds / FIXED_STEP);
  const start = simulation.state.distances.routePositionMetres;
  let airborneSteps = 0;
  for (let i = 0; i < steps; i += 1) {
    const base = driveAlongRoad(simulation.state);
    simulation.setInput({ ...base, forward: true, run: true, ...extra });
    simulation.step(FIXED_STEP);
    if (!simulation.state.player.grounded) {
      airborneSteps += 1;
    }
    if (simulation.state.fallCount > 0) {
      break;
    }
  }
  return {
    airborneSteps,
    stationCovered: simulation.state.distances.routePositionMetres - start,
  };
}

/** Station inside the first cell with a given vertical character. */
function stationWithVerticalCharacter(character: VerticalCharacter): number {
  for (let cell = 2; cell < 4_000; cell += 1) {
    const formation = formationForCell(seedWord, cell, route);
    if (formation.verticalCharacter === character) {
      return formation.startStationMetres + FORMATION_CELL_LENGTH_METRES * 0.5;
    }
  }
  throw new Error(`no ${character} cell found`);
}

/** Station inside the first cell of a horizontal category. */
function stationInCategory(category: string): number {
  for (let cell = 2; cell < 4_000; cell += 1) {
    const formation = formationForCell(seedWord, cell, route);
    if (FORMATION_CATEGORY[formation.type] === category) {
      return formation.startStationMetres + FORMATION_CELL_LENGTH_METRES * 0.4;
    }
  }
  throw new Error(`no ${category} formation found`);
}

describe('collision while braking (section 19)', () => {
  it('stays on the road through a full brake from the speed ceiling', () => {
    const simulation = simulationAt(stationInCategory('straightaway'), {
      movement: { ...DEFAULT_CONFIG.movement, runSpeedMetresPerSecond: 300 },
    });
    driveFor(simulation, 25);
    expect(simulation.state.fallCount).toBe(0);
    expect(simulation.state.player.speedMetresPerSecond).toBeGreaterThan(250);

    // Brake to a standstill, still steering. The character must stay grounded
    // throughout: a brake that broke contact would be a launch, and section 11
    // requires no invalid instantaneous position changes.
    //
    // Steering continues during the brake because the road is winding and a
    // 641 m stop crosses real curvature -- braking in a straight line while
    // the road turns is how the first version of this test drove off the edge
    // and then asserted the resulting fall was a collision defect.
    let maxStep = 0;
    let lostContact = false;
    let previous = simulation.state.player.stationMetres;
    for (let i = 0; i < 60 * 10; i += 1) {
      const base = driveAlongRoad(simulation.state);
      simulation.setInput({ ...base, brake: true });
      simulation.step(FIXED_STEP);
      maxStep = Math.max(maxStep, Math.abs(simulation.state.player.stationMetres - previous));
      previous = simulation.state.player.stationMetres;
      lostContact = lostContact || !simulation.state.player.grounded;
      if (Math.abs(simulation.state.player.speedMetresPerSecond) < 1e-6) {
        break;
      }
    }

    expect(lostContact).toBe(false);
    expect(simulation.state.fallCount).toBe(0);
    expect(simulation.state.player.speedMetresPerSecond).toBeCloseTo(0, 6);
    // One step at 300 m/s is 5 m. Nothing may move further than that in a
    // single step, which is what "no invalid instantaneous position change"
    // means in a fixed-step simulation.
    expect(maxStep).toBeLessThan(5.1);
  });

  it('brakes safely on a descending road, where gravity is helping', () => {
    const simulation = simulationAt(stationWithVerticalCharacter('dip'), {
      movement: { ...DEFAULT_CONFIG.movement, runSpeedMetresPerSecond: 200 },
    });
    driveFor(simulation, 15);
    driveFor(simulation, 5, { brake: true });

    expect(simulation.state.player.grounded).toBe(true);
    expect(simulation.state.fallCount).toBe(0);
    expect(Math.abs(simulation.state.player.speedMetresPerSecond)).toBeLessThan(1);
  });
});

describe('collision on the new vertical terrain (section 19)', () => {
  for (const character of ['hilly', 'ridge', 'dip'] as const) {
    it(`keeps contact over ${character} terrain at the speed ceiling`, () => {
      const simulation = simulationAt(stationWithVerticalCharacter(character), {
        movement: { ...DEFAULT_CONFIG.movement, runSpeedMetresPerSecond: 300 },
      });

      // Thirty seconds of driving crosses several crests and several chunk
      // boundaries.
      const { airborneSteps, stationCovered } = driveFor(simulation, 30);

      // Section 7: "At supported running speeds, valid crests and descents
      // must not unexpectedly launch the player." The vertical profile's grade
      // transitions are rate-limited to half the crest bound at the ceiling,
      // so the character should never leave the surface at all.
      expect(airborneSteps).toBe(0);
      expect(simulation.state.fallCount).toBe(0);
      expect(stationCovered).toBeGreaterThan(1_000);
    });
  }
});

describe('a genuine miss still fails (section 19)', () => {
  it('ends the attempt when the character runs off the edge', () => {
    // The counterpart to every "landing works" test above, and the regression
    // test for D-21: M1.1 landed a character 99 m below the road it fell off,
    // so running off the edge was survivable indefinitely.
    const simulation = simulationAt(4_000);
    const attemptBefore = simulation.state.attemptNumber;

    let fell = false;
    for (let i = 0; i < 60 * 40; i += 1) {
      simulation.setInput(held({ forward: true, run: true, steerRight: true }));
      simulation.step(FIXED_STEP);
      if (simulation.state.fallCount > 0) {
        fell = true;
        break;
      }
    }

    expect(fell).toBe(true);
    expect(simulation.state.attemptNumber).toBeGreaterThan(attemptBefore);
  });

  it('does not rescue a character that is far below the road it left', () => {
    // The mechanism, asserted directly: a character placed well below the road
    // but still laterally over it must keep falling. The bound is one
    // substep's vertical travel plus the landing tolerance, which at any
    // plausible speed is a few metres -- so 60 m below must not land.
    const simulation = simulationAt(stationInCategory('winding'));
    const player = simulation.state.player;

    // Take off, then push the character down to 60 m below the surface.
    simulation.setInput(held({ forward: true, run: true, jump: true }));
    simulation.step(FIXED_STEP);
    expect(player.grounded).toBe(false);
    player.airPositionY -= 60;
    player.airVelocityY = -20;

    run(simulation, held({}), 0.5);

    // Still airborne and still descending: no landing was manufactured.
    expect(player.grounded).toBe(false);
    expect(player.heightMetres).toBeLessThan(-50);
  });
});
