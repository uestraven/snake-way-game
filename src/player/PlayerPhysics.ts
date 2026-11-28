/**
 * Player movement, integrated in ROAD-RELATIVE (curvilinear) coordinates.
 *
 * The character's position is (station, lateral, height) rather than a
 * Cartesian point:
 *
 *   station  arc length along the centreline, metres (authoritative)
 *   lateral  signed offset from the centreline, metres, positive to the right
 *   height   height above the road surface, metres
 *
 * Consequences, all of which matter for the million-kilometre requirement:
 *
 *  - "Am I on the road?" is `|lateral| <= halfWidth`, an exact inequality on a
 *    state variable rather than a raycast against triangles. What that does and
 *    does not guarantee is set out in `docs/architecture/HIGH_SPEED_MOVEMENT.md`
 *    §3; the short version is that it is sound *provided the per-substep
 *    displacement is bounded*, which is what the substepping below enforces.
 *  - Route progress is arc length by construction. It is not character
 *    displacement from the origin, not time multiplied by speed, and not a
 *    spline parameter.
 *  - Walking backward decreases station, because `speed` is signed and
 *    `dStation` is proportional to `speed * cos(headingOffset)`.
 *  - Walking exactly sideways produces `cos(headingOffset) = 0`, hence exactly
 *    zero route progress.
 *
 * The road does NOT steer the character. The character's facing is tracked as
 * `headingOffsetRadians` *relative to the road tangent*. The character's world
 * heading is `roadYaw(station) + headingOffset`, and because the road tangent
 * rotates by `curvature * dStation` as the character advances, the offset is
 * reduced by exactly that amount — leaving the WORLD heading untouched. A
 * player who holds forward through a curve without steering therefore keeps
 * going straight while the road turns away, drifts to the outside edge, and
 * falls off. That is the intended behaviour (R06, no automatic steering, no
 * magnetic constraint), and it is asserted directly in
 * `tests/unit/manualSteering.test.ts`.
 */

import type { GameConfig, MovementConfig } from '../config/GameConfig.js';
import type { GameState, PlayerState } from '../core/GameState.js';
import type { MovementIntent } from './PlayerController.js';

/**
 * The only thing the physics needs from the world.
 *
 * `Route` satisfies this structurally. Keeping it narrow means the movement
 * rules can be tested against a synthetic road (perfectly straight, or a
 * constant-radius curve) with no procedural generation involved.
 */
export interface RouteQuery {
  clampStationMetres(stationMetres: number): number;
  halfWidthAtStation(stationMetres: number): number;
  curvatureAtStation(stationMetres: number): number;
}

/** Below this speed the character is reported as idle. */
const IDLE_SPEED_THRESHOLD = 0.05;

/**
 * Multiple of the road half-width beyond which the curvilinear road chart is
 * abandoned and station stops changing. Keeps `1 - lateral * curvature`
 * safely away from zero.
 */
const CHART_ABANDON_HALF_WIDTHS = 4;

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

/** Target speed implied by the intent, signed. */
export function targetSpeedFor(intent: MovementIntent, movement: MovementConfig): number {
  if (intent.throttle > 0) {
    return intent.wantsRun ? movement.runSpeedMetresPerSecond : movement.walkSpeedMetresPerSecond;
  }
  if (intent.throttle < 0) {
    return -movement.backwardSpeedMetresPerSecond;
  }
  return 0;
}

/** Acceleration magnitude used when closing on a higher-magnitude target. */
export function accelerationRate(movement: MovementConfig): number {
  return movement.speedTransitionModel === 'constantTime'
    ? movement.runSpeedMetresPerSecond / Math.max(1e-3, movement.accelerationTimeSeconds)
    : movement.accelerationMetresPerSecondSquared;
}

/** Deceleration magnitude used when closing on a lower-magnitude target. */
export function decelerationRate(movement: MovementConfig): number {
  return movement.speedTransitionModel === 'constantTime'
    ? movement.runSpeedMetresPerSecond / Math.max(1e-3, movement.brakingTimeSeconds)
    : movement.decelerationMetresPerSecondSquared;
}

/**
 * Distance required to come to a stop from `speed`, metres.
 *
 * Under `constantTime` this is `speed * brakingTime / 2`, which grows only
 * linearly with speed; under `fixedRate` it is `speed² / 2a`, which grows
 * quadratically and is the reason the fixed-rate model fails at extreme speed.
 */
export function stoppingDistanceMetres(speed: number, movement: MovementConfig): number {
  const rate = decelerationRate(movement);
  if (rate <= 0) {
    return Number.POSITIVE_INFINITY;
  }
  return (speed * speed) / (2 * rate);
}

/** Maximum yaw rate available at a given speed, radians per second. */
export function maxYawRateRadiansPerSecond(speed: number, movement: MovementConfig): number {
  if (movement.steeringModel === 'lateralAcceleration') {
    const fromLateral =
      movement.lateralAccelerationLimitMetresPerSecondSquared /
      Math.max(MIN_STEERING_SPEED, Math.abs(speed));
    return Math.min(movement.steeringRadiansPerSecond, fromLateral);
  }
  const speedFraction = Math.min(1, Math.abs(speed) / movement.runSpeedMetresPerSecond);
  const authority = 1 + (movement.steeringAuthorityAtRunSpeed - 1) * speedFraction;
  return movement.steeringRadiansPerSecond * authority;
}

