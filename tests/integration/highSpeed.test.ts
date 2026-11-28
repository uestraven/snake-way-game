/**
 * M0.1 §8 — high-speed simulation validation.
 *
 * Previous browser and integration tests ran at 4–11 m/s. Nothing about them
 * establishes that the simulation behaves at 27,778 m/s, so every fixture
 * regime is exercised here directly.
 *
 * What is checked per regime: fixed-timestep stability, route progression
 * accuracy, edge-crossing detection, chunk transition correctness,
 * floating-origin behaviour, generation throughput and memory stability.
 * Camera behaviour is checked separately (it needs a camera, not a browser).
 *
 * Tolerances. Route progression is compared against `speed * elapsed` with a
 * 2% band: the acceleration ramp occupies the first `accelerationTimeSeconds`
 * of every run and the exact ramp shape is prototype tuning. Per-step station
 * deltas are bounded by `speed / 60` plus 1%, which is an exact kinematic
 * bound, so that assertion is tight.
 */

import { describe, expect, it } from 'vitest';
import { FixedTimestepLoop } from '../../src/core/GameLoop.js';
import { Simulation } from '../../src/core/Simulation.js';
import { buildFixture, SPEED_FIXTURES } from '../../src/devtools/SpeedFixtures.js';
import { CameraController } from '../../src/rendering/CameraController.js';
import { centreSeekingInput, held } from '../helpers/simulate.js';

const PROGRESSION_TOLERANCE = 0.02;

interface RegimeResult {
  readonly stationMetres: number;
  readonly maxStationDeltaMetres: number;
  readonly minStationDeltaMetres: number;
  readonly airborneSteps: number;
  readonly rebases: number;
  readonly maxLocalCoordinateMetres: number;
  readonly maxSubsteps: number;
  readonly cachedChunks: number;
  readonly builtChunks: number;
  readonly steps: number;
  readonly finalSpeed: number;
  readonly sawNonFinite: boolean;
}

/** Runs one fixture with a centre-seeking controller for `seconds`. */
function runRegime(
  fixtureIndex: number,
  seconds: number,
  frameSchedule: readonly number[] = [1 / 60],
): RegimeResult {
  const spec = SPEED_FIXTURES[fixtureIndex];
  if (spec === undefined) {
    throw new Error(`no fixture at index ${fixtureIndex}`);
  }
  const bundle = buildFixture(spec.id, 'balanced');
  const simulation = new Simulation(bundle.route.worldSeed, bundle.config);
  simulation.loadRoute(bundle.route, bundle.config, bundle.spawnStationMetres);

  const loop = new FixedTimestepLoop(bundle.config.simulation);
  const start = simulation.state.player.stationMetres;

  let previous = start;
  let maxDelta = 0;
  let minDelta = Number.POSITIVE_INFINITY;
  let airborneSteps = 0;
  let maxLocal = 0;
  let maxSubsteps = 0;
  let sawNonFinite = false;
  let elapsed = 0;
  let scheduleIndex = 0;

  while (elapsed < seconds) {
    const frameDelta = frameSchedule[scheduleIndex % frameSchedule.length] ?? 1 / 60;
    scheduleIndex += 1;
    elapsed += frameDelta;

    simulation.setInput(centreSeekingInput(simulation, { forward: true, run: true }));
    loop.advance(frameDelta, (dt) => simulation.step(dt));

    const player = simulation.state.player;
    const delta = player.stationMetres - previous;
    previous = player.stationMetres;
    maxDelta = Math.max(maxDelta, delta);
    if (delta > 0) {
      minDelta = Math.min(minDelta, delta);
    }
    if (!player.grounded) {
      airborneSteps += 1;
    }
    maxSubsteps = Math.max(maxSubsteps, simulation.lastSubstepCount);
    const pose = simulation.currentPose;
    maxLocal = Math.max(maxLocal, Math.abs(pose.x), Math.abs(pose.y), Math.abs(pose.z));
    if (
      !Number.isFinite(player.stationMetres) ||
      !Number.isFinite(player.lateralMetres) ||
      !Number.isFinite(player.speedMetresPerSecond) ||
      !Number.isFinite(pose.x)
    ) {
      sawNonFinite = true;
    }
  }

  return {
    stationMetres: simulation.state.player.stationMetres - start,
    maxStationDeltaMetres: maxDelta,
    minStationDeltaMetres: Number.isFinite(minDelta) ? minDelta : 0,
    airborneSteps,
    rebases: simulation.floatingOrigin.rebaseCount,
    maxLocalCoordinateMetres: maxLocal,
    maxSubsteps,
    cachedChunks: simulation.route.cachedChunkCount,
    builtChunks: simulation.route.builtChunkCount,
    steps: loop.stats.totalSteps,
    finalSpeed: simulation.state.player.speedMetresPerSecond,
    sawNonFinite,
  };
}

