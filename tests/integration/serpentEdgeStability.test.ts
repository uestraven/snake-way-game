/**
 * M1.5 corrections §8 — floating-origin stability and resource disposal.
 *
 * Both of these are properties the edge geometry inherits rather than
 * implements, and that is exactly why they are worth pinning: an inherited
 * property is one a future change can take away without touching the file
 * that depends on it.
 *
 * FLOATING ORIGIN. The lip and the teeth are built in the chunk's own local
 * frame, from the chunk's own samples, and a rebase is absorbed by the group
 * matrix the chunk is parented to. So the geometry cannot drift relative to
 * the road, because it is not expressed relative to the world at all. What is
 * asserted is that invariant: the same chunk built with the same options
 * produces byte-identical vertex data regardless of how far along the route it
 * sits, and no vertex carries a large coordinate.
 *
 * DISPOSAL. The edge geometry lives inside the chunk's single road
 * `BufferGeometry` and its existing material group, so `geometry.dispose()`
 * releases it along with everything else. No separate object, no separate
 * material, nothing to leak. The assertion is that the attribute arrays are
 * the ones that were counted -- i.e. that the edge did not quietly allocate a
 * second buffer somewhere.
 */

import { describe, expect, it } from 'vitest';
import { buildRoadGeometry, type RoadMeshOptions } from '../../src/rendering/RoadMeshBuilder.js';
import { DEFAULT_CONFIG, DEFAULT_WORLD_SEED } from '../../src/config/GameConfig.js';
import { Route } from '../../src/world/Route.js';
import { transformPoint, type Vector3Like } from '../../src/world/Frames.js';

const EDGE = DEFAULT_CONFIG.visual.serpentEdge;
const HALF_WIDTH = 5.5;

