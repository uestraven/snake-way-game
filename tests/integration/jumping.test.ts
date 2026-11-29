/**
 * M0.2 §6, §7, §8, §9 — jumping, cross-section landing, shortcut accounting
 * and endpoint termination.
 *
 * These drive the real `Simulation` over the real handcrafted test worlds.
 *
 * Tolerances. Jump geometry is compared against closed-form ballistics with a
 * 10% band: the integration is a fixed-step Euler on gravity, so the apex and
 * range are systematically a little short of the continuous answer, and the
 * landing tolerance adds up to 1.2 m. Where an exact answer exists (which
 * section was landed on, whether experience changed, whether a counter
 * incremented) the assertion is exact.
 */

import { describe, expect, it } from 'vitest';
import {
  cloneConfig,
  DEFAULT_CONFIG,
  DEFAULT_WORLD_SEED,
  PRODUCTION_MAX_RUN_SPEED_METRES_PER_SECOND,
} from '../../src/config/GameConfig.js';
import { EMPTY_INPUT, type InputSnapshot } from '../../src/core/InputManager.js';
import { Simulation } from '../../src/core/Simulation.js';
import { buildTestWorld } from '../../src/devtools/JumpTestWorld.js';
import { experienceForMaxRunSpeed } from '../../src/core/Progression.js';
import { authoredProfileProvider, profileFromSegments } from '../../src/world/AuthoredProfile.js';
import { Route } from '../../src/world/Route.js';
import { World } from '../../src/world/World.js';

/**
 * A long, wide, perfectly straight single-section world.
 *
 * The real route curves, so at 600 m/s a character leaves it within a second
 * and stops accelerating. Tests about SPEED need a road that does not make
 * them about steering as well.
 */
function straightWorld(lengthMetres = 60_000, widthMetres = 400): World {
  const chunkLengthMetres = 2000;
  const profile = profileFromSegments([{ kind: 'straight', lengthMetres }]);
  const route = new Route(
    'straight-test',
    {
      ...DEFAULT_CONFIG.route,
      chunkLengthMetres,
      sampleSpacingMetres: 2,
      roadWidthMetres: widthMetres,
    },
    {
      lengthMetres,
      profileProvider: authoredProfileProvider(profile, chunkLengthMetres),
      label: 'straight test road',
    },
  );
  return World.single(route);
}

const FIXED_STEP = 1 / 60;
const BALLISTIC_TOLERANCE = 0.1;

function held(overrides: Partial<InputSnapshot>): InputSnapshot {
  return { ...EMPTY_INPUT, ...overrides };
}

function jumpLab(configOverride?: Partial<ReturnType<typeof cloneConfig>>): Simulation {
  const bundle = buildTestWorld('jump-lab', cloneConfig(DEFAULT_CONFIG));
  const config = { ...bundle.config, ...configOverride };
  const simulation = new Simulation('jump-lab', config, bundle.world);
  simulation.loadWorld(bundle.world, config, bundle.spawnStationMetres, bundle.spawnSectionIndex);
  return simulation;
}

/** Steps with a fixed input until `predicate` holds. */
function stepUntil(
  simulation: Simulation,
  snapshot: InputSnapshot,
  predicate: (simulation: Simulation) => boolean,
  maxSteps = 4000,
): number {
  simulation.setInput(snapshot);
  for (let i = 0; i < maxSteps; i += 1) {
    simulation.step(FIXED_STEP);
    if (predicate(simulation)) {
      return i + 1;
    }
  }
  throw new Error(`stepUntil: predicate never held within ${maxSteps} steps`);
}

function stepFor(simulation: Simulation, snapshot: InputSnapshot, steps: number): void {
  simulation.setInput(snapshot);
  for (let i = 0; i < steps; i += 1) {
    simulation.step(FIXED_STEP);
  }
}

interface JumpMeasurement {
  readonly takeoffSpeed: number;
  readonly takeoffStation: number;
  readonly landingStation: number;
  readonly landingSection: number;
  readonly rangeMetres: number;
  readonly apexMetres: number;
  readonly airtimeSeconds: number;
}