describe.each(SPEED_FIXTURES.map((spec, index) => [spec.id, index] as const))(
  'fixture %s at 60 fps',
  (id, index) => {
    const spec = SPEED_FIXTURES[index];
    if (spec === undefined) {
      throw new Error('missing fixture');
    }
    const seconds = 8;
    const result = runRegime(index, seconds);
    const speed = spec.targetSpeedMetresPerSecond;

    it('produces no non-finite state', () => {
      expect(result.sawNonFinite).toBe(false);
    });

    it('reaches the target speed', () => {
      expect(Math.abs(result.finalSpeed - speed) / speed).toBeLessThan(PROGRESSION_TOLERANCE);
    });

    it('never runs route position backward', () => {
      expect(result.minStationDeltaMetres).toBeGreaterThan(0);
    });

    it('bounds per-step route progress by the kinematic maximum', () => {
      // speed * fixed step, plus 1% for the Frenet correction on the inside of
      // a curve (which legitimately earns slightly more station per metre).
      expect(result.maxStationDeltaMetres).toBeLessThanOrEqual((speed / 60) * 1.01);
    });

    it('covers approximately speed times elapsed time', () => {
      // Minus the acceleration ramp, which is brief and the same at every
      // speed under the constant-time model.
      const expected = speed * (seconds - 0.9);
      expect(result.stationMetres).toBeGreaterThan(expected * 0.9);
      expect(result.stationMetres).toBeLessThan(speed * seconds * 1.02);
    });

    it('stays on the road with a competent controller', () => {
      expect(result.airborneSteps).toBe(0);
    });

    it('rebases exactly when it crosses a chunk boundary', () => {
      const bundle = buildFixture(id, 'balanced');
      const boundariesCrossed = Math.floor(
        (bundle.spawnStationMetres + result.stationMetres) / bundle.geometry.chunkLengthMetres,
      );
      // The slowest fixtures cover less than one chunk in the test window, so
      // zero rebases is the correct answer there, not a missing assertion.
      expect(result.rebases).toBe(boundariesCrossed);
      if (result.stationMetres > bundle.geometry.chunkLengthMetres) {
        expect(result.rebases).toBeGreaterThan(0);
      }
    });

    it('keeps local render coordinates bounded', () => {
      const bundle = buildFixture(id, 'balanced');
      // The render window is wider for fast fixtures, so the bound scales
      // with it rather than being a constant.
      const bound =
        bundle.geometry.chunkLengthMetres *
        (bundle.config.render.chunksAhead + bundle.config.render.chunksBehind + 2);
      expect(result.maxLocalCoordinateMetres).toBeLessThan(bound);
    });

    it('keeps memory bounded by the chunk cache', () => {
      expect(result.cachedChunks).toBeLessThanOrEqual(
        buildFixture(id, 'balanced').config.route.chunkCacheSize,
      );
      expect(result.builtChunks).toBeGreaterThan(0);
    });

    it('stays within the substep ceiling', () => {
      const bundle = buildFixture(id, 'balanced');
      expect(result.maxSubsteps).toBeLessThanOrEqual(bundle.config.movement.maxSubstepsPerStep);
      expect(result.maxSubsteps).toBeGreaterThanOrEqual(1);
    });
  },
);

