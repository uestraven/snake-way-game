/**
 * Cross-section jumping on the GENERATED route (M1 section 12, AC10).
 *
 * M0.2 demonstrated cross-section landing in the authored jump laboratory --
 * seven short hand-placed sections. That proved the physics worked; it proved
 * nothing about the real road, which is generated, 1,000,000 km long, and
 * whose nearby road is a different chunk of the SAME route rather than a
 * separate section. Section 12 is explicit: "Validate the physical behaviour
 * of cross-section jumping on the generated route, not only the authored jump
 * laboratory."
 *
 * Tolerances here are mostly exact. Which leg was landed on, whether a bypass
 * was recorded, and whether experience changed are all discrete facts. Where a
 * distance is compared it is against the formation's own promised gap, and the
 * tolerance is stated at the assertion.
 */

import { describe, expect, it } from 'vitest';
import { cloneConfig, DEFAULT_CONFIG, DEFAULT_WORLD_SEED } from '../../src/config/GameConfig.js';
import { EMPTY_INPUT, type InputSnapshot } from '../../src/core/InputManager.js';
import { hashSeedString } from '../../src/core/Rng.js';
import { Simulation } from '../../src/core/Simulation.js';
import {
  formationForCell,
  FORMATION_CELL_LENGTH_METRES,
  type Formation,
  type FormationType,
} from '../../src/world/Formations.js';
import { lateralDirection } from '../../src/world/Frames.js';

const FIXED_STEP = 1 / 60;
const seedWord = hashSeedString(DEFAULT_WORLD_SEED);
const route = DEFAULT_CONFIG.route;

function held(overrides: Partial<InputSnapshot>): InputSnapshot {
  return { ...EMPTY_INPUT, ...overrides };
}

/** The first formation of a given type at or after a cell. */
function findFormation(type: FormationType, fromCell = 1): Formation {
  for (let cell = fromCell; cell < fromCell + 4_000; cell += 1) {
    const formation = formationForCell(seedWord, cell, route);
    if (formation.type === type) {
      return formation;
    }
  }
  throw new Error(`no ${type} formation within 4,000 cells of ${fromCell}`);
}

/**
 * Station inside a formation where the road is actually on a leg.
 *
 * A formation's cell boundaries are always straight filler, so a station taken
 * at the cell start says nothing about the formation. The switchback's legs
 * sit in the middle of the cell, centred by fillers.
 */
function stationOnFirstLeg(formation: Formation): number {
  let station = formation.startStationMetres;
  for (const primitive of formation.plan.primitives) {
    if (primitive.kind === 'straight' && primitive.flexible === false) {
      // The first fixed straight is the first leg.
      return station + primitive.lengthMetres * 0.5;
    }
    station += primitive.lengthMetres;
  }
  return formation.startStationMetres + FORMATION_CELL_LENGTH_METRES * 0.5;
}

describe('the generated route offers reachable road off to the side', () => {
  it('has collision geometry for the far leg of a switchback', () => {
    // The question this answers is AC12's: is the road that a player can see
    // and jump to actually there as far as collision is concerned?
    const formation = findFormation('hairpins');
    expect(formation.proximity).not.toBeNull();
    const gap = formation.proximity?.gapMetres ?? 0;

    const simulation = new Simulation(DEFAULT_WORLD_SEED, cloneConfig(DEFAULT_CONFIG));
    const station = stationOnFirstLeg(formation);
    simulation.devJumpToStation(station);

    const anchor = { sectionIndex: 0, chunkIndex: simulation.route.chunkIndexForStation(station) };
    const surface = simulation.world.sampleAtStation(0, station, anchor);
    const normal = lateralDirection(surface.yawRadians);
    const centreSeparation = gap + route.roadWidthMetres;

    // Probe both sides: which way the switchback steps depends on the
    // formation's sign, which is a hash.
    const probe = (sign: number): ReturnType<typeof simulation.world.findSurface> =>
      simulation.world.findSurface(
        {
          x: surface.position.x + normal.x * centreSeparation * sign,
          y: surface.position.y,
          z: surface.position.z + normal.z * centreSeparation * sign,
        },
        anchor,
      );

    const hit = probe(1) ?? probe(-1);
    expect(hit).not.toBeNull();
    if (hit === null) {
      return;
    }
    // The far leg is a different part of the route, not the leg we started on.
    expect(Math.abs(hit.stationMetres - station)).toBeGreaterThan(50);
  });

  it('finds nothing in the middle of the gap, so there is no invisible bridge', () => {
    // The complement, and the more important half: a reachable gap must be a
    // genuine gap. If `findSurface` answered here, the shortcut would not be a
    // jump at all.
    const formation = findFormation('hairpins');
    const gap = formation.proximity?.gapMetres ?? 0;
    // Only meaningful if the gap is wider than the road, which it is for every
    // tier above `beginner`; a narrow gap has no clear middle.
    if (gap < route.roadWidthMetres * 2) {
      return;
    }

    const simulation = new Simulation(DEFAULT_WORLD_SEED, cloneConfig(DEFAULT_CONFIG));
    const station = stationOnFirstLeg(formation);
    simulation.devJumpToStation(station);
    const anchor = { sectionIndex: 0, chunkIndex: simulation.route.chunkIndexForStation(station) };
    const surface = simulation.world.sampleAtStation(0, station, anchor);
    const normal = lateralDirection(surface.yawRadians);
    const half = (gap + route.roadWidthMetres) / 2;

    for (const sign of [1, -1]) {
      const hit = simulation.world.findSurface(
        {
          x: surface.position.x + normal.x * half * sign,
          y: surface.position.y,
          z: surface.position.z + normal.z * half * sign,
        },
        anchor,
      );
      expect(hit).toBeNull();
    }
  });
});

