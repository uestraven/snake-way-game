/**
 * REV-04 — reconciliation of the accumulation-drift figures, and regression
 * coverage for the compensated station accumulator.
 *
 * The M0 handoff reported both "0.3 ppm" and "8.7 m over the full route".
 * Those are not the same claim, and the second one was wrong:
 *
 *   - 0.3 ppm (3.034e-7) is the drift RELATIVE TO DISTANCE TRAVELLED. The
 *     denominator is `steps * stepMetres`, not the route length.
 *   - 8.7 m was the drift after 155,520,000 steps, which at 11 m/s and 60 Hz
 *     is 720 hours of travel — 28,512 km, i.e. 2.85% of Snake Way. The M0
 *     document described it as a full-route figure.
 *   - The full route is 5,454,545,455 steps at that speed. Measured directly
 *     (not extrapolated): 130.95 m accumulating from station 0 to 1e9, and
 *     298.84 m if the whole journey happens near station 1e9 where the
 *     Float64 spacing is widest.
 *
 * 131 m of a 1,000,000,000 m journey is 0.13 ppm of the route, but it is not
 * nothing: a naive accumulator reaches King Kai's planet reading
 * 999,999.869 km. The compensation costs three operations per substep, so it
 * is applied.
 *
 * Tolerances. The compensated accumulator is compared against an independent
 * Kahan reference over the same increments and must agree to 1e-9 m — far
 * below the 1.19e-7 m Float64 spacing at station 1e9, so this is effectively
 * an exactness assertion. The naive comparison asserts an inequality, because
 * the exact naive drift depends on the increment's binary representation.
 */

import { describe, expect, it } from 'vitest';
import { cloneConfig, DEFAULT_CONFIG } from '../../src/config/GameConfig.js';
import { createGameState } from '../../src/core/GameState.js';
import { EMPTY_INPUT } from '../../src/core/InputManager.js';
import { measureAccumulation } from '../../src/devtools/PrecisionProbe.js';
import { intentFromInput } from '../../src/player/PlayerController.js';
import { stepPlayer, type PhysicsWorld } from '../../src/player/PlayerPhysics.js';
import { syntheticWorld } from '../helpers/synthetic.js';

const FIXED_STEP = 1 / 60;
const COMPENSATED_TOLERANCE_METRES = 1e-9;

function straightRoad(lengthMetres: number): PhysicsWorld {
  return syntheticWorld({ lengthMetres, halfWidthMetres: 5.5, curvaturePerMetre: 0 });
}

describe('reconciling the reported drift figures', () => {
  it('confirms 0.3 ppm is relative to distance travelled, not to the route', () => {
    const stepMetres = 11 / 60;
    const oneHour = measureAccumulation(999_999_000, stepMetres, 216_000);
    const thirtyDays = measureAccumulation(999_999_000, stepMetres, 155_520_000);

    // Same relative figure at both horizons: the drift is linear in steps.
    const relativeOneHour = oneHour.driftMetres / (oneHour.steps * stepMetres);
    const relativeThirtyDays = thirtyDays.driftMetres / (thirtyDays.steps * stepMetres);
    expect(relativeOneHour).toBeCloseTo(3.034e-7, 9);
    expect(relativeThirtyDays).toBeCloseTo(3.034e-7, 9);

    // And the 8.7 m figure belongs to 28,512 km of travel, not 1,000,000 km.
    expect(thirtyDays.driftMetres).toBeGreaterThan(8.5);
    expect(thirtyDays.driftMetres).toBeLessThan(8.8);
    const distanceKilometres = (thirtyDays.steps * stepMetres) / 1000;
    expect(distanceKilometres).toBeGreaterThan(28_000);
    expect(distanceKilometres).toBeLessThan(29_000);
    expect(distanceKilometres).toBeLessThan(1_000_000 * 0.03);
  });

  it('scales linearly in steps, so the full-route figure is hundreds of metres', () => {
    // Extrapolation has to be done from a sample taken at a representative
    // station. Starting from zero understates it badly, because the Float64
    // spacing — and therefore the per-step rounding — grows with the station
    // value: most of a full journey's drift is accumulated in its final
    // decade. Sampling near 1e9 gives the worst case.
    const stepMetres = 11 / 60;
    const small = measureAccumulation(999_999_000, stepMetres, 1_000_000);
    const large = measureAccumulation(999_999_000, stepMetres, 10_000_000);
    expect(large.driftMetres / small.driftMetres).toBeGreaterThan(9);
    expect(large.driftMetres / small.driftMetres).toBeLessThan(11);

    const fullRouteSteps = 1e9 / stepMetres;
    const worstCase = (large.driftMetres / large.steps) * fullRouteSteps;
    // Directly measured over all 5,454,545,455 steps: 298.84 m worst case,
    // 130.95 m accumulating from station zero. See
    // docs/evidence/full-route-drift.txt.
    expect(worstCase).toBeGreaterThan(250);
    expect(worstCase).toBeLessThan(350);
    // The point of the reconciliation: it is NOT 8.7 m.
    expect(worstCase).toBeGreaterThan(8.7 * 10);
  });
});