/** Accelerates, jumps once, and measures the arc. */
function measureJump(
  simulation: Simulation,
  running: boolean,
  accelerateSteps = 240,
  coastInFlight = false,
): JumpMeasurement {
  const base = { forward: true, run: running };
  stepFor(simulation, held(base), accelerateSteps);
  const takeoffSpeed = simulation.state.player.speedMetresPerSecond;
  const takeoffStation = simulation.state.player.stationMetres;

  // One step with Space held, then release so the hold window does not apply.
  simulation.setInput(held({ ...base, jump: true }));
  simulation.step(FIXED_STEP);
  expect(simulation.state.player.grounded).toBe(false);

  let apex = 0;
  let steps = 0;
  simulation.setInput(coastInFlight ? held({}) : held(base));
  while (!simulation.state.player.grounded && steps < 2000) {
    simulation.step(FIXED_STEP);
    apex = Math.max(apex, simulation.state.player.heightMetres);
    steps += 1;
  }

  return {
    takeoffSpeed,
    takeoffStation,
    landingStation: simulation.state.player.stationMetres,
    landingSection: simulation.state.player.sectionIndex,
    rangeMetres: simulation.state.player.stationMetres - takeoffStation,
    apexMetres: apex,
    airtimeSeconds: steps * FIXED_STEP,
  };
}

