/**
 * Arc-length integration, checked against closed-form references.
 *
 * Tolerances. The integrator is composite Simpson over the tangent, which is
 * O(h^4). For a circle of radius R the position error after one quarter turn
 * with panel size h is of order (h/R)^4 * R. The tolerances below are chosen
 * about an order of magnitude above the error actually observed, so the tests
 * fail on a real regression rather than on floating-point noise.
 */

import { describe, expect, it } from 'vitest';
import {
  chunkStartStationMetres,
  constantCurvatureReference,
  integrateOffset,
  polylineLengthMetres,
  stationToChunk,
} from '../../src/world/ArcLength.js';
import { tangent } from '../../src/world/Frames.js';

/** Absolute position tolerance for a quarter circle of radius 100 m, in metres. */
const QUARTER_CIRCLE_TOLERANCE_METRES = 1e-6;
/** Relative tolerance on reconstructed arc length. */
const ARC_LENGTH_RELATIVE_TOLERANCE = 1e-9;

describe('stationToChunk', () => {
  it('maps a station to a chunk in O(1) with an exact local remainder', () => {
    expect(stationToChunk(0, 2000)).toEqual({ chunkIndex: 0, localStationMetres: 0 });
    expect(stationToChunk(1999.5, 2000)).toEqual({ chunkIndex: 0, localStationMetres: 1999.5 });
    expect(stationToChunk(2000, 2000)).toEqual({ chunkIndex: 1, localStationMetres: 0 });
    expect(stationToChunk(5000, 2000)).toEqual({ chunkIndex: 2, localStationMetres: 1000 });
  });

  it('seeks directly to the far end of the route without accumulation', () => {
    const station = 999_999_000;
    const mapped = stationToChunk(station, 2000);
    expect(mapped.chunkIndex).toBe(499_999);
    expect(mapped.localStationMetres).toBe(1000);
    expect(chunkStartStationMetres(mapped.chunkIndex, 2000) + mapped.localStationMetres).toBe(
      station,
    );
  });
});

describe('integrateOffset', () => {
  it('reproduces a straight line exactly', () => {
    const straight = constantCurvatureReference(0, 0);
    const offset = integrateOffset(straight, 0, 1234.5, 8);
    expect(offset.x).toBeCloseTo(1234.5, 9);
    expect(offset.y).toBeCloseTo(0, 12);
    expect(offset.z).toBeCloseTo(0, 9);
  });

  it('reproduces a quarter circle of radius 100 m', () => {
    const radius = 100;
    const curve = constantCurvatureReference(1 / radius, 0);
    const quarterArc = (Math.PI / 2) * radius;
    const offset = integrateOffset(curve, 0, quarterArc, Math.round(quarterArc));

    // Starting at the origin heading +X with positive (left) curvature, a
    // quarter turn ends at (R, 0, -R) heading -Z.
    expect(offset.x).toBeCloseTo(radius, 5);
    expect(Math.abs(offset.x - radius)).toBeLessThan(QUARTER_CIRCLE_TOLERANCE_METRES);
    expect(Math.abs(offset.z + radius)).toBeLessThan(QUARTER_CIRCLE_TOLERANCE_METRES);
    expect(offset.y).toBeCloseTo(0, 12);
  });

  it('keeps the full circle closed', () => {
    const radius = 250;
    const curve = constantCurvatureReference(1 / radius, 0);
    const fullArc = 2 * Math.PI * radius;
    const offset = integrateOffset(curve, 0, fullArc, Math.round(fullArc));
    expect(Math.hypot(offset.x, offset.y, offset.z)).toBeLessThan(1e-5);
  });

  it('treats station as true 3D arc length on a helix', () => {
    const radius = 300;
    const pitch = Math.atan(0.08);
    const curve = constantCurvatureReference(1 / radius, pitch);
    const span = 2400;
    const steps = 2400;
    const points = [{ x: 0, y: 0, z: 0 }];
    for (let i = 1; i <= steps; i += 1) {
      const offset = integrateOffset(curve, 0, (span * i) / steps, i * 2);
      points.push(offset);
    }
    const length = polylineLengthMetres(points);
    expect(Math.abs(length - span) / span).toBeLessThan(1e-6);
  });

  it('is additive across sub-intervals, which is what chunk building relies on', () => {
    const curve = constantCurvatureReference(1 / 400, Math.atan(0.03));
    const whole = integrateOffset(curve, 0, 600, 600);
    const first = integrateOffset(curve, 0, 300, 300);
    const second = integrateOffset(curve, 300, 600, 300);
    const combined = { x: first.x + second.x, y: first.y + second.y, z: first.z + second.z };
    expect(Math.abs(whole.x - combined.x)).toBeLessThan(1e-9);
    expect(Math.abs(whole.y - combined.y)).toBeLessThan(1e-9);
    expect(Math.abs(whole.z - combined.z)).toBeLessThan(1e-9);
  });

  it('rejects an invalid subdivision count', () => {
    const curve = constantCurvatureReference(0, 0);
    expect(() => integrateOffset(curve, 0, 1, 0)).toThrow(/positive integer/);
    expect(() => integrateOffset(curve, 0, 1, 1.5)).toThrow(/positive integer/);
  });
});

describe('tangent', () => {
  it('is always a unit vector, so station is exact arc length', () => {
    for (const yaw of [-3, -1, 0, 0.5, 2.2, 6]) {
      for (const pitch of [-0.4, 0, 0.11, 0.3]) {
        const t = tangent(yaw, pitch);
        const length = Math.hypot(t.x, t.y, t.z);
        expect(Math.abs(length - 1)).toBeLessThan(ARC_LENGTH_RELATIVE_TOLERANCE);
      }
    }
  });
});
