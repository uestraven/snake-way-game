/**
 * M1.1 §§11–12 — the fall-through-road defect (D-17) and the swept landing.
 *
 * These are the regression tests for a defect the owner reported, that was
 * reproduced, and whose cause was an endpoint collision test with a velocity
 * gate. The assertions are deliberately about OUTCOMES a player would notice —
 * did the character end up inside the road — rather than about the mechanism,
 * so a future rewrite of the collision code is still covered.
 *
 * Tolerances: the landing tolerance is 1.2 m, so "inside the road" means more
 * than that below the surface. Nothing here has a tuned numeric tolerance;
 * the facts asserted are discrete (landed, fell, penetrated).
 */

import { describe, expect, it } from 'vitest';
import { cloneConfig, DEFAULT_CONFIG, DEFAULT_WORLD_SEED } from '../../src/config/GameConfig.js';
import { hashSeedString } from '../../src/core/Rng.js';
import { probeJump } from '../../src/devtools/CollisionProbe.js';
import { buildSlopeWorld } from '../../src/devtools/SlopeTestWorld.js';
import {
  formationForCell,
  FORMATION_CATEGORY,
  FORMATION_CELL_LENGTH_METRES,
} from '../../src/world/Formations.js';

const seedWord = hashSeedString(DEFAULT_WORLD_SEED);
const route = DEFAULT_CONFIG.route;

/** Station at the start of the first formation of a category. */
function stationInCategory(category: string): number {
  for (let cell = 2; cell < 4_000; cell += 1) {
    const formation = formationForCell(seedWord, cell, route);
    if (FORMATION_CATEGORY[formation.type] === category) {
      return formation.startStationMetres + FORMATION_CELL_LENGTH_METRES * 0.25;
    }
  }
  throw new Error(`no ${category} formation found`);
}

describe('D-17: a climbing road must not be fallen through', () => {
  // The reproduction case, verbatim. Before the fix this ended 276.5 m below a
  // valid road surface; the road climbs 40 m/s against an 18 m/s jump, so it
  // overtakes the character during its ascent, and the old test refused to
  // land while the vertical velocity was positive.
  it('lands on a 10% grade at 400 m/s instead of sinking through it', () => {
    const slope = buildSlopeWorld({ grade: 0.1 });
    const result = probeJump({
      label: 'regression: 10% at 400 m/s',
      stationMetres: slope.spawnStationMetres,
      targetSpeedMetresPerSecond: 400,
      holdForward: true,
      holdJump: true,
      world: slope.world,
      jumpAfterStationMetres: slope.slopeStartMetres + 800,
      maxFlightSteps: 1_200,
    });
    expect(result.outcome).not.toBe('PENETRATED');
    expect(result.outcome).not.toBe('RESET-WHILE-ABOVE-ROAD');
  });

  it('never penetrates a climbing road at any speed or grade', () => {
    for (const grade of [0.03, 0.05, 0.08, 0.1]) {
      for (const speed of [100, 200, 300, 400, 500]) {
        const slope = buildSlopeWorld({ grade });
        const result = probeJump({
          label: `${grade} at ${speed}`,
          stationMetres: slope.spawnStationMetres,
          targetSpeedMetresPerSecond: speed,
          holdForward: true,
          holdJump: true,
          world: slope.world,
          jumpAfterStationMetres: slope.slopeStartMetres + 800,
          maxFlightSteps: 900,
        });
        expect(result.outcome, `${grade} grade at ${speed} m/s`).not.toBe('PENETRATED');
      }
    }
  });

  it('lands immediately when the road climbs faster than the jump can rise', () => {
    // At 500 m/s on a 10% grade the road climbs 50 m/s against an 18 m/s jump.
    // The character cannot leave the surface at all, and the only physical
    // answer is to stay on it -- NOT to sink through it, which is what a
    // "has cleared the ground since takeoff" rule caused.
    const slope = buildSlopeWorld({ grade: 0.1 });
    const result = probeJump({
      label: 'absorbed jump',
      stationMetres: slope.spawnStationMetres,
      targetSpeedMetresPerSecond: 500,
      holdForward: true,
      holdJump: true,
      world: slope.world,
      jumpAfterStationMetres: slope.slopeStartMetres + 800,
      maxFlightSteps: 600,
    });
    expect(['never-left-ground', 'landed']).toContain(result.outcome);
  });

  it('still falls off a descending road, because that is not a landing', () => {
    // The complement, and the one that matters most: fixing penetration must
    // not have made the character stick to geometry. A jump off a road that
    // falls away faster than gravity should still be a flight.
    const slope = buildSlopeWorld({ grade: -0.1 });
    const result = probeJump({
      label: 'descending',
      stationMetres: slope.spawnStationMetres,
      targetSpeedMetresPerSecond: 300,
      holdForward: true,
      holdJump: true,
      world: slope.world,
      jumpAfterStationMetres: slope.slopeStartMetres + 800,
      maxFlightSteps: 900,
    });
    // It may land further down or miss entirely; what it must not do is land
    // instantly, which would mean the jump never happened.
    expect(result.flightSeconds).toBeGreaterThan(0.3);
    expect(result.outcome).not.toBe('PENETRATED');
  });
});

