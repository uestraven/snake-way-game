/**
 * Player movement.
 *
 * HYBRID REPRESENTATION (M0.2). Grounded motion is integrated in the road's
 * curvilinear chart; airborne motion is integrated in local Cartesian
 * coordinates.
 *
 *   grounded   (station, lateral, height) on one section  — exact arc length,
 *              exact edge test, no tunnelling (M0.1 §3)
 *   airborne   (position, velocity) in anchor-frame metres — spatially
 *              coherent, so the character can leave one section and land on
 *              another
 *
 * Why the change. M0 and M0.1 integrated airborne motion in the ORIGINATING
 * section's chart, which meant a jump could only ever land on the section it
 * started from: the chart has no way to express "somewhere else". That was a
 * design limitation rather than a defect, and it is what made cross-section
 * jumping impossible. See docs/architecture/JUMPING_AND_AIRBORNE_PHYSICS.md
 * for the audit and the alternatives considered.
 *
 * What is preserved exactly from M0/M0.1:
 *  - route progress is arc length, never displacement or elapsed time;
 *  - walking backward reduces route position; strafing earns none;
 *  - the road never steers the character (heading is tracked relative to the
 *    tangent and corrected by the tangent's own rotation);
 *  - the surface test is an exact inequality on lateral offset, substepped so
 *    it cannot be skipped;
 *  - station is accumulated with compensated summation.
 */

import type { GameConfig, MovementConfig } from '../config/GameConfig.js';
import type { GameState, PlayerState } from '../core/GameState.js';
import { forwardHorizontal, lateralDirection, type Vector3Like } from '../world/Frames.js';
import type { FindSurfaceOptions, SurfaceHit } from '../world/World.js';
import type { MovementIntent } from './PlayerController.js';
import { evaluateEdgeDeflection, type DeflectionOutcome } from './EdgeDeflection.js';
import { applyFlightToggles, staminaSpeedCeiling, stepStamina } from './StaminaAndFlight.js';

/**
 * Everything the physics needs from the world.
 *
 * Narrow on purpose: the movement rules can then be tested against synthetic
 * geometry (a perfectly straight road, a constant-radius curve, two parallel
 * slabs) with no procedural generation involved. `World` satisfies it.
 */
export interface PhysicsWorld {
  /** Number of sections. 1 for Snake Way itself. */
  readonly sectionCount: number;
  clampStationMetres(sectionIndex: number, stationMetres: number): number;
  halfWidthAtStation(sectionIndex: number, stationMetres: number): number;
  curvatureAtStation(sectionIndex: number, stationMetres: number): number;
  /**
   * Station on the conceptual whole route corresponding to a section's
   * station zero. Zero for a single-section world.
   */
  routeStationOffsetMetres(sectionIndex: number): number;
  /** Centreline point and tangent yaw at a station, in ANCHOR-FRAME metres. */
  surfacePointAt(
    sectionIndex: number,
    stationMetres: number,
  ): { readonly position: Vector3Like; readonly yawRadians: number };
  /** Nearest landable road surface to an anchor-frame point, or null. */
  findSurface(point: Vector3Like, options: FindSurfaceOptions): SurfaceHit | null;
}

/** Below this speed the character is reported as idle. */
const IDLE_SPEED_THRESHOLD = 0.05;

/** Smallest speed used as a divisor in the lateral-acceleration steering model. */
const MIN_STEERING_SPEED = 0.5;

export interface PhysicsStepResult {
  /** True when the character dropped below the reset threshold this step. */
  readonly fellBelowThreshold: boolean;
  /** Path length travelled during this step, metres. */
  readonly displacementMetres: number;
  /** Signed change in route position during this step, metres. */
  readonly stationDeltaMetres: number;
  /** Number of integration substeps used. Surfaced in the developer HUD. */
  readonly substeps: number;
  /** Eligible running metres earned this step (see Progression). */
  readonly eligibleRunningMetres: number;
  /** True when a landing resolved this step. */
  readonly landed: boolean;
  /** True when the character left the surface this step. */
  readonly tookOff: boolean;
  /**
   * The surface nearest the character at the end of the step, while airborne.
   *
   * Returned so the caller can keep the floating origin anchored near the
   * character during a long flight without paying for a second spatial query.
   */
  readonly nearestSurface: SurfaceHit | null;
  /**
   * The last edge-lip evaluation that found a crossing this step (M1.5 §13).
   *
   * A diagnostic, not a gameplay signal: the physics has already applied
   * whatever it decided. It is surfaced so the developer panel can show WHY a
   * contact held or fell -- the impact angle and the reason -- which is the
   * part a tuning session needs and the part a screenshot cannot show.
   *
   * `undefined` when no substep this step crossed a boundary. A step with
   * several crossings reports the last, because that is the one whose outcome
   * the player is now living with.
   */
  readonly edgeDeflection?: DeflectionOutcome;
}

function approach(current: number, target: number, maxDelta: number): number {
  if (current < target) {
    return Math.min(target, current + maxDelta);
  }
  if (current > target) {
    return Math.max(target, current - maxDelta);
  }
  return current;
}

function wrapAngle(radians: number): number {
  const twoPi = Math.PI * 2;
  let wrapped = radians % twoPi;
  if (wrapped > Math.PI) {
    wrapped -= twoPi;
  } else if (wrapped < -Math.PI) {
    wrapped += twoPi;
  }
  return wrapped;
}

/**
 * Maximum running speed currently available.
 *
 * Progression raises this over the journey; with progression disabled it is
 * the configured constant.
 */
export function effectiveRunSpeed(state: GameState, movement: MovementConfig): number {
  const progressed = state.progression.maxRunSpeedMetresPerSecond;
  return progressed > 0 ? progressed : movement.runSpeedMetresPerSecond;
}

/**
 * Highest speed the player has EARNED. The ceiling on their selection.
 */
export function earnedRunSpeed(state: GameState, movement: MovementConfig): number {
  return effectiveRunSpeed(state, movement);
}

/**
 * The running speed the player has selected, bounded by what they have earned.
 *
 * M1.1 section 9. The target is a request; progression is the limit. Nothing
 * here chooses a speed for the player -- in particular there is no selection
 * of a "safe" speed from the road's curvature, which the brief forbids and
 * which would be automatic driving by another name.
 */
export function selectedRunSpeed(state: GameState, movement: MovementConfig): number {
  const earned = earnedRunSpeed(state, movement);
  const selected = state.player.runTargetMetresPerSecond;
  if (selected <= 0) {
    return earned;
  }
  return Math.min(earned, Math.max(movement.walkSpeedMetresPerSecond, selected));
}

