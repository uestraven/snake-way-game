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
  const runSpeed = effectiveRunSpeed(state, movement);
  const section = player.sectionIndex;
  const halfWidth = world.halfWidthAtStation(section, player.stationMetres);
  const curvature = world.curvatureAtStation(section, player.stationMetres);

  // ---- longitudinal speed -------------------------------------------------
  const targetSpeed = targetSpeedFor(intent, movement, runSpeed);
  if (intent.throttle === 0) {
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

  // ---- airborne steering and thrust ---------------------------------------
  // Limited, configurable, and it cannot create flight: the horizontal speed
  // can be nudged, the vertical speed cannot (except during the jump-hold
  // window, which only extends a rise already in progress).
  let horizontalSpeed = Math.hypot(player.airVelocityX, player.airVelocityZ);
  let yaw = Math.atan2(-player.airVelocityZ, player.airVelocityX);
  yaw -= intent.steer * movement.airborneSteeringRadiansPerSecond * deltaSeconds;
  if (intent.throttle !== 0) {
    horizontalSpeed = Math.max(
      0,
      horizontalSpeed +
        intent.throttle * movement.airborneAccelerationMetresPerSecondSquared * deltaSeconds,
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

  // ---- gravity and integration --------------------------------------------
  player.airVelocityY -= movement.gravityMetresPerSecondSquared * deltaSeconds;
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
    } else if (gapClosing && afterHeight < 0) {
      // Already inside the road and still sinking into it. This is the case a
      // road climbing faster than the jump produces: there is no crossing
      // within this substep because the character was already below the
      // surface when the substep began. Landing is the only physical answer --
      // the alternative is to keep descending through solid road.
      land(state, world, hit);
      landed = true;
    }
  }

  if (!landed && hit !== null && player.airVelocityY <= 0) {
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
  const runSpeed = selectedRunSpeed(state, movement);

  // Re-arm the jump as soon as the input is released.
  if (!intent.wantsJump) {
    player.jumpArmed = true;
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
  let pathMetres = 0;
  let eligibleRunningMetres = 0;
  let landed = false;
  let tookOff = false;
  let nearestSurface: SurfaceHit | null = null;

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
  }

  // ---- movement state -----------------------------------------------------
  if (!player.grounded) {
    player.movementState = 'airborne';
  } else if (Math.abs(player.speedMetresPerSecond) < IDLE_SPEED_THRESHOLD) {
    player.movementState = 'idle';
  } else if (player.speedMetresPerSecond < 0) {
    player.movementState = 'reversing';
  } else if (intent.throttle > 0 && intent.wantsRun) {
    player.movementState = 'running';
  } else {
    player.movementState = 'walking';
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

  const fell = player.heightMetres < config.presentation.fallResetHeightMetres;
  if (fell && !player.grounded) {
    distances.failedJumps += 1;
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
  };
}
