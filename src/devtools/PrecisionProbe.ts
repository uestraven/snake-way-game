/**
 * Numerical precision experiments for the million-kilometre coordinate
 * strategy (M0-F).
 *
 * This module is pure: it takes a `Route` and returns numbers. It is used by
 * the unit tests, by `scripts/precision-report.ts`, and by the developer panel
 * in the browser, so the figures quoted in the documentation are the figures
 * the running game produces.
 *
 * Nothing here validates the full million-kilometre world. It validates that
 * representative logical stations behave correctly, which is a necessary but
 * not sufficient condition.
 */

import type { Route } from '../world/Route.js';
import { transformPoint } from '../world/Frames.js';
import { stationToChunk } from '../world/ArcLength.js';

const f64 = new Float64Array(1);
const u64 = new BigUint64Array(f64.buffer);
const f32 = new Float32Array(1);
const u32 = new Uint32Array(f32.buffer);

/** Distance to the next representable Float64 above `value`. */
export function float64UlpMetres(value: number): number {
  const magnitude = Math.abs(value);
  if (!Number.isFinite(magnitude)) {
    return Number.NaN;
  }
  f64[0] = magnitude;
  u64[0] = (u64[0] ?? 0n) + 1n;
  const next = f64[0] ?? magnitude;
  return next - magnitude;
}

/** Distance to the next representable Float32 above `value`. */
export function float32UlpMetres(value: number): number {
  const magnitude = Math.abs(Math.fround(value));
  if (!Number.isFinite(magnitude)) {
    return Number.NaN;
  }
  f32[0] = magnitude;
  u32[0] = ((u32[0] ?? 0) + 1) >>> 0;
  const next = f32[0] ?? magnitude;
  return next - magnitude;
}

/** Error introduced by storing `value` in a Float32 (i.e. a GPU attribute). */
export function float32RoundTripErrorMetres(value: number): number {
  return Math.abs(Math.fround(value) - value);
}

export interface AccumulationResult {
  readonly steps: number;
  readonly stepMetres: number;
  /** Naive repeated addition in Float64. */
  readonly naiveFinalMetres: number;
  /** Compensated (Kahan) summation of the same additions. */
  readonly compensatedFinalMetres: number;
  /** |naive - compensated|, i.e. the drift caused by repeated addition. */
  readonly driftMetres: number;
}

/**
 * Measures the drift caused by advancing station one simulation step at a
 * time, which is how the game actually accumulates route progress.
 */
export function measureAccumulation(
  startStationMetres: number,
  stepMetres: number,
  steps: number,
): AccumulationResult {
  let naive = startStationMetres;
  for (let i = 0; i < steps; i += 1) {
    naive += stepMetres;
  }

  let sum = startStationMetres;
  let compensation = 0;
  for (let i = 0; i < steps; i += 1) {
    const y = stepMetres - compensation;
    const t = sum + y;
    compensation = t - sum - y;
    sum = t;
  }

  return {
    steps,
    stepMetres,
    naiveFinalMetres: naive,
    compensatedFinalMetres: sum,
    driftMetres: Math.abs(naive - sum),
  };
}

export interface PrecisionProbeRow {
  readonly labelKilometres: number;
  readonly stationMetres: number;
  readonly chunkIndex: number;
  readonly localStationMetres: number;

  /** Precision of the authoritative station value itself. */
  readonly stationFloat64UlpMetres: number;
  /**
   * Precision the station would have if it were used directly as a GPU
   * coordinate. This is the number that forces coordinate rebasing.
   */
  readonly stationFloat32UlpMetres: number;
  readonly stationFloat32RoundTripErrorMetres: number;

  /** Largest coordinate magnitude in the render window after rebasing. */
  readonly maxLocalCoordinateMetres: number;
  /** Float32 precision at that magnitude: the real rendering precision. */
  readonly localFloat32UlpMetres: number;

  /** Drift from accumulating one hour of run-speed steps at this station. */
  readonly accumulation: AccumulationResult;

  /** Collision test margin: |lateral| vs halfWidth is exact at any station. */
  readonly halfWidthMetres: number;
  /**
   * Smallest lateral displacement still representable at this station in the
   * local frame. The collision inequality operates on this, not on station.
   */
  readonly lateralResolutionMetres: number;
}

