/**
 * Arc-length coordinates.
 *
 * The route is parameterised *by arc length itself*: the generator's
 * independent variable `s` ("station") is distance along the centreline in
 * metres, and the tangent is constructed as a unit vector, so
 * |dP/ds| = 1 exactly. Two consequences matter:
 *
 *  1. No spline-parameter-to-arc-length inversion is ever needed. There is no
 *     lookup table, no Newton iteration, and no accumulated arc-length error
 *     over 1e9 metres.
 *  2. Chunks have an exact, identical arc length by construction, so
 *     `chunkIndex = floor(station / chunkLengthMetres)` is an O(1) seek to any
 *     station on the route. Chunk 500,000 can be built without ever touching
 *     chunk 0.
 *
 * Positions still have to be integrated from the tangent. That integration is
 * done here with composite Simpson's rule, which is exact for the cubic terms
 * and converges as O(h^4).
 */

import type { Vector3Like } from './Frames.js';
import { tangent } from './Frames.js';

/** A curve described by its yaw and pitch as functions of arc length. */
export interface UnitSpeedCurve {
  /** Yaw in radians at the given station (metres). */
  yawRadiansAt(stationMetres: number): number;
  /** Pitch in radians at the given station (metres). */
  pitchRadiansAt(stationMetres: number): number;
}

export interface ChunkStation {
  readonly chunkIndex: number;
  readonly localStationMetres: number;
}

/**
 * O(1) mapping from a global station to (chunk index, station within chunk).
 *
 * The caller is responsible for clamping `stationMetres` into the route; this
 * function does not know the route length.
 */
export function stationToChunk(stationMetres: number, chunkLengthMetres: number): ChunkStation {
  const chunkIndex = Math.floor(stationMetres / chunkLengthMetres);
  return {
    chunkIndex,
    localStationMetres: stationMetres - chunkIndex * chunkLengthMetres,
  };
}

export function chunkStartStationMetres(chunkIndex: number, chunkLengthMetres: number): number {
  return chunkIndex * chunkLengthMetres;
}

/**
 * Integrates the position offset along `curve` from `fromStation` to
 * `toStation` using composite Simpson's rule.
 *
 * `subdivisions` is the number of Simpson panels; each panel uses three
 * tangent evaluations, so the cost is 2 * subdivisions + 1 evaluations.
 */
export function integrateOffset(
  curve: UnitSpeedCurve,
  fromStationMetres: number,
  toStationMetres: number,
  subdivisions: number,
): Vector3Like {
  if (subdivisions < 1 || !Number.isInteger(subdivisions)) {
    throw new Error(
      `integrateOffset: subdivisions must be a positive integer, got ${subdivisions}`,
    );
  }
  const span = toStationMetres - fromStationMetres;
  if (span === 0) {
    return { x: 0, y: 0, z: 0 };
  }
  const panel = span / subdivisions;
  let x = 0;
  let y = 0;
  let z = 0;

  for (let i = 0; i < subdivisions; i += 1) {
    const a = fromStationMetres + panel * i;
    const m = a + panel * 0.5;
    const b = a + panel;
    const ta = tangent(curve.yawRadiansAt(a), curve.pitchRadiansAt(a));
    const tm = tangent(curve.yawRadiansAt(m), curve.pitchRadiansAt(m));
    const tb = tangent(curve.yawRadiansAt(b), curve.pitchRadiansAt(b));
    const w = panel / 6;
    x += w * (ta.x + 4 * tm.x + tb.x);
    y += w * (ta.y + 4 * tm.y + tb.y);
    z += w * (ta.z + 4 * tm.z + tb.z);
  }

  return { x, y, z };
}

/** Summed length of a polyline. Used by tests to verify arc-length claims. */
export function polylineLengthMetres(points: readonly Vector3Like[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1];
    const b = points[i];
    if (a === undefined || b === undefined) {
      throw new Error('polylineLengthMetres: sparse array');
    }
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dz = b.z - a.z;
    total += Math.sqrt(dx * dx + dy * dy + dz * dz);
  }
  return total;
}

/**
 * A constant-curvature, constant-pitch reference curve, used to check the
 * integrator against closed-form answers.
 *
 * With pitch 0 and curvature k this is a circle of radius 1/k traversed at
 * unit speed. With non-zero pitch it is a helix whose 3D arc length is exactly
 * the station, which is the property the generator relies on.
 */
export function constantCurvatureReference(
  curvaturePerMetre: number,
  pitchRadians: number,
): UnitSpeedCurve {
  return {
    yawRadiansAt: (s) => curvaturePerMetre * s,
    pitchRadiansAt: () => pitchRadians,
  };
}