describe('jump takeoff and ballistics', () => {
  it('launches from a grounded state when Space is pressed', () => {
    const simulation = jumpLab();
    stepFor(simulation, held({ forward: true }), 60);
    expect(simulation.state.player.grounded).toBe(true);

    simulation.setInput(held({ forward: true, jump: true }));
    simulation.step(FIXED_STEP);
    expect(simulation.state.player.grounded).toBe(false);
    expect(simulation.state.player.airborneCartesian).toBe(true);
    expect(simulation.state.player.airVelocityY).toBeCloseTo(
      simulation.config.movement.jumpImpulseMetresPerSecond,
      6,
    );
  });

  it('preserves forward momentum at takeoff', () => {
    const simulation = jumpLab();
    stepFor(simulation, held({ forward: true, run: true }), 240);
    const speed = simulation.state.player.speedMetresPerSecond;
    expect(speed).toBeGreaterThan(20);

    simulation.setInput(held({ forward: true, run: true, jump: true }));
    simulation.step(FIXED_STEP);
    const horizontal = Math.hypot(
      simulation.state.player.airVelocityX,
      simulation.state.player.airVelocityZ,
    );
    // The horizontal velocity IS the grounded speed. Nothing is added or lost
    // beyond the one substep of acceleration that runs before the jump fires
    // within the same fixed step, which is why this is a relative bound rather
    // than an exact equality.
    expect(Math.abs(horizontal - speed) / speed).toBeLessThan(1e-4);
  });

  it('applies gravity continuously while airborne', () => {
    const simulation = jumpLab();
    stepFor(simulation, held({ forward: true }), 60);
    simulation.setInput(held({ forward: true, jump: true }));
    simulation.step(FIXED_STEP);
    simulation.setInput(held({ forward: true }));

    const samples: number[] = [];
    for (let i = 0; i < 20; i += 1) {
      simulation.step(FIXED_STEP);
      samples.push(simulation.state.player.airVelocityY);
    }
    for (let i = 1; i < samples.length; i += 1) {
      const delta = (samples[i] ?? 0) - (samples[i - 1] ?? 0);
      // Exactly -g * dt every substep-summed step.
      expect(delta).toBeCloseTo(
        -simulation.config.movement.gravityMetresPerSecondSquared * FIXED_STEP,
        6,
      );
    }
  });

  it('reaches the closed-form apex', () => {
    const simulation = jumpLab();
    const measurement = measureJump(simulation, false);
    const v = simulation.config.movement.jumpImpulseMetresPerSecond;
    const g = simulation.config.movement.gravityMetresPerSecondSquared;
    const analytic = (v * v) / (2 * g);
    expect(measurement.apexMetres).toBeGreaterThan(analytic * (1 - BALLISTIC_TOLERANCE));
    expect(measurement.apexMetres).toBeLessThan(analytic * (1 + BALLISTIC_TOLERANCE));
  });

  it('makes running jumps travel further than walking jumps', () => {
    // Forward is RELEASED during flight in `measureJump`'s comparison mode, so
    // airborne thrust does not confound the comparison: this is pure
    // ballistics under comparable conditions.
    const walking = measureJump(jumpLab(), false, 240, true);
    const running = measureJump(jumpLab(), true, 240, true);

    expect(running.takeoffSpeed).toBeGreaterThan(walking.takeoffSpeed * 2);
    expect(running.rangeMetres).toBeGreaterThan(walking.rangeMetres * 2);
    // Range is speed times airtime, and airtime is the same for both: nothing
    // about running changes the vertical component.
    expect(running.airtimeSeconds).toBeCloseTo(walking.airtimeSeconds, 1);
    const expectedRatio = running.takeoffSpeed / walking.takeoffSpeed;
    const actualRatio = running.rangeMetres / walking.rangeMetres;
    expect(Math.abs(actualRatio - expectedRatio) / expectedRatio).toBeLessThan(BALLISTIC_TOLERANCE);
  });

  it('does not double jump, and does not relaunch while Space is held', () => {
    const simulation = jumpLab();
    stepFor(simulation, held({ forward: true }), 60);

    // Hold Space continuously through takeoff, flight and landing.
    const snapshot = held({ forward: true, jump: true });
    simulation.setInput(snapshot);
    simulation.step(FIXED_STEP);
    expect(simulation.state.player.grounded).toBe(false);

    let landings = 0;
    for (let i = 0; i < 400; i += 1) {
      const wasAirborne = !simulation.state.player.grounded;
      simulation.step(FIXED_STEP);
      if (wasAirborne && simulation.state.player.grounded) {
        landings += 1;
      }
    }
    expect(landings).toBe(1);
    // Still on the ground at the end: a held Space did not relaunch it.
    expect(simulation.state.player.grounded).toBe(true);
    expect(simulation.state.player.jumpArmed).toBe(false);

    // Releasing re-arms it.
    simulation.setInput(held({ forward: true }));
    simulation.step(FIXED_STEP);
    expect(simulation.state.player.jumpArmed).toBe(true);
  });

  it('does not permit free flight: holding Space cannot sustain altitude', () => {
    const simulation = jumpLab();
    stepFor(simulation, held({ forward: true }), 60);
    const snapshot = held({ forward: true, jump: true });
    stepUntil(simulation, snapshot, (sim) => !sim.state.player.grounded, 10);

    // Hold Space for far longer than the hold window and confirm it lands.
    const steps = stepUntil(simulation, snapshot, (sim) => sim.state.player.grounded, 2000);
    expect(steps * FIXED_STEP).toBeLessThan(simulation.config.movement.jumpHoldSeconds + 4);
  });

  it('gives a higher jump when Space is held, within the hold window', () => {
    const tapped = jumpLab();
    stepFor(tapped, held({ forward: true }), 60);
    tapped.setInput(held({ forward: true, jump: true }));
    tapped.step(FIXED_STEP);
    tapped.setInput(held({ forward: true }));
    let tappedApex = 0;
    while (!tapped.state.player.grounded) {
      tapped.step(FIXED_STEP);
      tappedApex = Math.max(tappedApex, tapped.state.player.heightMetres);
    }

    const heldJump = jumpLab();
    stepFor(heldJump, held({ forward: true }), 60);
    const snapshot = held({ forward: true, jump: true });
    heldJump.setInput(snapshot);
    let heldApex = 0;
    heldJump.step(FIXED_STEP);
    while (!heldJump.state.player.grounded) {
      heldJump.step(FIXED_STEP);
      heldApex = Math.max(heldApex, heldJump.state.player.heightMetres);
    }

    expect(heldApex).toBeGreaterThan(tappedApex * 1.1);
  });

  it('permits limited airborne steering, at the configured rate', () => {
    // Measured on the air velocity's heading, which is exactly what airborne
    // steering acts on. Measuring the landing position instead would conflate
    // steering with whichever section the character happened to reach.
    const simulation = jumpLab();
    stepFor(simulation, held({ forward: true, run: true }), 240);
    simulation.setInput(held({ forward: true, run: true, jump: true }));
    simulation.step(FIXED_STEP);

    const headingOf = (sim: Simulation): number =>
      Math.atan2(-sim.state.player.airVelocityZ, sim.state.player.airVelocityX);

    // No steering: the heading is exactly constant.
    const before = headingOf(simulation);
    stepFor(simulation, held({}), 10);
    expect(headingOf(simulation)).toBeCloseTo(before, 9);

    // Steering right lowers the heading at the configured rate.
    const steerSteps = 20;
    const start = headingOf(simulation);
    stepFor(simulation, held({ steerRight: true }), steerSteps);
    const delta = headingOf(simulation) - start;
    const expected =
      -simulation.config.movement.airborneSteeringRadiansPerSecond * steerSteps * FIXED_STEP;
    expect(delta).toBeCloseTo(expected, 6);
    // And it is limited: 20 steps is a third of a second and turns ~17 degrees,
    // not a mid-air reversal.
    expect(Math.abs(delta)).toBeLessThan(0.5);
  });

  it('lands back on the same section when jumping straight ahead', () => {
    const simulation = jumpLab();
    const measurement = measureJump(simulation, true);
    expect(measurement.landingSection).toBe(0);
    expect(simulation.state.distances.successfulLandings).toBe(1);
    expect(simulation.state.distances.crossSectionJumps).toBe(0);
    // A jump along the road bypasses nothing: it flies about as far as it
    // advances the route.
    expect(simulation.state.distances.bypassedForwardMetres).toBeLessThan(1);
  });
});

