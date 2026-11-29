/**
 * M0.2 §4 — running progression.
 *
 * Tolerances. The curve is closed form, so `maxRunSpeedForExperience` is
 * compared against hand-computed values to 1e-9 relative. Experience totals
 * accumulated through the physics are compared against the analytic
 * `speed * time` with a 2% band, because the acceleration ramp occupies the
 * first fraction of a second and its exact shape is prototype tuning.
 */

import { describe, expect, it } from 'vitest';
import {
  ACCELERATED_PROGRESSION,
  cloneConfig,
  DEFAULT_CONFIG,
  DEFAULT_PROGRESSION,
  PROGRESSION_DISABLED,
  type ProgressionConfig,
  PRODUCTION_MAX_RUN_SPEED_METRES_PER_SECOND,
  M11_PROGRESSION_ANCHORS,
} from '../../src/config/GameConfig.js';
import { createGameState } from '../../src/core/GameState.js';
import {
  experienceForMaxRunSpeed,
  experienceFromEligibleMetres,
  maxRunSpeedForExperience,
  progressTowardCap,
  effectiveSpeedCeiling,
} from '../../src/core/Progression.js';
import { drive, input, syntheticWorld } from '../helpers/synthetic.js';

describe('the progression curve', () => {
  it('starts at the base speed with no experience', () => {
    expect(maxRunSpeedForExperience(0, DEFAULT_PROGRESSION)).toBe(
      DEFAULT_PROGRESSION.baseRunSpeedMetresPerSecond,
    );
  });

  it('passes exactly through every published anchor', () => {
    // M1.1 replaced the power curve with the anchor table the brief supplies
    // (section 10), because the power curve reached its cap after about
    // 2,200 km of a 1,000,000 km journey. The anchors ARE the specification,
    // so the assertion is that the curve hits each of them exactly rather
    // than that it matches a formula.
    for (const anchor of M11_PROGRESSION_ANCHORS) {
      expect(maxRunSpeedForExperience(anchor.distanceMetres, DEFAULT_PROGRESSION)).toBeCloseTo(
        anchor.speedMetresPerSecond,
        9,
      );
    }
  });

  it('interpolates linearly in DISTANCE between anchors, not in log distance', () => {
    // The first implementation interpolated in log(1 + distance), reasoning
    // that anchors three orders of magnitude apart needed log spacing. log1p
    // has infinite slope at zero, so the first interval delivered most of its
    // 30 -> 50 m/s gain almost immediately: 120 m of running granted 38.1 m/s.
    // The midpoint of the first interval is the sharpest test of which rule is
    // in force -- linear gives 40 m/s, log gives about 48.6.
    expect(maxRunSpeedForExperience(50_000, DEFAULT_PROGRESSION)).toBeCloseTo(40, 6);
    // And the early metres barely move it.
    expect(maxRunSpeedForExperience(120, DEFAULT_PROGRESSION)).toBeLessThan(30.1);
  });

  it('spreads the gain across the whole route rather than the first 1%', () => {
    // The complaint that produced this curve: M1's reached its cap at ~2,200 km
    // of 1,000,000 km. Each decade of the journey must still have something
    // left to earn.
    const atOnePercent = maxRunSpeedForExperience(10_000_000, DEFAULT_PROGRESSION);
    const atTenPercent = maxRunSpeedForExperience(100_000_000, DEFAULT_PROGRESSION);
    const atEnd = maxRunSpeedForExperience(1_000_000_000, DEFAULT_PROGRESSION);
    expect(atOnePercent).toBeLessThan(atTenPercent - 50);
    expect(atTenPercent).toBeLessThan(atEnd - 50);
    expect(atEnd).toBe(PRODUCTION_MAX_RUN_SPEED_METRES_PER_SECOND);
  });

  it('is monotonic and free of sudden upgrades over the whole route', () => {
    // Section 10 requires "monotonic continuous interpolation without sudden
    // speed upgrades". Sampled across the entire 1,000,000 km rather than the
    // first 2,000 km, because that is now where the curve lives.
    //
    // The step bound is derived, not chosen: the steepest segment is the first
    // (30 -> 50 m/s over 100 km), whose slope is 2e-4 m/s per metre. A 1,000 km
    // sample interval therefore cannot rise by more than 20 m/s anywhere, and
    // a tier or threshold would show up as a jump larger than that.
    const sampleMetres = 1_000_000;
    const steepestSlope = 20 / 100_000;
    const bound = steepestSlope * sampleMetres;
    let previous = maxRunSpeedForExperience(0, DEFAULT_PROGRESSION);
    for (let xp = 0; xp <= 1_000_000_000; xp += sampleMetres) {
      const speed = maxRunSpeedForExperience(xp, DEFAULT_PROGRESSION);
      expect(speed).toBeGreaterThanOrEqual(previous - 1e-9);
      expect(speed - previous).toBeLessThanOrEqual(bound + 1e-9);
      previous = speed;
    }
    expect(previous).toBe(PRODUCTION_MAX_RUN_SPEED_METRES_PER_SECOND);
  });

  it('respects the cap', () => {
    const speed = maxRunSpeedForExperience(1e15, DEFAULT_PROGRESSION);
    expect(speed).toBe(DEFAULT_PROGRESSION.maximumRunSpeedMetresPerSecond);
    expect(progressTowardCap(1e15, DEFAULT_PROGRESSION)).toBe(1);
  });

  it('inverts correctly below the production cap', () => {
    // 120 and 600 m/s used to be in this list. They are now above the approved
    // 100 m/s ceiling (M1 section 5), so the round trip cannot recover them --
    // and must not. The clamping case is asserted separately below rather than
    // dropped, because "the inverse stops inverting above the cap" is exactly
    // the behaviour a future reader would otherwise find surprising.
    for (const target of [30, 45, 60, 85, 100]) {
      const xp = experienceForMaxRunSpeed(target, DEFAULT_PROGRESSION);
      const speed = maxRunSpeedForExperience(xp, DEFAULT_PROGRESSION);
      expect(Math.abs(speed - target) / target).toBeLessThan(1e-9);
    }
  });

  it('clamps any target above the production cap to the cap', () => {
    for (const target of [501, 600, 27_778]) {
      const xp = experienceForMaxRunSpeed(target, DEFAULT_PROGRESSION);
      expect(maxRunSpeedForExperience(xp, DEFAULT_PROGRESSION)).toBe(
        PRODUCTION_MAX_RUN_SPEED_METRES_PER_SECOND,
      );
    }
  });

  it('cannot be lifted above the cap by a larger configured maximum', () => {
    // The cap is enforced in `effectiveSpeedCeiling`, not merely declared, so
    // a configuration asking for 5,000 m/s still tops out at 100.
    const greedy = { ...DEFAULT_PROGRESSION, maximumRunSpeedMetresPerSecond: 5_000 };
    expect(effectiveSpeedCeiling(greedy)).toBe(PRODUCTION_MAX_RUN_SPEED_METRES_PER_SECOND);
    expect(maxRunSpeedForExperience(1e12, greedy)).toBe(PRODUCTION_MAX_RUN_SPEED_METRES_PER_SECOND);
  });

  it('lets a declared developer experiment exceed the cap', () => {
    // The only way past the cap, and it is named rather than numeric so the
    // production build check can assert the configuration is absent.
    // No anchors: the anchor table's own last point is the 500 m/s cap, so a
    // developer configuration that wants to exceed it uses the power curve.
    const { anchors: _withoutAnchors, ...base } = DEFAULT_PROGRESSION;
    void _withoutAnchors;
    const developer = {
      ...base,
      maximumRunSpeedMetresPerSecond: 1_000,
      developerExperimentAboveCap: true,
    };
    expect(effectiveSpeedCeiling(developer)).toBe(1_000);
    expect(maxRunSpeedForExperience(1e12, developer)).toBe(1_000);
  });

  it('still implements the power curve when no anchors are configured', () => {
    // The anchor table replaced the power curve for gameplay, but the curve
    // itself is retained for configurations that set no anchors -- the M0.1
    // research fixtures among them. Asserted so that removing the fallback is
    // a deliberate act rather than an accident.
    const { anchors: _unused, ...config } = DEFAULT_PROGRESSION;
    void _unused;
    const xp = 3 * config.experienceScaleMetres;
    expect(maxRunSpeedForExperience(xp, config)).toBeCloseTo(
      config.baseRunSpeedMetresPerSecond * 2,
      6,
    );
  });

  it('reaches 60 m/s much sooner under the accelerated testing configuration', () => {
    const normal = experienceForMaxRunSpeed(60, DEFAULT_PROGRESSION);
    const accelerated = experienceForMaxRunSpeed(60, ACCELERATED_PROGRESSION);
    expect(accelerated).toBeLessThan(normal / 100);
    // About 100 seconds of running at 30 m/s, which is the point of it.
    expect(accelerated / 30).toBeGreaterThan(30);
    expect(accelerated / 30).toBeLessThan(300);
    expect(ACCELERATED_PROGRESSION.label).toContain('ACCELERATED');
  });

  it('returns the base speed and earns nothing when disabled', () => {
    expect(maxRunSpeedForExperience(1e9, PROGRESSION_DISABLED)).toBe(
      PROGRESSION_DISABLED.baseRunSpeedMetresPerSecond,
    );
    expect(experienceFromEligibleMetres(1000, PROGRESSION_DISABLED)).toBe(0);
  });

  it('applies the gain multiplier to eligible metres', () => {
    const config: ProgressionConfig = { ...DEFAULT_PROGRESSION, experienceGainMultiplier: 7 };
    expect(experienceFromEligibleMetres(100, config)).toBe(700);
    expect(experienceFromEligibleMetres(-5, config)).toBe(0);
  });
});

