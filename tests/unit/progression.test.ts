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

const RELATIVE_TOLERANCE = 1e-9;

describe('the progression curve', () => {
  it('starts at the base speed with no experience', () => {
    expect(maxRunSpeedForExperience(0, DEFAULT_PROGRESSION)).toBe(
      DEFAULT_PROGRESSION.baseRunSpeedMetresPerSecond,
    );
  });

  it('matches the documented formula', () => {
    // base * (1 + xp/scale)^exponent
    const config = DEFAULT_PROGRESSION;
    for (const xp of [0, 1_000, 200_000, 600_000, 10_000_000]) {
      const expected = Math.min(
        config.maximumRunSpeedMetresPerSecond,
        config.baseRunSpeedMetresPerSecond *
          Math.pow(1 + xp / config.experienceScaleMetres, config.growthExponent),
      );
      const actual = maxRunSpeedForExperience(xp, config);
      expect(Math.abs(actual - expected) / Math.max(1, expected)).toBeLessThan(RELATIVE_TOLERANCE);
    }
  });

  it('is strictly increasing and continuous below the cap', () => {
    // Start from the base speed, not zero: the first sample IS the base speed,
    // so comparing it against zero would measure the base, not a step.
    let previous = DEFAULT_PROGRESSION.baseRunSpeedMetresPerSecond;
    for (let xp = 0; xp < 2_000_000; xp += 5_000) {
      const speed = maxRunSpeedForExperience(xp, DEFAULT_PROGRESSION);
      expect(speed).toBeGreaterThanOrEqual(previous - 1e-9);
      // No tiers: 5 km of experience never produces a jump of more than
      // 1 m/s anywhere in this range. The largest real step is at xp = 0,
      // where the derivative is steepest.
      expect(speed - previous).toBeLessThan(1);
      previous = speed;
    }
    expect(previous).toBeGreaterThan(DEFAULT_PROGRESSION.baseRunSpeedMetresPerSecond * 3);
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
    for (const target of [101, 150, 600, 27_778]) {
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
    const developer = {
      ...DEFAULT_PROGRESSION,
      maximumRunSpeedMetresPerSecond: 1_000,
      developerExperimentAboveCap: true,
    };
    expect(effectiveSpeedCeiling(developer)).toBe(1_000);
    expect(maxRunSpeedForExperience(1e12, developer)).toBe(1_000);
  });

  it('doubles the speed after three scales of experience, at exponent 0.5', () => {
    const config = DEFAULT_PROGRESSION;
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