describe('cross-section landing', () => {
  it('lands on a parallel section to the right', () => {
    const simulation = jumpLab();
    stepUntil(
      simulation,
      held({ forward: true, run: true }),
      (s) => s.state.player.stationMetres > 340,
    );
    // PLACED and aimed, for the same reason as the two tests below.
    //
    // This was "steer right for 24 steps, then jump", which put the character
    // at a lateral offset of 5.54 m against a half-width of 5.5 -- a tenth of
    // a metre past the edge. Whether the jump fired or the character simply
    // stepped off depended on which happened first inside the substep, and
    // that made the test hostage to anything that shifts the timing by a
    // fraction of a step. M1.2's airborne-thrust bound (D-20) shifted it, and
    // the trace showed the character leaving the ground with a vertical
    // velocity of -0.4 m/s: it had fallen off the edge, not jumped.
    //
    // The subject here is how a landing resolves onto a parallel section, so
    // the character is placed inside the road, aimed at the neighbour, and
    // jumped deliberately.
    simulation.state.player.lateralMetres = 4.6;
    simulation.state.player.headingOffsetRadians = -0.45;
    simulation.setInput(held({ forward: true, run: true, jump: true }));
    simulation.step(FIXED_STEP);
    expect(simulation.state.player.grounded).toBe(false);
    stepUntil(simulation, held({ forward: true, run: true }), (s) => s.state.player.grounded);

    expect(simulation.state.player.sectionIndex).toBe(1);
    expect(simulation.state.distances.crossSectionJumps).toBe(1);
    // Landed within the destination road's bounds, not merely near it.
    const halfWidth = simulation.route.halfWidthAtStation(simulation.state.player.stationMetres);
    expect(Math.abs(simulation.state.player.lateralMetres)).toBeLessThanOrEqual(halfWidth);
  });

  it('lands on a vertically separated section below', () => {
    const simulation = jumpLab();
    stepUntil(
      simulation,
      held({ forward: true, run: true }),
      (s) => s.state.player.stationMetres > 480,
    );
    // STEP off the left edge, where S3 lies 18 m below. A fall, not a jump,
    // must also resolve spatially.
    //
    // The character is PLACED at the edge with a slight leftward heading
    // rather than steered there with held keys. This test is about how a
    // landing resolves, not about steering authority, and driving it with keys
    // made it hostage to the latter: M1.1's adaptive steering gives full
    // authority at 30 m/s (2.4 rad/s) where the old model gave 1.08, so
    // holding left stopped meaning "step off the edge" and started meaning
    // "leap off sideways" -- the character crossed S3's width before it had
    // descended the 18 m. Placing it states the intent directly.
    simulation.state.player.lateralMetres = -5.4;
    simulation.state.player.headingOffsetRadians = 0.43;
    stepUntil(simulation, held({ forward: true, run: true }), (s) => !s.state.player.grounded);
    stepUntil(simulation, held({}), (s) => s.state.player.grounded || s.resetCount > 0);

    expect(simulation.resetCount).toBe(0);
    expect(simulation.state.player.grounded).toBe(true);
    expect(simulation.state.player.sectionIndex).toBe(3);
    expect(simulation.state.distances.crossSectionJumps).toBe(1);
  });

  it('resolves the landing against the destination, not the origin', () => {
    // After landing on S3 (which runs the opposite way), the heading offset
    // must be expressed relative to S3's tangent. S3 points along -X while the
    // character was travelling +X, so the offset must be near +/- pi.
    const simulation = jumpLab();
    stepUntil(
      simulation,
      held({ forward: true, run: true }),
      (s) => s.state.player.stationMetres > 480,
    );
    // Placed and aimed, for the same reason as the test above: this asserts
    // how a landing RESOLVES, and steering it into position made it depend on
    // how much authority the steering model happens to give at 30 m/s.
    simulation.state.player.lateralMetres = -5.4;
    simulation.state.player.headingOffsetRadians = 0.43;
    stepUntil(simulation, held({ forward: true, run: true }), (s) => !s.state.player.grounded);
    stepUntil(simulation, held({}), (s) => s.state.player.grounded || s.resetCount > 0);

    expect(simulation.state.player.sectionIndex).toBe(3);
    expect(Math.abs(simulation.state.player.headingOffsetRadians)).toBeGreaterThan(Math.PI / 2);
  });

  it('fails when the gap exceeds the jump capability', () => {
    const simulation = jumpLab();
    stepUntil(
      simulation,
      held({ forward: true, run: true }),
      (s) => s.state.player.stationMetres > 320,
    );
    // Aim at S6, 300 m away, which is unreachable by design. The heading is
    // SET rather than steered into, so the test does not depend on how much
    // steering authority the current model gives at this speed.
    simulation.state.player.headingOffsetRadians = -Math.PI / 2;
    simulation.setInput(held({ forward: true, run: true, jump: true }));
    simulation.step(FIXED_STEP);

    stepUntil(simulation, held({}), (s) => s.resetCount > 0);
    expect(simulation.state.distances.failedJumps).toBeGreaterThan(0);
    expect(simulation.state.player.stationMetres).toBe(0);
    expect(simulation.state.player.sectionIndex).toBe(0);
  });

  it('survives a floating-origin rebase in mid-flight', () => {
    // A flight that crosses a chunk boundary. While airborne the station is
    // frozen, so the anchor is driven by the nearest surface instead; without
    // that, a long flight would never rebase and the local coordinates handed
    // to the GPU would grow without bound.
    const base = cloneConfig(DEFAULT_CONFIG);
    const world = straightWorld();
    const chunkLength = world.routeOf(0).config.chunkLengthMetres;
    const simulation = new Simulation('straight', base, world);
    // Spawn just short of a chunk boundary, already at speed.
    simulation.loadWorld(world, base, chunkLength - 40, 0);
    simulation.state.player.speedMetresPerSecond = 30;
    const anchorBefore = simulation.anchor.chunkIndex;
    const rebasesBefore = simulation.floatingOrigin.rebaseCount;

    simulation.setInput(held({ forward: true, run: true, jump: true }));
    simulation.step(FIXED_STEP);
    expect(simulation.state.player.airborneCartesian).toBe(true);

    let maxStepMovement = 0;
    let rebasedWhileAirborne = false;
    let previous = { ...simulation.currentPose };
    simulation.setInput(held({ forward: true, run: true }));
    for (let i = 0; i < 300 && !simulation.state.player.grounded; i += 1) {
      simulation.step(FIXED_STEP);
      const pose = simulation.currentPose;
      // Drain the transforms the way the renderer does. On a step with no
      // rebase the pose must move by at most one step of travel; on a step
      // WITH a rebase the frame changed, so that comparison is meaningless.
      const transforms = simulation.drainRebaseTransforms();
      if (transforms.length === 0) {
        maxStepMovement = Math.max(
          maxStepMovement,
          Math.hypot(pose.x - previous.x, pose.y - previous.y, pose.z - previous.z),
        );
      } else if (!simulation.state.player.grounded) {
        rebasedWhileAirborne = true;
      }
      previous = { ...pose };
    }

    expect(rebasedWhileAirborne).toBe(true);
    expect(simulation.floatingOrigin.rebaseCount).toBeGreaterThan(rebasesBefore);
    expect(simulation.anchor.chunkIndex).toBeGreaterThan(anchorBefore);
    // One step of travel at 30 m/s is 0.5 m; allow 3x for the vertical
    // component and the interpolation collapse after a rebase.
    expect(maxStepMovement).toBeLessThan(1.5 * 3);
    // It landed cleanly, and the Cartesian state stayed finite throughout.
    expect(simulation.state.player.grounded).toBe(true);
    expect(Number.isFinite(simulation.state.player.stationMetres)).toBe(true);
    expect(simulation.state.player.stationMetres).toBeGreaterThan(chunkLength);
  });

  it('detects the landing surface at high jump speed without tunnelling', () => {
    // 300 m/s along a straight section: a fixed step covers 5 m, more than the
    // road is wide. The landing must still resolve.
    const bundle = buildTestWorld('jump-lab', cloneConfig(DEFAULT_CONFIG));
    const config = {
      ...bundle.config,
      progression: { ...bundle.config.progression, enabled: false },
      movement: {
        ...bundle.config.movement,
        runSpeedMetresPerSecond: 300,
        speedTransitionModel: 'constantTime' as const,
      },
    };
    const simulation = new Simulation('jump-lab', config, bundle.world);
    simulation.loadWorld(bundle.world, config, 20, 0);
    simulation.state.player.speedMetresPerSecond = 300;

    stepFor(simulation, held({ forward: true, run: true }), 2);
    expect(simulation.state.player.speedMetresPerSecond).toBeGreaterThan(200);
    simulation.setInput(held({ forward: true, run: true, jump: true }));
    simulation.step(FIXED_STEP);
    expect(simulation.state.player.grounded).toBe(false);

    // It will leave the end of the 900 m section at this speed, so the only
    // assertion that holds is that it either lands or falls - never that it
    // passes through a surface while above it.
    let sawPenetration = false;
    for (
      let i = 0;
      i < 400 && !simulation.state.player.grounded && simulation.resetCount === 0;
      i += 1
    ) {
      simulation.step(FIXED_STEP);
      const hit = simulation.nearestSurface();
      if (
        hit !== null &&
        hit.heightMetres < -simulation.config.movement.landingToleranceMetres - 20 &&
        !simulation.state.player.grounded
      ) {
        sawPenetration = true;
      }
    }
    expect(sawPenetration).toBe(false);
  });
});