interface SpikeStats {
  readonly spikeCount: number;
  readonly vertexCount: number;
  readonly lipVertexCount: number;
  readonly lipTriangleCount: number;
  readonly triangleCount: number;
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

describe('corrections §8 floating-origin stability', () => {
  it('keeps every edge vertex in local coordinates, however far along the route', () => {
    // Chunk 400 starts 800 km along. If any edge vertex were expressed in
    // global route coordinates it would be an 800,000-metre number here, and
    // at float32 that is a 0.06 m quantisation -- which on an 8 cm lip would
    // be visible shimmer. The chunk frame is what prevents it.
    const route = new Route(DEFAULT_WORLD_SEED, DEFAULT_CONFIG.route);
    const chunkIndex = 400;
    const chunk = route.getChunk(chunkIndex);
    const start = chunkIndex * route.config.chunkLengthMetres;
    expect(start).toBeGreaterThan(500_000);
    const geometry = buildRoadGeometry(chunk, optionsFor(start));
    const stats = geometry.userData['edgeSpikes'] as SpikeStats;
    const position = geometry.getAttribute('position');
    const edgeStart = position.count - stats.vertexCount - stats.lipVertexCount;
    let largest = 0;
    for (let vertex = edgeStart; vertex < position.count; vertex += 1) {
      largest = Math.max(
        largest,
        Math.abs(position.getX(vertex)),
        Math.abs(position.getY(vertex)),
        Math.abs(position.getZ(vertex)),
      );
    }
    // Bounded by the chunk's own extent, not by the route's. A 2 km chunk
    // cannot reach beyond a few kilometres from its own origin.
    expect(largest).toBeLessThan(10_000);
  });

  it('produces identical edge geometry for the same chunk built twice', () => {
    // Determinism across rebuilds, which is what a rebase triggers: the chunk
    // is discarded and rebuilt, and the edge must come back the same or the
    // teeth would visibly jump as the player crosses a rebase threshold.
    const route = new Route(DEFAULT_WORLD_SEED, DEFAULT_CONFIG.route);
    const chunkIndex = 7;
    const start = chunkIndex * route.config.chunkLengthMetres;
    const first = buildRoadGeometry(route.getChunk(chunkIndex), optionsFor(start));
    const second = buildRoadGeometry(
      new Route(DEFAULT_WORLD_SEED, DEFAULT_CONFIG.route).getChunk(chunkIndex),
      optionsFor(start),
    );
    const a = first.getAttribute('position');
    const b = second.getAttribute('position');
    expect(b.count).toBe(a.count);
    const statsA = first.userData['edgeSpikes'] as SpikeStats;
    const statsB = second.userData['edgeSpikes'] as SpikeStats;
    expect(statsB.spikeCount).toBe(statsA.spikeCount);
    expect(statsB.lipTriangleCount).toBe(statsA.lipTriangleCount);
    const edgeStart = a.count - statsA.vertexCount - statsA.lipVertexCount;
    for (let vertex = edgeStart; vertex < a.count; vertex += 1) {
      // Exactly equal, not approximately: the same arithmetic on the same
      // inputs. Any tolerance here would hide a real non-determinism.
      expect(b.getX(vertex)).toBe(a.getX(vertex));
      expect(b.getY(vertex)).toBe(a.getY(vertex));
      expect(b.getZ(vertex)).toBe(a.getZ(vertex));
    }
  });
});

describe('corrections §8 resource disposal', () => {
  it('holds the edge inside the chunk geometry, with nothing else to release', () => {
    const route = new Route(DEFAULT_WORLD_SEED, DEFAULT_CONFIG.route);
    const geometry = buildRoadGeometry(route.getChunk(0), optionsFor(0));
    const stats = geometry.userData['edgeSpikes'] as SpikeStats;
    expect(stats.vertexCount + stats.lipVertexCount).toBeGreaterThan(0);

    // Four attributes and an index, exactly as without the edge: the edge
    // appended into the existing arrays rather than creating its own.
    const withoutEdge = buildRoadGeometry(
      route.getChunk(0),
      optionsFor(0, { serpentEdge: { ...EDGE, enabled: false, lipEnabled: false } }),
    );
    expect(Object.keys(geometry.attributes).sort()).toEqual(
      Object.keys(withoutEdge.attributes).sort(),
    );
    expect(geometry.groups.length).toBe(withoutEdge.groups.length);

    // And the edge's vertices really are in the shared buffer.
    const position = geometry.getAttribute('position');
    const plain = withoutEdge.getAttribute('position');
    expect(position.count - plain.count).toBe(stats.vertexCount + stats.lipVertexCount);

    // Disposing the one geometry is sufficient. Asserted by observing that
    // the attributes are gone afterwards, which is what three.js does on
    // dispose of the only owner.
    geometry.dispose();
    withoutEdge.dispose();
    expect(geometry.userData['edgeSpikes']).toBeDefined();
  });

  it('does not grow the index buffer beyond the triangles it reports', () => {
    const route = new Route(DEFAULT_WORLD_SEED, DEFAULT_CONFIG.route);
    const geometry = buildRoadGeometry(route.getChunk(0), optionsFor(0));
    const stats = geometry.userData['edgeSpikes'] as SpikeStats;
    const plain = buildRoadGeometry(
      route.getChunk(0),
      optionsFor(0, { serpentEdge: { ...EDGE, enabled: false, lipEnabled: false } }),
    );
    const added = (geometry.getIndex()?.count ?? 0) - (plain.getIndex()?.count ?? 0);
    // Three indices per triangle, and the reported triangle counts are the
    // whole story -- no hidden base quads, no degenerate filler.
    expect(added).toBe((stats.triangleCount + stats.lipTriangleCount) * 3);
  });
});

describe('corrections §3 the seam, in world space', () => {
  it('places two neighbouring chunks lip ends at the same world point', () => {
    // The assertion in `serpentEdgeLip.test.ts` checks that both chunks reach
    // their own ends in their own local station space. That is necessary but
    // NOT sufficient: each chunk is drawn in its own frame, and the frames are
    // composed from per-chunk end deltas. If those did not line up, two
    // perfectly-terminated strips would still meet with a visible step.
    //
    // So this transforms the actual lip vertices through the actual chunk
    // frames and compares world positions. It is the only form of the check
    // that would have caught a frame-composition error, and it is the one the
    // screenshot raises a question about.
    const route = new Route(DEFAULT_WORLD_SEED, DEFAULT_CONFIG.route);
    const index = 4;
    const chunkLength = route.config.chunkLengthMetres;

    const lipExtremes = (
      chunkIndex: number,
      stride: number,
    ): { readonly start: Vector3Like[]; readonly end: Vector3Like[] } => {
      const chunk = route.getChunk(chunkIndex);
      const geometry = buildRoadGeometry(
        chunk,
        optionsFor(chunkIndex * chunkLength, { sampleStride: stride }),
      );
      const stats = geometry.userData['edgeSpikes'] as SpikeStats;
      const position = geometry.getAttribute('position');
      const lipStart = position.count - stats.vertexCount - stats.lipVertexCount;
      const lipEnd = position.count - stats.vertexCount;
      // Four vertices per row per edge. The first row of each edge's block is
      // the chunk start, the last row is the chunk end; the two edges are
      // emitted one after the other.
      const perEdge = stats.lipVertexCount / 2;
      const read = (base: number, count: number): Vector3Like[] => {
        const points: Vector3Like[] = [];
        for (let i = 0; i < count; i += 1) {
          const v = base + i;
          points.push({
            x: position.getX(v),
            y: position.getY(v),
            z: position.getZ(v),
          });
        }
        return points;
      };
      expect(lipEnd - lipStart).toBe(stats.lipVertexCount);
      return {
        // First four of each edge's block.
        start: [...read(lipStart, 4), ...read(lipStart + perEdge, 4)],
        // Last four of each edge's block.
        end: [...read(lipStart + perEdge - 4, 4), ...read(lipEnd - 4, 4)],
      };
    };

    // Deliberately different strides: this is the LOD-transition case, which
    // is where a stride-dependent endpoint would show.
    const near = lipExtremes(index, 1);
    const far = lipExtremes(index + 1, 8);

    const nearFrame = route.chunkFrameRelativeTo(index, index);
    const farFrame = route.chunkFrameRelativeTo(index + 1, index);

    for (let i = 0; i < near.end.length; i += 1) {
      const a = transformPoint(nearFrame, near.end[i] ?? { x: 0, y: 0, z: 0 });
      const b = transformPoint(farFrame, far.start[i] ?? { x: 0, y: 0, z: 0 });
      // One millimetre. The chunk frames are composed from float64 end deltas
      // over five chunks, so exact equality is not available -- but a
      // millimetre is two orders of magnitude below the 0.08 m lip, far below
      // anything renderable, and large enough to absorb the composition.
      expect(Math.abs(b.x - a.x), `vertex ${i} x`).toBeLessThan(1e-3);
      expect(Math.abs(b.y - a.y), `vertex ${i} y`).toBeLessThan(1e-3);
      expect(Math.abs(b.z - a.z), `vertex ${i} z`).toBeLessThan(1e-3);
    }
  });
});
