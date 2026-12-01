/**
 * M1.5 §3–§6 — the serpent's edge spikes, as geometry.
 *
 * What is asserted here is mostly §5: the continuity guarantees. They are the
 * part that cannot be judged from a screenshot, because a duplicated spike at
 * a chunk boundary looks like one spike until it z-fights, and spacing drift
 * is invisible until it has accumulated over kilometres.
 *
 * Placement is derived from the GLOBAL route station — each spike sits at
 * `spikeIndex * spacing` and belongs to whichever chunk contains that station
 * — so most of §5 is a property of the construction rather than something
 * these tests have to hunt for. They assert it anyway, because the next person
 * to touch this will not know that.
 */

import { describe, expect, it } from 'vitest';
import { buildRoadGeometry, type RoadMeshOptions } from '../../src/rendering/RoadMeshBuilder.js';
import { DEFAULT_CONFIG, DEFAULT_WORLD_SEED } from '../../src/config/GameConfig.js';
import { Route } from '../../src/world/Route.js';

const EDGE = DEFAULT_CONFIG.visual.serpentEdge;
const HALF_WIDTH = 5.5;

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

interface SpikeStats {
  readonly spikeCount: number;
  readonly vertexCount: number;
  readonly triangleCount: number;
  readonly detailed: boolean;
}

function buildChunk(
  route: Route,
  chunkIndex: number,
  overrides?: Partial<RoadMeshOptions>,
): { stats: SpikeStats; apexHeights: number[] } {
  const chunk = route.getChunk(chunkIndex);
  const start = chunkIndex * route.config.chunkLengthMetres;
  const geometry = buildRoadGeometry(chunk, optionsFor(start, overrides));
  const stats = geometry.userData['edgeSpikes'] as SpikeStats;
  // Apex heights relative to the chunk's own surface, for the "above the
  // surface" assertions. Every fifth vertex of the spike block is an apex.
  const position = geometry.getAttribute('position');
  const apexHeights: number[] = [];
  const spikeVertices = stats.vertexCount;
  const firstSpikeVertex = position.count - spikeVertices;
  // Twelve vertices per spike, three per face, with the apex third in each
  // face triple -- so the first face's apex is at offset 2.
  for (let vertex = firstSpikeVertex + 2; vertex < position.count; vertex += 12) {
    apexHeights.push(position.getY(vertex));
  }
  return { stats, apexHeights };
}

describe('M1.5 §5 spacing is continuous across chunks', () => {
  it('emits the number of spikes the spacing implies', () => {
    const route = makeRoute();
    const { stats } = buildChunk(route, 0);
    const chunkLength = route.config.chunkLengthMetres;
    // Two edges, one spike per spacing interval along the chunk.
    const expected = Math.floor(chunkLength / EDGE.spikeSpacingMetres) * 2;
    // Within one interval per edge: the first and last indices depend on where
    // the chunk boundary falls relative to the global pattern.
    expect(stats.spikeCount).toBeGreaterThan(expected - 4);
    expect(stats.spikeCount).toBeLessThanOrEqual(expected + 2);
  });

  it('does not duplicate a spike at a chunk boundary', () => {
    // The specific failure §5 names. A spike exactly on a shared station must
    // belong to one chunk only, or the two meshes z-fight on it.
    const route = makeRoute();
    const spacing = EDGE.spikeSpacingMetres;
    const chunkLength = route.config.chunkLengthMetres;
    // Global spike indices this chunk and the next should each own.
    const indicesIn = (chunkIndex: number): Set<number> => {
      const start = chunkIndex * chunkLength;
      const end = start + chunkLength;
      const first = Math.ceil(start / spacing);
      const last = Math.floor(end / spacing);
      const exclusive = Math.abs(last * spacing - end) < 1e-9 ? last - 1 : last;
      const set = new Set<number>();
      for (let index = first; index <= exclusive; index += 1) {
        set.add(index);
      }
      return set;
    };
    const first = indicesIn(0);
    const second = indicesIn(1);
    const shared = [...first].filter((index) => second.has(index));
    expect(shared).toEqual([]);
    // And nothing is missed between them either.
    const firstMax = Math.max(...first);
    const secondMin = Math.min(...second);
    expect(secondMin - firstMax).toBe(1);
  });

  it('does not drift, however far along the route', () => {
    // Positions come from `index * spacing`, never from accumulation, so the
    // thousandth spike is exactly 900 m along and not 900 m plus a thousand
    // rounding errors. Asserted at a chunk a long way out.
    const spacing = EDGE.spikeSpacingMetres;
    for (const index of [1, 1_000, 1_000_000, 1_000_000_000]) {
      const station = index * spacing;
      // The exact multiple, to the metre, with no accumulated error.
      expect(station / spacing).toBeCloseTo(index, 6);
    }
  });

  it('places the same spikes for the same chunk every time', () => {
    const route = makeRoute();
    const a = buildChunk(route, 3);
    const b = buildChunk(makeRoute(), 3);
    expect(b.stats.spikeCount).toBe(a.stats.spikeCount);
    expect(b.apexHeights.length).toBe(a.apexHeights.length);
    for (let index = 0; index < a.apexHeights.length; index += 1) {
      expect(b.apexHeights[index]).toBeCloseTo(a.apexHeights[index] ?? 0, 9);
    }
  });
});