/**
 * Number of integration substeps for one fixed step.
 *
 * Chosen so the displacement within a substep stays below both the configured
 * budget and a fraction of the road half-width. The caller passes the PEAK of
 * the current speed, the target speed and the vertical speed, so neither a
 * hard acceleration inside the step nor a fast descent can outrun the
 * estimate.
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

interface SubstepOutcome {
  readonly horizontalDisplacementMetres: number;
  readonly heightDeltaMetres: number;
}

/**
 * Advances station using compensated (Kahan) summation.
 *
 * Why this matters (REV-04): naive repeated addition of a per-step increment
 * drifts by about 0.3 parts per million of the distance travelled. Over the
 * full 1,000,000 km route that is roughly 300 metres, not the 8.7 m the M0
 * handoff quoted — 8.7 m was the drift over the 28,512 km covered by the
 * 720-hour experiment, and the M0 document wrongly described it as a
 * full-route figure. The compensation term costs three extra floating-point
 * operations per substep and removes the drift entirely.
 */
function advanceStation(player: PlayerState, route: RouteQuery, delta: number): void {
  const y = delta - player.stationCompensationMetres;
  const t = player.stationMetres + y;
  const clamped = route.clampStationMetres(t);
  if (clamped !== t) {
    // Clamping discards the compensation: the residual no longer refers to a
    // reachable station.
    player.stationCompensationMetres = 0;
  } else {
    player.stationCompensationMetres = t - player.stationMetres - y;
  }
  player.stationMetres = clamped;
}

function integrateSubstep(
  player: PlayerState,
  route: RouteQuery,
  intent: MovementIntent,
  config: GameConfig,
  deltaSeconds: number,
  allowJump: boolean,
): SubstepOutcome {
  const movement = config.movement;
  const halfWidth = route.halfWidthAtStation(player.stationMetres);
  const curvature = route.curvatureAtStation(player.stationMetres);

  // ---- longitudinal speed -------------------------------------------------
  // Airborne characters keep whatever speed they had: there is no air thrust
  // and no air braking.
  if (player.grounded) {
    const targetSpeed = targetSpeedFor(intent, movement);
    if (intent.throttle === 0) {
      // Forward input released: no intentional acceleration, only decay.
      player.speedMetresPerSecond = approach(
        player.speedMetresPerSecond,
        0,
        decelerationRate(movement) * deltaSeconds,
      );
    } else {
      // Closing on a lower-magnitude target (including releasing Shift while
      // still holding forward) brakes; closing on a higher one accelerates.
      const overshooting =
        (targetSpeed >= 0 && player.speedMetresPerSecond > targetSpeed) ||
        (targetSpeed <= 0 && player.speedMetresPerSecond < targetSpeed);
      const rate = overshooting ? decelerationRate(movement) : accelerationRate(movement);
      player.speedMetresPerSecond = approach(
        player.speedMetresPerSecond,
        targetSpeed,
        rate * deltaSeconds,
      );
    }
  }

  // ---- steering -----------------------------------------------------------
  // Steering RIGHT lowers the heading offset.
  //
  // This is forced by the frame convention (see world/Frames.ts): increasing
  // yaw rotates the forward vector from +X toward -Z, while the road's "right"
  // normal is +Z. So an increasing yaw is a LEFT turn, and the lateral
  // velocity component is -sin(headingOffset), not +sin. M0 had both of these
  // signs inverted in a way that cancelled for the motion but not for the
  // rendered facing, so the character visibly faced left while moving right.
  // See docs/architecture/HIGH_SPEED_MOVEMENT.md, defect D-08.
  const yawRate = maxYawRateRadiansPerSecond(player.speedMetresPerSecond, movement);
  const airAuthority = player.grounded ? 1 : movement.airSteeringFactor;
  player.headingOffsetRadians -= intent.steer * yawRate * airAuthority * deltaSeconds;

  // ---- jump (feasibility experiment, not a required feature) --------------
  if (allowJump && player.grounded && intent.wantsJump) {
    player.grounded = false;
    player.verticalSpeedMetresPerSecond = movement.jumpImpulseMetresPerSecond;
  }

  // ---- horizontal motion in road coordinates ------------------------------
  const horizontalSpeed = player.speedMetresPerSecond;
  const alongMetres = horizontalSpeed * Math.cos(player.headingOffsetRadians) * deltaSeconds;
  const lateralMetres = -horizontalSpeed * Math.sin(player.headingOffsetRadians) * deltaSeconds;

  // Frenet correction: a path offset laterally by `t` on a curve of curvature
  // `k` is longer or shorter than the centreline by (1 + t*k).
  //
  // The sign follows from the frame convention: dN/ds = +k*T here (not -k*T
  // as in the textbook Frenet frame), so d/ds[C + tN] = (1 + tk)T. Being on
  // the OUTSIDE of a curve must make your path longer than the centreline, so
  // `along / (1 + tk) < along`. M0 used (1 - tk), which inverted that: hugging
  // the outside of a 95 m curve over-reported route progress by up to 5.8%.
  // See docs/architecture/HIGH_SPEED_MOVEMENT.md, defect D-09.
  //
  // The chart degenerates as `t` approaches `-1/k`, and beyond that the factor
  // changes sign — which, before M0.1, let an extreme-speed lateral excursion
  // drive route position BACKWARD while the player held forward. The factor is
  // therefore clamped positive and bounded away from zero, and station freezes
  // entirely once the character is far enough off the road for the chart to be
  // meaningless.
  const frenetScale = 1 + player.lateralMetres * curvature;
  const safeFrenetScale = Math.min(2, Math.max(0.25, frenetScale));
  const stationDelta = player.stationFrozen ? 0 : alongMetres / safeFrenetScale;

  const previousStation = player.stationMetres;
  if (!player.stationFrozen) {
    advanceStation(player, route, stationDelta);
  }
  player.lateralMetres += lateralMetres;

  // The road tangent rotated beneath the character. The character's own world
  // heading did not change, so its heading *relative to the road* must.
  const appliedStationDelta = player.stationMetres - previousStation;
  player.headingOffsetRadians = wrapAngle(
    player.headingOffsetRadians - curvature * appliedStationDelta,
  );

  // ---- leaving the surface ------------------------------------------------
  if (player.grounded && Math.abs(player.lateralMetres) > halfWidth) {
    player.grounded = false;
    player.verticalSpeedMetresPerSecond = 0;
  }

  // ---- vertical motion ----------------------------------------------------
  let heightDelta = 0;
  if (!player.grounded) {
    player.verticalSpeedMetresPerSecond -= movement.gravityMetresPerSecondSquared * deltaSeconds;
    heightDelta = player.verticalSpeedMetresPerSecond * deltaSeconds;
    player.heightMetres += heightDelta;

    const overRoad = Math.abs(player.lateralMetres) <= halfWidth;
    if (overRoad && player.heightMetres <= 0 && player.verticalSpeedMetresPerSecond <= 0) {
      player.heightMetres = 0;
      player.verticalSpeedMetresPerSecond = 0;
      player.grounded = true;
    }
  }

  if (
    !player.grounded &&
    !player.stationFrozen &&
    Math.abs(player.lateralMetres) > halfWidth * CHART_ABANDON_HALF_WIDTHS
  ) {
    player.stationFrozen = true;
  }

  // Horizontal path length is exactly |speed| * dt: the Frenet correction
  // cancels out of the velocity magnitude by construction.
  return {
    horizontalDisplacementMetres: Math.abs(horizontalSpeed) * deltaSeconds,
    heightDeltaMetres: heightDelta,
  };
}