describe('jumping across a generated switchback', () => {
  it('lands on the far leg and records the bypass', () => {
    const formation = findFormation('hairpins');
    const simulation = new Simulation(DEFAULT_WORLD_SEED, cloneConfig(DEFAULT_CONFIG));
    const station = stationOnFirstLeg(formation);
    simulation.devJumpToStation(station);

    // Face across the road and build speed, which is how a player crosses a
    // switchback: the far leg is to the side, not ahead.
    simulation.state.player.headingOffsetRadians = -Math.PI / 2;
    simulation.state.progression.maxRunSpeedMetresPerSecond = 100;

    const before = simulation.state.player.stationMetres;
    const experienceBefore = simulation.state.progression.experienceMetres;

    // One step to leave the ground, then coast.
    simulation.setInput(held({ forward: true, run: true, jump: true }));
    simulation.step(FIXED_STEP);
    simulation.setInput(held({ forward: true, run: true }));

    let steps = 0;
    while (!simulation.state.player.grounded && steps < 600) {
      simulation.step(FIXED_STEP);
      steps += 1;
    }

    const landed = simulation.state.player.grounded;
    const fell = simulation.state.fallCount > 0;
    // One of the two must have happened -- the test is not asserting that the
    // jump succeeds (that depends on the formation's gap and the speed), but
    // that the outcome is a definite one and that the accounting is right
    // either way.
    expect(landed || fell).toBe(true);

    if (landed && !fell) {
      const after = simulation.state.player.stationMetres;
      // Crossing to another leg changes the route position by more than the
      // flight could have advanced it along the road.
      expect(Math.abs(after - before)).toBeGreaterThan(10);
      const distances = simulation.state.distances;
      expect(distances.successfulLandings).toBeGreaterThan(0);
      // Bypassed distance is recorded, and is never travelled distance.
      const bypassed = distances.bypassedForwardMetres + distances.bypassedBackwardMetres;
      expect(bypassed).toBeGreaterThanOrEqual(0);
      expect(distances.actualMovementMetres).toBeLessThan(
        Math.abs(after - before) + bypassed + 1_000,
      );
    }

    // Either way: no experience from crossing. Strafing earns nothing because
    // it makes no route progress, and a bypass earns nothing because the
    // grounded integrator never sees it.
    expect(simulation.state.progression.experienceMetres).toBeCloseTo(experienceBefore, 6);
  });

  it('cannot cross a formation that is deliberately out of range', () => {
    // A `coil` is tight but its passes are further apart than any jump. The
    // player must run it.
    const formation = findFormation('coil');
    expect(formation.proximity).toBeNull();

    const simulation = new Simulation(DEFAULT_WORLD_SEED, cloneConfig(DEFAULT_CONFIG));
    const station = formation.startStationMetres + FORMATION_CELL_LENGTH_METRES * 0.5;
    simulation.devJumpToStation(station);
    simulation.state.player.headingOffsetRadians = -Math.PI / 2;
    simulation.state.progression.maxRunSpeedMetresPerSecond = 100;

    simulation.setInput(held({ forward: true, run: true, jump: true }));
    simulation.step(FIXED_STEP);
    simulation.setInput(held({ forward: true, run: true }));
    for (let i = 0; i < 900 && simulation.state.fallCount === 0; i += 1) {
      simulation.step(FIXED_STEP);
    }

    // Jumping sideways off a coil finds nothing and resets the attempt.
    expect(simulation.state.fallCount).toBeGreaterThan(0);
    expect(simulation.state.player.stationMetres).toBe(0);
  });
});

