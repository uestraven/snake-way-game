/**
 * Per-chunk curvature and pitch profiles (micro scale, M1 section 7).
 *
 * M0 generated each chunk's shape from hashes of (seed, chunk index), with the
 * values at a shared boundary hashed identically by both neighbours so that
 * continuity held without either chunk consulting the other. That worked, and
 * it produced locally valid road with no global structure at all -- which is
 * exactly the problem M1 exists to fix, and the reason the owner reported the
 * route was "too spread apart for jumping between sections to matter".
 *
 * M1 keeps the representation and replaces the source. Curvature and pitch are
 * now *samples of continuous functions of global station*
 * (`Formations.curvatureAtStation`, `Formations.pitchAtStation`), which are
 * themselves driven by the meso formation occupying the station and the macro
 * region occupying the formation. Three consequences, all of them wanted:
 *
 *  - **Boundary continuity is structural.** Chunk i's last keyframe and chunk
 *    i+1's first keyframe are the same function evaluated at the same station,
 *    so they agree bit-for-bit without a shared hash. `boundaryCurvature` and
 *    `boundaryPitchRadians` are gone, and with them the M0 constraint that
 *    chunk boundaries had to be comparatively gentle
 *    (`BOUNDARY_CURVATURE_FRACTION`). A hairpin may now sit on a boundary.
 *  - **The yaw budget solver is gone.** M0 enforced a per-chunk yaw cap by
 *    binary-searching a shrink factor on interior keyframes. The formation
 *    templates respect their own radius limits by construction, so there is
 *    nothing left to solve; the cap survives as an assertion in the validator
 *    rather than a correction applied during generation.
 *  - **O(1) is preserved.** Evaluating the formation at a station is a hash
 *    plus arithmetic. No chunk, region or formation is generated in order to
 *    generate another (ADR-0002 still holds, one level up).
 *
 * Why keep piecewise-linear keyframes at all, rather than integrating the
 * continuous curvature directly? Because the keyframe form has an exact yaw
 * integral -- curvature piecewise linear in station means yaw is piecewise
 * quadratic and can be written down. The sampled interpolant IS the definition
 * of the road's curvature, so nothing is approximated twice: the road is the
 * interpolant, not the function it was sampled from.
 */

import type { RouteConfig } from '../config/GameConfig.js';
import type { UnitSpeedCurve } from './ArcLength.js';
import { curvatureAtStation, pitchAtStation } from './Formations.js';

export interface Keyframe {
  /** Station within the chunk, metres. */
  readonly stationMetres: number;
  readonly value: number;
}

export interface ChunkProfile {
  readonly chunkIndex: number;
  readonly lengthMetres: number;
  /** Curvature (radians of yaw per metre of arc length). Piecewise linear. */
  readonly curvatureKeyframes: readonly Keyframe[];
  /** Pitch (radians). Piecewise linear. */
  readonly pitchKeyframes: readonly Keyframe[];
  /** Exact prefix integral of curvature at each curvature keyframe. */
  readonly yawPrefixRadians: readonly number[];
  /** Total signed yaw change across the chunk. */
  readonly totalYawChangeRadians: number;
}

/**
 * Spacing of curvature/pitch samples within a chunk, metres.
 *
 * 100 m gives 20 segments per 2 km chunk. The bound that matters is how well
 * the piecewise-linear interpolant tracks the tightest formation: a 20 m
 * radius hairpin turns 5 radians over 100 m, so a 100 m sample spacing would
 * describe it with two samples and lose its shape entirely. Tight formations
 * are therefore sampled more finely -- see `sampleSpacingFor`.
 */
const BASE_SAMPLE_SPACING_METRES = 100;

/**
 * Per-chunk yaw advisory, radians.
 *
 * No longer enforced during generation (the formations respect their own radius
 * limits), but still asserted by the offline validator, because a chunk that
 * turns much more than this is a sign that a formation template is wrong rather
 * than tight. A 20 m radius hairpin legitimately turns pi radians inside one
 * chunk, so the advisory is well above M0's 3.2.
 */
export const MAX_YAW_CHANGE_PER_CHUNK_RADIANS = 12;