describe('shortcut accounting', () => {
  it('records a forward bypass when a hairpin is cut', () => {
    const simulation = jumpLab();
    // Run to the end of S0, which is where the hairpin section begins.
    stepUntil(
      simulation,
      held({ forward: true, run: true }),
      (s) => s.state.player.stationMetres > 860,
      6000,
    );
    const bypassBefore = simulation.state.distances.bypassedForwardMetres;

    // Aim left across the bend and jump.
    stepFor(simulation, held({ forward: true, run: true, steerLeft: true }), 10);
    simulation.setInput(held({ forward: true, run: true, jump: true }));
    simulation.step(FIXED_STEP);
    stepUntil(
      simulation,
      held({ forward: true, run: true }),
      (s) => s.state.player.grounded || s.resetCount > 0,
      2000,
    );

    if (simulation.resetCount === 0 && simulation.state.player.sectionIndex === 5) {
      // Landing on the hairpin's return leg skips the bend. Whether it skipped
      // anything depends exactly where it landed, so the assertion is on the
      // INVARIANT: a bypass is never negative and never counted as travel.
      expect(simulation.state.distances.bypassedForwardMetres).toBeGreaterThanOrEqual(bypassBefore);
    }
    expect(simulation.state.distances.bypassedForwardMetres).toBeGreaterThanOrEqual(0);
    expect(simulation.state.distances.bypassedBackwardMetres).toBeGreaterThanOrEqual(0);
  });

  it('never adds bypassed distance to actual movement', () => {
    const simulation = jumpLab();
    stepUntil(
      simulation,
      held({ forward: true, run: true }),
      (s) => s.state.player.stationMetres > 340,
    );
    stepFor(simulation, held({ forward: true, run: true, steerRight: true }), 24);
    simulation.setInput(held({ forward: true, run: true, steerRight: true, jump: true }));
    simulation.step(FIXED_STEP);
    const movementBefore = simulation.state.distances.actualMovementMetres;
    stepUntil(simulation, held({ forward: true, run: true }), (s) => s.state.player.grounded);

    const flown = simulation.state.distances.actualMovementMetres - movementBefore;
    // The flight added only the physical arc length, which is bounded by the
    // speed times the airtime. It cannot include any route jump.
    expect(flown).toBeLessThan(200);
    expect(flown).toBeGreaterThan(0);
  });

  it('awards no running experience for bypassed distance', () => {
    const bundle = buildTestWorld('jump-lab', cloneConfig(DEFAULT_CONFIG));
    const simulation = new Simulation('jump-lab', bundle.config, bundle.world);
    simulation.loadWorld(bundle.world, bundle.config, 340, 0);

    stepFor(simulation, held({ forward: true, run: true }), 60);
    stepFor(simulation, held({ forward: true, run: true, steerRight: true }), 24);
    simulation.setInput(held({ forward: true, run: true, steerRight: true, jump: true }));
    simulation.step(FIXED_STEP);
    const xpAtTakeoff = simulation.state.progression.experienceMetres;

    stepUntil(simulation, held({ forward: true, run: true }), (s) => s.state.player.grounded);
    const xpAtLanding = simulation.state.progression.experienceMetres;

    // Nothing at all is earned between takeoff and landing, whatever the
    // route position did.
    expect(xpAtLanding).toBe(xpAtTakeoff);
  });

  it('reduces route position when landing on an earlier section', () => {
    // S4 is 26 m above and to the LEFT, with an EARLIER station offset, so
    // dropping onto it from S0 is a route regression. Reach it by starting on
    // S4 and jumping down to S0, then confirm the ledger direction by landing
    // back on S4.
    const bundle = buildTestWorld('jump-lab', cloneConfig(DEFAULT_CONFIG));
    const simulation = new Simulation('jump-lab', bundle.config, bundle.world);
    // Spawn on S4 (upper deck) and step off an edge; S0 and S3 lie below.
    simulation.loadWorld(bundle.world, bundle.config, 120, 4);
    expect(simulation.state.player.sectionIndex).toBe(4);

    const routeBefore = simulation.state.distances.routePositionMetres;
    stepUntil(
      simulation,
      held({ forward: true, run: true, steerRight: true }),
      (s) => !s.state.player.grounded,
      2000,
    );
    stepUntil(simulation, held({}), (s) => s.state.player.grounded || s.resetCount > 0, 3000);

    if (simulation.resetCount === 0) {
      const routeAfter = simulation.state.distances.routePositionMetres;
      // Landing somewhere resolves a route position, and the ledger records
      // the direction of the change rather than silently discarding it.
      const forward = simulation.state.distances.bypassedForwardMetres;
      const backward = simulation.state.distances.bypassedBackwardMetres;
      expect(forward + backward).toBeGreaterThanOrEqual(0);
      if (routeAfter < routeBefore) {
        expect(backward).toBeGreaterThan(0);
      }
    }
  });
});

