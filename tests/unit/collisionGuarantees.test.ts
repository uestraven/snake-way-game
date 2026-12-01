/**
 * REV-02 — what the curvilinear surface inequality does and does not guarantee.
 *
 * M0 claimed the inequality `|lateral| <= halfWidth` "cannot be tunnelled
 * through at any speed". That claim was too strong. This file separates the
 * part that is a mathematical guarantee from the parts that are only
 * empirically tested, and from the one case that is a genuine, documented
 * limitation.
 *
 * GUARANTEED (proved by the structure of the integrator, property-tested here):
 *   If the half-width is constant or linear over a substep, and the lateral
 *   offset moves linearly over that substep, then |lateral| - halfWidth is a
 *   function whose maximum over the substep is attained at an endpoint.
 *   Endpoints are exactly where the test is evaluated, so no crossing can be
 *   skipped. Substepping bounds the per-substep displacement to a fraction of
 *   the half-width, which is what keeps the premise true in practice.
 *
 * EMPIRICALLY TESTED, NOT PROVED:
 *   Edge detection at each fixture speed, landing detection under fast
 *   descent, chunk-boundary transitions, and behaviour on curvature and
 *   elevation changes. These are tested at specific values, not in general.
 *
 * KNOWN LIMITATION:
 *   A half-width that varies non-linearly on a scale finer than one substep
 *   can hide a crossing. Asserted below so it cannot be forgotten.
 */

import { describe, expect, it } from 'vitest';
import { cloneConfig, DEFAULT_CONFIG } from '../../src/config/GameConfig.js';
import { createGameState } from '../../src/core/GameState.js';
import { EMPTY_INPUT } from '../../src/core/InputManager.js';
import { createRngFromWords } from '../../src/core/Rng.js';
import { intentFromInput } from '../../src/player/PlayerController.js';
import { stepPlayer, substepCount, type PhysicsWorld } from '../../src/player/PlayerPhysics.js';
import { syntheticWorld } from '../helpers/synthetic.js';

const FIXED_STEP = 1 / 60;

function roadWith(options: {
  halfWidth: (station: number) => number;
  curvature?: number;
}): PhysicsWorld {
  return syntheticWorld({
    halfWidthMetres: options.halfWidth,
    curvaturePerMetre: options.curvature ?? 0,
  });
}

describe('the guarantee: endpoint evaluation is sufficient for linear width', () => {
  it('|lateral| - halfWidth attains its maximum at an endpoint when both are linear', () => {
    // This is the whole mathematical content of the collision claim. If the
    // maximum were ever strictly interior, endpoint-only evaluation could miss
    // a crossing.
    const rng = createRngFromWords(0x5eed, 0xbee5, 0xf00d, 0xd00d);
    for (let trial = 0; trial < 20_000; trial += 1) {
      const lateralA = rng.nextRange(-40, 40);
      const lateralB = rng.nextRange(-40, 40);
      const widthA = rng.nextRange(0.5, 40);
      const widthB = rng.nextRange(0.5, 40);

      const value = (u: number): number =>
        Math.abs(lateralA + (lateralB - lateralA) * u) - (widthA + (widthB - widthA) * u);

      const endpointMax = Math.max(value(0), value(1));
      let interiorMax = -Infinity;
      for (let i = 1; i < 2000; i += 1) {
        interiorMax = Math.max(interiorMax, value(i / 2000));
      }
      // Allow only floating-point noise.
      expect(interiorMax).toBeLessThanOrEqual(endpointMax + 1e-9);
    }
  });

  it('bounds the per-substep displacement to a fraction of the half-width', () => {
    const movement = cloneConfig(DEFAULT_CONFIG).movement;
    for (const speed of [4.2, 11, 139, 694, 2778, 6944, 13_889, 27_778]) {
      for (const halfWidth of [3.5, 5.5, 12, 48.5]) {
        const n = substepCount(speed, halfWidth, FIXED_STEP, movement);
        const perSubstep = (speed * FIXED_STEP) / n;
        const budget = Math.min(movement.maxSubstepDisplacementMetres, halfWidth * 0.5);
        // Either the budget is honoured, or the hard substep ceiling was hit.
        const ceilingHit = n === movement.maxSubstepsPerStep;
        expect(ceilingHit || perSubstep <= budget * 1.000001).toBe(true);
      }
    }
  });

  it('never substeps at walking or prototype running speed, so M0 behaviour is unchanged', () => {
    const movement = cloneConfig(DEFAULT_CONFIG).movement;
    expect(substepCount(4.2, 5.5, FIXED_STEP, movement)).toBe(1);
    expect(substepCount(11, 5.5, FIXED_STEP, movement)).toBe(1);
  });
});

