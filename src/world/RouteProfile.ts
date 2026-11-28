/**
 * Procedural generation of the route's *shape*, as curvature and pitch
 * profiles expressed per unit of arc length.
 *
 * Why a curvature profile rather than a spline through control points
 * (Catmull-Rom, cubic Hermite, Bezier):
 *
 *  - Arc length. The curvature profile's independent variable *is* arc length,
 *    so station is exact by definition. A spline's natural parameter is not
 *    arc length, so every distance query would need a per-segment lookup table
 *    plus root finding, and chunk start stations would have to be accumulated
 *    from chunk 0 — which is exactly the O(n) reconstruction we have to avoid
 *    over 500,000 chunks.
 *  - Curvature constraints. The design needs a hard minimum turn radius (so
 *    that the road stays traversable at speed). Here that is a clamp on a
 *    generated number. With control points it is an emergent property that can
 *    only be checked after the fact.
 *  - Chunk reconstruction. Boundary curvature and pitch are *stateless hashes*
 *    of (world seed, chunk index), so chunk i and chunk i+1 independently agree
 *    on the values they share. No neighbour needs to be generated to make a
 *    chunk continuous.
 *  - Long-distance stability. Nothing is accumulated over the whole route.
 *
 * The cost of this choice is that world *position* must be integrated from the
 * tangent, so absolute world position is only available by dead reckoning.
 * That is acceptable because absolute world position is never needed: chunks
 * are placed relative to a nearby anchor chunk (see FloatingOrigin), and the
 * authoritative journey coordinate is station, not position.
 *
 * Continuity achieved: position C0, tangent C1 (yaw is the integral of a
 * continuous curvature), curvature C0 across chunk boundaries. There is no
 * curvature discontinuity anywhere on the route, so the road has no visible
 * kinks.
 */

import type { RouteConfig } from '../config/GameConfig.js';
import { createChunkRng, hashUnitScalar } from '../core/Rng.js';
import type { UnitSpeedCurve } from './ArcLength.js';

const PURPOSE_BOUNDARY_CURVATURE = 0x101;
const PURPOSE_BOUNDARY_PITCH = 0x102;
const PURPOSE_INTERIOR_CURVATURE = 0x201;
const PURPOSE_INTERIOR_PITCH = 0x202;

/** Half-turn per chunk. Keeps the road snake-like without spiralling. */
export const MAX_YAW_CHANGE_PER_CHUNK_RADIANS = 3.2;

/**
 * Boundary curvature is capped well below the interior maximum.
 *
 * Reason: the yaw budget is enforced by shrinking a chunk's INTERIOR keyframes,
 * because the boundary values are shared with the neighbouring chunk and
 * cannot be touched without breaking continuity. A boundary curvature of
 * 1/95 m ramping across most of a 2 km chunk would contribute ~11 radians on
 * its own, which no amount of interior shrinking could offset. With this cap
 * the two boundaries together contribute at most
 * `fraction / minimumCurveRadius / 2 * chunkLength` radians, which is below
 * the budget, so the budget is always satisfiable.
 *
 * Consequence: tight curves occur in chunk interiors, and chunk boundaries are
 * always comparatively gentle. That is invisible in play but is a real
 * constraint on the generator and is recorded here deliberately.
 */
export const BOUNDARY_CURVATURE_FRACTION = 0.25;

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
 * Maps a uniform value in [0, 1) onto [-1, 1], biased toward zero.
 *
 * A high exponent produces mostly-straight road with occasional strong curves,
 * which is both what Snake Way looks like and what makes the road readable.
 */
function shapeSigned(unit: number, exponent: number): number {
  const raw = unit * 2 - 1;
  const sign = raw < 0 ? -1 : 1;
  return sign * Math.pow(Math.abs(raw), exponent);
}

/** Curvature at the boundary *before* chunk `chunkIndex`. Stateless and O(1). */
export function boundaryCurvature(
  worldSeedWord: number,
  chunkIndex: number,
  route: RouteConfig,
): number {
  const maxCurvature = BOUNDARY_CURVATURE_FRACTION / route.minimumCurveRadiusMetres;
  const unit = hashUnitScalar(worldSeedWord, chunkIndex, PURPOSE_BOUNDARY_CURVATURE);
  return shapeSigned(unit, 2) * maxCurvature;
}

/**
 * Upper bound on the yaw change the two shared boundary values can contribute
 * to one chunk. Used by the budget solver and asserted by the tests.
 */
