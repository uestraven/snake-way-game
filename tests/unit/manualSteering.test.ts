/**
 * REV-01 — manual steering regression coverage.
 *
 * The claim under test is that the road's tangent rotation does not implicitly
 * rotate the player's world-space movement heading. The crispest possible
 * statement of that is:
 *
 *     worldHeading(t) = roadYaw(station(t)) + headingOffset(t)  is CONSTANT
 *     while no steering input is held.
 *
 * On a constant-curvature road `roadYaw(s) = curvature * s`, so the world
 * heading can be computed in closed form and asserted directly. Everything
 * else in this file (departure from the road, manual recovery, no centreline
 * attraction, camera independence, chunk-boundary behaviour) follows from it.
 *
 * Tolerances. The world-heading invariant is asserted to 1e-9 rad (about
 * 6e-8 degrees). It is not exact because the heading-offset correction uses
 * the curvature sampled at the start of each substep while the station advances
 * across it; on a constant-curvature road that sampling error is zero, so the
 * residual is pure floating-point noise. On the real procedurally generated
 * road the curvature changes within a substep, so the tolerance there is
 * derived from the curvature gradient and is stated at the assertion.
 */

import { describe, expect, it } from 'vitest';
import { PerspectiveCamera } from 'three';
import { cloneConfig, DEFAULT_CONFIG, DEFAULT_WORLD_SEED } from '../../src/config/GameConfig.js';
import { createGameState } from '../../src/core/GameState.js';
import { hashSeedString } from '../../src/core/Rng.js';
import {
  formationForCell,
  FORMATION_CATEGORY,
  FORMATION_CELL_LENGTH_METRES,
} from '../../src/world/Formations.js';
import { ENTRANCE_RESERVATION_LENGTH_METRES } from '../../src/world/MacroRoute.js';
import { Simulation } from '../../src/core/Simulation.js';
import { intentFromInput } from '../../src/player/PlayerController.js';
import { stepPlayer, type PhysicsWorld } from '../../src/player/PlayerPhysics.js';
import { CameraController } from '../../src/rendering/CameraController.js';
import { Route } from '../../src/world/Route.js';
import { drive, FIXED_STEP_SECONDS, input, syntheticWorld } from '../helpers/synthetic.js';
import { held, travel } from '../helpers/simulate.js';

const WORLD_HEADING_TOLERANCE_RADIANS = 1e-9;

/** Constant-curvature road, with a closed-form road yaw. */
function constantCurvatureRoad(curvature: number, halfWidth = 5.5): PhysicsWorld {
  return syntheticWorld({ curvaturePerMetre: curvature, halfWidthMetres: halfWidth });
}

function worldHeadingOnConstantCurvature(
  stationMetres: number,
  headingOffsetRadians: number,
  curvature: number,
): number {
  return curvature * stationMetres + headingOffsetRadians;
}