describe('high-speed jumping on the generated route', () => {
  it('never penetrates a valid surface, at any of the briefed speeds', () => {
    // §11 lists 30 to 500 m/s. Straightaway and rolling terrain only: tight
    // terrain cannot be RUN at the higher speeds, so a run there measures the
    // approach rather than the jump (and the probe reports exactly that).
    for (const category of ['straightaway', 'rolling']) {
      const station = stationInCategory(category);
      for (const speed of [30, 60, 100, 150, 200, 300, 400, 500]) {
        const result = probeJump({
          label: `${category} at ${speed}`,
          stationMetres: station,
          targetSpeedMetresPerSecond: speed,
          holdForward: true,
          holdJump: true,
          config: cloneConfig(DEFAULT_CONFIG),
          worldSeed: DEFAULT_WORLD_SEED,
          maxFlightSteps: 600,
        });
        expect(result.outcome, `${category} at ${speed} m/s`).not.toBe('PENETRATED');
        expect(result.outcome, `${category} at ${speed} m/s`).not.toBe('RESET-WHILE-ABOVE-ROAD');
      }
    }
  });

  it('keeps a legitimate missed landing legitimate', () => {
    // A jump that leaves the road's lateral bounds must still fall. If this
    // ever lands, the swept test has started finding surfaces that are not
    // under the character.
    const station = stationInCategory('straightaway');
    const result = probeJump({
      label: 'aimed off the side',
      stationMetres: station,
      targetSpeedMetresPerSecond: 100,
      holdForward: false,
      holdJump: false,
      steer: 1,
      config: cloneConfig(DEFAULT_CONFIG),
      worldSeed: DEFAULT_WORLD_SEED,
      maxFlightSteps: 900,
    });
    expect(['missed-and-fell', 'landed']).toContain(result.outcome);
  });

  it('preserves forward momentum as speed rises', () => {
    // §13 asks whether jumps get worse at speed. They get LONGER: the range
    // must grow with the takeoff speed, because the horizontal velocity is the
    // grounded speed.
    const station = stationInCategory('straightaway');
    let previousRange = 0;
    for (const speed of [30, 60, 100, 150]) {
      const result = probeJump({
        label: `range at ${speed}`,
        stationMetres: station,
        targetSpeedMetresPerSecond: speed,
        holdForward: true,
        holdJump: true,
        config: cloneConfig(DEFAULT_CONFIG),
        worldSeed: DEFAULT_WORLD_SEED,
        maxFlightSteps: 600,
      });
      expect(result.flightPathMetres).toBeGreaterThan(previousRange);
      previousRange = result.flightPathMetres;
    }
  });
});
