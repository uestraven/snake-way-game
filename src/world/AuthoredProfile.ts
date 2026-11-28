/**
 * Authored route geometry: a hand-written curvature/pitch profile over a span
 * of arc length, sliced into the same fixed-length chunks the procedural
 * generator produces.
 *
 * This exists for the M0.1 developer speed fixtures. It is deliberately built
 * on `ChunkProfile`, so an authored fixture goes through exactly the same
 * integration, chunking, caching, frame composition and collision code as the
 * procedurally generated route. Nothing here is part of the production world.
 *
 * Continuity: a chunk's keyframes are the global keyframes clipped to that
 * chunk's station span, with the span endpoints evaluated from the global
 * piecewise-linear profile. Adjacent chunks therefore agree exactly on their
 * shared boundary value without consulting each other, which is the same
 * property the procedural generator gets from hashing (see ADR-0002).
 */

import type { Keyframe } from './RouteProfile.js';
import type { ChunkProfile } from './RouteProfile.js';

export interface AuthoredProfile {
  /** Curvature keyframes over GLOBAL station, radians of yaw per metre. */
  readonly curvatureKeyframes: readonly Keyframe[];
  /** Pitch keyframes over GLOBAL station, radians. */
  readonly pitchKeyframes: readonly Keyframe[];
  readonly totalLengthMetres: number;
}

function evaluate(keyframes: readonly Keyframe[], stationMetres: number): number {
  if (keyframes.length === 0) {
    return 0;
  }
  const first = keyframes[0];
  const last = keyframes[keyframes.length - 1];
  if (first === undefined || last === undefined) {
    return 0;
  }
  if (stationMetres <= first.stationMetres) {
    return first.value;
  }
  if (stationMetres >= last.stationMetres) {
    return last.value;
  }
  for (let i = 1; i < keyframes.length; i += 1) {
    const a = keyframes[i - 1];
    const b = keyframes[i];
    if (a === undefined || b === undefined) {
      continue;
    }
    if (stationMetres <= b.stationMetres) {
      const span = b.stationMetres - a.stationMetres;
      if (span <= 0) {
        return b.value;
      }
      const t = (stationMetres - a.stationMetres) / span;
      if (t <= 0) {
        return a.value;
      }
      if (t >= 1) {
        return b.value;
      }
      return a.value + (b.value - a.value) * t;
    }
  }
  return last.value;
}

/** Clips a global keyframe list to [from, to], expressed relative to `from`. */
function clipToSpan(
  keyframes: readonly Keyframe[],
  fromStation: number,
  toStation: number,
): Keyframe[] {
  const clipped: Keyframe[] = [{ stationMetres: 0, value: evaluate(keyframes, fromStation) }];
  for (const keyframe of keyframes) {
    if (keyframe.stationMetres > fromStation && keyframe.stationMetres < toStation) {
      clipped.push({
        stationMetres: keyframe.stationMetres - fromStation,
        value: keyframe.value,
      });
    }
  }
  clipped.push({
    stationMetres: toStation - fromStation,
    value: evaluate(keyframes, toStation),
  });
  return clipped;
}

function prefixIntegral(keyframes: readonly Keyframe[]): number[] {
  const prefix: number[] = [0];
  for (let i = 1; i < keyframes.length; i += 1) {
    const a = keyframes[i - 1];
    const b = keyframes[i];
    const previous = prefix[i - 1];
    if (a === undefined || b === undefined || previous === undefined) {
      throw new Error('prefixIntegral: sparse keyframes');
    }
    prefix.push(previous + ((a.value + b.value) / 2) * (b.stationMetres - a.stationMetres));
  }
  return prefix;
}

/**
 * Builds a deterministic chunk-profile provider for an authored profile.
 *
 * The provider is total: chunk indices past the authored span produce straight,
 * level road, so a fixture never fails to generate a chunk the renderer asks
 * for.
 */
export function authoredProfileProvider(
  profile: AuthoredProfile,
  chunkLengthMetres: number,
): (chunkIndex: number) => ChunkProfile {
  return (chunkIndex: number): ChunkProfile => {
    const from = chunkIndex * chunkLengthMetres;
    const to = from + chunkLengthMetres;
    const curvatureKeyframes = clipToSpan(profile.curvatureKeyframes, from, to);
    const pitchKeyframes = clipToSpan(profile.pitchKeyframes, from, to);
    const yawPrefixRadians = prefixIntegral(curvatureKeyframes);
    return {
      chunkIndex,
      lengthMetres: chunkLengthMetres,
      curvatureKeyframes,
      pitchKeyframes,
      yawPrefixRadians,
      totalYawChangeRadians: yawPrefixRadians[yawPrefixRadians.length - 1] ?? 0,
    };
  };
}

// ---------------------------------------------------------------------------
// Segment authoring
// ---------------------------------------------------------------------------

export type AuthoredSegment =
  | { readonly kind: 'straight'; readonly lengthMetres: number }
  | {
      readonly kind: 'curve';
      readonly lengthMetres: number;
      readonly radiusMetres: number;
      /** +1 turns left, -1 turns right. */
      readonly direction: 1 | -1;
    }
  | {
      readonly kind: 'grade';
      readonly lengthMetres: number;
      /** Peak longitudinal grade, dy/ds. Positive climbs. */
      readonly grade: number;
    };

/**
 * Converts a segment list into an authored profile.
 *
 * Curves ramp curvature in over the first quarter of the segment, hold it for
 * the middle half, and ramp out over the last quarter — a linear-curvature
 * transition, which is the same shape the procedural generator uses and keeps
 * curvature continuous everywhere. Grades do the same with pitch.
 */
export function profileFromSegments(segments: readonly AuthoredSegment[]): AuthoredProfile {
  const curvatureKeyframes: Keyframe[] = [{ stationMetres: 0, value: 0 }];
  const pitchKeyframes: Keyframe[] = [{ stationMetres: 0, value: 0 }];
  let station = 0;

  for (const segment of segments) {
    const start = station;
    const end = station + segment.lengthMetres;
    const rampIn = start + segment.lengthMetres * 0.25;
    const rampOut = start + segment.lengthMetres * 0.75;

    if (segment.kind === 'curve') {
      const curvature = (segment.direction * 1) / segment.radiusMetres;
      curvatureKeyframes.push({ stationMetres: start, value: 0 });
      curvatureKeyframes.push({ stationMetres: rampIn, value: curvature });
      curvatureKeyframes.push({ stationMetres: rampOut, value: curvature });
      curvatureKeyframes.push({ stationMetres: end, value: 0 });
      pitchKeyframes.push({ stationMetres: end, value: 0 });
    } else if (segment.kind === 'grade') {
      const pitch = Math.atan(segment.grade);
      pitchKeyframes.push({ stationMetres: start, value: 0 });
      pitchKeyframes.push({ stationMetres: rampIn, value: pitch });
      pitchKeyframes.push({ stationMetres: rampOut, value: pitch });
      pitchKeyframes.push({ stationMetres: end, value: 0 });
      curvatureKeyframes.push({ stationMetres: end, value: 0 });
    } else {
      curvatureKeyframes.push({ stationMetres: end, value: 0 });
      pitchKeyframes.push({ stationMetres: end, value: 0 });
    }

    station = end;
  }

  return {
    curvatureKeyframes,
    pitchKeyframes,
    totalLengthMetres: station,
  };
}
