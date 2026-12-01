/**
 * Glancing Edge Deflection (M1.5 §7–§9).
 *
 * Snake Way's outer edges carry a low lip of triangular serpent spikes, and
 * this is the gameplay half of that feature: a grounded player who crosses an
 * edge at a SHALLOW angle glances off it instead of falling. A player who
 * crosses at a substantial angle still falls, exactly as before.
 *
 * The protection is deliberately weak. R06 and R07 are the point of the game —
 * the road has edges you can fall from, and falling costs the whole journey —
 * so this forgives a twitch of the steering key and nothing more.
 *
 * ## Why the angle is measured against the tangent, and why that is easy here
 *
 * §7.1 defines the impact angle against the edge TANGENT: 0° is parallel to the
 * edge, 90° is straight at it. That is unusual (a collision normal is the more
 * common convention) and it is the owner's definition, so it is what this
 * implements.
 *
 * It happens to be cheap to compute correctly, because the simulation already
 * works in road coordinates. The player's velocity is
 * `speed * (cos θ, −sin θ)` in (along, lateral), where θ is
 * `headingOffsetRadians` — the heading relative to the local road tangent,
 * which the physics step re-corrects by the local curvature every step. So the
 * tangential and outward components are already available, and the angle
 * follows from their magnitudes. No separate edge-tangent lookup is needed, and
 * the result is automatically correct on curves and grades.
 *
 * For constant road width the outer edge of a curve is concentric with the
 * centreline, so its tangent direction is the centreline's. Road width is
 * frozen for this milestone (§21), so that holds.
 *
 * ## Continuous edge, not spike collisions
 *
 * §9 is emphatic and this module honours it: the test is against the
 * authoritative road boundary `|lateral| > halfWidth`, not against any spike
 * geometry. The visible spikes are decoration on the same boundary. Triangle
 * collision against individual spikes would snag, jitter, tunnel at speed and
 * produce inconsistent normals, and would make the gameplay depend on the
 * visual LOD.
 *
 * Nothing here imports `three` or touches the DOM: it is pure arithmetic, so
 * the whole impact matrix is testable without a browser.
 */

import type { EdgeDeflectionConfig } from '../config/GameConfig.js';

/** Which edge was contacted. */
export type RoadEdge = 'left' | 'right';

/**
 * Why a crossing did or did not produce a deflection.
 *
 * Reported rather than inferred, because "the player fell" and "the player
 * fell because the angle was 15.2°" are different diagnostics and the second
 * is the one a tuning session needs.
 */
export type DeflectionReason =
  | 'deflected'
  | 'held-without-impulse'
  | 'angle-too-steep'
  | 'not-moving-outward'
  | 'negligible-speed'
  | 'no-crossing'
  | 'budget-exhausted'
  | 'disabled';

export interface EdgeImpact {
  readonly edge: RoadEdge;
  /** Acute angle between the velocity and the edge tangent, degrees. */
  readonly impactAngleDegrees: number;
  /** Where in the substep the boundary was crossed, 0..1. */
  readonly crossingFraction: number;
  readonly incomingSpeedMetresPerSecond: number;
  /** Signed along-road component of the incoming velocity. */
  readonly incomingTangentialMetresPerSecond: number;
  /** Outward component of the incoming velocity, always positive. */
  readonly incomingOutwardMetresPerSecond: number;
}

export interface DeflectionOutcome {
  /** True when the player was kept on the road. */
  readonly held: boolean;
  /** True when an inward impulse and speed penalty were applied. */
  readonly impulseApplied: boolean;
  readonly reason: DeflectionReason;
  readonly lateralMetres: number;
  readonly speedMetresPerSecond: number;
  readonly headingOffsetRadians: number;
  /** Seconds of impulse suppression to carry forward. */
  readonly suppressionSeconds: number;
  readonly impact: EdgeImpact | null;
}

/**
 * Speed below which the angle is not meaningful, metres per second.
 *
 * §7.1 requires near-zero velocity to be handled explicitly. At 1 mm/s the
 * direction of travel is numerical noise, and `atan2` of two noise terms would
 * produce an arbitrary angle that could trigger or refuse a deflection at
 * random. A player this slow cannot cross an edge in a step anyway.
 */
const NEGLIGIBLE_SPEED_METRES_PER_SECOND = 1e-3;