describe('edge detection across speed regimes', () => {
  /** Config whose run speed IS the fixture speed, so nothing decelerates. */
  function configAt(speed: number) {
    const base = cloneConfig(DEFAULT_CONFIG);
    return {
      ...base,
      movement: {
        ...base.movement,
        runSpeedMetresPerSecond: speed,
        speedTransitionModel: 'constantTime' as const,
        maxSubstepsPerStep: 128,
      },
    };
  }

  /** Drives straight across the road at `speed` and returns the detection step. */
  function stepsToLeaveRoad(speed: number, halfWidth: number): number {
    const config = configAt(speed);
    const state = createGameState();
    state.player.speedMetresPerSecond = speed;
    // -90 degrees of heading offset points along +lateral.
    state.player.headingOffsetRadians = -Math.PI / 2;
    const road = roadWith({ halfWidth: () => halfWidth });
    const intent = intentFromInput({ ...EMPTY_INPUT, forward: true, run: true });

    for (let i = 0; i < 10_000; i += 1) {
      stepPlayer(state, road, intent, config, FIXED_STEP);
      if (!state.player.grounded) {
        return i + 1;
      }
    }
    return Number.POSITIVE_INFINITY;
  }

  it('detects the edge within one fixed step at every fixture speed', () => {
    // Speeds are the M0.1 fixture targets in m/s.
    for (const speed of [
      11.1, 27.8, 138.9, 277.8, 694.4, 1388.9, 2777.8, 6944.4, 13_888.9, 27_777.8,
    ]) {
      // Half-width wide enough that one step at low speed stays on the road,
      // so the assertion is about detection, not about trivially overshooting.
      const steps = stepsToLeaveRoad(speed, 5.5);
      expect(steps).toBeLessThanOrEqual(Math.max(1, Math.ceil(5.5 / (speed * FIXED_STEP))) + 1);
      expect(Number.isFinite(steps)).toBe(true);
    }
  });

  it('detects the crossing in the same fixed step the trajectory crosses', () => {
    // This is the assertion that actually matters. The character keeps moving
    // laterally after it leaves the road (nothing stops it), so the overshoot
    // at the end of a fixed step is bounded by one FIXED STEP, not one
    // substep. What substepping buys is that the transition is registered in
    // the step in which the true crossing occurs, rather than later.
    const halfWidth = 48.5;
    for (const speed of [138.9, 2777.8, 13_888.9, 27_777.8]) {
      const expectedStep = Math.max(1, Math.ceil(halfWidth / (speed * FIXED_STEP)));
      expect(stepsToLeaveRoad(speed, halfWidth)).toBe(expectedStep);
    }
  });
});

describe('variable-width pathways', () => {
  it('detects the crossing on a linearly narrowing road', () => {
    // Half-width shrinks 0.25 m per metre of station from 40 m. A character
    // holding a 10 m offset leaves the road when halfWidth drops to 10 m, at
    // station 120 m.
    const config = cloneConfig(DEFAULT_CONFIG);
    const state = createGameState();
    state.player.lateralMetres = 10;
    state.player.speedMetresPerSecond = config.movement.runSpeedMetresPerSecond;
    const road = roadWith({ halfWidth: (s) => Math.max(0.5, 40 - 0.25 * s) });
    const intent = intentFromInput({ ...EMPTY_INPUT, forward: true, run: true });

    let departure = Number.NaN;
    for (let i = 0; i < 5000 && Number.isNaN(departure); i += 1) {
      stepPlayer(state, road, intent, config, FIXED_STEP);
      if (!state.player.grounded) {
        departure = state.player.stationMetres;
      }
    }
    // The crossing is at exactly 120 m. Detection happens at the first substep
    // endpoint past it, so the band is one step of travel wide.
    const stepMetres = config.movement.runSpeedMetresPerSecond / 60;
    expect(departure).toBeGreaterThanOrEqual(120 - stepMetres);
    expect(departure).toBeLessThanOrEqual(120 + 2 * stepMetres);
  });

  it('KNOWN LIMITATION: a sub-substep width pinch can hide a crossing', () => {
    // A 0.02 m wide notch where the road is 1 m wide, on an otherwise 40 m
    // road. At run speed a substep covers 0.18 m, so the notch falls entirely
    // between two evaluations and the character walks over the gap.
    //
    // This is asserted rather than fixed, because the fix is a constraint on
    // the GENERATOR (the half-width profile must be piecewise linear at a
    // resolution no finer than the substep budget), not on the integrator.
    const config = cloneConfig(DEFAULT_CONFIG);
    const state = createGameState();
    state.player.lateralMetres = 5;
    state.player.speedMetresPerSecond = config.movement.runSpeedMetresPerSecond;
    const road = roadWith({
      halfWidth: (s) => (s > 50 && s < 50.02 ? 1 : 40),
    });
    const intent = intentFromInput({ ...EMPTY_INPUT, forward: true, run: true });

    for (let i = 0; i < 600; i += 1) {
      stepPlayer(state, road, intent, config, FIXED_STEP);
    }
    expect(state.player.stationMetres).toBeGreaterThan(60);
    expect(state.player.grounded).toBe(true); // the notch was missed
  });
});