export function maximumBoundaryYawContributionRadians(route: RouteConfig): number {
  return (
    ((BOUNDARY_CURVATURE_FRACTION / route.minimumCurveRadiusMetres) * route.chunkLengthMetres) / 2
  );
}

/** Pitch at the boundary *before* chunk `chunkIndex`. Stateless and O(1). */
export function boundaryPitchRadians(
  worldSeedWord: number,
  chunkIndex: number,
  route: RouteConfig,
): number {
  const unit = hashUnitScalar(worldSeedWord, chunkIndex, PURPOSE_BOUNDARY_PITCH);
  return Math.atan(shapeSigned(unit, 3) * route.maximumGrade);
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

function scaleInterior(keyframes: readonly Keyframe[], factor: number): Keyframe[] {
  return keyframes.map((keyframe, index) =>
    index === 0 || index === keyframes.length - 1
      ? keyframe
      : { stationMetres: keyframe.stationMetres, value: keyframe.value * factor },
  );
}

/**
 * Builds the curvature and pitch profiles for one chunk.
 *
 * O(1) in the chunk index: nothing about any other chunk is consulted.
 */
export function generateChunkProfile(
  worldSeedWord: number,
  chunkIndex: number,
  route: RouteConfig,
): ChunkProfile {
  const length = route.chunkLengthMetres;
  const maxCurvature = 1 / route.minimumCurveRadiusMetres;

  const curvatureRng = createChunkRng(worldSeedWord, chunkIndex, PURPOSE_INTERIOR_CURVATURE);
  const pitchRng = createChunkRng(worldSeedWord, chunkIndex, PURPOSE_INTERIOR_PITCH);

  const interiorStations = (rng: ReturnType<typeof createChunkRng>, count: number): number[] => {
    const fractions: number[] = [];
    for (let i = 0; i < count; i += 1) {
      fractions.push(rng.nextRange(0.12, 0.88));
    }
    fractions.sort((a, b) => a - b);
    return fractions.map((f) => f * length);
  };

  const curvatureCount = curvatureRng.nextInt(3) + 1;
  const curvatureStations = interiorStations(curvatureRng, curvatureCount);
  let curvatureKeyframes: Keyframe[] = [
    { stationMetres: 0, value: boundaryCurvature(worldSeedWord, chunkIndex, route) },
    ...curvatureStations.map((stationMetres) => ({
      stationMetres,
      value: shapeSigned(curvatureRng.nextFloat(), 2.2) * maxCurvature,
    })),
    { stationMetres: length, value: boundaryCurvature(worldSeedWord, chunkIndex + 1, route) },
  ];

  // Enforce the per-chunk yaw budget by shrinking the interior keyframes.
  // Binary search keeps this deterministic and independent of chunk order.
  if (totalAbsoluteIntegral(curvatureKeyframes) > MAX_YAW_CHANGE_PER_CHUNK_RADIANS) {
    let low = 0;
    let high = 1;
    for (let iteration = 0; iteration < 24; iteration += 1) {
      const mid = (low + high) / 2;
      if (
        totalAbsoluteIntegral(scaleInterior(curvatureKeyframes, mid)) >
        MAX_YAW_CHANGE_PER_CHUNK_RADIANS
      ) {
        high = mid;
      } else {
        low = mid;
      }
    }
    curvatureKeyframes = scaleInterior(curvatureKeyframes, low);
  }

  const pitchCount = pitchRng.nextInt(3);
  const pitchStations = interiorStations(pitchRng, pitchCount);
  const pitchKeyframes: Keyframe[] = [
    { stationMetres: 0, value: boundaryPitchRadians(worldSeedWord, chunkIndex, route) },
    ...pitchStations.map((stationMetres) => ({
      stationMetres,
      value: Math.atan(shapeSigned(pitchRng.nextFloat(), 1.6) * route.maximumGrade),
    })),
    { stationMetres: length, value: boundaryPitchRadians(worldSeedWord, chunkIndex + 1, route) },
  ];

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

function findSegment(keyframes: readonly Keyframe[], stationMetres: number): number {
  // Keyframe counts are tiny (3..5), so a linear scan beats a binary search.
  for (let i = keyframes.length - 2; i >= 0; i -= 1) {
    const keyframe = keyframes[i];
    if (keyframe !== undefined && stationMetres >= keyframe.stationMetres) {
      return i;
    }
  }
  return 0;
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