export interface PrecisionProbeOptions {
  /** Stations to probe, in kilometres. */
  readonly stationsKilometres?: readonly number[];
  /** Speed used for the accumulation experiment. */
  readonly speedMetresPerSecond?: number;
  /** Simulation step used for the accumulation experiment. */
  readonly stepSeconds?: number;
  /** Simulated duration of the accumulation experiment, seconds. */
  readonly accumulationSeconds?: number;
  /** Chunks behind/ahead included when measuring local coordinate magnitude. */
  readonly chunksBehind?: number;
  readonly chunksAhead?: number;
}

export const DEFAULT_PROBE_STATIONS_KILOMETRES: readonly number[] = [
  0, 100_000, 500_000, 999_999, 1_000_000,
];

export function runPrecisionProbe(
  route: Route,
  options: PrecisionProbeOptions = {},
): PrecisionProbeRow[] {
  const stations = options.stationsKilometres ?? DEFAULT_PROBE_STATIONS_KILOMETRES;
  const speed = options.speedMetresPerSecond ?? 11;
  const stepSeconds = options.stepSeconds ?? 1 / 60;
  const accumulationSeconds = options.accumulationSeconds ?? 3600;
  const chunksBehind = options.chunksBehind ?? 1;
  const chunksAhead = options.chunksAhead ?? 2;
  const chunkLength = route.config.chunkLengthMetres;

  return stations.map((labelKilometres) => {
    const stationMetres = route.clampStationMetres(labelKilometres * 1000);
    const { chunkIndex: rawChunk } = stationToChunk(stationMetres, chunkLength);
    const chunkIndex = route.clampChunkIndex(rawChunk);
    const localStationMetres = stationMetres - chunkIndex * chunkLength;

    let maxLocal = 0;
    for (let offset = -chunksBehind; offset <= chunksAhead; offset += 1) {
      const index = route.clampChunkIndex(chunkIndex + offset);
      const frame = route.chunkFrameRelativeTo(index, chunkIndex);
      const chunk = route.getChunk(index);
      const stride = Math.max(1, Math.floor(chunk.sampleCount / 40));
      for (let i = 0; i < chunk.sampleCount; i += stride) {
        const point = transformPoint(frame, {
          x: chunk.positionX[i] ?? 0,
          y: chunk.positionY[i] ?? 0,
          z: chunk.positionZ[i] ?? 0,
        });
        maxLocal = Math.max(maxLocal, Math.abs(point.x), Math.abs(point.y), Math.abs(point.z));
      }
    }

    const halfWidthMetres = route.halfWidthAtStation(stationMetres);

    return {
      labelKilometres,
      stationMetres,
      chunkIndex,
      localStationMetres,
      stationFloat64UlpMetres: float64UlpMetres(stationMetres),
      stationFloat32UlpMetres: float32UlpMetres(stationMetres),
      stationFloat32RoundTripErrorMetres: float32RoundTripErrorMetres(stationMetres),
      maxLocalCoordinateMetres: maxLocal,
      localFloat32UlpMetres: float32UlpMetres(Math.max(maxLocal, 1)),
      accumulation: measureAccumulation(
        stationMetres,
        speed * stepSeconds,
        Math.round(accumulationSeconds / stepSeconds),
      ),
      halfWidthMetres,
      lateralResolutionMetres: float32UlpMetres(Math.max(maxLocal, 1)),
    };
  });
}

/** Renders a probe report as fixed-width text for the HUD and for documents. */
export function formatPrecisionProbe(rows: readonly PrecisionProbeRow[]): string {
  const lines: string[] = [];
  lines.push(
    [
      'station(km)'.padEnd(12),
      'chunk'.padStart(8),
      'f64 ulp(m)'.padStart(12),
      'f32 ulp(m)'.padStart(11),
      'local max(m)'.padStart(13),
      'local f32 ulp(m)'.padStart(17),
      'accum drift(m)'.padStart(15),
    ].join(' '),
  );
  for (const row of rows) {
    lines.push(
      [
        row.labelKilometres.toLocaleString('en-US').padEnd(12),
        String(row.chunkIndex).padStart(8),
        row.stationFloat64UlpMetres.toExponential(3).padStart(12),
        row.stationFloat32UlpMetres.toExponential(3).padStart(11),
        row.maxLocalCoordinateMetres.toFixed(1).padStart(13),
        row.localFloat32UlpMetres.toExponential(3).padStart(17),
        row.accumulation.driftMetres.toExponential(3).padStart(15),
      ].join(' '),
    );
  }
  return lines.join('\n');
}