describe('experience eligibility', () => {
  const straight = syntheticWorld({ curvaturePerMetre: 0, halfWidthMetres: 500 });

  it('accrues from grounded running that advances the route', () => {
    const config = cloneConfig(DEFAULT_CONFIG);
    const state = createGameState();
    state.progression.maxRunSpeedMetresPerSecond = config.movement.runSpeedMetresPerSecond;
    const seconds = 4;
    const result = drive({
      road: straight,
      snapshot: input({ forward: true, run: true }),
      seconds,
      state,
      config,
    });
    // Experience is route progress, so on a straight road it equals the
    // distance covered. The expected value is derived rather than banded: the
    // acceleration ramp from rest to 30 m/s at 16 m/s^2 takes 1.875 s and
    // loses v^2/2a = 28.1 m against travelling at full speed throughout.
    const speed = config.movement.runSpeedMetresPerSecond;
    const accel = config.movement.accelerationMetresPerSecondSquared;
    const rampLoss = (speed * speed) / (2 * accel);
    const analytic = speed * seconds - rampLoss;
    expect(result.eligibleRunningMetres).toBeGreaterThan(analytic * 0.99);
    expect(result.eligibleRunningMetres).toBeLessThan(analytic * 1.01);
    expect(result.eligibleRunningMetres).toBeCloseTo(state.player.stationMetres, 6);
  });

  it('accrues nothing while standing still', () => {
    const result = drive({ road: straight, seconds: 5 });
    expect(result.eligibleRunningMetres).toBe(0);
  });

  it('accrues nothing from holding Shift without forward input', () => {
    const result = drive({ road: straight, snapshot: input({ run: true }), seconds: 5 });
    expect(result.eligibleRunningMetres).toBe(0);
    expect(result.state.player.speedMetresPerSecond).toBe(0);
  });

  it('accrues nothing from walking', () => {
    const result = drive({ road: straight, snapshot: input({ forward: true }), seconds: 4 });
    expect(result.state.player.stationMetres).toBeGreaterThan(10);
    expect(result.eligibleRunningMetres).toBe(0);
  });

  it('accrues nothing from running backward', () => {
    const state = createGameState();
    state.player.stationMetres = 500;
    const result = drive({
      road: straight,
      snapshot: input({ backward: true, run: true }),
      seconds: 4,
      state,
    });
    expect(result.state.player.stationMetres).toBeLessThan(500);
    expect(result.eligibleRunningMetres).toBe(0);
  });

  it('accrues nothing from strafing, which makes no route progress', () => {
    const state = createGameState();
    state.player.headingOffsetRadians = -Math.PI / 2;
    state.progression.maxRunSpeedMetresPerSecond = 30;
    const result = drive({
      road: straight,
      snapshot: input({ forward: true, run: true }),
      seconds: 2,
      state,
    });
    // cos(-pi/2) is 6.1e-17, not exactly zero, so the route advances by about
    // a femtometre over two seconds and earns that much experience. Asserting
    // exact zero would be asserting something floating point cannot deliver;
    // 1e-9 m is a nanometre, against 60 m of path travelled.
    expect(Math.abs(result.state.player.stationMetres)).toBeLessThan(1e-9);
    expect(result.eligibleRunningMetres).toBeLessThan(1e-9);
    // 32 m of path sideways in two seconds (the acceleration ramp again),
    // against under a nanometre of route progress.
    expect(result.state.distances.actualMovementMetres).toBeGreaterThan(25);
  });

  it('accrues nothing while airborne', () => {
    const config = cloneConfig(DEFAULT_CONFIG);
    const state = createGameState();
    state.progression.maxRunSpeedMetresPerSecond = config.movement.runSpeedMetresPerSecond;
    // Reach speed first, then jump and hold the jump so it stays airborne.
    drive({
      road: straight,
      snapshot: input({ forward: true, run: true }),
      seconds: 3,
      state,
      config,
    });
    const airborne = drive({
      road: straight,
      snapshot: input({ forward: true, run: true, jump: true }),
      seconds: 0.6,
      state,
      config,
      onStep: (current) => {
        expect(current.player.grounded === false || current.tick < 3).toBe(true);
      },
    });
    expect(state.player.grounded).toBe(false);
    expect(airborne.eligibleRunningMetres).toBe(0);
  });
});