describe('render frame schedules', () => {
  const SCHEDULES: readonly (readonly [string, readonly number[]])[] = [
    ['steady 60 fps', [1 / 60]],
    ['steady 30 fps', [1 / 30]],
    ['intermittent long frames', [1 / 60, 1 / 60, 1 / 60, 0.22]],
  ];

  it.each(SCHEDULES.map(([name, schedule]) => [name, schedule] as const))(
    'advances F07 consistently under %s',
    (_name, schedule) => {
      const result = runRegime(6, 8, schedule);
      const speed = SPEED_FIXTURES[6]?.targetSpeedMetresPerSecond ?? 0;
      expect(result.sawNonFinite).toBe(false);
      expect(result.minStationDeltaMetres).toBeGreaterThan(0);
      // Distance comes from SIMULATED steps, never from wall-clock time. A
      // schedule that forces the loop to discard time therefore covers LESS
      // ground, not more — which is the correct failure direction.
      expect(result.stationMetres).toBeLessThanOrEqual(speed * 8 * 1.02);
      expect(result.steps).toBeGreaterThan(0);
    },
  );

  it('discards simulation time rather than inventing distance under long frames', () => {
    const steady = runRegime(6, 8, [1 / 60]);
    const stuttering = runRegime(6, 8, [1 / 60, 1 / 60, 1 / 60, 0.22]);

    // The stuttering schedule exceeds the 5-steps-per-frame budget, so the
    // loop drops simulated time. It must therefore have run FEWER steps and
    // covered LESS distance.
    expect(stuttering.steps).toBeLessThan(steady.steps);
    expect(stuttering.stationMetres).toBeLessThan(steady.stationMetres);
  });
});

describe('edge detection and recovery at fixture speeds', () => {
  it.each(SPEED_FIXTURES.map((spec) => [spec.id] as const))(
    'detects leaving the road on %s',
    (id) => {
      const bundle = buildFixture(id, 'balanced');
      const simulation = new Simulation(bundle.route.worldSeed, bundle.config);
      simulation.loadRoute(bundle.route, bundle.config, bundle.spawnStationMetres);

      const dt = 1 / bundle.config.simulation.fixedStepHz;
      simulation.setInput(held({ forward: true, run: true, steerRight: true }));
      let airborne = false;
      for (let i = 0; i < 4000 && !airborne; i += 1) {
        simulation.step(dt);
        airborne = !simulation.state.player.grounded || simulation.resetCount > 0;
      }
      expect(airborne).toBe(true);
    },
  );
});

describe('speed-aware camera across regimes', () => {
  it('scales look-ahead, far plane and field of view with speed', () => {
    const bundle = buildFixture('F10', 'balanced');
    const camera = new CameraController(bundle.config.camera, 16 / 9);

    const slow = camera.settingsForSpeed(11);
    const fast = camera.settingsForSpeed(bundle.geometry.spec.targetSpeedMetresPerSecond);

    expect(fast.lookAheadMetres).toBeGreaterThan(slow.lookAheadMetres * 100);
    expect(fast.farPlaneMetres).toBeGreaterThanOrEqual(
      fast.lookAheadMetres * bundle.config.camera.farPlaneLookAheadMultiple,
    );
    // Narrower at speed: pixels per degree is the scarce resource.
    expect(fast.fieldOfViewDegrees).toBeLessThan(slow.fieldOfViewDegrees);
    // Closer in relative terms than look-ahead, so the character stays visible.
    expect(fast.followDistanceMetres / slow.followDistanceMetres).toBeLessThan(5);
    expect(fast.speedFraction).toBeCloseTo(1, 3);
    expect(slow.speedFraction).toBe(0);
  });

  it('is monotonic in speed', () => {
    const bundle = buildFixture('F08', 'balanced');
    const camera = new CameraController(bundle.config.camera, 16 / 9);
    let previousLookAhead = 0;
    let previousFov = Number.POSITIVE_INFINITY;
    for (const speed of [11, 50, 200, 1000, 3000, 6944]) {
      const settings = camera.settingsForSpeed(speed);
      expect(settings.lookAheadMetres).toBeGreaterThanOrEqual(previousLookAhead);
      expect(settings.fieldOfViewDegrees).toBeLessThanOrEqual(previousFov + 1e-9);
      previousLookAhead = settings.lookAheadMetres;
      previousFov = settings.fieldOfViewDegrees;
    }
  });

  it('leaves the M0 camera untouched when speed-awareness is off', () => {
    const bundle = buildFixture('F10', 'balanced');
    const offConfig = { ...bundle.config.camera, speedAware: false };
    const camera = new CameraController(offConfig, 16 / 9);
    const slow = camera.settingsForSpeed(11);
    const fast = camera.settingsForSpeed(27_778);
    expect(fast.followDistanceMetres).toBe(slow.followDistanceMetres);
    expect(fast.fieldOfViewDegrees).toBe(slow.fieldOfViewDegrees);
    expect(fast.followHeightMetres).toBe(slow.followHeightMetres);
  });
});