/**
 * Sample spacing fine enough to resolve the curvature actually present.
 *
 * Chosen so that no single segment turns more than ~0.25 rad: at curvature k
 * the spacing must satisfy `k * spacing <= 0.25`. Sampling the curvature at a
 * coarse probe first, then refining, keeps straight road cheap (20 samples per
 * chunk) and tight road accurate (up to 400).
 */
export function sampleSpacingFor(peakCurvature: number): number {
  const magnitude = Math.abs(peakCurvature);
  if (magnitude <= 1e-9) {
    return BASE_SAMPLE_SPACING_METRES;
  }
  return Math.min(BASE_SAMPLE_SPACING_METRES, Math.max(5, 0.25 / magnitude));
}

/** Exact prefix integrals of a piecewise-linear profile (trapezoid is exact). */
function prefixIntegral(keyframes: readonly Keyframe[]): number[] {
  const prefix: number[] = [0];
  for (let i = 1; i < keyframes.length; i += 1) {
    const a = keyframes[i - 1];
    const b = keyframes[i];
    if (a === undefined || b === undefined) {
      throw new Error('prefixIntegral: sparse keyframes');
    }
    const previous = prefix[i - 1];
    if (previous === undefined) {
      throw new Error('prefixIntegral: sparse prefix');
    }
    prefix.push(previous + ((a.value + b.value) / 2) * (b.stationMetres - a.stationMetres));
  }
  return prefix;
}

/** Total |integral| of a piecewise-linear profile, treating sign changes exactly. */
function totalAbsoluteIntegral(keyframes: readonly Keyframe[]): number {
  let total = 0;
  for (let i = 1; i < keyframes.length; i += 1) {
    const a = keyframes[i - 1];
    const b = keyframes[i];
    if (a === undefined || b === undefined) {
      throw new Error('totalAbsoluteIntegral: sparse keyframes');
    }
    const span = b.stationMetres - a.stationMetres;
    if (span <= 0) {
      continue;
    }
    if (a.value === 0 || b.value === 0 || a.value > 0 === b.value > 0) {
      total += Math.abs((a.value + b.value) / 2) * span;
    } else {
      // The segment crosses zero; integrate each side separately.
      const crossing = (span * Math.abs(a.value)) / (Math.abs(a.value) + Math.abs(b.value));
      total += (Math.abs(a.value) / 2) * crossing;
      total += (Math.abs(b.value) / 2) * (span - crossing);
    }
  }
  return total;
}

/**
 * Builds the curvature and pitch profiles for one chunk.
 *
 * O(1) in the chunk index: nothing about any other chunk is consulted. The
 * keyframes are samples of the continuous formation functions, so the first
 * and last keyframe of adjacent chunks are the same function at the same
 * station and agree exactly.
 */
export function generateChunkProfile(
  worldSeedWord: number,
  chunkIndex: number,
  route: RouteConfig,
): ChunkProfile {
  const length = route.chunkLengthMetres;
  const chunkStart = chunkIndex * length;

  // Probe the curvature coarsely to find how finely this chunk needs sampling.
  // A straight chunk gets 20 samples; a hairpin gets a few hundred.
  let peak = 0;
  const probeCount = 16;
  for (let i = 0; i <= probeCount; i += 1) {
    const station = chunkStart + (length * i) / probeCount;
    peak = Math.max(peak, Math.abs(curvatureAtStation(worldSeedWord, station, route)));
  }
  const spacing = sampleSpacingFor(peak);
  const segments = Math.max(2, Math.ceil(length / spacing));

  const curvatureKeyframes: Keyframe[] = [];
  const pitchKeyframes: Keyframe[] = [];
  for (let i = 0; i <= segments; i += 1) {
    // Compute the local station first and add it to the chunk start, so the
    // endpoints are exactly 0 and `length` and the global station of a shared
    // boundary is exactly the same number from either side.
    const localStation = (length * i) / segments;
    const globalStation = chunkStart + localStation;
    curvatureKeyframes.push({
      stationMetres: localStation,
      value: curvatureAtStation(worldSeedWord, globalStation, route),
    });
    pitchKeyframes.push({
      stationMetres: localStation,
      value: pitchAtStation(worldSeedWord, globalStation, route),
    });
  }

  const yawPrefixRadians = prefixIntegral(curvatureKeyframes);
  const totalYawChangeRadians = yawPrefixRadians[yawPrefixRadians.length - 1] ?? 0;

  return {
    chunkIndex,
    lengthMetres: length,
    curvatureKeyframes,
    pitchKeyframes,
    yawPrefixRadians,
    totalYawChangeRadians,
  };
}

