/**
 * Large-coordinate precision experiments (M0-F).
 *
 * Tolerances and thresholds here encode engineering claims, not arbitrary
 * numbers:
 *
 *  - CHARACTER_SCALE_METRES (0.01 m) is a hundredth of the character's width.
 *    Any coordinate representation that cannot resolve this is unusable for
 *    character-scale movement.
 *  - FLOAT32_FAILURE_THRESHOLD_METRES (1 m) is the point at which Float32
 *    coordinates become visibly broken (a 1.75 m character snapping by a
 *    metre). The test asserts Float32 *fails* at the far end of the route,
 *    which is the finding that justifies the floating origin.
 */

import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CONFIG,
  DEFAULT_WORLD_SEED,
  ROUTE_LENGTH_METRES,
} from '../../src/config/GameConfig.js';
import {
  DEFAULT_PROBE_STATIONS_KILOMETRES,
  float32UlpMetres,
  float64UlpMetres,
  measureAccumulation,
  runPrecisionProbe,
} from '../../src/devtools/PrecisionProbe.js';
import { Route } from '../../src/world/Route.js';

const CHARACTER_SCALE_METRES = 0.01;
const FLOAT32_FAILURE_THRESHOLD_METRES = 1;
const route = new Route(DEFAULT_WORLD_SEED, DEFAULT_CONFIG.route);

describe('float helpers', () => {
  it('reports known ULP values', () => {
    expect(float64UlpMetres(1)).toBeCloseTo(2.220446049250313e-16, 25);
    expect(float32UlpMetres(1)).toBeCloseTo(1.1920928955078125e-7, 15);
    expect(float32UlpMetres(1e9)).toBe(64);
    expect(float32UlpMetres(1e8)).toBe(8);
  });
});

describe('representative route stations', () => {
  const rows = runPrecisionProbe(route, { accumulationSeconds: 60 });

  it('probes every required station', () => {
    expect(rows.map((row) => row.labelKilometres)).toEqual([...DEFAULT_PROBE_STATIONS_KILOMETRES]);
  });

  it('keeps the authoritative station usable at character scale everywhere', () => {
    for (const row of rows) {
      expect(row.stationFloat64UlpMetres).toBeLessThan(CHARACTER_SCALE_METRES);
    }
  });

  it('demonstrates that Float32 route coordinates are unusable past ~100,000 km', () => {
    const far = rows.filter((row) => row.labelKilometres >= 100_000);
    expect(far.length).toBeGreaterThan(0);
    for (const row of far) {
      expect(row.stationFloat32UlpMetres).toBeGreaterThan(FLOAT32_FAILURE_THRESHOLD_METRES);
    }
  });

  it('keeps rebased local coordinates small and Float32-safe at every station', () => {
    for (const row of rows) {
      // Window of 4 chunks of 2 km, so a few kilometres at most.
      expect(row.maxLocalCoordinateMetres).toBeLessThan(
        DEFAULT_CONFIG.route.chunkLengthMetres *
          (DEFAULT_CONFIG.render.chunksBehind + DEFAULT_CONFIG.render.chunksAhead + 2),
      );
      expect(row.localFloat32UlpMetres).toBeLessThan(CHARACTER_SCALE_METRES);
      expect(row.lateralResolutionMetres).toBeLessThan(CHARACTER_SCALE_METRES);
    }
  });

  it('maps each station to the expected chunk', () => {
    for (const row of rows) {
      expect(row.chunkIndex).toBeLessThan(route.chunkCount);
      expect(row.localStationMetres).toBeGreaterThanOrEqual(0);
      expect(row.localStationMetres).toBeLessThanOrEqual(DEFAULT_CONFIG.route.chunkLengthMetres);
    }
  });
});

describe('step accumulation drift', () => {
  it('stays far below gameplay significance over an hour at the far end', () => {
    const result = measureAccumulation(
      999_999_000,
      DEFAULT_CONFIG.movement.runSpeedMetresPerSecond / DEFAULT_CONFIG.simulation.fixedStepHz,
      3600 * DEFAULT_CONFIG.simulation.fixedStepHz,
    );
    expect(result.driftMetres).toBeLessThan(CHARACTER_SCALE_METRES * 10);
  });

  it('is documented to grow linearly with step count', () => {
    const step = 0.2;
    const short = measureAccumulation(999_999_000, step, 100_000);
    const long = measureAccumulation(999_999_000, step, 1_000_000);
    expect(long.driftMetres).toBeGreaterThan(short.driftMetres);
    // Still a vanishing fraction of the whole route.
    expect(long.driftMetres / ROUTE_LENGTH_METRES).toBeLessThan(1e-6);
  });
});