/**
 * The running speed stamina currently permits (M1.2 section 13).
 *
 * Three limits compose, and the order is the design: progression sets what has
 * been EARNED, the speed target sets what has been CHOSEN, and stamina sets
 * what the body can currently DELIVER. Stamina is last because it is the only
 * one that changes second by second.
 */
export function runSpeedAfterStamina(state: GameState, config: GameConfig): number {
  const movement = config.movement;
  return staminaSpeedCeiling(
    state.player.staminaUnits,
    selectedRunSpeed(state, movement),
    movement.walkSpeedMetresPerSecond,
    config.stamina,
  );
}

/**
 * Applies a target adjustment, clamped to what the player has earned.
 *
 * Edge-triggered: `runTargetDelta` counts control events, so holding the key
 * does not ramp the target.
 */
export function applyRunTargetDelta(
  state: GameState,
  movement: MovementConfig,
  delta: number,
): void {
  if (delta === 0) {
    return;
  }
  const earned = earnedRunSpeed(state, movement);
  const step = Math.max(1, movement.runTargetStepMetresPerSecond);
  // An unset target starts from what the player has EARNED, so the first
  // press of "slower" steps down from their maximum rather than up from the
  // base speed.
  const current =
    state.player.runTargetMetresPerSecond > 0 ? state.player.runTargetMetresPerSecond : earned;
  // Snap to the step grid so repeated notches land on round numbers.
  const raw = Math.round((current + delta * step) / step) * step;
  state.player.runTargetMetresPerSecond = Math.min(
    earned,
    Math.max(movement.walkSpeedMetresPerSecond, raw),
  );
}

/** Target speed implied by the intent, signed. */
export function targetSpeedFor(
  intent: MovementIntent,
  movement: MovementConfig,
  runSpeedMetresPerSecond: number,
): number {
  if (intent.throttle > 0) {
    return intent.wantsRun ? runSpeedMetresPerSecond : movement.walkSpeedMetresPerSecond;
  }
  if (intent.throttle < 0) {
    return -movement.backwardSpeedMetresPerSecond;
  }
  return 0;
}

/** Acceleration magnitude used when closing on a higher-magnitude target. */
export function accelerationRate(movement: MovementConfig, runSpeed: number): number {
  return movement.speedTransitionModel === 'constantTime'
    ? runSpeed / Math.max(1e-3, movement.accelerationTimeSeconds)
    : movement.accelerationMetresPerSecondSquared;
}

/** Deceleration magnitude used when closing on a lower-magnitude target. */
export function decelerationRate(movement: MovementConfig, runSpeed: number): number {
  return movement.speedTransitionModel === 'constantTime'
    ? runSpeed / Math.max(1e-3, movement.brakingTimeSeconds)
    : movement.decelerationMetresPerSecondSquared;
}

/** Distance required to come to a stop from `speed`, metres. */
export function stoppingDistanceMetres(
  speed: number,
  movement: MovementConfig,
  runSpeed: number,
): number {
  const rate = decelerationRate(movement, runSpeed);
  if (rate <= 0) {
    return Number.POSITIVE_INFINITY;
  }
  return (speed * speed) / (2 * rate);
}

/**
 * Horizontal speed one flight's worth of airborne thrust can add, m/s (D-20).
 *
 * The thrust is 6 m/s^2 and a jump's flight is about 2.2 s, so a full flight
 * of holding forward adds about 13 m/s. Derived rather than written down so it
 * tracks the configuration: a change to the thrust or to the jump's duration
 * moves the bound with it.
 */
export function airborneThrustAllowanceMetresPerSecond(movement: MovementConfig): number {
  // Flight time of a jump from the impulse alone, plus the hold window:
  // `2 * v0 / g` and then the hold extends the rise.
  const ballisticSeconds =
    (2 * movement.jumpImpulseMetresPerSecond) /
    Math.max(1e-6, movement.gravityMetresPerSecondSquared);
  const flightSeconds = ballisticSeconds + movement.jumpHoldSeconds;
  return movement.airborneAccelerationMetresPerSecondSquared * flightSeconds;
}

/** Maximum yaw rate available at a given speed, radians per second. */
/**
 * Steering sensitivity at a speed, as a fraction of full authority.
 *
 * Derived, not tabulated. M1.1 section 8 offers an illustrative curve and says
 * not to adopt it blindly; working out what that curve means gives the model:
 *
 *  - **Above 100 m/s** the brief's own numbers have a constant product of
 *    sensitivity and speed (0.6 x 100 = 0.3 x 200 = 0.12 x 500 = 60), which is
 *    constant maximum LATERAL ACCELERATION. That is the right invariant: a
 *    given stick deflection swerves the character equally hard at any speed,
 *    which is what makes high speed predictable instead of twitchy. At the
 *    configured 144 m/s^2 the derived curve reproduces the brief's table
 *    exactly from 100 m/s to 500 m/s.
 *  - **Below 30 m/s** authority is full: at walking and early running speeds
 *    there is nothing to protect the player from.
 *  - **Between them** a linear taper from 100% to 60%, which is what the
 *    brief's 80% at 60 m/s describes (the linear value is 82.9%).
 *
 * The two meet continuously at 100 m/s, where both give 60%.
 *
 * It is also a fix for a latent defect. The old `fixedAuthority` model scaled
 * authority by `speed / runSpeed`, so raising the speed cap changed the feel
 * at every speed below it: with a 500 m/s cap, running at 100 m/s would have
 * had 89% authority instead of 60%, and the same road would steer differently
 * purely because the player had earned a higher maximum. Sensitivity now
 * depends on the ACTUAL speed and nothing else.
 */
export function steeringSensitivityAt(speed: number, movement: MovementConfig): number {
  const v = Math.abs(speed);
  const full = movement.steeringFullAuthoritySpeedMetresPerSecond;
  const taperEnd = movement.steeringTaperEndSpeedMetresPerSecond;
  const endFraction = movement.steeringTaperEndFraction;

  if (v <= full) {
    return 1;
  }
  if (v < taperEnd) {
    const t = (v - full) / Math.max(1e-6, taperEnd - full);
    return 1 + (endFraction - 1) * t;
  }
  // Constant lateral acceleration: omega = a / v, expressed as a fraction of
  // full authority.
  const omega =
    movement.lateralAccelerationBudgetMetresPerSecondSquared / Math.max(MIN_STEERING_SPEED, v);
  return Math.min(endFraction, omega / Math.max(1e-6, movement.steeringRadiansPerSecond));
}