describe('the road does not steer the character', () => {
  it('keeps the world heading constant while no steering is held', () => {
    const curvature = 1 / 300;
    const road = constantCurvatureRoad(curvature, 500); // wide, so it cannot fall off
    const state = createGameState();
    state.player.speedMetresPerSecond = DEFAULT_CONFIG.movement.runSpeedMetresPerSecond;

    const initial = worldHeadingOnConstantCurvature(0, 0, curvature);
    let worstDeviation = 0;

    drive({
      road,
      snapshot: input({ forward: true, run: true }),
      seconds: 10,
      state,
      onStep: (current) => {
        const heading = worldHeadingOnConstantCurvature(
          current.player.stationMetres,
          current.player.headingOffsetRadians,
          curvature,
        );
        worstDeviation = Math.max(worstDeviation, Math.abs(heading - initial));
      },
    });

    // 10 s at 11 m/s on a 300 m radius is about 21 degrees of road rotation,
    // so this is not a vacuous assertion: the offset must absorb all of it.
    expect(Math.abs(curvature * state.player.stationMetres)).toBeGreaterThan(0.3);
    expect(worstDeviation).toBeLessThan(WORLD_HEADING_TOLERANCE_RADIANS);
    expect(Math.abs(state.player.headingOffsetRadians)).toBeGreaterThan(0.3);
  });

  it('holding forward without steering departs the pathway on a curve', () => {
    const curvature = 1 / 300;
    const halfWidth = 5.5;
    const road = constantCurvatureRoad(curvature, halfWidth);
    const state = createGameState();
    state.player.speedMetresPerSecond = DEFAULT_CONFIG.movement.runSpeedMetresPerSecond;
    const withoutLip = {
      ...DEFAULT_CONFIG,
      edgeDeflection: { ...DEFAULT_CONFIG.edgeDeflection, enabled: false },
    };

    // Record the station at the instant the character leaves the surface. The
    // driver keeps running afterwards (an airborne character keeps its speed),
    // so the departure point has to be captured as it happens.
    let departureStation = Number.NaN;
    drive({
      road,
      snapshot: input({ forward: true, run: true }),
      seconds: 20,
      state,
      config: withoutLip,
      onStep: (current) => {
        if (!current.player.grounded && Number.isNaN(departureStation)) {
          departureStation = current.player.stationMetres;
        }
      },
    });

    expect(state.player.grounded).toBe(false);
    expect(Number.isNaN(departureStation)).toBe(false);

    // Closed-form check on WHERE it happens. With no steering the offset is
    // -k*s, so the lateral drift is +k*s^2/2 and the departure station is
    // sqrt(2*halfWidth/k) = 57.4 m here. The discrete integration lands within
    // one step of that, so a 5% band is a tight, meaningful assertion.
    //
    // Measured with M1.5's edge lip DISABLED, which is not a weakening: this
    // assertion is about the DRIFT GEOMETRY, and the lip does not change the
    // drift -- it delays the departure by forgiving the first contact. The
    // 5% band is kept exactly as it was on exactly what it was testing, and
    // the lip's effect is asserted separately below.
    const predictedStation = Math.sqrt((2 * halfWidth) / curvature);
    expect(departureStation).toBeGreaterThan(predictedStation * 0.95);
    expect(departureStation).toBeLessThan(predictedStation * 1.05);
  });

  it('delays that departure by a bounded amount with the edge lip enabled', () => {
    // M1.5's edge lip forgives the first shallow contact, so an unsteered
    // player on a curve rides a little further before departing. The road
    // still does not steer them -- they still leave -- but the point moves,
    // and by how much is a tuning decision that deserves a number rather than
    // a shrug.
    //
    // MEASURED on this curve against the 57.4 m closed-form departure:
    // one forgiveness buys 23.6 m (+41%), two buy 41.5 m (+72%), three buy
    // 59.4 m (+103%). The shipped budget is one.
    const curvature = 1 / 300;
    const halfWidth = 5.5;
    const road = constantCurvatureRoad(curvature, halfWidth);
    const state = createGameState();
    state.player.speedMetresPerSecond = DEFAULT_CONFIG.movement.runSpeedMetresPerSecond;
    let departureStation = Number.NaN;
    drive({
      road,
      snapshot: input({ forward: true, run: true }),
      seconds: 20,
      state,
      onStep: (current) => {
        if (!current.player.grounded && Number.isNaN(departureStation)) {
          departureStation = current.player.stationMetres;
        }
      },
    });
    const predictedStation = Math.sqrt((2 * halfWidth) / curvature);
    // It MUST still depart: the lip is forgiveness, not immunity.
    expect(Number.isNaN(departureStation)).toBe(false);
    expect(state.player.grounded).toBe(false);
    // And the grace is bounded. 60% leaves room for the measured 41% without
    // admitting the 72% a second forgiveness would cost.
    expect(departureStation).toBeGreaterThan(predictedStation);
    expect(departureStation).toBeLessThan(predictedStation * 1.6);
  });

  it('lets the player manually steer through the same curve', () => {
    const curvature = 1 / 300;
    const halfWidth = 5.5;
    const road = constantCurvatureRoad(curvature, halfWidth);
    const state = createGameState();
    state.player.speedMetresPerSecond = DEFAULT_CONFIG.movement.runSpeedMetresPerSecond;
    const config = cloneConfig(DEFAULT_CONFIG);

    // A proportional controller standing in for a competent player.
    const steps = Math.round(20 / FIXED_STEP_SECONDS);
    for (let i = 0; i < steps; i += 1) {
      const desiredOffset = Math.atan2(state.player.lateralMetres, 12);
      const error = desiredOffset - state.player.headingOffsetRadians;
      const snapshot = input({
        forward: true,
        run: true,
        steerLeft: error > 0.002,
        steerRight: error < -0.002,
      });
      stepPlayer(state, road, intentFromInput(snapshot), config, FIXED_STEP_SECONDS);
      if (!state.player.grounded) {
        break;
      }
    }

    expect(state.player.grounded).toBe(true);
    // Far beyond the no-steering departure point.
    expect(state.player.stationMetres).toBeGreaterThan(Math.sqrt((2 * halfWidth) / curvature) * 3);
    expect(Math.abs(state.player.lateralMetres)).toBeLessThan(halfWidth);
  });

  it('does not attract the character toward the centreline', () => {
    const road = syntheticWorld({ curvaturePerMetre: 0, halfWidthMetres: 5.5 });
    const state = createGameState();
    state.player.lateralMetres = 3;
    state.player.speedMetresPerSecond = DEFAULT_CONFIG.movement.walkSpeedMetresPerSecond;

    drive({ road, snapshot: input({ forward: true }), seconds: 8, state });

    expect(state.player.stationMetres).toBeGreaterThan(20);
    // Exactly unchanged: there is no centreline force of any magnitude.
    expect(state.player.lateralMetres).toBe(3);
    expect(state.player.headingOffsetRadians).toBe(0);
  });

  it('faces the direction it is actually travelling', () => {
    // Regression for defect D-08. M0 had the lateral velocity as
    // +sin(headingOffset) and increased the offset when steering right. The
    // two errors cancelled for the MOTION (D moved you right) but not for the
    // rendered facing, because increasing yaw rotates the forward vector away
    // from the road's right in this frame convention. The character therefore
    // faced left while moving right, and vice versa.
    for (const direction of ['steerLeft', 'steerRight'] as const) {
      const simulation = new Simulation(DEFAULT_WORLD_SEED, cloneConfig(DEFAULT_CONFIG));
      const snapshot = held({ forward: true, run: true, [direction]: true });

      // Build up speed and a real heading offset first.
      for (let i = 0; i < 40; i += 1) {
        simulation.setInput(snapshot);
        simulation.step(FIXED_STEP_SECONDS);
      }

      const before = simulation.currentPose;
      simulation.setInput(snapshot);
      simulation.step(FIXED_STEP_SECONDS);
      const after = simulation.currentPose;

      const motionX = after.x - before.x;
      const motionZ = after.z - before.z;
      const motionLength = Math.hypot(motionX, motionZ);
      expect(motionLength).toBeGreaterThan(0.1);

      // The renderer places the character with rotation.y = pose.yawRadians,
      // and the character's local forward is +X. Three.js maps +X under a
      // rotation of psi about +Y to (cos psi, 0, -sin psi).
      const facingX = Math.cos(after.yawRadians);
      const facingZ = -Math.sin(after.yawRadians);

      const alignment = (motionX * facingX + motionZ * facingZ) / motionLength;
      expect(alignment).toBeGreaterThan(0.999);
    }
  });

  it('does not steer the character when the camera moves', () => {
    // Two identical simulations. The second has a real CameraController driven
    // between every step. If the camera had any write path into simulation
    // state, the two would diverge.
    const config = cloneConfig(DEFAULT_CONFIG);
    const plain = new Simulation(DEFAULT_WORLD_SEED, config);
    const observed = new Simulation(DEFAULT_WORLD_SEED, config);
    const camera = new CameraController(config.camera, 16 / 9);

    const snapshot = held({ forward: true, run: true, steerRight: true });
    for (let i = 0; i < 600; i += 1) {
      plain.setInput(snapshot);
      plain.step(FIXED_STEP_SECONDS);

      observed.setInput(snapshot);
      observed.step(FIXED_STEP_SECONDS);
      const pose = observed.currentPose;
      const lookAhead = observed.route.sampleAtStation(
        observed.state.player.stationMetres + 30,
        observed.floatingOrigin.anchorChunkIndex,
      );
      camera.update(
        pose,
        lookAhead.position,
        FIXED_STEP_SECONDS,
        observed.state.player.speedMetresPerSecond,
      );
    }

    // The camera genuinely moved and is a real Three.js camera.
    expect(camera.camera).toBeInstanceOf(PerspectiveCamera);
    expect(camera.camera.position.lengthSq()).toBeGreaterThan(0);

    expect(observed.state.player.stationMetres).toBe(plain.state.player.stationMetres);
    expect(observed.state.player.lateralMetres).toBe(plain.state.player.lateralMetres);
    expect(observed.state.player.headingOffsetRadians).toBe(
      plain.state.player.headingOffsetRadians,
    );
    expect(observed.state.player.grounded).toBe(plain.state.player.grounded);
  });
});