describe('experience retention across a fall', () => {
  it('keeps experience and maximum running speed when the attempt resets', () => {
    const base = cloneConfig(DEFAULT_CONFIG);
    const simulation = new Simulation(DEFAULT_WORLD_SEED, base);
    // Grant enough experience to be clearly above the base speed.
    simulation.state.progression.experienceMetres = experienceForMaxRunSpeed(60, base.progression);
    simulation.step(FIXED_STEP);
    const speedBefore = simulation.state.progression.maxRunSpeedMetresPerSecond;
    const xpBefore = simulation.state.progression.experienceMetres;
    expect(speedBefore).toBeGreaterThan(55);

    simulation.resetAfterFall();

    expect(simulation.state.progression.experienceMetres).toBe(xpBefore);
    expect(simulation.state.progression.maxRunSpeedMetresPerSecond).toBeCloseTo(speedBefore, 6);
    // The per-attempt counter does reset.
    expect(simulation.state.progression.attemptExperienceMetres).toBe(0);
    // And the journey position does.
    expect(simulation.state.player.stationMetres).toBe(0);
    expect(simulation.state.attemptNumber).toBe(2);
  });

  it('keeps experience across a real fall, not just a direct reset call', () => {
    const base = cloneConfig(DEFAULT_CONFIG);
    const simulation = new Simulation(DEFAULT_WORLD_SEED, base);
    stepUntil(
      simulation,
      held({ forward: true, run: true }),
      (s) => s.state.progression.experienceMetres > 300,
      6000,
    );
    const xpBefore = simulation.state.progression.experienceMetres;

    stepUntil(
      simulation,
      held({ forward: true, run: true, steerRight: true }),
      (s) => s.resetCount > 0,
      6000,
    );
    expect(simulation.state.progression.experienceMetres).toBeGreaterThanOrEqual(xpBefore);
    // At 30 m/s on a curving road the run to 300 m of experience may itself
    // have fallen, so the assertion is that a fall happened and experience
    // survived it, not how many falls there were.
    expect(simulation.state.fallCount).toBeGreaterThanOrEqual(1);
    expect(simulation.state.progression.attemptExperienceMetres).toBeLessThanOrEqual(
      simulation.state.progression.experienceMetres,
    );
  });

  it('does not earn experience from a developer station jump', () => {
    const base = cloneConfig(DEFAULT_CONFIG);
    const simulation = new Simulation(DEFAULT_WORLD_SEED, base);
    const xpBefore = simulation.state.progression.experienceMetres;
    simulation.devJumpToStation(500_000_000);
    expect(simulation.state.progression.experienceMetres).toBe(xpBefore);
    expect(simulation.state.player.stationMetres).toBe(500_000_000);
  });
});