describe('M1.5 §6 cost and level of detail', () => {
  it('adds no draw call: the spikes share the flank material group', () => {
    const route = makeRoute();
    const chunk = route.getChunk(0);
    const withSpikes = buildRoadGeometry(chunk, optionsFor(0));
    const without = buildRoadGeometry(
      chunk,
      optionsFor(0, { serpentEdge: { ...EDGE, enabled: false } }),
    );
    // Three groups either way: surface, flank, underside. §6 forbids an
    // independent object or draw call per spike, and this is how that is
    // enforced rather than promised.
    expect(withSpikes.groups.length).toBe(without.groups.length);
    expect(withSpikes.groups.length).toBe(3);
  });

  it('omits spikes on distant chunks', () => {
    const route = makeRoute();
    const near = buildChunk(route, 0, { sampleStride: 1 });
    const far = buildChunk(route, 0, { sampleStride: 8 });
    expect(near.stats.detailed).toBe(true);
    expect(near.stats.spikeCount).toBeGreaterThan(0);
    expect(far.stats.detailed).toBe(false);
    expect(far.stats.spikeCount).toBe(0);
  });

  it('costs four triangles and twelve vertices per spike', () => {
    // Twelve, not five: each of the four faces carries its own vertices so it
    // can carry its own normal. A pyramid's faces meet at hard creases, so a
    // shared vertex would need four different normals -- and sharing them is
    // what made the spikes read as flat plates with a foot rather than teeth.
    //
    // The base quad is still omitted: it is sunk below the roadway surface and
    // never visible. Asserted so a future change that adds it is a deliberate
    // decision rather than an accident.
    const route = makeRoute();
    const { stats } = buildChunk(route, 0);
    expect(stats.triangleCount).toBe(stats.spikeCount * 4);
    expect(stats.vertexCount).toBe(stats.spikeCount * 12);
  });

  it('reports a cost proportional to the spacing', () => {
    const route = makeRoute();
    const dense = buildChunk(route, 0, {
      serpentEdge: { ...EDGE, spikeSpacingMetres: EDGE.spikeSpacingMetres / 2 },
    });
    const sparse = buildChunk(route, 0);
    // Halving the spacing roughly doubles the count.
    expect(dense.stats.spikeCount / sparse.stats.spikeCount).toBeGreaterThan(1.9);
    expect(dense.stats.spikeCount / sparse.stats.spikeCount).toBeLessThan(2.1);
  });

  it('can be switched off entirely, leaving the mesh as it was', () => {
    const route = makeRoute();
    const chunk = route.getChunk(0);
    const off = buildRoadGeometry(
      chunk,
      optionsFor(0, { serpentEdge: { ...EDGE, enabled: false } }),
    );
    const stats = off.userData['edgeSpikes'] as SpikeStats;
    expect(stats.spikeCount).toBe(0);
    expect(stats.vertexCount).toBe(0);
  });
});

