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
 *  - "Am I on the road?" is `|lateral| <= halfWidth`. It is an exact
 *    inequality, not a raycast against triangles, so it cannot be tunnelled
 *    through at any speed. This is the single most important reason the
 *    architecture can survive the very high late-game speeds that R03 implies
 *    (see docs/architecture/WORLD_SCALE_FEASIBILITY.md).
 *  - Route progress is arc length by construction. It is not character
 *    displacement from the origin, not time multiplied by speed, and not a
 *    spline parameter.
 *  - Walking backward decreases station, because `speed` is signed and
 *    `dStation` is proportional to `speed * cos(headingOffset)`.
 *  - Walking exactly sideways produces `cos(headingOffset) = 0`, hence exactly
 *    zero route progress.
 *
 * The road does NOT steer the character. The character's facing is tracked as
 * `headingOffsetRadians` *relative to the road tangent*; as the road curves
 * underneath, the offset is reduced by the tangent's own rotation
 * (`curvature * dStation`). A player who holds forward through a curve without
 * steering therefore drifts to the outside edge and falls off, which is the
 * intended behaviour (R06, no automatic steering, no magnetic constraint).
 */

import type { GameConfig } from '../config/GameConfig.js';
import type { GameState } from '../core/GameState.js';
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

export interface PhysicsStepResult {
  /** True when the character dropped below the reset threshold this step. */
  readonly fellBelowThreshold: boolean;
  /** Path length travelled during this step, metres. */
  readonly displacementMetres: number;
  /** Signed change in route position during this step, metres. */
  readonly stationDeltaMetres: number;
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

export function stepPlayer(
  state: GameState,
  route: RouteQuery,
  intent: MovementIntent,
  config: GameConfig,
  deltaSeconds: number,
): PhysicsStepResult {
  const player = state.player;
  const movement = config.movement;
  const halfWidth = route.halfWidthAtStation(player.stationMetres);
  const curvature = route.curvatureAtStation(player.stationMetres);

  // ---- longitudinal speed -------------------------------------------------
  // Airborne characters keep whatever speed they had: there is no air thrust
  // and no air braking in M0.
  if (player.grounded) {
    let targetSpeed = 0;
    if (intent.throttle > 0) {
      targetSpeed = intent.wantsRun
        ? movement.runSpeedMetresPerSecond
        : movement.walkSpeedMetresPerSecond;
    } else if (intent.throttle < 0) {
      targetSpeed = -movement.backwardSpeedMetresPerSecond;
    }

    if (intent.throttle === 0) {
      // Forward input released: no intentional acceleration, only decay.
      player.speedMetresPerSecond = approach(
        player.speedMetresPerSecond,
        0,
        movement.decelerationMetresPerSecondSquared * deltaSeconds,
      );
    } else {
      const overshooting =
        (targetSpeed >= 0 && player.speedMetresPerSecond > targetSpeed) ||
        (targetSpeed <= 0 && player.speedMetresPerSecond < targetSpeed);
      const rate = overshooting
        ? movement.decelerationMetresPerSecondSquared
        : movement.accelerationMetresPerSecondSquared;
      player.speedMetresPerSecond = approach(
        player.speedMetresPerSecond,
        targetSpeed,
        rate * deltaSeconds,
      );
    }
  }

  // ---- steering -----------------------------------------------------------
  const speedFraction = Math.min(
    1,
    Math.abs(player.speedMetresPerSecond) / movement.runSpeedMetresPerSecond,
  );
  const speedAuthority = 1 + (movement.steeringAuthorityAtRunSpeed - 1) * speedFraction;
  const airAuthority = player.grounded ? 1 : movement.airSteeringFactor;
  player.headingOffsetRadians +=
    intent.steer * movement.steeringRadiansPerSecond * speedAuthority * airAuthority * deltaSeconds;

  // ---- jump (M0 feasibility experiment, not a required feature) -----------
  if (player.grounded && intent.wantsJump) {
    player.grounded = false;
    player.verticalSpeedMetresPerSecond = movement.jumpImpulseMetresPerSecond;
  }

  // ---- horizontal motion in road coordinates ------------------------------
  const horizontalSpeed = player.speedMetresPerSecond;
  const alongMetres = horizontalSpeed * Math.cos(player.headingOffsetRadians) * deltaSeconds;
  const lateralMetres = horizontalSpeed * Math.sin(player.headingOffsetRadians) * deltaSeconds;

  // Frenet correction: a path offset laterally by `lateral` on a curve of
  // curvature `k` is longer or shorter than the centreline by (1 - lateral*k).
  const frenetScale = 1 - player.lateralMetres * curvature;
  const safeFrenetScale =
    Math.abs(frenetScale) < 0.25 ? (frenetScale < 0 ? -0.25 : 0.25) : frenetScale;
  const stationDelta = player.stationFrozen ? 0 : alongMetres / safeFrenetScale;

  const previousStation = player.stationMetres;
  if (!player.stationFrozen) {
    player.stationMetres = route.clampStationMetres(player.stationMetres + stationDelta);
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
  // Horizontal path length is exactly |speed| * dt: the Frenet correction
  // cancels out of the velocity magnitude by construction.
  const horizontalDisplacement = Math.abs(horizontalSpeed) * deltaSeconds;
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
    stationDeltaMetres: appliedStationDelta,
  };
}