export function stepPlayer(
  state: GameState,
  route: RouteQuery,
  intent: MovementIntent,
  config: GameConfig,
  deltaSeconds: number,
): PhysicsStepResult {
  const player = state.player;
  const movement = config.movement;

  // The vertical speed is included so that a fast descent cannot skip the
  // landing window: the grounded test is only evaluated at substep endpoints.
  const peakSpeed = Math.max(
    Math.abs(player.speedMetresPerSecond),
    Math.abs(targetSpeedFor(intent, movement)),
    Math.abs(player.verticalSpeedMetresPerSecond),
  );
  const substeps = substepCount(
    peakSpeed,
    route.halfWidthAtStation(player.stationMetres),
    deltaSeconds,
    movement,
  );
  const substepSeconds = deltaSeconds / substeps;

  const stationBefore = player.stationMetres;
  let horizontalDisplacement = 0;
  let heightDelta = 0;

  for (let i = 0; i < substeps; i += 1) {
    const outcome = integrateSubstep(
      player,
      route,
      intent,
      config,
      substepSeconds,
      // The jump is an impulse, not a rate: it must fire once per fixed step.
      i === 0,
    );
    horizontalDisplacement += outcome.horizontalDisplacementMetres;
    heightDelta += outcome.heightDeltaMetres;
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

  // ---- distance ledger ----------------------------------------------------
  const displacement = Math.sqrt(
    horizontalDisplacement * horizontalDisplacement + heightDelta * heightDelta,
  );

  const distances = state.distances;
  distances.actualMovementMetres += displacement;
  distances.routePositionMetres = player.stationMetres;
  if (player.stationMetres > distances.furthestRoutePositionMetres) {
    distances.furthestRoutePositionMetres = player.stationMetres;
  }
  if (player.movementState === 'running') {
    distances.lifetimeRunningMetres += displacement;
  }

  return {
    fellBelowThreshold: player.heightMetres < config.presentation.fallResetHeightMetres,
    displacementMetres: displacement,
    stationDeltaMetres: player.stationMetres - stationBefore,
    substeps,
  };
}