export function maxYawRateRadiansPerSecond(
  speed: number,
  movement: MovementConfig,
  runSpeed: number,
): number {
  if (movement.steeringModel === 'adaptive') {
    return (
      movement.steeringRadiansPerSecond *
      steeringSensitivityAt(speed, movement) *
      Math.max(0.05, movement.playerSteeringSensitivity)
    );
  }
  if (movement.steeringModel === 'lateralAcceleration') {
    const fromLateral =
      movement.lateralAccelerationLimitMetresPerSecondSquared /
      Math.max(MIN_STEERING_SPEED, Math.abs(speed));
    return Math.min(movement.steeringRadiansPerSecond, fromLateral);
  }
  const speedFraction = Math.min(1, Math.abs(speed) / Math.max(1e-6, runSpeed));
  const authority = 1 + (movement.steeringAuthorityAtRunSpeed - 1) * speedFraction;
  return movement.steeringRadiansPerSecond * authority;
}

/**
 * Number of integration substeps for one fixed step.
 *
 * Bounds the displacement within a substep to a fraction of the road
 * half-width, which is the premise the collision guarantee rests on (M0.1 §3).
 */
export function substepCount(
  peakSpeedMetresPerSecond: number,
  halfWidthMetres: number,
  deltaSeconds: number,
  movement: MovementConfig,
): number {
  const displacement = Math.abs(peakSpeedMetresPerSecond) * deltaSeconds;
  const budget = Math.max(
    1e-3,
    Math.min(movement.maxSubstepDisplacementMetres, halfWidthMetres * 0.5),
  );
  if (displacement <= budget) {
    return 1;
  }
  return Math.min(movement.maxSubstepsPerStep, Math.ceil(displacement / budget));
}

/**
 * Advances station using compensated (Kahan) summation.
 *
 * Naive repeated addition drifts ~0.3 ppm of distance travelled, which is
 * 131 m over the full route (M0.1 REV-04).
 */
function advanceStation(player: PlayerState, world: PhysicsWorld, delta: number): void {
  const y = delta - player.stationCompensationMetres;
  const t = player.stationMetres + y;
  const clamped = world.clampStationMetres(player.sectionIndex, t);
  if (clamped !== t) {
    player.stationCompensationMetres = 0;
  } else {
    player.stationCompensationMetres = t - player.stationMetres - y;
  }
  player.stationMetres = clamped;
}

/**
 * Converts the grounded curvilinear state into Cartesian flight state.
 *
 * Forward momentum is preserved exactly: the horizontal velocity is the
 * character's current speed along its current world heading. That is what
 * makes a running jump travel further than a walking one — nothing special is
 * added for running.
 */
function beginFlight(
  player: PlayerState,
  world: PhysicsWorld,
  verticalSpeed: number,
  movement: MovementConfig,
): void {
  const surface = world.surfacePointAt(player.sectionIndex, player.stationMetres);
  const lateral = lateralDirection(surface.yawRadians);
  const worldYaw = surface.yawRadians + player.headingOffsetRadians;
  const forward = forwardHorizontal(worldYaw);

  player.airPositionX = surface.position.x + lateral.x * player.lateralMetres;
  player.airPositionY = surface.position.y + player.heightMetres;
  player.airPositionZ = surface.position.z + lateral.z * player.lateralMetres;
  player.airVelocityX = forward.x * player.speedMetresPerSecond;
  player.airVelocityY = verticalSpeed;
  player.airVelocityZ = forward.z * player.speedMetresPerSecond;
  player.airReferenceSurfaceY = surface.position.y;

  player.grounded = false;
  player.airborneCartesian = true;
  player.stationFrozen = true;
  player.verticalSpeedMetresPerSecond = verticalSpeed;
  player.flightHorizontalMetres = 0;
  player.takeoffStationMetres = player.stationMetres;
  player.takeoffSectionIndex = player.sectionIndex;
  player.takeoffSpeedMetresPerSecond = Math.abs(player.speedMetresPerSecond);
  player.jumpHoldRemainingSeconds = verticalSpeed > 0 ? movement.jumpHoldSeconds : 0;
}

/** Resolves a landing onto a surface, recovering curvilinear state from velocity. */
function land(state: GameState, world: PhysicsWorld, hit: SurfaceHit): void {
  const player = state.player;
  const tangent = forwardHorizontal(hit.yawRadians);
  const normal = lateralDirection(hit.yawRadians);
  const along = player.airVelocityX * tangent.x + player.airVelocityZ * tangent.z;
  const across = player.airVelocityX * normal.x + player.airVelocityZ * normal.z;

  const globalBefore =
    world.routeStationOffsetMetres(player.takeoffSectionIndex) + player.takeoffStationMetres;
  const globalAfter = world.routeStationOffsetMetres(hit.sectionIndex) + hit.stationMetres;
  const routeDelta = globalAfter - globalBefore;

  player.sectionIndex = hit.sectionIndex;
  player.stationMetres = hit.stationMetres;
  player.stationCompensationMetres = 0;
  player.lateralMetres = hit.lateralMetres;
  player.heightMetres = 0;
  player.speedMetresPerSecond = Math.hypot(along, across);
  player.headingOffsetRadians = wrapAngle(Math.atan2(-across, along));
  player.verticalSpeedMetresPerSecond = 0;
  player.grounded = true;
  player.airborneCartesian = false;
  player.stationFrozen = false;
  player.jumpHoldRemainingSeconds = 0;

  const distances = state.distances;
  distances.successfulLandings += 1;
  if (hit.sectionIndex !== player.takeoffSectionIndex) {
    distances.crossSectionJumps += 1;
  }
  // Route distance that was skipped rather than travelled. A jump straight
  // along the road flies about as far as it advances, so this is ~0; cutting
  // a hairpin advances far more than it flies, and that difference is the
  // bypass. It is recorded separately and never counted as travelled distance
  // nor rewarded with experience (M0.2 §8).
  if (routeDelta > 0) {
    const bypassed = routeDelta - player.flightHorizontalMetres;
    if (bypassed > 0) {
      distances.bypassedForwardMetres += bypassed;
    }
  } else if (routeDelta < 0) {
    distances.bypassedBackwardMetres += -routeDelta;
  }
}