describe('leaving and re-entering the lateral interval within one fixed step', () => {
  it('is detected when substepping is active', () => {
    // 2000 m/s with a 30 degree heading offset: lateral moves 16.7 m per fixed
    // step, far more than the road half-width. With a single step per frame
    // this excursion would be invisible.
    //
    // The angle was 10 degrees (5.8 m per step) until M1.5. It had to change
    // because 10 degrees is now a PROTECTED approach -- the serpent edge lip
    // forgives shallow crossings below 15 degrees -- so the excursion was
    // being deflected rather than missed, and the test could no longer tell
    // "substepping caught it" from "the lip caught it".
    //
    // 30 degrees is deliberately chosen over disabling the lip: it keeps this
    // test running against the configuration players actually have, and it
    // still proves the thing the test is for, since 16.7 m of lateral travel
    // in one step is an even clearer excursion than 5.8 m was.
    const config = cloneConfig(DEFAULT_CONFIG);
    const state = createGameState();
    state.player.speedMetresPerSecond = 2000;
    state.player.headingOffsetRadians = -(30 * Math.PI) / 180;
    const road = roadWith({ halfWidth: () => 2.5 });
    const intent = intentFromInput({ ...EMPTY_INPUT, forward: true, run: true });

    const result = stepPlayer(state, road, intent, config, FIXED_STEP);
    expect(result.substeps).toBeGreaterThan(1);
    expect(state.player.grounded).toBe(false);
  });
});

describe('airborne movement and landing', () => {
  it('does not fall through the road under a fast descent', () => {
    // Dropped from 2 m with an initial downward speed of 900 m/s. Without
    // substepping the first step would move the character 15 m below the road
    // and the landing test would never see height <= 0 with the character
    // still over the road.
    const config = cloneConfig(DEFAULT_CONFIG);
    const state = createGameState();
    state.player.grounded = false;
    state.player.heightMetres = 2;
    state.player.verticalSpeedMetresPerSecond = -900;
    state.player.speedMetresPerSecond = 0;
    const road = roadWith({ halfWidth: () => 5.5 });
    const intent = intentFromInput(EMPTY_INPUT);

    let landed = false;
    for (let i = 0; i < 20 && !landed; i += 1) {
      stepPlayer(state, road, intent, config, FIXED_STEP);
      landed = state.player.grounded;
    }
    expect(landed).toBe(true);
    expect(state.player.heightMetres).toBe(0);
  });

  it('KNOWN LIMITATION: the substep ceiling bounds how fast a landing can be caught', () => {
    // At 1e6 m/s the substep ceiling (64) still leaves 260 m of travel per
    // substep, so a 1 m landing window is not resolvable. The regime is far
    // outside anything the game needs, but the limit is real and is recorded
    // rather than hidden.
    const movement = cloneConfig(DEFAULT_CONFIG).movement;
    const n = substepCount(1e6, 5.5, FIXED_STEP, movement);
    expect(n).toBe(movement.maxSubstepsPerStep);
    expect((1e6 * FIXED_STEP) / n).toBeGreaterThan(5.5);
  });
});

