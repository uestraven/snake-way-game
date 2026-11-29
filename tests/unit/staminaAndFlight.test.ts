/**
 * M1.2 sections 13 to 16 — stamina and flight, as rules.
 *
 * These test the PROHIBITIONS the brief states, because that is what the
 * sections are mostly made of: stamina cannot go negative or exceed its
 * maximum, flight cannot start without stamina, flight cannot recover stamina,
 * flight cannot rescue a finalised failure, and running at zero stamina falls
 * back to a walk rather than to a stop.
 *
 * The integrated behaviour -- flight actually moving the character, landing
 * after flight, exhaustion mid-air -- is in `tests/integration/flight.test.ts`,
 * because it needs a world.
 */

import { describe, expect, it } from 'vitest';
import { cloneConfig, DEFAULT_CONFIG } from '../../src/config/GameConfig.js';
import { createGameState } from '../../src/core/GameState.js';
import { EMPTY_INPUT } from '../../src/core/InputManager.js';
import { intentFromInput } from '../../src/player/PlayerController.js';
import {
  applyFlightToggles,
  flightAvailability,
  staminaRecoveryPerSecond,
  staminaSpeedCeiling,
  stepStamina,
} from '../../src/player/StaminaAndFlight.js';

const config = cloneConfig(DEFAULT_CONFIG);
const stamina = config.stamina;
const flight = config.flight;

describe('stamina bounds', () => {
  it('never goes below zero, however long the drain runs', () => {
    let units = 1;
    for (let i = 0; i < 600; i += 1) {
      units = stepStamina({
        units,
        movementState: 'flying',
        flying: true,
        acceleratedFlight: true,
        stamina,
        deltaSeconds: 1 / 60,
      }).units;
    }
    expect(units).toBe(0);
  });

  it('never exceeds the maximum, however long the recovery runs', () => {
    let units = stamina.maximum - 1;
    for (let i = 0; i < 600; i += 1) {
      units = stepStamina({
        units,
        movementState: 'idle',
        flying: false,
        acceleratedFlight: false,
        stamina,
        deltaSeconds: 1 / 60,
      }).units;
    }
    expect(units).toBe(stamina.maximum);
  });

  it('clamps a state that starts above the maximum', () => {
    // A configuration whose maximum is lower than the state's initial value
    // must self-correct rather than permit a bar above its own maximum.
    const result = stepStamina({
      units: 500,
      movementState: 'idle',
      flying: false,
      acceleratedFlight: false,
      stamina,
      deltaSeconds: 1 / 60,
    });
    expect(result.units).toBe(stamina.maximum);
  });

  it('recovers when resting, slower when walking, and not at all while flying', () => {
    expect(staminaRecoveryPerSecond('idle', stamina, false)).toBe(stamina.restingRecoveryPerSecond);
    expect(staminaRecoveryPerSecond('walking', stamina, false)).toBe(
      stamina.walkingRecoveryPerSecond,
    );
    // Section 14: "No automatic stamina recovery while flying."
    expect(staminaRecoveryPerSecond('flying', stamina, true)).toBe(0);
    // Nor airborne: resting in mid-air after a jump is not resting.
    expect(staminaRecoveryPerSecond('airborne', stamina, false)).toBe(0);
  });

  it('reports exhaustion only when flight was the thing that drained it', () => {
    const flyingToZero = stepStamina({
      units: 0.01,
      movementState: 'flying',
      flying: true,
      acceleratedFlight: false,
      stamina,
      deltaSeconds: 1 / 60,
    });
    expect(flyingToZero.exhausted).toBe(true);

    const runningToZero = stepStamina({
      units: 0.0001,
      movementState: 'running',
      flying: false,
      acceleratedFlight: false,
      stamina,
      deltaSeconds: 1 / 60,
    });
    // A runner who empties the bar does not "exhaust" in this sense: nothing
    // has to be terminated, the speed just tapers.
    expect(runningToZero.exhausted).toBe(false);
  });
});