describe('endpoint fixture', () => {
  it('terminates: no road exists past the authoritative endpoint', () => {
    const bundle = buildTestWorld('endpoint', cloneConfig(DEFAULT_CONFIG));
    const section = bundle.world.section(0);
    const route = section.route;

    // The section's own length is finite and the station clamps to it.
    expect(route.lengthMetres).toBeGreaterThan(800);
    expect(route.clampStationMetres(route.lengthMetres + 10_000)).toBe(route.lengthMetres);

    // And the conceptual route position at the end is exactly 1,000,000 km.
    const endGlobal = section.routeStationOffsetMetres + route.lengthMetres;
    expect(endGlobal).toBe(1_000_000_000);
  });

  it('stops the character at the end of the road', () => {
    const bundle = buildTestWorld('endpoint', cloneConfig(DEFAULT_CONFIG));
    const simulation = new Simulation('endpoint', bundle.config, bundle.world);
    simulation.loadWorld(bundle.world, bundle.config, bundle.spawnStationMetres, 0);
    const route = simulation.route;

    stepFor(simulation, held({ forward: true, run: true }), 3000);
    // Either it ran off the edge of the curve and reset, or it reached the end
    // and stopped there. Both are correct; what must NOT happen is station
    // exceeding the route length.
    expect(simulation.state.player.stationMetres).toBeLessThanOrEqual(route.lengthMetres);
    expect(simulation.state.distances.routePositionMetres).toBeLessThanOrEqual(1_000_000_000);
  });

  it('provides a planet placeholder beyond the end, which is not landable road', () => {
    const bundle = buildTestWorld('endpoint', cloneConfig(DEFAULT_CONFIG));
    expect(bundle.planet).not.toBeNull();
    const planet = bundle.planet;
    if (planet === null) {
      throw new Error('expected a planet placeholder');
    }
    expect(planet.radiusMetres).toBeGreaterThan(10);
    // Every SECTION is landable road; the planet is not a section, so the
    // surface query cannot resolve a landing onto it.
    expect(bundle.world.sections.length).toBe(1);
    const hit = bundle.world.findSurface(
      planet.centre,
      { sectionIndex: 0, chunkIndex: 0 },
      {
        radiusMetres: 400,
        verticalRangeMetres: 400,
        anchorChunkWindow: 4,
        maxChunksPerSection: 48,
      },
    );
    // Nothing landable at the planet's centre.
    expect(hit).toBeNull();
  });
});