interface SubstepOutcome {
  readonly pathMetres: number;
  readonly eligibleRunningMetres: number;
  readonly landed: boolean;
  readonly tookOff: boolean;
  readonly nearestSurface: SurfaceHit | null;
  /** M1.5: the edge-lip outcome, when this substep contacted an edge. */
  readonly edgeDeflection?: DeflectionOutcome;
}

function integrateGroundedSubstep(
  state: GameState,
  world: PhysicsWorld,
  intent: MovementIntent,
  config: GameConfig,
  deltaSeconds: number,
  allowJump: boolean,
): SubstepOutcome {
  const player = state.player;
  const movement = config.movement;
  // Stamina bounds the run speed, so a tiring runner slows toward a walk
  // rather than stopping dead (section 13).
  const runSpeed = runSpeedAfterStamina(state, config);
  const section = player.sectionIndex;
  const halfWidth = world.halfWidthAtStation(section, player.stationMetres);
  const curvature = world.curvatureAtStation(section, player.stationMetres);

  // ---- longitudinal speed -------------------------------------------------
  //
  // Four cases, in priority order (M1.2 section 11):
  //
  //   1. the active brake is held      -> decelerate hard toward a standstill
  //   2. backward input while moving forward -> brake before reversing
  //   3. no throttle                   -> coast down
  //   4. throttle                      -> approach the target speed
  //
  // Case 2 is explicit in the brief and is not what case 4 would do on its
  // own: `targetSpeedFor` returns the backward speed, and approaching it from
  // +300 m/s would pass through zero and reverse in one continuous sweep at
  // the coasting rate. Braking first makes "S" mean "stop, then back up",
  // which is what a player pressing it at speed intends.
  const targetSpeed = targetSpeedFor(intent, movement, runSpeed);
  const movingForward = player.speedMetresPerSecond > 0;
  const brakingToReverse = intent.throttle < 0 && movingForward;
  if (intent.wantsBrake || brakingToReverse) {
    player.speedMetresPerSecond = approach(
      player.speedMetresPerSecond,
      0,
      movement.activeBrakeMetresPerSecondSquared * deltaSeconds,
    );
  } else if (intent.throttle === 0) {
    player.speedMetresPerSecond = approach(
      player.speedMetresPerSecond,
      0,
      decelerationRate(movement, runSpeed) * deltaSeconds,
    );
  } else {
    const overshooting =
      (targetSpeed >= 0 && player.speedMetresPerSecond > targetSpeed) ||
      (targetSpeed <= 0 && player.speedMetresPerSecond < targetSpeed);
    const rate = overshooting
      ? decelerationRate(movement, runSpeed)
      : accelerationRate(movement, runSpeed);
    player.speedMetresPerSecond = approach(
      player.speedMetresPerSecond,
      targetSpeed,
      rate * deltaSeconds,
    );
  }

  // ---- steering -----------------------------------------------------------
  // Steering RIGHT lowers the heading offset: increasing yaw rotates the
  // forward vector away from the road's right normal in this frame
  // convention, so an increasing yaw is a LEFT turn (M0.1 defect D-08).
  const yawRate = maxYawRateRadiansPerSecond(player.speedMetresPerSecond, movement, runSpeed);
  player.headingOffsetRadians -= intent.steer * yawRate * deltaSeconds;

  // ---- jump ---------------------------------------------------------------
  // Requires a fresh press: a held Space must not relaunch the instant the
  // character lands. `jumpArmed` is cleared on takeoff and restored only when
  // the input is released.
  if (allowJump && intent.wantsJump && player.jumpArmed) {
    player.jumpArmed = false;
    beginFlight(player, world, movement.jumpImpulseMetresPerSecond, movement);
    return {
      pathMetres: 0,
      eligibleRunningMetres: 0,
      landed: false,
      tookOff: true,
      nearestSurface: null,
    };
  }

  // ---- horizontal motion in road coordinates ------------------------------
  const horizontalSpeed = player.speedMetresPerSecond;
  const alongMetres = horizontalSpeed * Math.cos(player.headingOffsetRadians) * deltaSeconds;
  const lateralMetres = -horizontalSpeed * Math.sin(player.headingOffsetRadians) * deltaSeconds;

  // Frenet correction. dN/ds = +k*T under this convention, so a path offset
  // laterally by t is (1 + t*k) times the centreline length (M0.1 defect D-09).
  const frenetScale = 1 + player.lateralMetres * curvature;
  const safeFrenetScale = Math.min(2, Math.max(0.25, frenetScale));
  const stationDelta = alongMetres / safeFrenetScale;

  const previousStation = player.stationMetres;
  advanceStation(player, world, stationDelta);
  player.lateralMetres += lateralMetres;

  const appliedStationDelta = player.stationMetres - previousStation;
  player.headingOffsetRadians = wrapAngle(
    player.headingOffsetRadians - curvature * appliedStationDelta,
  );

  // ---- the serpent edge lip (M1.5) ----------------------------------------
  //
  // Evaluated BEFORE the fall, because a shallow glance off the lip is not a
  // departure. The angle is measured against the edge tangent and the test is
  // against the authoritative boundary, never against the visible spikes (§9).
  //
  // This runs per SUBSTEP, which is what makes it reliable at 300 m/s: the
  // substep count already bounds displacement to half the road half-width, so
  // a crossing cannot be stepped over, and the crossing fraction is solved
  // inside the substep where it happened.
  player.edgeDeflectionSuppressionSeconds = Math.max(
    0,
    player.edgeDeflectionSuppressionSeconds - deltaSeconds,
  );
  const deflection = evaluateEdgeDeflection({
    previousLateralMetres: player.lateralMetres - lateralMetres,
    lateralMetres: player.lateralMetres,
    halfWidthMetres: halfWidth,
    speedMetresPerSecond: player.speedMetresPerSecond,
    headingOffsetRadians: player.headingOffsetRadians,
    collisionRadiusMetres: config.character.radiusMetres,
    suppressionRemainingSeconds: player.edgeDeflectionSuppressionSeconds,
    deflectionCount: player.edgeDeflectionCount,
    config: config.edgeDeflection,
  });
  if (deflection.held) {
    // Each granted deflection spends one of the budget (§12), and contact
    // resets the clear timer so an intermittent scraper cannot bank recovery
    // between bounces.
    if (deflection.impulseApplied) {
      player.edgeDeflectionCount += 1;
    }
    player.lateralMetres = deflection.lateralMetres;
    player.speedMetresPerSecond = deflection.speedMetresPerSecond;
    player.headingOffsetRadians = deflection.headingOffsetRadians;
    player.edgeDeflectionSuppressionSeconds = deflection.suppressionSeconds;
    return {
      pathMetres: Math.abs(horizontalSpeed) * deltaSeconds,
      eligibleRunningMetres: 0,
      landed: false,
      tookOff: false,
      nearestSurface: null,
      edgeDeflection: deflection,
    };
  }

  // The budget resets on POSITION, not on time: the player has to come back
  // onto the road. See `contactResetLateralFraction` for why both time-based
  // forms failed.
  if (
    Math.abs(player.lateralMetres) <=
    halfWidth * config.edgeDeflection.contactResetLateralFraction
  ) {
    player.edgeDeflectionCount = 0;
  }

  // ---- leaving the surface ------------------------------------------------
  if (Math.abs(player.lateralMetres) > halfWidth) {
    // Walking off an edge enters the SAME Cartesian flight model as a jump, so
    // a character that steps off a high section can land on a lower one.
    beginFlight(player, world, 0, movement);
    return {
      pathMetres: Math.abs(horizontalSpeed) * deltaSeconds,
      eligibleRunningMetres: 0,
      landed: false,
      tookOff: true,
      nearestSurface: null,
      // Reported for the DEPARTURE too, not just the save. "Why did I fall off
      // there?" is answered by `angle-too-steep` plus the measured angle, and
      // that is exactly the question a tuning session asks. The outcome is not
      // applied -- the character is already airborne.
      edgeDeflection: deflection,
    };
  }

  // ---- running experience eligibility -------------------------------------
  //
  // Experience is earned per metre of ROUTE PROGRESS made while running, not
  // per metre of path travelled. That distinction matters:
  //
  //  - strafing produces a path but no route progress, so it earns nothing.
  //    (Path length would have earned it: cos(-pi/2) is 6.1e-17, not 0, so a
  //    "did the station advance" test alone is not enough.)
  //  - running the outside of a curve covers more path for less route, and is
  //    rewarded for the route it actually earns;
  //  - bypassed distance is added on LANDING, never here, so a shortcut can
  //    never be converted into experience.
  //
  // `lifetimeRunningMetres` separately tracks path length while running, so
  // both figures are available.
  const eligible =
    intent.throttle > 0 && intent.wantsRun && appliedStationDelta > 0 ? appliedStationDelta : 0;

  return {
    pathMetres: Math.abs(horizontalSpeed) * deltaSeconds,
    eligibleRunningMetres: eligible,
    landed: false,
    tookOff: false,
    nearestSurface: null,
  };
}

