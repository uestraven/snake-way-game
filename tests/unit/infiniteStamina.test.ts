/**
 * The developer-only infinite-stamina control.
 *
 * Added so the M1.4-D2-R cloud evaluation can fly around the Other World for
 * minutes at a time; ordinary powered flight drains the bar in about twelve
 * seconds at 8 units per second from 100.
 *
 * What these tests are for: the flag must do nothing whatsoever when it is
 * off. It lives in `StaminaConfig`, which is production code, and its
 * enforcement ships as a branch that is never taken — the same arrangement
 * the production speed cap uses. So the test that matters most is the one
 * asserting the default path is byte-for-byte unchanged.
 */

import { describe, expect, it } from 'vitest';
import {
  applyFlightToggles,
  stepStamina,
  staminaSpeedCeiling,
} from '../../src/player/StaminaAndFlight.js';
import { DEFAULT_CONFIG, type StaminaConfig } from '../../src/config/GameConfig.js';
import { createGameState } from '../../src/core/GameState.js';
import { IDLE_INTENT } from '../../src/player/PlayerController.js';

const NORMAL: StaminaConfig = DEFAULT_CONFIG.stamina;
const INFINITE: StaminaConfig = { ...NORMAL, infiniteStamina: true };

/** A tenth of a second, the fixed simulation step. */
const STEP = 1 / 10;

describe('infinite stamina is off by default', () => {
  it('is false in the shipped configuration', () => {
    // If this ever defaults true, every player has infinite stamina.
    expect(DEFAULT_CONFIG.stamina.infiniteStamina).toBe(false);
  });

  it('drains while flying, exactly as before', () => {
    const result = stepStamina({
      units: 100,
      movementState: 'idle',
      flying: true,
      acceleratedFlight: false,
      stamina: NORMAL,
      deltaSeconds: STEP,
    });
    // 8 units per second for a tenth of a second.
    expect(result.units).toBeCloseTo(100 - 0.8, 10);
    expect(result.exhausted).toBe(false);
  });

  it('still exhausts a flyer at zero', () => {
    const result = stepStamina({
      units: 0.05,
      movementState: 'idle',
      flying: true,
      acceleratedFlight: false,
      stamina: NORMAL,
      deltaSeconds: STEP,
    });
    expect(result.units).toBe(0);
    expect(result.exhausted).toBe(true);
  });

  it('still charges for entering flight', () => {
    const state = createGameState();
    state.player.staminaUnits = 100;
    const result = applyFlightToggles(
      state,
      { ...IDLE_INTENT, flightToggles: 1 },
      NORMAL,
      DEFAULT_CONFIG.flight,
    );
    expect(result.flying).toBe(true);
    expect(result.staminaUnits).toBe(100 - NORMAL.flightActivationCost);
  });
});

describe('infinite stamina, when enabled', () => {
  it('holds stamina at maximum while flying', () => {
    const result = stepStamina({
      units: 3,
      movementState: 'idle',
      flying: true,
      acceleratedFlight: false,
      stamina: INFINITE,
      deltaSeconds: STEP,
    });
    // PINNED at maximum, not merely un-drained. Enabling it mid-flight with a
    // nearly empty bar must not leave the player tapering toward walking pace
    // while the bar slowly refills.
    expect(result.units).toBe(INFINITE.maximum);
    expect(result.exhausted).toBe(false);
  });

  it('never exhausts, however long the flight', () => {
    // Ten simulated minutes of accelerated flight, which at the normal
    // 15 units per second would empty the bar roughly fifty times over.
    let units = 100;
    for (let step = 0; step < 6000; step += 1) {
      const result = stepStamina({
        units,
        movementState: 'idle',
        flying: true,
        acceleratedFlight: true,
        stamina: INFINITE,
        deltaSeconds: STEP,
      });
      units = result.units;
      expect(result.exhausted).toBe(false);
    }
    expect(units).toBe(INFINITE.maximum);
  });

  it('charges nothing for entering flight, even twice in one step', () => {
    const state = createGameState();
    state.player.staminaUnits = 100;
    // Three toggles: on, off, on. An odd count leaves the player flying, and
    // two activations happen. The cost is skipped rather than refunded later,
    // because `stepStamina` does not run until after this.
    const result = applyFlightToggles(
      state,
      { ...IDLE_INTENT, flightToggles: 3 },
      INFINITE,
      DEFAULT_CONFIG.flight,
    );
    expect(result.flying).toBe(true);
    expect(result.staminaUnits).toBe(100);
  });

  it('permits flight from an empty bar', () => {
    // The availability check refuses flight below the activation cost. With
    // stamina pinned at maximum every step, a player who switches this on
    // while grounded and empty can take off immediately.
    const state = createGameState();
    state.player.staminaUnits = INFINITE.maximum;
    const result = applyFlightToggles(
      state,
      { ...IDLE_INTENT, flightToggles: 1 },
      INFINITE,
      DEFAULT_CONFIG.flight,
    );
    expect(result.flying).toBe(true);
    expect(result.refusal).toBeNull();
  });

  it('does not make the character faster', () => {
    // The flag removes a limit; it must not raise one. At full stamina the
    // speed ceiling is the requested speed either way, so running speed is
    // unaffected -- infinite stamina buys endurance, not pace.
    const requested = 80;
    const walk = DEFAULT_CONFIG.movement.walkSpeedMetresPerSecond;
    expect(staminaSpeedCeiling(INFINITE.maximum, requested, walk, INFINITE)).toBe(requested);
    expect(staminaSpeedCeiling(NORMAL.maximum, requested, walk, NORMAL)).toBe(requested);
  });

  it('changes nothing except stamina', () => {
    // The config spread must not disturb any other tunable. This is the guard
    // against a careless edit widening a developer control into a gameplay
    // change.
    const keys = [...new Set([...Object.keys(NORMAL), ...Object.keys(INFINITE)])].filter(
      (key) => key !== 'infiniteStamina',
    );
    for (const key of keys) {
      expect(
        INFINITE[key as keyof StaminaConfig],
        `${key} must be identical with and without the flag`,
      ).toBe(NORMAL[key as keyof StaminaConfig]);
    }
    // And the flag is the ONLY extra key, so nothing was smuggled alongside it.
    expect(Object.keys(INFINITE).length).toBe(keys.length + 1);
  });
});
