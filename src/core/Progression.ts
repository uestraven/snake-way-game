/**
 * Experimental running progression (M0.2 §4).
 *
 * The rule the design needs (R08) is that running experience and the physical
 * improvement it buys survive a failed attempt, and that experience is earned
 * only by actually running. This module is the pure arithmetic of that; the
 * eligibility decision lives in `PlayerPhysics`, next to the movement it
 * describes.
 *
 * Formula:
 *
 *     maxRunSpeed(xp) = min(cap, base * (1 + xp / scale) ^ exponent)
 *
 * Properties that matter:
 *  - Monotonic and continuous. Every eligible metre makes you measurably
 *    faster; there are no tiers or thresholds to farm.
 *  - Diminishing returns (exponent 0.5). Doubling the speed costs three times
 *    the scale, then eight times, then fifteen — so late gains are earned over
 *    the long haul rather than in the first hour.
 *  - Unbounded in principle, capped in practice. The cap is a prototype safety
 *    rail, not a balance decision.
 *
 * This is a prototype. The production curve, the cap and the journey duration
 * are explicitly not being decided in M0.2.
 */

import {
  PRODUCTION_MAX_RUN_SPEED_METRES_PER_SECOND,
  type ProgressionAnchor,
  type ProgressionConfig,
} from '../config/GameConfig.js';

/**
 * Interpolates the anchor curve at a distance: piecewise linear in DISTANCE.
 *
 * The first attempt interpolated linearly in `log(1 + distance)`, reasoning
 * that the anchors span three orders of magnitude so log spacing would keep
 * the rate of improvement perceptible at every scale. That is true in the
 * middle and catastrophic at the start: `log1p` has infinite slope at zero, so
 * the 0..100 km interval delivered most of its 30 -> 50 m/s gain almost
 * immediately. Measured: 120 metres of running granted 38.1 m/s. A test
 * noticed, because it asserted a jump's horizontal velocity equalled the
 * grounded speed and the target had moved underneath it.
 *
 * Piecewise linear in distance is the natural reading of a table of anchors,
 * and the anchors are ALREADY spaced logarithmically, so the curve as a whole
 * still improves perceptibly at every scale. It is monotonic and continuous
 * -- no thresholds, no sudden upgrades, which section 10 requires -- with
 * slope changes only at the anchors, which is what an anchor is.
 */
function interpolateAnchors(distanceMetres: number, anchors: readonly ProgressionAnchor[]): number {
  const first = anchors[0];
  const last = anchors[anchors.length - 1];
  if (first === undefined || last === undefined) {
    return 0;
  }
  const d = Math.max(0, distanceMetres);
  if (d <= first.distanceMetres) {
    return first.speedMetresPerSecond;
  }
  if (d >= last.distanceMetres) {
    return last.speedMetresPerSecond;
  }
  for (let i = 1; i < anchors.length; i += 1) {
    const a = anchors[i - 1];
    const b = anchors[i];
    if (a === undefined || b === undefined || d > b.distanceMetres) {
      continue;
    }
    const span = b.distanceMetres - a.distanceMetres;
    if (span <= 0) {
      return b.speedMetresPerSecond;
    }
    const t = (d - a.distanceMetres) / span;
    return a.speedMetresPerSecond + (b.speedMetresPerSecond - a.speedMetresPerSecond) * t;
  }
  return last.speedMetresPerSecond;
}

/**
 * The ceiling this configuration may actually reach.
 *
 * M1 section 5: 100 m/s is the maximum for normal gameplay, and no ordinary
 * progression configuration may exceed it. Enforcing it here rather than
 * trusting each config means a typo in a number cannot raise the ceiling --
 * only the explicit developer flag can, and only developer code sets it.
 */
export function effectiveSpeedCeiling(config: ProgressionConfig): number {
  if (config.developerExperimentAboveCap === true) {
    return config.maximumRunSpeedMetresPerSecond;
  }
  return Math.min(
    config.maximumRunSpeedMetresPerSecond,
    PRODUCTION_MAX_RUN_SPEED_METRES_PER_SECOND,
  );
}

/** Maximum running speed for a given experience total, metres per second. */
export function maxRunSpeedForExperience(
  experienceMetres: number,
  config: ProgressionConfig,
): number {
  if (!config.enabled) {
    return config.baseRunSpeedMetresPerSecond;
  }
  const xp = Math.max(0, experienceMetres) * (config.distanceMultiplier ?? 1);
  if (config.anchors !== undefined && config.anchors.length > 0) {
    return Math.min(effectiveSpeedCeiling(config), interpolateAnchors(xp, config.anchors));
  }
  const scale = Math.max(1e-6, config.experienceScaleMetres);
  const multiplier = Math.pow(1 + xp / scale, config.growthExponent);
  return Math.min(effectiveSpeedCeiling(config), config.baseRunSpeedMetresPerSecond * multiplier);
}

/**
 * Experience required to reach a given maximum running speed, metres.
 *
 * The inverse of the above. Used by the developer panel (to show what a target
 * speed would cost) and by the tests (to assert the curve's shape without
 * hard-coding numbers).
 */
export function experienceForMaxRunSpeed(
  targetSpeedMetresPerSecond: number,
  config: ProgressionConfig,
): number {
  const base = config.baseRunSpeedMetresPerSecond;
  if (targetSpeedMetresPerSecond <= base) {
    return 0;
  }
  const capped = Math.min(targetSpeedMetresPerSecond, effectiveSpeedCeiling(config));
  if (config.anchors !== undefined && config.anchors.length > 0) {
    // Invert the anchor curve: find the bracketing pair and undo the
    // log-space interpolation.
    const anchors = config.anchors;
    for (let i = 1; i < anchors.length; i += 1) {
      const a = anchors[i - 1];
      const b = anchors[i];
      if (a === undefined || b === undefined || capped > b.speedMetresPerSecond) {
        continue;
      }
      const speedSpan = b.speedMetresPerSecond - a.speedMetresPerSecond;
      if (speedSpan <= 0) {
        return a.distanceMetres / (config.distanceMultiplier ?? 1);
      }
      const t = (capped - a.speedMetresPerSecond) / speedSpan;
      const distance = a.distanceMetres + (b.distanceMetres - a.distanceMetres) * t;
      return distance / (config.distanceMultiplier ?? 1);
    }
    const last = anchors[anchors.length - 1];
    return (last?.distanceMetres ?? 0) / (config.distanceMultiplier ?? 1);
  }
  const multiplier = capped / base;
  return (Math.pow(multiplier, 1 / config.growthExponent) - 1) * config.experienceScaleMetres;
}

/** Converts eligible running metres into experience. */
export function experienceFromEligibleMetres(
  eligibleMetres: number,
  config: ProgressionConfig,
): number {
  if (!config.enabled || eligibleMetres <= 0) {
    return 0;
  }
  return eligibleMetres * config.experienceGainMultiplier;
}

/** Progress toward the configured cap, 0..1. Purely for display. */
export function progressTowardCap(experienceMetres: number, config: ProgressionConfig): number {
  const span = effectiveSpeedCeiling(config) - config.baseRunSpeedMetresPerSecond;
  if (span <= 0) {
    return 1;
  }
  const current = maxRunSpeedForExperience(experienceMetres, config);
  return Math.min(1, Math.max(0, (current - config.baseRunSpeedMetresPerSecond) / span));
}