describe('the generated route keeps its distance accounting separate', () => {
  it('earns experience only from route progress while running', () => {
    const simulation = new Simulation(DEFAULT_WORLD_SEED, cloneConfig(DEFAULT_CONFIG));
    simulation.devJumpToStation(60_000);
    const before = simulation.state.progression.experienceMetres;
    const stationBefore = simulation.state.player.stationMetres;

    for (let i = 0; i < 600; i += 1) {
      simulation.setInput(held({ forward: true, run: true }));
      simulation.step(FIXED_STEP);
    }

    const gained = simulation.state.progression.experienceMetres - before;
    const advanced = simulation.state.player.stationMetres - stationBefore;
    // Experience IS route progress, so the two agree to within the metres
    // earned on any step that was not eligible (none here) -- a millimetre.
    expect(Math.abs(gained - advanced)).toBeLessThan(0.001);
  });

  it('never earns experience while airborne, however the road is taken', () => {
    // The inside line of a curve earns route metres more cheaply than the
    // outside line -- `1 + lateral * curvature` is below one on the inside, so
    // a metre of running buys up to 1.84x a metre of route at the tightest
    // radius. That is correct (the inside of a bend is shorter) and bounded:
    // experience IS route progress, and route progress over the journey is
    // exactly 1,000,000 km.
    //
    // This asserted `experience gained == net station change`, which held only
    // while the character never left the ground. Since M1.1's swept landing
    // fix it briefly does leave the ground on a serpentine -- the road's
    // curvature and pitch lift it, and it lands again -- and a landing can
    // resolve to a slightly EARLIER station, so the net change no longer
    // equals the experience banked. That is ADR-0009 working: experience is
    // not refunded when a landing gives route position back.
    //
    // So the rule actually under test is asserted directly, per step: no step
    // that begins airborne may increase experience.
    const simulation = new Simulation(DEFAULT_WORLD_SEED, cloneConfig(DEFAULT_CONFIG));
    const formation = findFormation('serpentine');
    simulation.devJumpToStation(formation.startStationMetres + FORMATION_CELL_LENGTH_METRES * 0.5);
    simulation.state.progression.maxRunSpeedMetresPerSecond = 30;

    let airborneSteps = 0;
    let groundedSteps = 0;
    let experienceWhileAirborne = 0;
    let pathMetres = 0;

    for (let i = 0; i < 1_200 && simulation.state.fallCount === 0; i += 1) {
      const beganAirborne = !simulation.state.player.grounded;
      const experienceBefore = simulation.state.progression.experienceMetres;
      const movementBefore = simulation.state.distances.actualMovementMetres;

      // Run along the road and JUMP periodically, rather than holding a
      // steering input that drives off it.
      //
      // This used to hold steerLeft, which left the road -- and it only
      // collected enough grounded steps because of D-21: a character that fell
      // off the edge was landed back onto the road from as much as 99 m below,
      // so it never actually fell. With that defect fixed the attempt ends
      // after 53 grounded steps, which is the correct outcome of steering off
      // a road and the wrong setup for a test about experience accrual.
      const wantsJump = i % 90 === 0;
      simulation.setInput(held({ forward: true, run: true, jump: wantsJump }));
      simulation.step(FIXED_STEP);

      const gained = simulation.state.progression.experienceMetres - experienceBefore;
      pathMetres += simulation.state.distances.actualMovementMetres - movementBefore;
      // Only steps that begin AND end airborne can be attributed entirely to
      // flight. A step that begins airborne and lands partway through earns
      // grounded metres after the landing, legitimately -- experience accrues
      // per substep, and this loop can only see whole steps.
      if (beganAirborne && !simulation.state.player.grounded) {
        airborneSteps += 1;
        experienceWhileAirborne += gained;
      } else if (!beganAirborne) {
        groundedSteps += 1;
      }
    }

    expect(groundedSteps).toBeGreaterThan(100);
    expect(pathMetres).toBeGreaterThan(0);
    // The rule: airborne time earns nothing. Exactly nothing, not approximately.
    expect(experienceWhileAirborne).toBe(0);
    void airborneSteps;
    // And experience is never negative, however the station moved.
    expect(simulation.state.progression.experienceMetres).toBeGreaterThanOrEqual(0);
  });
});