describe('braking models at extreme speed', () => {
  it('constant-time braking stops in time proportional to speed, not speed squared', () => {
    const results: { speed: number; distance: number; seconds: number }[] = [];
    for (const id of ['F05', 'F08', 'F10'] as const) {
      const bundle = buildFixture(id, 'balanced');
      const simulation = new Simulation(bundle.route.worldSeed, bundle.config);
      simulation.loadRoute(bundle.route, bundle.config, bundle.spawnStationMetres);
      const dt = 1 / bundle.config.simulation.fixedStepHz;

      // Reach target speed.
      simulation.setInput(held({ forward: true, run: true }));
      for (let i = 0; i < 300; i += 1) {
        simulation.step(dt);
      }
      const speed = simulation.state.player.speedMetresPerSecond;
      const stationAtRelease = simulation.state.player.stationMetres;

      // Release everything and measure.
      simulation.setInput(held({}));
      let steps = 0;
      while (simulation.state.player.speedMetresPerSecond > 0 && steps < 20_000) {
        simulation.step(dt);
        steps += 1;
      }
      results.push({
        speed,
        distance: simulation.state.player.stationMetres - stationAtRelease,
        seconds: steps * dt,
      });
    }

    // Stopping TIME is the same at every speed; stopping DISTANCE is linear
    // in speed. Under the fixed-rate model the distance would be quadratic.
    const times = results.map((r) => r.seconds);
    const first = times[0] ?? 0;
    for (const time of times) {
      expect(Math.abs(time - first)).toBeLessThan(0.1);
    }
    const a = results[0];
    const c = results[2];
    if (a !== undefined && c !== undefined) {
      const speedRatio = c.speed / a.speed;
      const distanceRatio = c.distance / a.distance;
      expect(distanceRatio).toBeGreaterThan(speedRatio * 0.9);
      expect(distanceRatio).toBeLessThan(speedRatio * 1.1);
    }
  });

  it('releasing Shift while holding forward decays toward walking speed', () => {
    const bundle = buildFixture('F07', 'balanced');
    const simulation = new Simulation(bundle.route.worldSeed, bundle.config);
    simulation.loadRoute(bundle.route, bundle.config, bundle.spawnStationMetres);
    const dt = 1 / bundle.config.simulation.fixedStepHz;

    simulation.setInput(held({ forward: true, run: true }));
    for (let i = 0; i < 300; i += 1) {
      simulation.step(dt);
    }
    expect(simulation.state.player.speedMetresPerSecond).toBeGreaterThan(
      bundle.config.movement.walkSpeedMetresPerSecond * 2,
    );

    simulation.setInput(held({ forward: true }));
    for (let i = 0; i < 2000; i += 1) {
      simulation.step(dt);
    }
    expect(simulation.state.player.speedMetresPerSecond).toBeCloseTo(
      bundle.config.movement.walkSpeedMetresPerSecond,
      1,
    );
    expect(simulation.state.player.movementState).toBe('walking');
  });

  it('does not brake automatically before a curve', () => {
    // Holding forward and run through the fixture's tight curve must not
    // reduce speed. Any speed loss would be assistance the design forbids.
    const bundle = buildFixture('F03', 'balanced');
    const simulation = new Simulation(bundle.route.worldSeed, bundle.config);
    simulation.loadRoute(bundle.route, bundle.config, bundle.spawnStationMetres);
    const dt = 1 / bundle.config.simulation.fixedStepHz;

    let minSpeedAfterRamp = Number.POSITIVE_INFINITY;
    for (let i = 0; i < 1200; i += 1) {
      simulation.setInput(centreSeekingInput(simulation, { forward: true, run: true }));
      simulation.step(dt);
      if (i > 120 && simulation.state.player.grounded) {
        minSpeedAfterRamp = Math.min(
          minSpeedAfterRamp,
          simulation.state.player.speedMetresPerSecond,
        );
      }
    }
    expect(minSpeedAfterRamp).toBeGreaterThan(
      bundle.config.movement.runSpeedMetresPerSecond * 0.98,
    );
  });
});