/**
 * Slack on the threshold comparison, degrees.
 *
 * §7.2 says protection applies STRICTLY below the threshold, so 15.0 must
 * fall. But the angle is recovered from the velocity components by `atan2`,
 * and a velocity constructed at exactly 15 degrees comes back as
 * 14.999999999999998 -- which is strictly below, and would protect.
 *
 * Two angles a hundred-billionth of a degree apart are not physically
 * distinguishable, so the tie has to be resolved by fiat rather than by
 * arithmetic. It is resolved toward NOT protecting, because that is the
 * direction the design points: R06 and R07 make the edges dangerous on
 * purpose, and an edge that protects at its own stated limit is an edge whose
 * limit is a lie.
 */
const ANGLE_EPSILON_DEGREES = 1e-9;

/**
 * Evaluates one substep's lateral movement against the road boundary.
 *
 * Pure: it reads the before and after lateral positions and returns what the
 * corrected state should be. The caller applies it.
 *
 * @param previousLateralMetres lateral offset before this substep
 * @param lateralMetres         lateral offset after this substep, possibly
 *                              outside the road
 * @param suppressionRemainingSeconds time left on the repeated-impact timer
 */
export function evaluateEdgeDeflection(options: {
  readonly previousLateralMetres: number;
  readonly lateralMetres: number;
  readonly halfWidthMetres: number;
  readonly speedMetresPerSecond: number;
  readonly headingOffsetRadians: number;
  readonly collisionRadiusMetres: number;
  readonly suppressionRemainingSeconds: number;
  /** Consecutive deflections already granted in this contact episode. */
  readonly deflectionCount: number;
  readonly config: EdgeDeflectionConfig;
}): DeflectionOutcome {
  const {
    previousLateralMetres,
    lateralMetres,
    halfWidthMetres,
    speedMetresPerSecond,
    headingOffsetRadians,
    collisionRadiusMetres,
    suppressionRemainingSeconds,
    deflectionCount,
    config,
  } = options;

  const unchanged = (reason: DeflectionReason): DeflectionOutcome => ({
    held: false,
    impulseApplied: false,
    reason,
    lateralMetres,
    speedMetresPerSecond,
    headingOffsetRadians,
    suppressionSeconds: suppressionRemainingSeconds,
    impact: null,
  });

  if (Math.abs(lateralMetres) <= halfWidthMetres) {
    return unchanged('no-crossing');
  }

  const outwardSign = lateralMetres > 0 ? 1 : -1;
  const edge: RoadEdge = outwardSign > 0 ? 'right' : 'left';

  const speed = speedMetresPerSecond;
  if (Math.abs(speed) < NEGLIGIBLE_SPEED_METRES_PER_SECOND) {
    return unchanged('negligible-speed');
  }

  // Velocity in road coordinates. The lateral component is MINUS sin: see the
  // sign conventions in CLAUDE.md §10, which are load-bearing.
  const tangential = speed * Math.cos(headingOffsetRadians);
  const lateralVelocity = -speed * Math.sin(headingOffsetRadians);
  const outward = outwardSign * lateralVelocity;

  // §7.1: only evaluate when the player is actually moving outward. A player
  // drifting back inside who happens to be outside the boundary -- which can
  // happen on the substep after a deflection -- is not impacting the edge.
  if (outward <= 0) {
    return unchanged('not-moving-outward');
  }

  // The acute angle to the tangent. atan2 handles the purely-outward case
  // (tangential 0) as exactly 90 degrees, and the near-parallel case without
  // the catastrophic cancellation that `acos` of a normalised dot product
  // suffers at small angles.
  const impactAngleDegrees = (Math.atan2(outward, Math.abs(tangential)) * 180) / Math.PI;

  // Where in the substep the boundary was crossed. Linear within a substep,
  // which is what makes this swept rather than a position test: the physics
  // step bounds substep displacement to half the road half-width, so the
  // straight-line approximation inside one substep is tight.
  const span = lateralMetres - previousLateralMetres;
  const crossingFraction =
    Math.abs(span) < 1e-12
      ? 1
      : Math.min(1, Math.max(0, (outwardSign * halfWidthMetres - previousLateralMetres) / span));

  const impact: EdgeImpact = {
    edge,
    impactAngleDegrees,
    crossingFraction,
    incomingSpeedMetresPerSecond: Math.abs(speed),
    incomingTangentialMetresPerSecond: tangential,
    incomingOutwardMetresPerSecond: outward,
  };

  // DISABLED IS CHECKED HERE, NOT FIRST.
  //
  // It was first, which was cheaper and worse: the function returned before
  // building the impact record, so a player who turned the protection off and
  // then fell off an edge was told "no crossing" by the developer panel. The
  // one question the diagnostic exists to answer -- "why did I just fall?" --
  // had the answer "because you switched this off", and that answer was being
  // thrown away.
  //
  // The behaviour is identical: a disabled crossing falls. The arithmetic
  // above it only runs when a crossing has actually happened, which is rare,
  // so there is nothing to save by skipping it.
  if (!config.enabled) {
    return {
      held: false,
      impulseApplied: false,
      reason: 'disabled',
      lateralMetres,
      speedMetresPerSecond: speed,
      headingOffsetRadians,
      suppressionSeconds: suppressionRemainingSeconds,
      impact,
    };
  }

  // STRICTLY less than the threshold (§7.2). 15.0 itself is not protected.
  if (impactAngleDegrees >= config.impactAngleThresholdDegrees - ANGLE_EPSILON_DEGREES) {
    return {
      held: false,
      impulseApplied: false,
      reason: 'angle-too-steep',
      lateralMetres,
      speedMetresPerSecond: speed,
      headingOffsetRadians,
      suppressionSeconds: suppressionRemainingSeconds,
      impact,
    };
  }

  // THE BUDGET (§12). Checked after the angle, so a steep departure is
  // reported as steep rather than as out of budget, and before the response,
  // so an exhausted budget falls like an unprotected crossing.
  if (deflectionCount >= config.maxConsecutiveDeflections) {
    return {
      held: false,
      impulseApplied: false,
      reason: 'budget-exhausted',
      lateralMetres,
      speedMetresPerSecond: speed,
      headingOffsetRadians,
      suppressionSeconds: suppressionRemainingSeconds,
      impact,
    };
  }

  // The player's centre is resolved this far inside the boundary, so the body
  // is clear of it rather than balanced on it.
  const clearance = Math.max(0, collisionRadiusMetres + config.safeClearanceMetres);
  const safeLateral = outwardSign * Math.max(0, halfWidthMetres - clearance);

  // SUPPRESSION REMOVES THE IMPULSE, NOT THE PROTECTION (§12).
  //
  // Letting the timer drop the protection would "create a temporary hole in
  // edge protection" and "automatically force a qualifying shallow impact to
  // become a fall", both of which §12 forbids by name. So a suppressed contact
  // still keeps the player on the road and still removes the outward velocity;
  // what it does not do is apply the inward impulse or the speed penalty a
  // second time for the same contact episode.
  if (suppressionRemainingSeconds > 0) {
    const heldTangential = tangential;
    return {
      held: true,
      impulseApplied: false,
      reason: 'held-without-impulse',
      lateralMetres: safeLateral,
      speedMetresPerSecond: Math.abs(heldTangential),
      // Travelling exactly along the edge: no outward component left, and no
      // inward one either.
      headingOffsetRadians: heldTangential >= 0 ? 0 : Math.PI,
      suppressionSeconds: suppressionRemainingSeconds,
      impact,
    };
  }

  // The response. Tangential speed is kept almost entirely, the outward
  // component is discarded, and a small fraction of it comes back inward so
  // the player is nudged off the lip rather than left scraping along it.
  const retainedTangential = tangential * config.tangentialRetention;
  const inward = outward * config.inwardDeflectionRatio;
  const newSpeed = Math.hypot(retainedTangential, inward);

  // Heading from the two components. Inverting the lateral convention:
  // lateralVelocity = -speed * sin(theta), and we want the lateral velocity to
  // point INWARD, which is -outwardSign.
  const headingOut =
    newSpeed < NEGLIGIBLE_SPEED_METRES_PER_SECOND
      ? headingOffsetRadians
      : Math.atan2(outwardSign * inward, retainedTangential);

  return {
    held: true,
    impulseApplied: true,
    reason: 'deflected',
    lateralMetres: safeLateral,
    speedMetresPerSecond: newSpeed,
    headingOffsetRadians: headingOut,
    suppressionSeconds: config.suppressionSeconds,
    impact,
  };
}