describe('running at low stamina', () => {
  const walk = config.movement.walkSpeedMetresPerSecond;

  it('is unaffected while the bar is healthy', () => {
    expect(staminaSpeedCeiling(100, 300, walk, stamina)).toBe(300);
    expect(staminaSpeedCeiling(11, 300, walk, stamina)).toBe(300);
  });

  it('tapers toward the walk speed, continuously', () => {
    const at10 = staminaSpeedCeiling(10, 300, walk, stamina);
    const at5 = staminaSpeedCeiling(5, 300, walk, stamina);
    const at1 = staminaSpeedCeiling(1, 300, walk, stamina);
    expect(at10).toBe(300);
    expect(at5).toBeLessThan(at10);
    expect(at1).toBeLessThan(at5);
    // Half-way through the taper is half-way between walk and the request,
    // which is what makes it predictable rather than a cliff.
    expect(at5).toBeCloseTo(walk + (300 - walk) * 0.5, 6);
  });

  it('never falls below the walk speed, because walking is always possible', () => {
    // Section 13: "Walking remains possible at zero stamina."
    expect(staminaSpeedCeiling(0, 300, walk, stamina)).toBe(walk);
    expect(staminaSpeedCeiling(0, walk, walk, stamina)).toBe(walk);
    // And a request BELOW the walk speed is not raised to it.
    expect(staminaSpeedCeiling(0, 4, walk, stamina)).toBe(4);
  });
});

describe('flight activation', () => {
  function stateWithStamina(units: number) {
    const state = createGameState();
    state.player.staminaUnits = units;
    return state;
  }

  it('is available with enough stamina and refused without', () => {
    expect(flightAvailability(stateWithStamina(100), stamina, flight).available).toBe(true);
    const low = flightAvailability(
      stateWithStamina(stamina.flightActivationCost - 0.1),
      stamina,
      flight,
    );
    expect(low.available).toBe(false);
    expect(low.refusal).toBe('insufficient-stamina');
  });

  it('is refused once the attempt has been finalised as a failure', () => {
    // Section 15: "Flight cannot reactivate or cancel an already finalized
    // failure." This is the rule, not a consequence of ordering.
    const state = stateWithStamina(100);
    state.player.attemptFailed = true;
    const result = flightAvailability(state, stamina, flight);
    expect(result.available).toBe(false);
    expect(result.refusal).toBe('attempt-failed');
  });

  it('is refused when flight is disabled entirely', () => {
    const disabled = { ...flight, enabled: false };
    const result = flightAvailability(stateWithStamina(100), stamina, disabled);
    expect(result.available).toBe(false);
    expect(result.refusal).toBe('disabled');
  });

  it('costs stamina to activate, and nothing to stop', () => {
    const state = stateWithStamina(100);
    const on = applyFlightToggles(
      state,
      intentFromInput({ ...EMPTY_INPUT, flightToggles: 1 }),
      stamina,
      flight,
    );
    expect(on.flying).toBe(true);
    expect(on.activated).toBe(true);
    expect(on.staminaUnits).toBe(100 - stamina.flightActivationCost);

    state.player.flying = true;
    state.player.staminaUnits = on.staminaUnits;
    const off = applyFlightToggles(
      state,
      intentFromInput({ ...EMPTY_INPUT, flightToggles: 1 }),
      stamina,
      flight,
    );
    expect(off.flying).toBe(false);
    expect(off.deactivated).toBe(true);
    expect(off.staminaUnits).toBe(on.staminaUnits);
  });

  it('treats several toggles in one step as flips, not as repeated activations', () => {
    // The defect this prevents is D-18's: an event treated as a held state
    // charges its cost on every step the key is down. Two toggles must be a
    // no-op, not two activations.
    const state = stateWithStamina(100);
    const result = applyFlightToggles(
      state,
      intentFromInput({ ...EMPTY_INPUT, flightToggles: 2 }),
      stamina,
      flight,
    );
    expect(result.flying).toBe(false);
    expect(result.staminaUnits).toBe(100 - stamina.flightActivationCost);
  });

  it('cannot be activated repeatedly to drain the bar past zero', () => {
    const state = stateWithStamina(stamina.flightActivationCost + 1);
    let units = state.player.staminaUnits;
    for (let i = 0; i < 10; i += 1) {
      state.player.staminaUnits = units;
      state.player.flying = false;
      units = applyFlightToggles(
        state,
        intentFromInput({ ...EMPTY_INPUT, flightToggles: 1 }),
        stamina,
        flight,
      ).staminaUnits;
    }
    expect(units).toBeGreaterThanOrEqual(0);
  });
});
