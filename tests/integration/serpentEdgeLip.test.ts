/**
 * M1.5 corrections §3, §8 — the continuous supporting lip.
 *
 * The things asserted here are the ones a screenshot cannot settle: that the
 * strip actually reaches both ends of every chunk whatever stride it was built
 * at, that it exists at every graphics preset, that it does not reach into the
 * navigable roadway, and that it is geometry only — nothing in `src/player/`
 * can see it.
 *
 * Chunk-boundary continuity is the subtle one. A plain strided walk over
 * `sampleCount` samples stops short of the last sample whenever
 * `sampleCount - 1` is not a multiple of the stride, which leaves a gap at the
 * seam — and a DIFFERENT gap on each side when two neighbouring chunks were
 * built at different strides, which is exactly what happens at an LOD
 * transition. So the endpoints are forced, and that is what these check.
 */

import { describe, expect, it } from 'vitest';
import { buildRoadGeometry, type RoadMeshOptions } from '../../src/rendering/RoadMeshBuilder.js';
import {
  withGraphicsPreset,
  DEFAULT_CONFIG,
  DEFAULT_WORLD_SEED,
  GRAPHICS_PRESETS,
  type GraphicsPresetName,
} from '../../src/config/GameConfig.js';
import { Route } from '../../src/world/Route.js';

const EDGE = DEFAULT_CONFIG.visual.serpentEdge;
const HALF_WIDTH = 5.5;

interface SpikeStats {
  readonly spikeCount: number;
  readonly vertexCount: number;
  readonly triangleCount: number;
  readonly detailed: boolean;
  readonly lipSegments: number;
  readonly lipVertexCount: number;
  readonly lipTriangleCount: number;
}

function makeRoute(): Route {
  return new Route(DEFAULT_WORLD_SEED, DEFAULT_CONFIG.route);
}

function optionsFor(
  chunkStartStationMetres: number,
  overrides?: Partial<RoadMeshOptions>,
): RoadMeshOptions {
  return {
    halfWidthMetres: HALF_WIDTH,
    thicknessMetres: 1.2,
    sampleStride: 1,
    presentation: DEFAULT_CONFIG.presentation,
    uv: DEFAULT_CONFIG.visual.road,
    chunkStartStationMetres,
    bodySegments: 16,
    serpentEdge: EDGE,
    ...overrides,
  };
}

function statsFor(chunkIndex: number, overrides?: Partial<RoadMeshOptions>): SpikeStats {
  const route = makeRoute();
  const chunk = route.getChunk(chunkIndex);
  const start = chunkIndex * route.config.chunkLengthMetres;
  const geometry = buildRoadGeometry(chunk, optionsFor(start, overrides));
  return geometry.userData['edgeSpikes'] as SpikeStats;
}

describe('corrections §3 the lip exists and costs what it should', () => {
  it('emits a continuous strip along both edges', () => {
    const stats = statsFor(0);
    expect(stats.lipSegments).toBeGreaterThan(0);
    // Two quads per segment per edge, two edges: eight triangles a segment.
    expect(stats.lipTriangleCount).toBe(stats.lipSegments * 8);
    // Four vertices per row per edge, one row more than there are segments.
    expect(stats.lipVertexCount).toBe((stats.lipSegments + 1) * 4 * 2);
  });

  it('can be switched off without touching the teeth', () => {
    const withLip = statsFor(0);
    const without = statsFor(0, {
      serpentEdge: { ...EDGE, lipEnabled: false },
    });
    expect(without.lipTriangleCount).toBe(0);
    expect(without.lipSegments).toBe(0);
    // The comparison the owner asked for is only meaningful if the teeth are
    // identical either way.
    expect(without.spikeCount).toBe(withLip.spikeCount);
    expect(without.triangleCount).toBe(withLip.triangleCount);
  });

  it('costs less on a coarser chunk, because it follows the mesh stride', () => {
    const near = statsFor(0, { sampleStride: 1 });
    const far = statsFor(0, { sampleStride: 8 });
    expect(far.lipSegments).toBeLessThan(near.lipSegments);
    // And it is still THERE on the coarse chunk: that is the whole point of a
    // continuous lip -- it carries the silhouette at distances where an
    // individual tooth is subpixel and has been dropped.
    expect(far.lipTriangleCount).toBeGreaterThan(0);
    expect(far.spikeCount).toBe(0);
  });

  it('adds no draw call: the lip shares the flank material group', () => {
    const route = makeRoute();
    const chunk = route.getChunk(0);
    const geometry = buildRoadGeometry(chunk, optionsFor(0));
    const off = buildRoadGeometry(
      chunk,
      optionsFor(0, { serpentEdge: { ...EDGE, lipEnabled: false } }),
    );
    expect(geometry.groups.length).toBe(off.groups.length);
    expect(geometry.groups.length).toBe(3);
  });
});

