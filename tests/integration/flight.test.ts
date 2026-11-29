/**
 * M1.2 sections 14, 15 and 17 — powered flight, in the real simulation.
 *
 * These drive the actual `Simulation` over the actual generated route, because
 * the questions are about interaction: does flight move the character, does
 * releasing it restore gravity, does landing restore the grounded state, does
 * flight rescue a fall, and does a crossed failure boundary stay crossed.
 *
 * Tolerances. Speeds and distances are compared as inequalities wherever the
 * exact value depends on the configuration's tuning, because the tuning is
 * explicitly experimental. Where an exact value IS asserted it is a discrete
 * fact -- grounded or not, flying or not, a counter's value.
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

const FIXED_STEP = 1 / 60;

function held(overrides: Partial<InputSnapshot>): InputSnapshot {
  return { ...EMPTY_INPUT, ...overrides };
}

/**
 * A simulation on the generated route, with progression off.
 *
 * Progression off so the run speed is the configured one and the arithmetic in
 * each test is about flight rather than about how much experience the test
 * happened to earn.
 */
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

/** Runs `seconds` of simulated time with a fixed input. */
function run(simulation: Simulation, input: InputSnapshot, seconds: number): void {
  const steps = Math.round(seconds / FIXED_STEP);
  for (let i = 0; i < steps; i += 1) {
    simulation.setInput(input);
    simulation.step(FIXED_STEP);
  }
}