describe('curvature and route progression at extreme speed', () => {
  it('never drives route position backward while forward is held and grounded', () => {
    // Monotonic route progress at the highest validated speed, on geometry
    // that is actually traversable at that speed. The curvature matters: the
    // road turns under the player at `k * stationDelta` radians per step, so
    // at 27,778 m/s a 95 m radius sweeps 4.9 rad in a single step and the
    // character is pointed across the road before anything can be measured.
    // A 20 km radius sweeps 0.023 rad/step, which is the regime the M0.1
    // "broad" preset exists for.
    const base = cloneConfig(DEFAULT_CONFIG);
    const config = {
      ...base,
      movement: {
        ...base.movement,
        runSpeedMetresPerSecond: 27_778,
        speedTransitionModel: 'constantTime' as const,
        maxSubstepsPerStep: 128,
      },
    };
    const state = createGameState();
    state.player.speedMetresPerSecond = 27_778;
    const road = roadWith({ halfWidth: () => 500, curvature: 1 / 20_000 });
    const intent = intentFromInput({ ...EMPTY_INPUT, forward: true, run: true });

    let previous = state.player.stationMetres;
    let groundedSteps = 0;
    for (let i = 0; i < 120 && state.player.grounded; i += 1) {
      stepPlayer(state, road, intent, config, FIXED_STEP);
      if (!state.player.grounded) break;
      groundedSteps += 1;
      expect(state.player.stationMetres).toBeGreaterThanOrEqual(previous);
      expect(Number.isFinite(state.player.stationMetres)).toBe(true);
      previous = state.player.stationMetres;
    }

    // The assertions above prove nothing unless they ran on the GROUNDED
    // integrator. Airborne motion freezes the station (ADR-0007), so a
    // monotonicity assertion is trivially satisfied in flight -- which is
    // exactly what the previous version of this test was doing for all 400 of
    // its steps, at a cost of 3.7 s against a 5 s timeout.
    //
    // Eight steps is the honest ceiling here, not a weak assertion. With no
    // steering input the road turns away at 0.023 rad/step, so after n steps
    // the heading offset is 0.023n and the lateral rate is 27,778*sin(0.023n);
    // the accumulated lateral offset is therefore about 5.3n^2 metres, which
    // reaches this road's 500 m half-width at n = 10. Nothing stays grounded
    // on any sane road for long at Mach 80 -- that is the same finding as
    // "27,778 m/s is a fixture regime, not a gameplay one" (M02 section 14).
    expect(groundedSteps).toBeGreaterThanOrEqual(8);
    // Over real distance, not a few centimetres: 8 steps at 27,778 m/s is 3.7 km.
    expect(state.player.stationMetres).toBeGreaterThan(3_000);
  });

  it('clamps the Frenet factor so even a degenerate lateral offset advances', () => {
    // D-10 proper. The inverted factor `1 - lateral*k` goes negative only when
    // `lateral * k > 1`, i.e. when the lateral offset exceeds the radius of
    // curvature. That cannot happen on a sane road -- it needs a road WIDER
    // than its own turning radius, whose inside edge folds through the centre
    // of curvature -- so the regime is reached here by construction rather
    // than by driving into it. The clamp `max(0.25, factor)` is what keeps
    // route progress positive in that degenerate configuration; the factor's
    // SIGN is pinned separately by the ratio test below.
    const config = cloneConfig(DEFAULT_CONFIG);
    const curvature = 1 / 95;
    const lateralMetres = 300; // lateral * k = 3.16, so `1 - lateral*k` = -2.16
    const state = createGameState();
    state.player.speedMetresPerSecond = config.movement.runSpeedMetresPerSecond;
    state.player.lateralMetres = lateralMetres;
    expect(lateralMetres * curvature).toBeGreaterThan(1);

    const road = roadWith({ halfWidth: () => 500, curvature });
    const intent = intentFromInput({ ...EMPTY_INPUT, forward: true, run: true });

    const before = state.player.stationMetres;
    stepPlayer(state, road, intent, config, FIXED_STEP);
    expect(state.player.grounded).toBe(true);
    expect(state.player.stationMetres).toBeGreaterThan(before);
  });

  it('makes the outside of a curve longer than the centreline, not shorter', () => {
    // Two characters travel the same world distance at the same speed, one on
    // the centreline and one 5 m to the outside of a left-hand curve. The
    // outside path is longer, so it must earn LESS route progress.
    const config = cloneConfig(DEFAULT_CONFIG);
    const curvature = 1 / 95;
    const road = roadWith({ halfWidth: () => 500, curvature });
    const intent = intentFromInput({ ...EMPTY_INPUT, forward: true, run: true });

    const centre = createGameState();
    centre.player.speedMetresPerSecond = config.movement.runSpeedMetresPerSecond;
    const outside = createGameState();
    outside.player.speedMetresPerSecond = config.movement.runSpeedMetresPerSecond;
    outside.player.lateralMetres = 5;

    for (let i = 0; i < 10; i += 1) {
      stepPlayer(centre, road, intent, config, FIXED_STEP);
      stepPlayer(outside, road, intent, config, FIXED_STEP);
    }

    expect(outside.player.stationMetres).toBeLessThan(centre.player.stationMetres);
    const ratio = outside.player.stationMetres / centre.player.stationMetres;
    // 1 / (1 + 5/95) = 0.95
    expect(ratio).toBeGreaterThan(0.945);
    expect(ratio).toBeLessThan(0.955);
  });
});