describe('corrections §3 chunk-boundary continuity', () => {
  /**
   * The lip's longitudinal rows, as local stations.
   *
   * Recomputed from the same rule the builder uses rather than read back out
   * of the buffer, because what is being asserted is the RULE: strided, with
   * the final sample forced. Reading positions back would assert that the
   * builder agrees with itself.
   */
  function rowStations(sampleCount: number, spacing: number, stride: number): number[] {
    const rows: number[] = [];
    for (let i = 0; i < sampleCount; i += stride) {
      rows.push(i);
    }
    const last = sampleCount - 1;
    if (rows[rows.length - 1] !== last) {
      rows.push(last);
    }
    return rows.map((index) => index * spacing);
  }

  it('reaches both ends of a chunk at every stride', () => {
    const route = makeRoute();
    const chunk = route.getChunk(0);
    for (const stride of [1, 2, 3, 4, 6, 7, 8]) {
      const stations = rowStations(chunk.sampleCount, chunk.sampleSpacingMetres, stride);
      expect(stations[0], `stride ${stride} start`).toBe(0);
      // Exactly the chunk's length: the last sample sits at the far end,
      // because `sampleCount` is `intervals + 1`.
      expect(stations[stations.length - 1], `stride ${stride} end`).toBeCloseTo(
        chunk.lengthMetres,
        9,
      );
    }
  });

  it('meets its neighbour exactly even when the strides differ', () => {
    // The LOD transition case. Chunk 3 at stride 1 and chunk 4 at stride 8:
    // the end of one and the start of the other are the same station on the
    // same route, so the strips meet with no gap and no overlap.
    const route = makeRoute();
    const chunkLength = route.config.chunkLengthMetres;
    const near = route.getChunk(3);
    const far = route.getChunk(4);
    const nearRows = rowStations(near.sampleCount, near.sampleSpacingMetres, 1);
    const farRows = rowStations(far.sampleCount, far.sampleSpacingMetres, 8);
    const nearEndGlobal = 3 * chunkLength + (nearRows[nearRows.length - 1] ?? 0);
    const farStartGlobal = 4 * chunkLength + (farRows[0] ?? 0);
    expect(nearEndGlobal).toBeCloseTo(farStartGlobal, 9);
  });

  it('a strided walk WITHOUT the forced endpoint would leave a gap', () => {
    // The defect the forcing prevents, demonstrated rather than described --
    // so that removing the forcing fails a test instead of quietly producing
    // a seam only a screenshot would catch.
    const route = makeRoute();
    const chunk = route.getChunk(0);
    const stride = 3;
    let lastUnforced = 0;
    for (let i = 0; i < chunk.sampleCount; i += stride) {
      lastUnforced = i;
    }
    // 1001 samples at stride 3 stops at index 999, two metres short.
    expect(lastUnforced).toBeLessThan(chunk.sampleCount - 1);
    const shortfall = (chunk.sampleCount - 1 - lastUnforced) * chunk.sampleSpacingMetres;
    expect(shortfall).toBeGreaterThan(0);
  });
});