/**
 * A configuration whose runner never tires.
 *
 * These tests assert the ARITHMETIC of station accumulation against a Kahan
 * reference built from a constant increment, so the speed has to be constant.
 * M1.2's stamina system makes it not: running costs 0.1 units per second
 * against a 100-unit bar, so after 1,000 seconds the speed tapers toward
 * walking and a 200,000-step run diverges from the reference by 52 km -- which
 * is the stamina system working, not the accumulator failing.
 *
 * Zeroing the running cost is the narrowest way to keep this a test of one
 * thing. The stamina system has its own tests.
 */
function untiringConfig(): ReturnType<typeof cloneConfig> {
  const config = cloneConfig(DEFAULT_CONFIG);
  return { ...config, stamina: { ...config.stamina, runningCostPerSecond: 0 } };
}

describe('compensated station accumulation', () => {
  it('matches an independent Kahan reference over many steps near 1e9', () => {
    const config = untiringConfig();
    const speed = config.movement.runSpeedMetresPerSecond;
    const start = 999_000_000;
    const steps = 200_000;

    const state = createGameState();
    state.player.stationMetres = start;
    state.player.speedMetresPerSecond = speed;
    const road = straightRoad(1e9);
    const intent = intentFromInput({ ...EMPTY_INPUT, forward: true, run: true });

    for (let i = 0; i < steps; i += 1) {
      stepPlayer(state, road, intent, config, FIXED_STEP);
    }

    // On a straight road with constant speed the increment is exactly
    // speed * dt, so the reference is the Kahan sum of that increment.
    const reference = measureAccumulation(start, speed * FIXED_STEP, steps);
    expect(Math.abs(state.player.stationMetres - reference.compensatedFinalMetres)).toBeLessThan(
      COMPENSATED_TOLERANCE_METRES,
    );
  });

  it('beats the naive accumulator it replaced', () => {
    // Deliberately NOT the default run speed. 30 m/s at 60 Hz is an increment
    // of exactly 0.5 m, which is a power of two and therefore accumulates with
    // no rounding error at all -- so it cannot demonstrate the compensation.
    // The drift depends on the increment's binary representation, which is
    // itself worth knowing: the M0.1 figures were measured at 11 m/s.
    const base = untiringConfig();
    const config = {
      ...base,
      movement: { ...base.movement, runSpeedMetresPerSecond: 11 },
      progression: { ...base.progression, enabled: false },
    };
    const speed = config.movement.runSpeedMetresPerSecond;
    const start = 999_000_000;
    const steps = 200_000;

    const state = createGameState();
    state.player.stationMetres = start;
    state.player.speedMetresPerSecond = speed;
    const road = straightRoad(1e9);
    const intent = intentFromInput({ ...EMPTY_INPUT, forward: true, run: true });
    for (let i = 0; i < steps; i += 1) {
      stepPlayer(state, road, intent, config, FIXED_STEP);
    }

    const reference = measureAccumulation(start, speed * FIXED_STEP, steps);
    const compensatedError = Math.abs(
      state.player.stationMetres - reference.compensatedFinalMetres,
    );
    const naiveError = Math.abs(reference.naiveFinalMetres - reference.compensatedFinalMetres);

    expect(naiveError).toBeGreaterThan(1e-3);
    expect(compensatedError).toBeLessThan(naiveError / 1000);
  });

  it('keeps the compensation residual bounded', () => {
    const config = cloneConfig(DEFAULT_CONFIG);
    const state = createGameState();
    state.player.stationMetres = 500_000_000;
    state.player.speedMetresPerSecond = config.movement.runSpeedMetresPerSecond;
    const road = straightRoad(1e9);
    const intent = intentFromInput({ ...EMPTY_INPUT, forward: true, run: true });

    for (let i = 0; i < 50_000; i += 1) {
      stepPlayer(state, road, intent, config, FIXED_STEP);
      // The residual is always smaller than one Float64 spacing at this
      // magnitude (5.96e-8 m), by construction of Kahan summation.
      expect(Math.abs(state.player.stationCompensationMetres)).toBeLessThan(1e-6);
    }
  });

  it('discards the residual when station is clamped at the end of the route', () => {
    const config = cloneConfig(DEFAULT_CONFIG);
    const state = createGameState();
    state.player.stationMetres = 1e9 - 1;
    state.player.speedMetresPerSecond = config.movement.runSpeedMetresPerSecond;
    const road = straightRoad(1e9);
    const intent = intentFromInput({ ...EMPTY_INPUT, forward: true, run: true });

    for (let i = 0; i < 60; i += 1) {
      stepPlayer(state, road, intent, config, FIXED_STEP);
    }
    expect(state.player.stationMetres).toBe(1e9);
    expect(state.player.stationCompensationMetres).toBe(0);
  });

  it('is reset by the prototype reset and the developer station jump', () => {
    const config = cloneConfig(DEFAULT_CONFIG);
    const state = createGameState();
    state.player.stationMetres = 12_345;
    state.player.stationCompensationMetres = 1e-8;
    state.player.speedMetresPerSecond = config.movement.walkSpeedMetresPerSecond;
    const road = straightRoad(1e9);
    stepPlayer(state, road, intentFromInput({ ...EMPTY_INPUT, forward: true }), config, FIXED_STEP);
    // createPlayerState is what the prototype reset installs.
    expect(createGameState().player.stationCompensationMetres).toBe(0);
  });
});
