/**
 * Stamina, and powered flight (M1.2 sections 13 to 17).
 *
 * Kept out of `PlayerPhysics` because it is a resource system rather than an
 * integrator, and because the rules it enforces are mostly PROHIBITIONS the
 * brief states explicitly -- stamina cannot go negative, flight cannot start
 * without stamina, flight cannot hover forever, flight earns no running
 * experience, a finalised failure cannot be rescued. Rules like that are
 * clearer as a short list of guarded transitions than as branches inside a
 * 900-line integrator.
 *
 * ## What flight is, and is not
 *
 * Flight is MANUAL. There is no autonomous forward movement, no route
 * following, no targeting of landing surfaces, and no automatic altitude hold.
 * The player holds forward to move forward, steers with A and D, ascends with
 * Space and descends with Ctrl, and stops when the stamina runs out. The
 * architectural defaults in CLAUDE.md forbid automatic movement and automatic
 * steering, and flight does not get an exemption from them.
 *
 * ## Why flight does not replace running
 *
 * Section 16 asks for this to be investigated rather than asserted, and
 * `npm run report:flight` measures it. The short version, from that report:
 * flight costs 8 units per second against a 100-unit bar, so a full bar buys
 * 11.25 seconds of flight; recovering that bar takes 20 seconds of standing
 * still. A fly-rest cycle therefore spends 31.25 seconds to cover 1,350 m,
 * which is an effective 43 m/s -- slower than the 50 m/s a player has earned
 * by 100 km of running, and six times slower than the 300 m/s ceiling.
 *
 * Flight is therefore a tactical resource, exactly as section 16 asks: it
 * rescues a missed jump, crosses a gap no jump can reach, and lets a player
 * look at the world from above. It is never the fast way to travel.
 */

import type { FlightConfig, StaminaConfig } from '../config/GameConfig.js';
import type { GameState, MovementState } from '../core/GameState.js';
import type { MovementIntent } from './PlayerController.js';

/** Why a flight activation was refused. `null` means it was allowed. */
export type FlightRefusal = 'disabled' | 'insufficient-stamina' | 'attempt-failed';

export interface FlightAvailability {
  readonly available: boolean;
  readonly refusal: FlightRefusal | null;
}

/**
 * Whether powered flight could be activated right now.
 *
 * Section 15 requires a HUD indicator for this, so it is a pure query that
 * the HUD and the physics both call -- the indicator cannot disagree with the
 * rule, because it is the rule.
 */
export function flightAvailability(
  state: GameState,
  stamina: StaminaConfig,
  flight: FlightConfig,
): FlightAvailability {
  if (!flight.enabled) {
    return { available: false, refusal: 'disabled' };
  }
  if (state.player.attemptFailed) {
    // Section 15: "Flight cannot reactivate or cancel an already finalized
    // failure." Once the attempt is over it is over.
    return { available: false, refusal: 'attempt-failed' };
  }
  if (state.player.staminaUnits < stamina.flightActivationCost) {
    return { available: false, refusal: 'insufficient-stamina' };
  }
  return { available: true, refusal: null };
}

/** Stamina cost per second of the current state, before recovery. */
export function staminaCostPerSecond(
  movementState: MovementState,
  stamina: StaminaConfig,
  flying: boolean,
  acceleratedFlight: boolean,
): number {
  if (flying) {
    return acceleratedFlight ? stamina.acceleratedFlightCostPerSecond : stamina.flightCostPerSecond;
  }
  if (movementState === 'running') {
    return stamina.runningCostPerSecond;
  }
  return 0;
}

/** Stamina recovered per second in the current state. */
export function staminaRecoveryPerSecond(
  movementState: MovementState,
  stamina: StaminaConfig,
  flying: boolean,
): number {
  if (flying) {
    // Section 14: "No automatic stamina recovery while flying."
    return 0;
  }
  switch (movementState) {
    case 'idle':
      return stamina.restingRecoveryPerSecond;
    case 'walking':
    case 'braking':
      return stamina.walkingRecoveryPerSecond;
    // Running spends; reversing and airborne states neither spend nor recover.
    // Airborne in particular must not recover, or a player could rest in the
    // air after a jump, which is not resting by any reading.
    default:
      return 0;
  }
}

export interface StaminaStepResult {
  /** Stamina after the step. */
  readonly units: number;
  /** True when the step exhausted the bar and powered flight must end. */
  readonly exhausted: boolean;
}