/** Total absolute yaw turned inside a chunk. Used by the validator. */
export function absoluteYawChangeRadians(profile: ChunkProfile): number {
  return totalAbsoluteIntegral(profile.curvatureKeyframes);
}

/**
 * Index of the keyframe segment containing a local station.
 *
 * Keyframes are uniformly spaced by construction, so this is arithmetic rather
 * than a search. M0 scanned linearly because there were only three to five
 * keyframes; a tightly sampled chunk now has up to 400, and this function is
 * called from the collision inner loop.
 */
function findSegment(keyframes: readonly Keyframe[], stationMetres: number): number {
  const count = keyframes.length;
  if (count < 2) {
    return 0;
  }
  const last = keyframes[count - 1];
  const first = keyframes[0];
  if (first === undefined || last === undefined) {
    return 0;
  }
  const span = last.stationMetres - first.stationMetres;
  if (span <= 0) {
    return 0;
  }
  const fraction = (stationMetres - first.stationMetres) / span;
  const index = Math.floor(fraction * (count - 1));
  return Math.min(count - 2, Math.max(0, index));
}

function evaluatePiecewiseLinear(keyframes: readonly Keyframe[], stationMetres: number): number {
  const index = findSegment(keyframes, stationMetres);
  const a = keyframes[index];
  const b = keyframes[index + 1];
  if (a === undefined || b === undefined) {
    throw new Error('evaluatePiecewiseLinear: sparse keyframes');
  }
  const span = b.stationMetres - a.stationMetres;
  if (span <= 0) {
    return a.value;
  }
  const t = (stationMetres - a.stationMetres) / span;
  // Return the endpoint values bit-exactly, so that a query at a chunk
  // boundary yields exactly the shared boundary value.
  if (t <= 0) {
    return a.value;
  }
  if (t >= 1) {
    return b.value;
  }
  return a.value + (b.value - a.value) * t;
}

export function curvatureAtLocalStation(profile: ChunkProfile, localStationMetres: number): number {
  return evaluatePiecewiseLinear(profile.curvatureKeyframes, localStationMetres);
}

export function pitchAtLocalStation(profile: ChunkProfile, localStationMetres: number): number {
  return evaluatePiecewiseLinear(profile.pitchKeyframes, localStationMetres);
}

/**
 * Yaw relative to the chunk's start yaw, in radians.
 *
 * Exact, not numerically integrated: curvature is piecewise linear in station,
 * so its integral is piecewise quadratic and can be written down.
 */
export function yawAtLocalStation(profile: ChunkProfile, localStationMetres: number): number {
  const index = findSegment(profile.curvatureKeyframes, localStationMetres);
  const a = profile.curvatureKeyframes[index];
  const b = profile.curvatureKeyframes[index + 1];
  const prefix = profile.yawPrefixRadians[index];
  if (a === undefined || b === undefined || prefix === undefined) {
    throw new Error('yawAtLocalStation: sparse keyframes');
  }
  const span = b.stationMetres - a.stationMetres;
  const d = Math.min(span, Math.max(0, localStationMetres - a.stationMetres));
  if (span <= 0) {
    return prefix;
  }
  const slope = (b.value - a.value) / span;
  return prefix + a.value * d + 0.5 * slope * d * d;
}

/** Adapts a chunk profile to the integrator's curve interface. */
export function chunkProfileAsCurve(profile: ChunkProfile): UnitSpeedCurve {
  return {
    yawRadiansAt: (s) => yawAtLocalStation(profile, s),
    pitchRadiansAt: (s) => pitchAtLocalStation(profile, s),
  };
}