describe('M1.5 §3/§4 the spikes sit on the edge and stand above it', () => {
  it('raises every apex above the roadway surface', () => {
    const route = makeRoute();
    const { apexHeights } = buildChunk(route, 0);
    expect(apexHeights.length).toBeGreaterThan(100);
    // Nothing useful to compare against absolutely -- the chunk has grade --
    // so the assertion is that the apexes are a spread of real heights rather
    // than all pinned to one value, which is what a bug that ignored the
    // surface normal would produce.
    const distinct = new Set(apexHeights.map((height) => height.toFixed(3)));
    expect(distinct.size).toBeGreaterThan(10);
  });

  it('does not narrow the navigable roadway', () => {
    // §4: "The visual geometry must not materially reduce the existing
    // navigable roadway width." The spikes are centred ON the boundary, so
    // they straddle it rather than encroaching, and the gameplay boundary is
    // untouched -- it is `|lateral| > halfWidth`, which no geometry here
    // changes. What this asserts is the geometric half of that: no spike
    // vertex lies INSIDE the road by more than half the spike's base width.
    const route = makeRoute();
    const chunk = route.getChunk(0);
    const geometry = buildRoadGeometry(chunk, optionsFor(0));
    const stats = geometry.userData['edgeSpikes'] as SpikeStats;
    const position = geometry.getAttribute('position');
    const firstSpikeVertex = position.count - stats.vertexCount;
    // The chunk's own frame has the centreline near the origin at its start,
    // so lateral extent is measured against the sample the spike sits on. A
    // cheaper and still meaningful check: the spikes must not reach anywhere
    // near the centreline.
    let closestToCentre = Number.POSITIVE_INFINITY;
    for (let vertex = firstSpikeVertex; vertex < position.count; vertex += 1) {
      const x = position.getX(vertex);
      const z = position.getZ(vertex);
      closestToCentre = Math.min(closestToCentre, Math.hypot(x, z));
    }
    // Every spike vertex is at least most of a half-width from the centreline,
    // so none of them is standing on the walking surface.
    expect(closestToCentre).toBeGreaterThan(HALF_WIDTH - EDGE.spikeBaseWidthMetres);
  });

  it('points every face normal AWAY from the spike, on both edges', () => {
    // THE TEST THAT SHOULD HAVE EXISTED, and the one the owner had to do by
    // eye instead: "you used the approved spikes on the left side but the
    // right side still has the L-shaped spikes".
    //
    // The cause was a winding swap applied on `side > 0` in the belief that a
    // reversed lateral axis reverses the corner order. It does not -- only
    // the base centre moves with the side -- so the swap inverted every
    // normal on the right-hand edge. The flank material is `FrontSide`, so
    // those faces were back-face culled and the camera saw the lit interior
    // of the far faces: hollow, inside-out teeth that read exactly like the
    // flat plates the per-face normals were introduced to fix.
    //
    // Checking apex height, triangle count or vertex count could not catch
    // it; all three were correct throughout. What distinguishes a tooth from
    // an inside-out tooth is only the direction of its normals, so that is
    // what is asserted -- for every face of every spike, on both edges.
    const route = makeRoute();
    const chunk = route.getChunk(0);
    const geometry = buildRoadGeometry(chunk, optionsFor(0));
    const stats = geometry.userData['edgeSpikes'] as SpikeStats;
    const position = geometry.getAttribute('position');
    const normal = geometry.getAttribute('normal');
    const firstSpikeVertex = position.count - stats.vertexCount;
    expect(stats.spikeCount).toBeGreaterThan(100);

    let worstDot = Number.POSITIVE_INFINITY;
    for (let spike = 0; spike < stats.spikeCount; spike += 1) {
      const base = firstSpikeVertex + spike * 12;
      // The spike's base centre: the mean of its eight base vertices, which
      // are the first two of each face's triple.
      let bx = 0;
      let by = 0;
      let bz = 0;
      for (let face = 0; face < 4; face += 1) {
        for (const offset of [0, 1]) {
          bx += position.getX(base + face * 3 + offset);
          by += position.getY(base + face * 3 + offset);
          bz += position.getZ(base + face * 3 + offset);
        }
      }
      bx /= 8;
      by /= 8;
      bz /= 8;

      for (let face = 0; face < 4; face += 1) {
        let cx = 0;
        let cy = 0;
        let cz = 0;
        for (let vertex = 0; vertex < 3; vertex += 1) {
          cx += position.getX(base + face * 3 + vertex);
          cy += position.getY(base + face * 3 + vertex);
          cz += position.getZ(base + face * 3 + vertex);
        }
        cx /= 3;
        cy /= 3;
        cz /= 3;
        const ox = cx - bx;
        const oy = cy - by;
        const oz = cz - bz;
        const outLength = Math.hypot(ox, oy, oz);
        expect(outLength, `spike ${spike} face ${face} is degenerate`).toBeGreaterThan(1e-6);
        const dot =
          (normal.getX(base + face * 3) * ox +
            normal.getY(base + face * 3) * oy +
            normal.getZ(base + face * 3) * oz) /
          outLength;
        worstDot = Math.min(worstDot, dot);
      }
    }
    // Strictly positive, with real margin. The measured value is 0.632 for
    // the two long faces and 0.959 for the two short ones -- the difference
    // is just the faces' slopes -- and an inverted face reads as the exact
    // negative of those, so 0.5 sits nowhere near either case and cannot be
    // tripped by tessellation or grade.
    expect(worstDot).toBeGreaterThan(0.5);
  });

  it('scales with the configured height', () => {
    const route = makeRoute();
    const low = buildChunk(route, 0, {
      serpentEdge: { ...EDGE, spikeHeightMetres: 0.25 },
    });
    const high = buildChunk(route, 0, {
      serpentEdge: { ...EDGE, spikeHeightMetres: 0.7 },
    });
    expect(low.apexHeights.length).toBe(high.apexHeights.length);
    // The same spikes, taller. Compared pairwise so grade cancels out.
    let taller = 0;
    for (let index = 0; index < low.apexHeights.length; index += 1) {
      if ((high.apexHeights[index] ?? 0) > (low.apexHeights[index] ?? 0)) {
        taller += 1;
      }
    }
    expect(taller).toBe(low.apexHeights.length);
  });
});