function integrateAirborneSubstep(
  state: GameState,
  world: PhysicsWorld,
  intent: MovementIntent,
  config: GameConfig,
  deltaSeconds: number,
): SubstepOutcome {
  const player = state.player;
  const movement = config.movement;
  const flight = config.flight;
  const flyingUnderPower = player.flying;
  const runSpeedCeiling = runSpeedAfterStamina(state, config);

  // ---- airborne steering and thrust ---------------------------------------
  //
  // Two regimes share this integrator, and the difference between them is
  // exactly the difference between a jump and flight:
  //
  //  - **ballistic** (a jump, or a fall): horizontal velocity can be nudged
  //    and the vertical velocity belongs to gravity. The character cannot
  //    create lift, which is what keeps a jump a jump.
  //  - **powered flight** (M1.2 section 14): the player also commands the
  //    vertical velocity directly, with Space to climb and Ctrl to descend,
  //    and gravity is suspended while they do.
  //
  // Both are MANUAL. Nothing moves the character without held input, nothing
  // steers for them, and nothing aims at a landing surface.
  let horizontalSpeed = Math.hypot(player.airVelocityX, player.airVelocityZ);
  let yaw = Math.atan2(-player.airVelocityZ, player.airVelocityX);
  const steerRate = flyingUnderPower
    ? flight.steeringRadiansPerSecond
    : movement.airborneSteeringRadiansPerSecond;
  yaw -= intent.steer * steerRate * deltaSeconds;
  if (flyingUnderPower) {
    // Shift accelerates powered flight to 1,000 km/h (owner request, M1.4-D2).
    // Recorded on the player state as well as used here, because the A07 ki
    // field is drawn from the authoritative state rather than from the input.
    const accelerated = intent.wantsRun;
    player.flightAccelerated = accelerated;
    const ceiling = accelerated
      ? flight.acceleratedMaxSpeedMetresPerSecond
      : flight.maxSpeedMetresPerSecond * 0.6;
    if (intent.throttle > 0) {
      horizontalSpeed = Math.min(
        ceiling,
        horizontalSpeed + flight.accelerationMetresPerSecondSquared * deltaSeconds,
      );
    } else if (intent.throttle < 0) {
      // Backward in flight brakes to a hover rather than reversing: a
      // character flying backwards at speed is not something the camera or the
      // landing logic has any reason to support.
      horizontalSpeed = Math.max(
        0,
        horizontalSpeed - flight.accelerationMetresPerSecondSquared * deltaSeconds,
      );
    } else {
      // Releasing forward in flight coasts down rather than stopping dead.
      horizontalSpeed = Math.max(
        0,
        horizontalSpeed - flight.accelerationMetresPerSecondSquared * 0.5 * deltaSeconds,
      );
    }
  } else if (intent.throttle !== 0) {
    // D-20: airborne thrust is bounded by what the character could RUN.
    //
    // Found by an M1.2 flight test. The thrust had no upper bound at all, so a
    // character that stayed airborne while holding forward accelerated without
    // limit: measured, 30 seconds of holding forward and steering off a 30 m/s
    // road reached 263 m/s, by repeatedly leaving the surface, accelerating in
    // the air and landing again. The ground speed inherits the airborne
    // horizontal speed on landing, so this was a way to exceed the speed cap
    // and the progression curve together, with no stamina cost and no
    // experience earned.
    //
    // M1.2 section 9 says the running cap "does not necessarily constrain
    // vertical fall velocity or inherited airborne momentum", and that is
    // respected: a character who loses the road at 300 m/s keeps 300 m/s.
    //
    // The bound is `max(takeoffSpeed, runSpeed + allowance)`, and the shape of
    // it is what stops the ratchet. The allowance is the full nudge one flight
    // can supply, so a single jump behaves exactly as it did before -- the
    // measured jump ranges are unchanged, and the shortcut tiers derived from
    // them still hold. What it removes is COMPOUNDING: the ceiling depends on
    // the run speed plus a constant, not on the previous flight's gain, so
    //
    //   jump 1: takeoff v, ceiling v + a, lands at v + a
    //   jump 2: takeoff v + a, ceiling max(v + a, v + a) = v + a
    //
    // reaches a fixed point immediately instead of climbing by `a` every jump.
    // A ceiling of `max(takeoff, runSpeed)` alone was too tight and broke a
    // cross-section jump that legitimately needs the nudge; a ceiling of
    // `takeoff + a` compounds. This is the one that does neither.
    const inheritedCeiling = Math.max(
      Math.abs(player.takeoffSpeedMetresPerSecond),
      runSpeedCeiling + airborneThrustAllowanceMetresPerSecond(movement),
    );
    const thrust =
      intent.throttle * movement.airborneAccelerationMetresPerSecondSquared * deltaSeconds;
    horizontalSpeed = Math.max(
      0,
      intent.throttle > 0
        ? Math.min(inheritedCeiling, horizontalSpeed + thrust)
        : horizontalSpeed + thrust,
    );
  }
  player.airVelocityX = Math.cos(yaw) * horizontalSpeed;
  player.airVelocityZ = -Math.sin(yaw) * horizontalSpeed;

  // ---- variable jump height ------------------------------------------------
  if (
    player.jumpHoldRemainingSeconds > 0 &&
    intent.wantsJump &&
    player.airVelocityY > 0 &&
    movement.jumpHoldSeconds > 0
  ) {
    const used = Math.min(player.jumpHoldRemainingSeconds, deltaSeconds);
    player.airVelocityY += movement.jumpHoldAccelerationMetresPerSecondSquared * used;
    player.jumpHoldRemainingSeconds -= used;
  } else {
    player.jumpHoldRemainingSeconds = 0;
  }

  // ---- surface BEFORE moving ----------------------------------------------
  // A swept landing test needs both ends of the substep. The M1 implementation
  // queried only the end point and additionally required `airVelocityY <= 0`,
  // and that combination is what let a character fall through a valid road:
  // on a 10% grade at 400 m/s the road climbs 40 m/s while the character's
  // 18 m/s of jump decays, so the road overtakes it during the ASCENT. The
  // character crossed the surface while still rising, the non-positive-velocity
  // gate refused the landing, and by the time the velocity turned negative it
  // was far below the road and the `|dy| + tolerance` window could not recover
  // it. Measured: a maximum clearance of 1.46 m, a crossing at step 45, and a
  // final depth of 276 m inside the road (M1.1 defect D-17).
  const searchOptions = {
    radiusMetres: movement.landingSearchRadiusMetres,
    verticalRangeMetres: Math.max(50, movement.landingSearchRadiusMetres),
    anchorChunkWindow: 2,
    maxChunksPerSection: 48,
  };
  const beforePoint = {
    x: player.airPositionX,
    y: player.airPositionY,
    z: player.airPositionZ,
  };
  const beforeHit = world.findSurface(beforePoint, searchOptions);

  // ---- gravity, or powered vertical control -------------------------------
  //
  // In powered flight the player commands the vertical velocity and gravity is
  // suspended; otherwise gravity owns it. The altitude bound (section 14
  // forbids unlimited altitude) is enforced on the WAY UP only, so a character
  // that is somehow above it can always come down.
  if (flyingUnderPower) {
    const wantsUp = intent.wantsJump;
    const wantsDown = intent.wantsBrake;
    const reference = player.airReferenceSurfaceY;
    const altitude = player.airPositionY - reference;
    let verticalCommand = 0;
    if (wantsUp && !wantsDown && altitude < flight.maxAltitudeAboveRoadMetres) {
      verticalCommand = flight.verticalSpeedMetresPerSecond;
    } else if (wantsDown && !wantsUp) {
      verticalCommand = -flight.verticalSpeedMetresPerSecond;
    }
    // Approach the commanded vertical speed rather than snapping to it, so
    // releasing Space does not stop the climb in one frame.
    player.airVelocityY = approach(
      player.airVelocityY,
      verticalCommand,
      flight.accelerationMetresPerSecondSquared * 2 * deltaSeconds,
    );
  } else {
    player.airVelocityY -= movement.gravityMetresPerSecondSquared * deltaSeconds;
  }
  const dx = player.airVelocityX * deltaSeconds;
  const dy = player.airVelocityY * deltaSeconds;
  const dz = player.airVelocityZ * deltaSeconds;
  player.airPositionX += dx;
  player.airPositionY += dy;
  player.airPositionZ += dz;
  player.verticalSpeedMetresPerSecond = player.airVelocityY;

  const horizontalStep = Math.hypot(dx, dz);
  player.flightHorizontalMetres += horizontalStep;
  player.heightMetres = player.airPositionY - player.airReferenceSurfaceY;

  // ---- landing: swept, not endpoint ---------------------------------------
  const afterPoint = {
    x: player.airPositionX,
    y: player.airPositionY,
    z: player.airPositionZ,
  };
  const hit = world.findSurface(afterPoint, searchOptions);

  let landed = false;

  // Two hits describe the SAME piece of road only if they are on the same
  // section and close together in station. Without that check, a character
  // flying between two legs of a switchback would compare its height above one
  // leg against its height above the other and "cross" a surface that is not
  // there.
  // How far below a surface the "already inside" landing may fire (D-21).
  //
  // One substep's vertical travel plus the landing tolerance. At 300 m/s with
  // six substeps a step is 2.8 ms, so this is a couple of metres for a jump
  // and a few more for a fast fall -- enough for a road that climbed into the
  // character, and nothing like enough to recover a fall.
  const alreadyInsideLimit = Math.abs(dy) + movement.landingToleranceMetres;

  const sameSurface =
    beforeHit !== null &&
    hit !== null &&
    beforeHit.sectionIndex === hit.sectionIndex &&
    Math.abs(beforeHit.stationMetres - hit.stationMetres) < movement.landingSearchRadiusMetres;

  if (sameSurface && beforeHit !== null && hit !== null) {
    const beforeHeight = beforeHit.heightMetres;
    const afterHeight = hit.heightMetres;

    // What separates a landing from a takeoff is the DIRECTION the gap to the
    // road is closing, not the sign of the character's vertical velocity and
    // not a flag set at takeoff.
    //
    // At takeoff the character is inside the tolerance band and the gap is
    // OPENING (0.06 -> 0.13 -> ... -> 1.46 m in the 400 m/s trace), so there
    // is no landing. When the road catches up the gap CLOSES (1.46 -> 0.99 ->
    // ... -> below zero), and that is a landing whichever way the character is
    // moving. A flag-based "has cleared the ground" rule got the 400 m/s case
    // right and the 500 m/s case wrong: there the road climbs 50 m/s against
    // an 18 m/s jump, so the character is 0.44 m inside the road one step
    // after takeoff and can never clear it -- it had to land immediately, and
    // the flag forbade it, so it sank through the road indefinitely.
    const gapClosing = afterHeight < beforeHeight - 1e-9;

    if (gapClosing && beforeHeight >= 0 && afterHeight < 0) {
      // The segment crossed the surface. Solve for the fraction of the
      // substep at which contact happened and rewind the position to it, so
      // the landing is resolved where the character actually met the road
      // rather than wherever the substep happened to end. This is the whole
      // point: contact is a property of the trajectory, not of the sample.
      //
      // Deliberately independent of the sign of the vertical velocity. A road
      // rising into a climbing character is a landing, and requiring a falling
      // character is what caused D-17.
      const span = beforeHeight - afterHeight;
      const t = span > 0 ? Math.min(1, Math.max(0, beforeHeight / span)) : 1;
      player.airPositionX = beforePoint.x + (afterPoint.x - beforePoint.x) * t;
      player.airPositionY = beforePoint.y + (afterPoint.y - beforePoint.y) * t;
      player.airPositionZ = beforePoint.z + (afterPoint.z - beforePoint.z) * t;

      const contactHit = world.findSurface(
        {
          x: player.airPositionX,
          y: player.airPositionY,
          z: player.airPositionZ,
        },
        searchOptions,
      );
      land(state, world, contactHit ?? hit);
      landed = true;
    } else if (gapClosing && afterHeight < 0 && afterHeight >= -alreadyInsideLimit) {
      // Already inside the road and still sinking into it. This is the case a
      // road climbing faster than the jump produces: there is no crossing
      // within this substep because the character was already below the
      // surface when the substep began. Landing is the only physical answer --
      // the alternative is to keep descending through solid road.
      //
      // D-21: bounded by HOW FAR inside, and the bound is load-bearing.
      //
      // Without it this branch landed a character 99 m below the road, falling
      // at 66 m/s, back onto the road it had fallen off -- measured, by
      // steering off the edge and watching the attempt refuse to end. The
      // surface search looks `verticalRangeMetres` up and down, so road a
      // hundred metres overhead is still "found", and a falling character is
      // always "gap closing" with respect to it. The result was that falling
      // off the edge was survivable indefinitely: exactly the safety snapping
      // section 19 forbids, and a silent weakening of the full-attempt reset
      // rule that section 28 forbids.
      //
      // The legitimate case is bounded by physics: within ONE substep a road
      // can only have overtaken the character by the relative vertical
      // displacement of that substep, plus the landing tolerance. Anything
      // deeper than that is not a road arriving, it is a character that is
      // somewhere else.
      land(state, world, hit);
      landed = true;
    }
  }

  // While flying under power, landing requires a STRICTLY descending velocity.
  //
  // A hover has a vertical velocity of exactly zero, and `<= 0` grounded it
  // instantly: activating flight from the road put the character back on the
  // road in the same step, so flight could never start. A character holding
  // position a metre above the road is hovering, not touching down; a
  // character descending onto it is landing. (Ballistic trajectories keep the
  // old `<= 0`, because the apex of a jump has zero velocity too and must not
  // be treated as a hover.)
  const descendingEnoughToLand = flyingUnderPower
    ? player.airVelocityY < 0
    : player.airVelocityY <= 0;
  if (!landed && hit !== null && descendingEnoughToLand) {
    // The ordinary case, unchanged from M0.2: a descending character meeting a
    // surface within one substep's reach. Still needed, because a trajectory
    // can arrive within the landing tolerance without the sign of the height
    // changing -- touching down exactly on the surface rather than crossing it.
    const maxPenetration = Math.abs(dy) + movement.landingToleranceMetres;
    if (
      hit.heightMetres <= movement.landingToleranceMetres &&
      hit.heightMetres >= -maxPenetration
    ) {
      land(state, world, hit);
      landed = true;
    }
  }

  return {
    pathMetres: Math.hypot(dx, dy, dz),
    eligibleRunningMetres: 0,
    landed,
    tookOff: false,
    nearestSurface: hit,
  };
}