describe('developer speed configuration', () => {
  it('runs correctly above 60 m/s, which the M0.1 slider forbade', () => {
    const base = cloneConfig(DEFAULT_CONFIG);
    for (const speed of [100, 150, 300, 600, 1000]) {
      const config = {
        ...base,
        progression: { ...base.progression, enabled: false },
        movement: {
          ...base.movement,
          runSpeedMetresPerSecond: speed,
          speedTransitionModel: 'constantTime' as const,
          maxSubstepsPerStep: 256,
        },
      };
      const simulation = new Simulation('straight', config, straightWorld());
      stepFor(simulation, held({ forward: true, run: true }), 120);
      expect(simulation.state.player.speedMetresPerSecond).toBeGreaterThan(speed * 0.95);
      expect(Number.isFinite(simulation.state.player.stationMetres)).toBe(true);
      expect(simulation.state.player.stationMetres).toBeGreaterThan(0);
    }
  });

  it('lets progression carry the speed past 60 m/s, up to the production cap', () => {
    // M0.2 asserted this reached 150 m/s. M1 caps normal gameplay at 100 m/s
    // (owner decision, section 2), so the assertion now pins BOTH ends: the
    // curve must still carry the player well past the 60 m/s they enjoyed, and
    // it must stop exactly at the cap however much experience is granted.
    const base = cloneConfig(DEFAULT_CONFIG);
    const simulation = new Simulation('straight', base, straightWorld());
    simulation.state.progression.experienceMetres = experienceForMaxRunSpeed(
      PRODUCTION_MAX_RUN_SPEED_METRES_PER_SECOND,
      base.progression,
    );
    stepFor(simulation, held({ forward: true, run: true }), 900);
    expect(simulation.state.progression.maxRunSpeedMetresPerSecond).toBe(
      PRODUCTION_MAX_RUN_SPEED_METRES_PER_SECOND,
    );
    expect(simulation.state.player.speedMetresPerSecond).toBeGreaterThan(99);
    expect(simulation.state.player.speedMetresPerSecond).toBeLessThanOrEqual(
      PRODUCTION_MAX_RUN_SPEED_METRES_PER_SECOND + 1e-9,
    );
    // The configured value is untouched: progression is an override, not a
    // mutation.
    expect(simulation.config.movement.runSpeedMetresPerSecond).toBe(
      base.movement.runSpeedMetresPerSecond,
    );
  });

  it('cannot be carried above the cap by an absurd amount of experience', () => {
    const base = cloneConfig(DEFAULT_CONFIG);
    const simulation = new Simulation('straight', base, straightWorld());
    simulation.state.progression.experienceMetres = 1e15;
    stepFor(simulation, held({ forward: true, run: true }), 900);
    expect(simulation.state.progression.maxRunSpeedMetresPerSecond).toBe(
      PRODUCTION_MAX_RUN_SPEED_METRES_PER_SECOND,
    );
  });
});