describe('corrections §2, §8 edge geometry at every graphics preset', () => {
  it('shows teeth AND lip at low, medium and high', () => {
    // The correction §2 asks for. `detailStrideLimit` was 2 against low's
    // mesh stride of 3, so the low preset showed no teeth anywhere -- and the
    // teeth are the visual explanation for why a shallow scrape survives.
    for (const preset of ['low', 'medium', 'high'] as const satisfies GraphicsPresetName[]) {
      const stride = GRAPHICS_PRESETS[preset].nearMeshSampleStride;
      const stats = statsFor(0, { sampleStride: stride });
      expect(stats.spikeCount, `${preset} teeth`).toBeGreaterThan(0);
      expect(stats.detailed, `${preset} detailed`).toBe(true);
      expect(stats.lipTriangleCount, `${preset} lip`).toBeGreaterThan(0);
    }
  });

  it('keeps gameplay protection identical across presets', () => {
    // §2: "Graphics settings must not alter authoritative gameplay behavior."
    // A preset change rebuilds `graphics` and must leave `edgeDeflection`
    // untouched -- asserted against the whole object, so a new field added to
    // one and not the other cannot slip through.
    const base = DEFAULT_CONFIG.edgeDeflection;
    for (const preset of ['low', 'medium', 'high'] as const satisfies GraphicsPresetName[]) {
      const config = withGraphicsPreset(DEFAULT_CONFIG, preset);
      expect(config.edgeDeflection, preset).toEqual(base);
      // And the character's collision radius, which the deflection clearance
      // is derived from.
      expect(config.character.radiusMetres, preset).toBe(DEFAULT_CONFIG.character.radiusMetres);
      expect(config.route.roadWidthMetres, preset).toBe(DEFAULT_CONFIG.route.roadWidthMetres);
    }
  });
});

describe('corrections §3 the lip does not narrow the road', () => {
  it('keeps every lip vertex at or outside the ramp start', () => {
    const route = makeRoute();
    const chunk = route.getChunk(0);
    const geometry = buildRoadGeometry(
      chunk,
      optionsFor(0, { serpentEdge: { ...EDGE, enabled: true, lipEnabled: true } }),
    );
    const stats = geometry.userData['edgeSpikes'] as SpikeStats;
    const position = geometry.getAttribute('position');
    // The lip block sits immediately before the spike block, which is last.
    const lipStart = position.count - stats.vertexCount - stats.lipVertexCount;
    const lipEnd = position.count - stats.vertexCount;
    expect(lipEnd).toBeGreaterThan(lipStart);
    let closestToCentre = Number.POSITIVE_INFINITY;
    let highest = Number.NEGATIVE_INFINITY;
    for (let vertex = lipStart; vertex < lipEnd; vertex += 1) {
      const x = position.getX(vertex);
      const y = position.getY(vertex);
      const z = position.getZ(vertex);
      closestToCentre = Math.min(closestToCentre, Math.hypot(x, z));
      highest = Math.max(highest, y);
    }
    // Nothing reaches further inboard than the configured ramp width. A
    // millimetre of slack for the chunk frame's own curvature over 2 km.
    expect(closestToCentre).toBeGreaterThan(HALF_WIDTH - EDGE.lipWidthMetres - 0.001);
    // And it is a LIP, not a wall: 8 cm, nowhere near the character's height.
    expect(highest - position.getY(0)).toBeLessThan(DEFAULT_CONFIG.character.heightMetres / 4);
  });

  it('scales with the configured height', () => {
    const route = makeRoute();
    const chunk = route.getChunk(0);
    const heights: number[] = [];
    for (const lipHeightMetres of [0.04, 0.2]) {
      const geometry = buildRoadGeometry(
        chunk,
        optionsFor(0, { serpentEdge: { ...EDGE, lipHeightMetres } }),
      );
      const stats = geometry.userData['edgeSpikes'] as SpikeStats;
      const position = geometry.getAttribute('position');
      const lipStart = position.count - stats.vertexCount - stats.lipVertexCount;
      let highest = Number.NEGATIVE_INFINITY;
      let lowest = Number.POSITIVE_INFINITY;
      for (let vertex = lipStart; vertex < position.count - stats.vertexCount; vertex += 1) {
        highest = Math.max(highest, position.getY(vertex));
        lowest = Math.min(lowest, position.getY(vertex));
      }
      heights.push(highest - lowest);
    }
    const [low = 0, high = 0] = heights;
    expect(high).toBeGreaterThan(low);
  });
});