describe('manual steering across chunk boundaries', () => {
  it('keeps the world heading constant across a chunk boundary with no steering', () => {
    // Real procedural route, so curvature varies within a step. The heading
    // correction samples curvature at the start of each substep, so the error
    // per substep is bounded by |dk/ds| * ds^2 / 2 and grows with the square
    // of the step. M0.2 raised the default run speed from 11 m/s to 30 m/s,
    // which lengthened the step 2.7x and so the error ~7x; the measured
    // deviation is 4.0e-4 rad. 1e-3 rad is 0.057 degrees -- still three orders
    // of magnitude below the ~0.5 rad the road rotates over this span, so the
    // assertion would still fail loudly if the road began steering.
    const curvatureSamplingToleranceRadians = 1e-3;
    const config = cloneConfig(DEFAULT_CONFIG);
    const route = new Route(DEFAULT_WORLD_SEED, config.route);
    const state = createGameState();

    // Start just before a chunk boundary so the run crosses it, on a wide road
    // so the character cannot leave before the boundary is reached.
    const chunkLength = config.route.chunkLengthMetres;
    state.player.stationMetres = chunkLength - 60;
    state.player.speedMetresPerSecond = config.movement.runSpeedMetresPerSecond;

    // The real procedural curvature, on a deliberately very wide road so the
    // character cannot leave before the chunk boundary is reached.
    const wideRoute: PhysicsWorld = {
      sectionCount: 1,
      clampStationMetres: (_section, s) => route.clampStationMetres(s),
      halfWidthAtStation: () => 2000,
      curvatureAtStation: (_section, s) => route.curvatureAtStation(s),
      routeStationOffsetMetres: () => 0,
      surfacePointAt: (_section, s) => {
        const sample = route.sampleAtStation(s, 0);
        return { position: sample.position, yawRadians: sample.yawRadians };
      },
      findSurface: () => null,
    };

    const worldHeading = (): number =>
      route.sampleAtStation(state.player.stationMetres, 0).yawRadians +
      state.player.headingOffsetRadians;

    const initial = worldHeading();
    let worst = 0;
    let crossedBoundary = false;
    const intent = intentFromInput(input({ forward: true, run: true }));

    for (let i = 0; i < 1200; i += 1) {
      const before = state.player.stationMetres;
      stepPlayer(state, wideRoute, intent, config, FIXED_STEP_SECONDS);
      if (before < chunkLength && state.player.stationMetres >= chunkLength) {
        crossedBoundary = true;
      }
      worst = Math.max(worst, Math.abs(worldHeading() - initial));
    }

    expect(crossedBoundary).toBe(true);
    expect(state.player.stationMetres).toBeGreaterThan(chunkLength + 100);
    expect(worst).toBeLessThan(curvatureSamplingToleranceRadians);
  });

  it('still departs the road on the procedural route when forward is held alone', () => {
    // Started PAST the entrance reservation on purpose. M1 reserves the first
    // 20 km as deliberately calm road, so holding forward there now stays on
    // the road for minutes -- which is the reservation working, not the
    // no-magnetism rule failing. Testing it at station 0 would assert that the
    // entrance is dangerous, which is the opposite of what it is for.
    // Started at a TIGHT formation, found by search. M1.1's geometry is much
    // straighter where it is meant to be fast -- the high-speed radius went
    // from 772 m to 5,208 m -- so an arbitrary station past the entrance can
    // now be held for minutes without steering, which would make this test
    // assert nothing.
    const config = cloneConfig(DEFAULT_CONFIG);
    const seedWord = hashSeedString(DEFAULT_WORLD_SEED);
    let tightStation = ENTRANCE_RESERVATION_LENGTH_METRES + 40_000;
    for (let cell = 2; cell < 600; cell += 1) {
      const formation = formationForCell(seedWord, cell, config.route);
      if (FORMATION_CATEGORY[formation.type] === 'tight') {
        tightStation = formation.startStationMetres + FORMATION_CELL_LENGTH_METRES * 0.5;
        break;
      }
    }
    const simulation = new Simulation(DEFAULT_WORLD_SEED, config);
    simulation.devJumpToStation(tightStation);
    let airborneOrReset = false;
    for (let i = 0; i < 6000 && !airborneOrReset; i += 1) {
      simulation.setInput(held({ forward: true, run: true }));
      simulation.step(FIXED_STEP_SECONDS);
      airborneOrReset = !simulation.state.player.grounded || simulation.resetCount > 0;
    }
    expect(airborneOrReset).toBe(true);
  });

  it('holds the road through the entrance reservation with no steering', () => {
    // The complement, and the reason the reservation exists: a new player who
    // only knows how to hold W does not fall off in the first minute.
    const simulation = new Simulation(DEFAULT_WORLD_SEED, cloneConfig(DEFAULT_CONFIG));
    for (let i = 0; i < 6000; i += 1) {
      simulation.setInput(held({ forward: true, run: true }));
      simulation.step(FIXED_STEP_SECONDS);
    }
    expect(simulation.state.player.grounded).toBe(true);
    expect(simulation.resetCount).toBe(0);
    expect(simulation.state.player.stationMetres).toBeGreaterThan(2_500);
  });

  it('travels far with steering on the same procedural route', () => {
    const simulation = new Simulation(DEFAULT_WORLD_SEED, cloneConfig(DEFAULT_CONFIG));
    travel(simulation, 20_000);
    expect(simulation.state.fallCount).toBe(0);
    expect(simulation.state.player.stationMetres).toBeGreaterThan(2000);
  });
});