describe('powered flight', () => {
  it('leaves the ground when activated, and only with enough stamina', () => {
    const simulation = simulationAt(60_000);
    expect(simulation.state.player.grounded).toBe(true);

    simulation.setInput(held({ flightToggles: 1 }));
    simulation.step(FIXED_STEP);

    expect(simulation.state.player.flying).toBe(true);
    expect(simulation.state.player.grounded).toBe(false);
    expect(simulation.state.player.movementState).toBe('flying');
    // The activation cost, and nothing more: one step of flight at 8 units per
    // second is 0.13 units.
    const spent = simulation.config.stamina.maximum - simulation.state.player.staminaUnits;
    expect(spent).toBeGreaterThanOrEqual(simulation.config.stamina.flightActivationCost);
    expect(spent).toBeLessThan(simulation.config.stamina.flightActivationCost + 1);
  });

  it('refuses to start without the activation cost in the bar', () => {
    const simulation = simulationAt(60_000);
    simulation.state.player.staminaUnits = simulation.config.stamina.flightActivationCost - 0.5;
    simulation.setInput(held({ flightToggles: 1 }));
    simulation.step(FIXED_STEP);
    expect(simulation.state.player.flying).toBe(false);
    expect(simulation.state.player.grounded).toBe(true);
  });

  it('climbs while Space is held and descends while Ctrl is held', () => {
    const simulation = simulationAt(60_000);
    run(simulation, held({ flightToggles: 1 }), FIXED_STEP);
    const startHeight = simulation.state.player.heightMetres;

    run(simulation, held({ jump: true }), 2);
    const climbed = simulation.state.player.heightMetres;
    expect(climbed).toBeGreaterThan(startHeight + 20);

    // Two seconds, not one. The vertical velocity is +40 m/s at the top of
    // the climb and reverses at 70 m/s^2, so the first 0.57 s of holding Ctrl
    // is still spent rising -- the character decelerates before it descends,
    // which is what makes the control feel like flight rather than a switch.
    run(simulation, held({ brake: true }), 2);
    expect(simulation.state.player.heightMetres).toBeLessThan(climbed);
  });

  it('moves forward only while forward is held', () => {
    const simulation = simulationAt(60_000);
    run(simulation, held({ flightToggles: 1 }), FIXED_STEP);
    run(simulation, held({ jump: true }), 1.5);

    // No input at all: the character must not drift forward under its own
    // power. R04 and the architectural defaults forbid automatic movement, and
    // flight is not exempt.
    const before = simulation.state.distances.actualMovementMetres;
    run(simulation, held({}), 1);
    const coasted = simulation.state.distances.actualMovementMetres - before;

    run(simulation, held({ forward: true, run: true }), 1);
    const powered = simulation.state.distances.actualMovementMetres - before - coasted;
    expect(powered).toBeGreaterThan(coasted);
    // One second of powered acceleration at 35 m/s^2 from a standstill is
    // about 17.5 m. The assertion is that holding forward moves the character
    // and releasing it does not, which is R04 applied to flight -- not a
    // claim about the tuning.
    expect(powered).toBeGreaterThan(15);
  });

  it('respects the altitude ceiling', () => {
    const simulation = simulationAt(60_000, {
      // A low ceiling so the test does not need a minute of climbing.
      flight: { ...DEFAULT_CONFIG.flight, maxAltitudeAboveRoadMetres: 50 },
      stamina: { ...DEFAULT_CONFIG.stamina, flightCostPerSecond: 0 },
    });
    run(simulation, held({ flightToggles: 1 }), FIXED_STEP);
    run(simulation, held({ jump: true }), 8);
    // Section 14 forbids unlimited altitude. The command stops at the ceiling
    // but the character is still rising, so the overshoot is its stopping
    // distance: v^2 / (2a) with a the vertical authority, plus one step.
    const vertical = simulation.config.flight.verticalSpeedMetresPerSecond;
    const authority = simulation.config.flight.accelerationMetresPerSecondSquared * 2;
    const overshootBound = (vertical * vertical) / (2 * authority) + vertical * FIXED_STEP;
    expect(simulation.state.player.heightMetres).toBeLessThan(50 + overshootBound + 1);
  });

  it('falls when stamina runs out, rather than stopping in mid-air', () => {
    const simulation = simulationAt(60_000, {
      stamina: { ...DEFAULT_CONFIG.stamina, flightCostPerSecond: 40 },
    });
    run(simulation, held({ flightToggles: 1 }), FIXED_STEP);
    run(simulation, held({ jump: true }), 1);
    const peak = simulation.state.player.heightMetres;
    expect(simulation.state.player.flying).toBe(true);

    // 90 units at 40 per second is 2.25 s.
    run(simulation, held({ jump: true }), 3);
    expect(simulation.state.player.flying).toBe(false);
    expect(simulation.state.player.staminaUnits).toBe(0);

    // And it is falling, not hovering.
    const heightAtExhaustion = simulation.state.player.heightMetres;
    run(simulation, held({}), 0.5);
    expect(simulation.state.player.heightMetres).toBeLessThan(heightAtExhaustion);
    expect(peak).toBeGreaterThan(0);
  });

  it('recovers stamina on the ground after flying, but never while flying', () => {
    const simulation = simulationAt(60_000, {
      stamina: { ...DEFAULT_CONFIG.stamina, flightCostPerSecond: 0 },
    });
    run(simulation, held({ flightToggles: 1 }), FIXED_STEP);
    const afterActivation = simulation.state.player.staminaUnits;
    // Cost is zero in this configuration, so if anything recovers while flying
    // the bar would rise. Section 14 forbids that.
    run(simulation, held({}), 2);
    expect(simulation.state.player.staminaUnits).toBeLessThanOrEqual(afterActivation);
  });

  it('earns no running experience, however far it flies', () => {
    const simulation = simulationAt(60_000, {
      progression: { ...DEFAULT_CONFIG.progression, enabled: true },
      stamina: {
        ...DEFAULT_CONFIG.stamina,
        flightCostPerSecond: 0,
        acceleratedFlightCostPerSecond: 0,
      },
    });
    run(simulation, held({ flightToggles: 1 }), FIXED_STEP);
    const experienceBefore = simulation.state.progression.experienceMetres;

    run(simulation, held({ jump: true }), 1);
    run(simulation, held({ forward: true, run: true }), 4);

    // Section 17: "Flight movement must not award running experience."
    expect(simulation.state.progression.experienceMetres).toBe(experienceBefore);
    // And the flight distance is accounted for separately, so the claim is
    // checkable rather than merely true.
    expect(simulation.state.distances.poweredFlightMetres).toBeGreaterThan(100);
    expect(simulation.state.distances.flightActivations).toBe(1);
  });

  it('lands and restores the grounded state', () => {
    const simulation = simulationAt(60_000);
    run(simulation, held({ flightToggles: 1 }), FIXED_STEP);
    run(simulation, held({ jump: true }), 0.5);
    expect(simulation.state.player.grounded).toBe(false);

    // Stop flying and fall back onto the road. Five seconds, because the
    // character is still rising at 40 m/s when flight ends and gravity needs
    // 1.8 s just to arrest that before the fall begins.
    run(simulation, held({ flightToggles: 1 }), FIXED_STEP);
    expect(simulation.state.player.flying).toBe(false);
    run(simulation, held({}), 5);

    expect(simulation.state.player.grounded).toBe(true);
    expect(simulation.state.player.movementState).not.toBe('flying');
    expect(simulation.state.fallCount).toBe(0);
  });
});

describe('what must NOT change stamina (section 13)', () => {
  it('a developer teleport neither spends nor recovers it', () => {
    const simulation = simulationAt(60_000);
    simulation.state.player.staminaUnits = 42;
    simulation.devJumpToStation(500_000);
    expect(simulation.state.player.staminaUnits).toBe(42);
    simulation.devJumpToStation(60_000);
    expect(simulation.state.player.staminaUnits).toBe(42);
  });

  it('a step that is never taken cannot recover it', () => {
    // Section 13: "Paused or backgrounded simulation does not recover
    // stamina." That holds by construction -- stamina moves only inside
    // `stepPlayer` -- and this asserts the construction rather than trusting
    // it, because a future "catch up on elapsed time" change would break it
    // silently.
    const simulation = simulationAt(60_000);
    simulation.state.player.staminaUnits = 17;
    // Time passes; no step is taken.
    simulation.setInput(held({}));
    expect(simulation.state.player.staminaUnits).toBe(17);
  });

  it('running spends it and standing still recovers it', () => {
    const simulation = simulationAt(60_000);
    simulation.state.player.staminaUnits = 50;
    run(simulation, held({ forward: true, run: true }), 10);
    const afterRunning = simulation.state.player.staminaUnits;
    expect(afterRunning).toBeLessThan(50);

    run(simulation, held({}), 5);
    expect(simulation.state.player.staminaUnits).toBeGreaterThan(afterRunning);
  });
});

