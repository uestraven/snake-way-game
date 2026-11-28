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
  type ProgressionConfig,
} from '../config/GameConfig.js';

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
  const xp = Math.max(0, experienceMetres);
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