export function stepPlayer(
  state: GameState,
  world: PhysicsWorld,
  intent: MovementIntent,
  config: GameConfig,
  deltaSeconds: number,
): PhysicsStepResult {
  const player = state.player;
  const movement = config.movement;
  applyRunTargetDelta(state, movement, intent.runTargetDelta);
  const runSpeed = runSpeedAfterStamina(state, config);

  // Re-arm the jump as soon as the input is released.
  if (!intent.wantsJump) {
    player.jumpArmed = true;
  }

  // ---- powered flight: toggles (M1.2 section 14) --------------------------
  //
  // Applied once per STEP rather than per substep, because a toggle is an
  // event and the substep count varies with speed -- applying it per substep
  // would make activation cost six times as much stamina at 300 m/s as at
  // 30 m/s (D-18's lesson, in a new place).
  const toggle = applyFlightToggles(state, intent, config.stamina, config.flight);
  player.staminaUnits = toggle.staminaUnits;
  if (toggle.activated && !player.flying) {
    player.flying = true;
    // Entering flight from the ground is a takeoff: the Cartesian airborne
    // chart has to exist before the flight integrator can move the character,
    // and `beginFlight` is what establishes it (including the reference
    // surface the failure boundary is measured from).
    if (player.grounded) {
      // A small initial lift, so activating flight visibly leaves the ground
      // rather than hovering at exactly road height. A quarter of the powered
      // climb rate reads as a push-off and is gone in a fraction of a second
      // if the player does not hold Space.
      beginFlight(player, world, config.flight.verticalSpeedMetresPerSecond * 0.25, movement);
      player.grounded = false;
    }
  } else if (toggle.deactivated && player.flying) {
    // Section 14: "Normal gravity resumes when flight ends." The character
    // keeps its momentum and starts falling; nothing teleports and nothing
    // stops.
    player.flying = false;
    player.flightAccelerated = false;
  }

  // `grounded` is the authority on which chart applies. If a caller (or a
  // test fixture) hands us an airborne state that has no Cartesian flight
  // state yet, derive it from the curvilinear state rather than running the
  // grounded integrator on an airborne character.
  if (!player.grounded && !player.airborneCartesian) {
    beginFlight(player, world, player.verticalSpeedMetresPerSecond, movement);
  }

  const verticalSpeed = player.airborneCartesian
    ? player.airVelocityY
    : player.verticalSpeedMetresPerSecond;
  const peakSpeed = Math.max(
    Math.abs(player.speedMetresPerSecond),
    Math.abs(targetSpeedFor(intent, movement, runSpeed)),
    Math.abs(verticalSpeed),
    player.airborneCartesian ? Math.hypot(player.airVelocityX, player.airVelocityZ) : 0,
  );
  const substeps = substepCount(
    peakSpeed,
    world.halfWidthAtStation(player.sectionIndex, player.stationMetres),
    deltaSeconds,
    movement,
  );
  const substepSeconds = deltaSeconds / substeps;

  const globalStationBefore =
    world.routeStationOffsetMetres(player.sectionIndex) + player.stationMetres;
  // Recorded before the substeps, because a successful recovery ends with the
  // character grounded and no longer flying -- so the facts that made it a
  // recovery are gone by the time the ledger is written.
  const wasFlyingThisStep = player.flying;
  const heightBeforeStep = player.heightMetres;
  const flightActivated = toggle.activated;
  let pathMetres = 0;
  let eligibleRunningMetres = 0;
  let landed = false;
  let tookOff = false;
  let nearestSurface: SurfaceHit | null = null;
  let edgeDeflection: DeflectionOutcome | undefined;

  for (let i = 0; i < substeps; i += 1) {
    const outcome = player.grounded
      ? integrateGroundedSubstep(state, world, intent, config, substepSeconds, i === 0)
      : integrateAirborneSubstep(state, world, intent, config, substepSeconds);
    pathMetres += outcome.pathMetres;
    eligibleRunningMetres += outcome.eligibleRunningMetres;
    landed = landed || outcome.landed;
    tookOff = tookOff || outcome.tookOff;
    if (outcome.nearestSurface !== null) {
      nearestSurface = outcome.nearestSurface;
    }
    if (outcome.edgeDeflection !== undefined) {
      edgeDeflection = outcome.edgeDeflection;
    }
  }

  // ---- movement state -----------------------------------------------------
  if (player.flying) {
    player.movementState = 'flying';
  } else if (!player.grounded) {
    player.movementState = 'airborne';
  } else if (Math.abs(player.speedMetresPerSecond) < IDLE_SPEED_THRESHOLD) {
    player.movementState = 'idle';
  } else if (player.speedMetresPerSecond < 0) {
    player.movementState = 'reversing';
  } else if (intent.wantsBrake) {
    player.movementState = 'braking';
  } else if (intent.throttle > 0 && intent.wantsRun) {
    player.movementState = 'running';
  } else {
    player.movementState = 'walking';
  }

  // ---- stamina (M1.2 section 13) ------------------------------------------
  //
  // After the movement state, because the cost depends on it, and once per
  // step rather than per substep for the same reason the toggles are.
  const staminaStep = stepStamina({
    units: player.staminaUnits,
    movementState: player.movementState,
    flying: player.flying,
    acceleratedFlight: player.flying && intent.wantsRun,
    stamina: config.stamina,
    deltaSeconds,
  });
  player.staminaUnits = staminaStep.units;
  if (staminaStep.exhausted) {
    // Section 14: "Exhausting stamina terminates powered flight." The
    // character does not stop in mid-air -- it falls, with whatever velocity
    // it had.
    player.flying = false;
    player.flightAccelerated = false;
    player.movementState = 'airborne';
  }

  // ---- ledgers ------------------------------------------------------------
  const distances = state.distances;
  distances.actualMovementMetres += pathMetres;
  const globalStation = world.routeStationOffsetMetres(player.sectionIndex) + player.stationMetres;
  distances.routePositionMetres = globalStation;
  if (globalStation > distances.furthestRoutePositionMetres) {
    distances.furthestRoutePositionMetres = globalStation;
  }
  if (player.movementState === 'running') {
    distances.lifetimeRunningMetres += pathMetres;
  }

  // ---- flight and airborne ledgers (M1.2 section 17) ----------------------
  //
  // Three separate quantities, because section 17 requires them separate:
  // grounded running earns experience, unpowered airborne movement earns
  // nothing, and powered flight earns nothing and is tracked on its own.
  // `eligibleRunningMetres` already excludes everything airborne (the airborne
  // integrator returns zero), so flight cannot earn running experience by
  // construction rather than by a check.
  if (player.flying) {
    distances.poweredFlightMetres += pathMetres;
  } else if (!player.grounded) {
    distances.unpoweredAirborneMetres += pathMetres;
  }
  if (flightActivated) {
    distances.flightActivations += 1;
  }

  // ---- the failure boundary (M1.2 sections 8 and 15) ----------------------
  //
  // `heightMetres` is measured from the surface the character LEFT, not from a
  // global altitude, which is what section 8 requires: a road that legitimately
  // descends -- into a valley, beneath the cloud surface, down a vertical
  // stack -- cannot trip a boundary that moves with it.
  //
  // The boundary applies to powered flight too. A character flying 140 m below
  // the road it left has crossed it and the attempt is over. That is a
  // deliberate reading of section 15: flight's job is to RESCUE a fall before
  // the boundary, not to make the boundary conditional on how the character
  // got there. At the configured 40 m/s descent that is 3.5 seconds of warning,
  // and it keeps the boundary meaning one thing.
  const fell = player.heightMetres < config.presentation.fallResetHeightMetres;
  if (fell) {
    // Finalised. Section 15: flight may not reactivate or cancel this, which
    // `flightAvailability` enforces by refusing activation once it is set.
    player.attemptFailed = true;
    player.flying = false;
    player.flightAccelerated = false;
    if (!player.grounded) {
      distances.failedJumps += 1;
    }
  }

  // A recovery is a landing that happened while the character was below the
  // road it left and under power. Counted here rather than at the landing site
  // because it needs both facts at once.
  if (landed && wasFlyingThisStep && heightBeforeStep < 0) {
    distances.flightRecoveries += 1;
  }

  return {
    fellBelowThreshold: fell,
    displacementMetres: pathMetres,
    stationDeltaMetres: globalStation - globalStationBefore,
    substeps,
    eligibleRunningMetres,
    landed,
    tookOff,
    nearestSurface,
    ...(edgeDeflection === undefined ? {} : { edgeDeflection }),
  };
}