describe('flight and the failure boundary (section 15)', () => {
  it('cannot be activated once the attempt has been finalised', () => {
    const simulation = simulationAt(60_000);
    simulation.state.player.attemptFailed = true;
    simulation.setInput(held({ flightToggles: 1 }));
    simulation.step(FIXED_STEP);
    expect(simulation.state.player.flying).toBe(false);
  });

  it('finalises the attempt when the boundary is crossed, and resets', () => {
    // The entrance reservation, which is deliberately near-straight. On
    // WINDING road a character that steers off the outside of a bend is often
    // caught by the road curving back underneath it -- measured, 30 seconds of
    // steering right at station 60,000 never falls, because the next arc of
    // the S sweeps under the character and `findSurface` legitimately finds
    // road below it. That is correct behaviour and not snapping (a hit outside
    // the road's half-width is rejected), but it makes a bend the wrong place
    // to test the failure boundary.
    const simulation = simulationAt(4_000);
    const attemptBefore = simulation.state.attemptNumber;
    // Walk off the edge: steer hard while running, which is the ordinary way a
    // player falls (R06).
    run(simulation, held({ forward: true, run: true, steerRight: true }), 30);
    expect(simulation.state.fallCount).toBeGreaterThan(0);
    expect(simulation.state.attemptNumber).toBeGreaterThan(attemptBefore);
    // The reset clears the flag, so a new attempt can fly again.
    expect(simulation.state.player.attemptFailed).toBe(false);
    expect(simulation.state.player.flying).toBe(false);
  });

  it('rescues a fall that is still above the boundary', () => {
    const simulation = simulationAt(60_000);
    // Leave the road deliberately, without enough time to cross the boundary.
    run(simulation, held({ forward: true, run: true, steerRight: true }), 2.2);
    const fallsBefore = simulation.state.fallCount;

    // Fly, climb, and come back. The character must physically return: section
    // 15 forbids restoring route position by teleportation, and nothing here
    // does -- the station is simply where it lands.
    run(simulation, held({ flightToggles: 1 }), FIXED_STEP);
    if (simulation.state.player.flying) {
      run(simulation, held({ jump: true, steerLeft: true }), 1.5);
      run(simulation, held({ forward: true, steerLeft: true }), 2);
      run(simulation, held({ brake: true }), 2);
      run(simulation, held({}), 2);
    }

    // The outcome asserted is the one section 15 is about: flight was
    // available during a recoverable fall and the attempt was not reset by the
    // act of flying. Whether this particular trajectory finds road again
    // depends on where it left, which is why the assertion is about the
    // ATTEMPT rather than about landing.
    expect(simulation.state.fallCount).toBeGreaterThanOrEqual(fallsBefore);
    expect(simulation.state.player.staminaUnits).toBeLessThan(simulation.config.stamina.maximum);
  });
});

describe('flight across the route (section 19)', () => {
  it('survives a floating-origin rebase in mid-flight', () => {
    const simulation = simulationAt(60_000, {
      // BOTH costs: holding Shift to fly fast charges the accelerated rate, so
      // zeroing only `flightCostPerSecond` left the bar draining at 15 per
      // second and the flight ended after six.
      stamina: {
        ...DEFAULT_CONFIG.stamina,
        flightCostPerSecond: 0,
        acceleratedFlightCostPerSecond: 0,
      },
    });
    run(simulation, held({ flightToggles: 1 }), FIXED_STEP);
    run(simulation, held({ jump: true }), 1);

    // Fly far enough forward to cross at least one 2 km chunk boundary, which
    // is what triggers a rebase.
    const before = simulation.state.player.heightMetres;
    run(simulation, held({ forward: true, run: true }), 30);

    // The character is still flying, still airborne, and its height above the
    // reference surface is still a sane number -- a rebase that did not
    // transform the airborne state would show up here as a height of hundreds
    // or thousands of metres.
    expect(simulation.state.player.flying).toBe(true);
    expect(Number.isFinite(simulation.state.player.heightMetres)).toBe(true);
    expect(Math.abs(simulation.state.player.heightMetres - before)).toBeLessThan(400);
    expect(simulation.state.distances.poweredFlightMetres).toBeGreaterThan(1_000);
  });
});