/**
 * Advances stamina by one step.
 *
 * Clamped at both ends on every call rather than only where a cost is applied,
 * so a configuration whose maximum differs from the state's initial value
 * self-corrects on the first step instead of allowing a bar above its own
 * maximum.
 */
export function stepStamina(options: {
  readonly units: number;
  readonly movementState: MovementState;
  readonly flying: boolean;
  readonly acceleratedFlight: boolean;
  readonly stamina: StaminaConfig;
  readonly deltaSeconds: number;
}): StaminaStepResult {
  const { units, movementState, flying, acceleratedFlight, stamina, deltaSeconds } = options;
  if (stamina.infiniteStamina) {
    // Pinned at maximum rather than merely un-drained, so the speed taper in
    // `staminaSpeedCeiling` cannot engage and a session that enabled this
    // mid-run does not have to recover from wherever the bar happened to be.
    // Never exhausted, so powered flight cannot be cut off.
    return { units: stamina.maximum, exhausted: false };
  }
  const cost = staminaCostPerSecond(movementState, stamina, flying, acceleratedFlight);
  const recovery = staminaRecoveryPerSecond(movementState, stamina, flying);
  const next = units + (recovery - cost) * deltaSeconds;
  const clamped = Math.min(stamina.maximum, Math.max(0, next));
  return { units: clamped, exhausted: flying && clamped <= 0 };
}

/**
 * The speed a runner can actually hold given their stamina.
 *
 * Section 13: "Running at zero stamina produces an appropriate reduction
 * toward walking speed", and "walking remains possible at zero stamina".
 *
 * The taper is over the last 10 units rather than a cliff at zero, so a player
 * feels the bar running out before it does. At zero the ceiling is the walk
 * speed exactly -- not below it, because walking is always possible.
 */
export function staminaSpeedCeiling(
  units: number,
  requestedSpeed: number,
  walkSpeed: number,
  stamina: StaminaConfig,
): number {
  const taperUnits = Math.min(10, stamina.maximum);
  if (units >= taperUnits) {
    return requestedSpeed;
  }
  // A request at or below walking pace is always honoured and is never RAISED.
  // The first version of this returned `max(min(walk, requested), ceiling)`,
  // which turned a 4 m/s request into 8 m/s at zero stamina -- a ceiling that
  // makes the character faster is not a ceiling. A test caught it.
  if (requestedSpeed <= walkSpeed) {
    return requestedSpeed;
  }
  const t = Math.max(0, units) / Math.max(1e-6, taperUnits);
  return walkSpeed + (requestedSpeed - walkSpeed) * t;
}

export interface FlightToggleResult {
  readonly flying: boolean;
  readonly staminaUnits: number;
  /** True when this call started powered flight. */
  readonly activated: boolean;
  /** True when this call ended powered flight. */
  readonly deactivated: boolean;
  readonly refusal: FlightRefusal | null;
}

/**
 * Applies the flight toggles requested this step.
 *
 * An ODD number of toggles flips the state and an even number leaves it, which
 * is what makes this robust to several presses landing in one step. Each
 * ACTIVATION costs stamina; deactivating is free.
 */
export function applyFlightToggles(
  state: GameState,
  intent: MovementIntent,
  stamina: StaminaConfig,
  flight: FlightConfig,
): FlightToggleResult {
  const player = state.player;
  let flying = player.flying;
  let units = player.staminaUnits;
  let activated = false;
  let deactivated = false;
  let refusal: FlightRefusal | null = null;

  for (let i = 0; i < intent.flightToggles; i += 1) {
    if (flying) {
      flying = false;
      deactivated = true;
      continue;
    }
    const availability = flightAvailability(
      { ...state, player: { ...player, staminaUnits: units, flying } },
      stamina,
      flight,
    );
    if (!availability.available) {
      refusal = availability.refusal;
      continue;
    }
    flying = true;
    activated = true;
    // The activation cost is skipped rather than refunded a frame later. Two
    // toggles in one step would otherwise each deduct, and the pinning in
    // `stepStamina` does not run until afterwards.
    if (!stamina.infiniteStamina) {
      units = Math.max(0, units - stamina.flightActivationCost);
    }
  }

  return { flying, staminaUnits: units, activated, deactivated, refusal };
}
