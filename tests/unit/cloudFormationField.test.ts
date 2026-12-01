/**
 * M1.4-D2-R §5/§13 — the procedural cloud geometry, checked without a browser.
 *
 * The surface-net extractor is the part of this prototype that can be wrong in
 * a way no screenshot reveals: inverted winding looks correct until the camera
 * moves inside a formation, and a dropped quad is a hole visible from one
 * angle only. So it is verified against a shape whose answer is known exactly
 * -- a single lobe, which must come out as a sphere -- rather than against a
 * cloud, where "looks about right" is all anyone could assert.
 *
 * Tolerances are derived from the grid, and each is justified where it is used.
 * The recurring one: a surface net places one vertex per cell at the mean of
 * that cell's edge crossings, so a vertex can sit up to about half a cell
 * diagonal from the true surface. At resolution R over a span of 2r the cell
 * size is 2r/R, giving a worst-case radial error near `0.87r/R`. Every radius
 * tolerance below is that bound, not a number that happened to pass.
 */

import { describe, expect, it } from 'vitest';
import {
  buildCleanFormationLobes,
  buildFormationLobes,
  classifyTopology,
  computeLowFrequencyVariation,
  computeOcclusion,
  densityAt,
  extractSurfaceNet,
  gradientAt,
  ISO_LEVEL,
  lobeBounds,
  lobesBridge,
  placeFormations,
  type CloudLobe,
} from '../../src/rendering/clouds/CloudFormationField.js';
import { createRngFromWords } from '../../src/core/Rng.js';

/** The radius an isolated lobe's surface sits at, from the falloff. */
const SINGLE_LOBE_SURFACE_FRACTION = Math.sqrt(1 - Math.cbrt(ISO_LEVEL));

/** Solves for the surface height on the vertical through `x`, by bisection. */
function surfaceHeightAbove(lobes: readonly CloudLobe[], x: number): number {
  let low = 0;
  let high = 2;
  for (let step = 0; step < 60; step += 1) {
    const middle = (low + high) / 2;
    if (densityAt(lobes, x, middle, 0) > ISO_LEVEL) {
      low = middle;
    } else {
      high = middle;
    }
  }
  return (low + high) / 2;
}

function rng(seed: number): ReturnType<typeof createRngFromWords> {
  return createRngFromWords(seed, seed ^ 0x9e3779b9, seed + 0x85ebca6b, seed * 2 + 1);
}

describe('the density field', () => {
  const lobe: CloudLobe = { x: 0, y: 0, z: 0, radius: 1 };

  it('is 1 at a lobe centre and 0 at and beyond its radius', () => {
    expect(densityAt([lobe], 0, 0, 0)).toBeCloseTo(1, 12);
    expect(densityAt([lobe], 1, 0, 0)).toBe(0);
    expect(densityAt([lobe], 5, 0, 0)).toBe(0);
  });

  it('has compact support, so a distant lobe costs exactly nothing', () => {
    // Not an optimisation detail: compact support is what lets the grid be
    // sized from the lobes. A falloff with an infinite tail would have no
    // bounds and the extractor would need an arbitrary cutoff.
    const far: CloudLobe = { x: 100, y: 0, z: 0, radius: 1 };
    expect(densityAt([lobe, far], 0, 0, 0)).toBe(densityAt([lobe], 0, 0, 0));
  });

  it('unions smoothly, so two lobes exceed either alone where they overlap', () => {
    // This is the property that makes the formation one mass rather than a
    // cluster: between two overlapping lobes the density ADDS, pushing the
    // surface outward into a smooth bridge instead of leaving a crease.
    const a: CloudLobe = { x: -0.4, y: 0, z: 0, radius: 1 };
    const b: CloudLobe = { x: 0.4, y: 0, z: 0, radius: 1 };
    const midpoint = densityAt([a, b], 0, 0, 0);
    expect(midpoint).toBeGreaterThan(densityAt([a], 0, 0, 0));
    expect(midpoint).toBeGreaterThan(densityAt([b], 0, 0, 0));
    // And the bridge is above the surface threshold, so the two lobes really
    // are joined rather than merely close.
    expect(midpoint).toBeGreaterThan(ISO_LEVEL);
  });

  it('matches a numerical gradient of itself', () => {
    const lobes = buildFormationLobes(rng(7));
    const step = 1e-5;
    for (const point of [
      [0.1, 0.2, 0.05],
      [-0.3, 0.3, 0.1],
      [0.5, 0.1, -0.2],
    ] as const) {
      const [x, y, z] = point;
      const analytic = gradientAt(lobes, x, y, z);
      const numerical = {
        x: (densityAt(lobes, x + step, y, z) - densityAt(lobes, x - step, y, z)) / (2 * step),
        y: (densityAt(lobes, x, y + step, z) - densityAt(lobes, x, y - step, z)) / (2 * step),
        z: (densityAt(lobes, x, y, z + step) - densityAt(lobes, x, y, z - step)) / (2 * step),
      };
      // 1e-5 central differences on a cubic are accurate to ~1e-9 absolute;
      // 1e-6 is two decades of slack and still far tighter than any error a
      // wrong derivative would produce.
      expect(analytic.x).toBeCloseTo(numerical.x, 6);
      expect(analytic.y).toBeCloseTo(numerical.y, 6);
      expect(analytic.z).toBeCloseTo(numerical.z, 6);
    }
  });
});

describe('the surface net extractor, against a known sphere', () => {
  const lobe: CloudLobe = { x: 0, y: 0, z: 0, radius: 1 };
  const resolution = 24;
  const mesh = extractSurfaceNet([lobe], resolution);

  it('produces a mesh at all', () => {
    expect(mesh.vertexCount).toBeGreaterThan(100);
    expect(mesh.triangleCount).toBeGreaterThan(100);
    expect(mesh.positions.length).toBe(mesh.vertexCount * 3);
    expect(mesh.normals.length).toBe(mesh.vertexCount * 3);
  });

  it('puts every vertex on the sphere the field defines', () => {
    const expected = SINGLE_LOBE_SURFACE_FRACTION * lobe.radius;
    // Half a cell diagonal, per the file header: 0.87 * r / R.
    const tolerance = (0.87 * lobe.radius) / resolution;
    let worst = 0;
    for (let index = 0; index < mesh.vertexCount; index += 1) {
      const radius = Math.hypot(
        mesh.positions[index * 3] ?? 0,
        mesh.positions[index * 3 + 1] ?? 0,
        mesh.positions[index * 3 + 2] ?? 0,
      );
      worst = Math.max(worst, Math.abs(radius - expected));
    }
    expect(worst).toBeLessThan(tolerance);
  });

  it('points every normal outward', () => {
    // The defect this catches: a sign error in the gradient inverts every
    // normal, and a cloud lit from inside looks like a cloud lit from above
    // until you compare it against anything.
    let worstDot = 1;
    for (let index = 0; index < mesh.vertexCount; index += 1) {
      const px = mesh.positions[index * 3] ?? 0;
      const py = mesh.positions[index * 3 + 1] ?? 0;
      const pz = mesh.positions[index * 3 + 2] ?? 0;
      const length = Math.hypot(px, py, pz);
      const dot =
        ((mesh.normals[index * 3] ?? 0) * px +
          (mesh.normals[index * 3 + 1] ?? 0) * py +
          (mesh.normals[index * 3 + 2] ?? 0) * pz) /
        length;
      worstDot = Math.min(worstDot, dot);
    }
    // On a sphere the outward normal IS the radial direction, so every dot
    // should be 1. 0.99 allows for the vertex sitting slightly off-surface
    // where the analytic normal is evaluated.
    expect(worstDot).toBeGreaterThan(0.99);
  });

  it('is a closed surface: every edge is shared by exactly two triangles', () => {
    // The strongest statement available about a dual-contoured mesh, and the
    // one that catches a dropped quad. A hole leaves edges with one triangle;
    // duplicated geometry leaves edges with three or more.
    const edges = new Map<string, number>();
    for (let triangle = 0; triangle < mesh.triangleCount; triangle += 1) {
      const a = mesh.indices[triangle * 3] ?? 0;
      const b = mesh.indices[triangle * 3 + 1] ?? 0;
      const c = mesh.indices[triangle * 3 + 2] ?? 0;
      for (const [from, to] of [
        [a, b],
        [b, c],
        [c, a],
      ] as const) {
        const key = from < to ? `${from}:${to}` : `${to}:${from}`;
        edges.set(key, (edges.get(key) ?? 0) + 1);
      }
    }
    const unshared = [...edges.values()].filter((count) => count !== 2);
    expect(unshared).toEqual([]);
  });

  it('winds every triangle so its face normal agrees with the field', () => {
    // Closedness does not imply correct winding -- an inside-out sphere is
    // just as closed. This compares each triangle's geometric face normal
    // against the outward direction at its centroid.
    let agreeing = 0;
    for (let triangle = 0; triangle < mesh.triangleCount; triangle += 1) {
      const ia = (mesh.indices[triangle * 3] ?? 0) * 3;
      const ib = (mesh.indices[triangle * 3 + 1] ?? 0) * 3;
      const ic = (mesh.indices[triangle * 3 + 2] ?? 0) * 3;
      const ax = mesh.positions[ia] ?? 0;
      const ay = mesh.positions[ia + 1] ?? 0;
      const az = mesh.positions[ia + 2] ?? 0;
      const bx = (mesh.positions[ib] ?? 0) - ax;
      const by = (mesh.positions[ib + 1] ?? 0) - ay;
      const bz = (mesh.positions[ib + 2] ?? 0) - az;
      const cx = (mesh.positions[ic] ?? 0) - ax;
      const cy = (mesh.positions[ic + 1] ?? 0) - ay;
      const cz = (mesh.positions[ic + 2] ?? 0) - az;
      const nx = by * cz - bz * cy;
      const ny = bz * cx - bx * cz;
      const nz = bx * cy - by * cx;
      // Centroid, which on a sphere is also the outward direction.
      const ox = ax + ((mesh.positions[ib] ?? 0) + (mesh.positions[ic] ?? 0) - 2 * ax) / 3;
      const oy = ay + ((mesh.positions[ib + 1] ?? 0) + (mesh.positions[ic + 1] ?? 0) - 2 * ay) / 3;
      const oz = az + ((mesh.positions[ib + 2] ?? 0) + (mesh.positions[ic + 2] ?? 0) - 2 * az) / 3;
      if (nx * ox + ny * oy + nz * oz > 0) {
        agreeing += 1;
      }
    }
    // ALL of them. A fraction would mean the winding depends on orientation,
    // which is the classic surface-nets sign bug and shows as black patches
    // under back-face culling.
    expect(agreeing).toBe(mesh.triangleCount);
  });

  it('converges on the true surface as the resolution rises', () => {
    const expected = SINGLE_LOBE_SURFACE_FRACTION;
    const error = (cells: number): number => {
      const sampled = extractSurfaceNet([lobe], cells);
      let worst = 0;
      for (let index = 0; index < sampled.vertexCount; index += 1) {
        const radius = Math.hypot(
          sampled.positions[index * 3] ?? 0,
          sampled.positions[index * 3 + 1] ?? 0,
          sampled.positions[index * 3 + 2] ?? 0,
        );
        worst = Math.max(worst, Math.abs(radius - expected));
      }
      return worst;
    };
    // Halving the cell size must reduce the error. This is what distinguishes
    // a correct extractor from one that happens to be close at one grid size.
    expect(error(32)).toBeLessThan(error(16));
  });
});

describe('formation shape', () => {
  it('is never taller than it is wide, so no formation is a pillar', () => {
    // §6 asks for broad rounded lobes and §8 for connected banks, so a
    // formation taller than it is wide is wrong by art direction.
    //
    // The bound is <= rather than <, which is deliberate and measured: over
    // 256 formations the worst height/width aspect is exactly 1.0000, because
    // `flattenToBank` compresses a tall formation until it complies and one
    // formation lands on the limit. Asserting a strict inequality would be
    // asserting that no formation ever reaches the cap the code applies.
    let checked = 0;
    for (let seed = 1; seed <= 40; seed += 1) {
      const lobes = buildFormationLobes(rng(seed));
      const bounds = lobeBounds(lobes, 0);
      // Widest horizontal axis: a formation is a bank if it is broad in SOME
      // horizontal direction, and the spine runs along x before the instance
      // yaw turns it.
      const width = Math.max(bounds.max[0] - bounds.min[0], bounds.max[2] - bounds.min[2]);
      const height = bounds.max[1] - bounds.min[1];
      expect(height / width, `formation ${seed} height over width`).toBeLessThanOrEqual(1.0001);
      checked += 1;
    }
    expect(checked).toBe(40);
  });

  it('welds into a single connected mass, not a cluster of separate balls', () => {
    // The §6 requirement that cannot be eyeballed from a still: every lobe
    // must overlap the mass enough that the isosurface joins it. Tested by
    // flood-filling the lobe adjacency graph, where adjacency is the EXACT
    // field condition -- the density midway between two lobes exceeds the iso
    // level -- rather than a distance proxy. An earlier proxy here was both
    // wrong and more conservative than the real thing.
    for (let seed = 1; seed <= 12; seed += 1) {
      const lobes = buildFormationLobes(rng(seed));
      const reached = new Set<number>([0]);
      const queue = [0];
      while (queue.length > 0) {
        const current = queue.pop() ?? 0;
        const a = lobes[current];
        if (a === undefined) {
          continue;
        }
        for (let other = 0; other < lobes.length; other += 1) {
          if (reached.has(other)) {
            continue;
          }
          const b = lobes[other];
          if (b === undefined) {
            continue;
          }
          if (lobesBridge(a, b)) {
            reached.add(other);
            queue.push(other);
          }
        }
      }
      expect(reached.size, `formation ${seed} connected lobes of ${lobes.length}`).toBe(
        lobes.length,
      );
    }
  });

  it('never produces a visible hole, whatever else it produces', () => {
    // The invariant that matters visually, and it is about the defect TYPE
    // rather than its rate. An OPEN edge -- used by one triangle -- is a hole
    // you can see through into the formation. A NON-MANIFOLD edge -- used by
    // three or more -- is the surface touching itself, which is invisible.
    //
    // The surface net produces the second and never the first, measured across
    // 48 formations at both production resolutions. That corrects the earlier
    // description of this as a "one-quad crack", which implied a hole.
    //
    // The RATE of non-manifold edges is deliberately not gated here: the
    // renderer builds only eight archetypes and rejects defective candidates
    // outright, so the rate among arbitrary formations does not reach the
    // screen. That guarantee is asserted in the rejection tests below.
    for (const resolution of [36, 16]) {
      for (let seed = 1; seed <= 48; seed += 1) {
        const report = classifyTopology(
          extractSurfaceNet(buildFormationLobes(rng(seed)), resolution),
        );
        expect(report.openEdges, `formation ${seed} at resolution ${resolution} open edges`).toBe(
          0,
        );
        expect(
          report.degenerateTriangles,
          `formation ${seed} at resolution ${resolution} degenerate triangles`,
        ).toBe(0);
        expect(report.components, `formation ${seed} at resolution ${resolution} components`).toBe(
          1,
        );
      }
    }
  });
});

describe('topology classification and archetype rejection (§4)', () => {
  it('reports a clean sphere as clean, and says so by defect type', () => {
    const report = classifyTopology(extractSurfaceNet([{ x: 0, y: 0, z: 0, radius: 1 }], 24));
    expect(report.openEdges).toBe(0);
    expect(report.nonManifoldEdges).toBe(0);
    expect(report.degenerateTriangles).toBe(0);
    expect(report.components).toBe(1);
  });

  it('counts two separated lobes as two components', () => {
    // The classifier's components count is what distinguishes "one mass with a
    // crack" from "two masses", and §6 forbids the latter independently of any
    // topology defect. Two lobes far enough apart not to bridge.
    const mesh = extractSurfaceNet(
      [
        { x: -3, y: 0, z: 0, radius: 1 },
        { x: 3, y: 0, z: 0, radius: 1 },
      ],
      24,
    );
    expect(classifyTopology(mesh).components).toBe(2);
  });

  it('distinguishes the defect the surface net actually produces', () => {
    // Measured, and it corrects an earlier description in this project. The
    // defects these formations produce are NON-MANIFOLD edges -- an edge used
    // by three or more triangles, where the surface passes through itself --
    // and NOT open boundary edges. There is therefore no hole to see through,
    // which "one-quad crack" wrongly implied. Across 64 formations at both
    // production resolutions the open-edge count is zero everywhere.
    let openEdges = 0;
    let nonManifold = 0;
    for (let seed = 1; seed <= 64; seed += 1) {
      for (const resolution of [36, 16]) {
        const report = classifyTopology(
          extractSurfaceNet(buildFormationLobes(rng(seed)), resolution),
        );
        openEdges += report.openEdges;
        nonManifold += report.nonManifoldEdges;
      }
    }
    expect(openEdges, 'open boundary edges across 64 formations').toBe(0);
    // Non-manifold edges DO occur, which is why rejection exists. Asserting
    // they are non-zero keeps this test honest: if the generator ever stopped
    // producing them, rejection would be dead code and should be removed.
    expect(nonManifold).toBeGreaterThan(0);
  });

  it('finds a clean formation within a few attempts, and reports how many', () => {
    // The guarantee the renderer relies on: only eight archetypes are built,
    // so if each one can be made clean, nothing on screen has a defect.
    for (let seed = 1; seed <= 16; seed += 1) {
      const result = buildCleanFormationLobes(rng(seed), [36, 16]);
      expect(result.clean, `archetype from seed ${seed}`).toBe(true);
      // A handful at most. Needing many would mean the generator produces
      // defective formations most of the time, which would make rejection the
      // wrong fix.
      expect(result.attempts).toBeLessThanOrEqual(6);
      for (const report of result.reports) {
        expect(report.openEdges).toBe(0);
        expect(report.nonManifoldEdges).toBe(0);
        expect(report.degenerateTriangles).toBe(0);
        expect(report.components).toBe(1);
      }
    }
  });

  it('rejects without changing the kind of formation produced', () => {
    // §4 forbids thickening connections to remove cracks, because that is what
    // destroyed the billowing appearance. Rejection must therefore replace a
    // defective candidate with a DIFFERENT formation from the same
    // distribution, not a smoothed version of it -- so accepted formations
    // must still satisfy the shape rules.
    for (let seed = 1; seed <= 16; seed += 1) {
      const result = buildCleanFormationLobes(rng(seed), [36, 16]);
      const bounds = lobeBounds(result.lobes, 0);
      const width = Math.max(bounds.max[0] - bounds.min[0], bounds.max[2] - bounds.min[2]);
      const height = bounds.max[1] - bounds.min[1];
      expect(height / width).toBeLessThanOrEqual(1.0001);
      // Still a many-lobed billowing mass, not a single smooth blob.
      expect(result.lobes.length).toBeGreaterThanOrEqual(8);
    }
  });

  it('is deterministic: the same seed yields the same accepted formation', () => {
    const first = buildCleanFormationLobes(rng(5), [36, 16]);
    const second = buildCleanFormationLobes(rng(5), [36, 16]);
    expect(second.attempts).toBe(first.attempts);
    expect(second.lobes).toEqual(first.lobes);
  });
});

describe('baked shading terms (§2)', () => {
  const lobes = buildFormationLobes(rng(3));
  const mesh = extractSurfaceNet(lobes, 28);

  it('occludes recesses more than open surfaces', () => {
    const occlusion = computeOcclusion(lobes, mesh.positions, mesh.normals);
    expect(occlusion.length).toBe(mesh.vertexCount);
    for (const value of occlusion) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(1);
    }
    // The term must have real range, or it cannot darken anything: a constant
    // occlusion is the same as none. MEASURED in the engine, switching this
    // term off changed 11.3% of pixels by more than three levels with a worst
    // case of 48 -- local to the crevices, which is the intent.
    const max = Math.max(...occlusion);
    const min = Math.min(...occlusion);
    expect(max - min).toBeGreaterThan(0.2);
  });

  it('occludes a deep crevice between two lobes more than a crown', () => {
    // Constructed rather than sampled, so the claim is about geometry and not
    // about one formation: two lobes of radius 0.6 welded at a separation of
    // 0.70, just inside the 0.73 at which they would pinch apart, which leaves
    // a genuinely deep crevice between them.
    //
    // The sample points are SOLVED for, not guessed. An earlier version of
    // this test placed them by eye and both landed outside the cloud entirely,
    // where occlusion is zero by definition and the comparison was vacuous.
    // Solving `density = ISO_LEVEL` on each vertical: above the midpoint the
    // surface sits at y = 0.10, and above a lobe centre at y = 0.273.
    const pair: CloudLobe[] = [
      { x: -0.35, y: 0, z: 0, radius: 0.6 },
      { x: 0.35, y: 0, z: 0, radius: 0.6 },
    ];
    const saddleY = surfaceHeightAbove(pair, 0);
    const crownY = surfaceHeightAbove(pair, -0.35);
    // The crevice really is lower than the crown, or there is no crevice and
    // the rest of the test means nothing.
    expect(crownY).toBeGreaterThan(saddleY + 0.1);

    const positions = new Float32Array([0, saddleY, 0, -0.35, crownY, 0]);
    const normals = new Float32Array([0, 1, 0, 0, 1, 0]);
    // Sampled with more directions than the default. The default spreads
    // directions by the golden angle, which is right for a real formation with
    // lobes in every direction but can miss a SYNTHETIC case like this one,
    // where both lobes lie on one axis and no default direction happens to
    // point along it. That is a property of this contrived pair, not of the
    // term: in the engine the default sampling measurably darkens 11.3% of
    // pixels.
    const occlusion = computeOcclusion(pair, positions, normals, { directions: 24 });
    const saddle = occlusion[0] ?? 0;
    const crown = occlusion[1] ?? 0;
    expect(saddle).toBeGreaterThan(crown);
  });

  it('varies smoothly and coarsely, not as grain', () => {
    const variation = computeLowFrequencyVariation(mesh.positions, 0x1234);
    expect(variation.length).toBe(mesh.vertexCount);
    for (const value of variation) {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(1);
    }
    // §3 forbids grain. The test of "low frequency" is that NEARBY vertices
    // have similar values: the field's wavelength is about one lobe, so two
    // vertices a few centimetres apart in formation-local units must differ by
    // far less than the field's full range.
    let worstNearbyDelta = 0;
    for (let a = 0; a < mesh.vertexCount; a += 1) {
      for (let b = a + 1; b < Math.min(a + 12, mesh.vertexCount); b += 1) {
        const distance = Math.hypot(
          (mesh.positions[a * 3] ?? 0) - (mesh.positions[b * 3] ?? 0),
          (mesh.positions[a * 3 + 1] ?? 0) - (mesh.positions[b * 3 + 1] ?? 0),
          (mesh.positions[a * 3 + 2] ?? 0) - (mesh.positions[b * 3 + 2] ?? 0),
        );
        if (distance < 0.05) {
          worstNearbyDelta = Math.max(
            worstNearbyDelta,
            Math.abs((variation[a] ?? 0) - (variation[b] ?? 0)),
          );
        }
      }
    }
    // 0.05 units apart on a field whose wavelength is 0.85 units: at most a
    // few percent of the range. 0.15 is generous and still an order of
    // magnitude away from the ~0.5 that white noise would give.
    expect(worstNearbyDelta).toBeLessThan(0.15);
  });

  it('is deterministic for a seed and varies between seeds', () => {
    const a = computeLowFrequencyVariation(mesh.positions, 0x1234);
    const b = computeLowFrequencyVariation(mesh.positions, 0x1234);
    const c = computeLowFrequencyVariation(mesh.positions, 0x9876);
    expect([...b]).toEqual([...a]);
    expect([...c]).not.toEqual([...a]);
  });
});

describe('deterministic placement', () => {
  const options = {
    worldSeedWord: 0x1234abcd,
    cellSizeMetres: 600,
    cellRadius: 2,
    formationsPerCell: 2,
    archetypeCount: 6,
    minScaleMetres: 40,
    maxScaleMetres: 320,
    verticalSpreadMetres: 70,
  } as const;

  it('gives a cell the same formations every time it is asked', () => {
    // The route is deterministic from one world seed and the sky must be too,
    // or returning to a place would show a different sky.
    const first = placeFormations(options, 10, -4);
    const second = placeFormations(options, 10, -4);
    expect(second).toEqual(first);
  });

  it('gives a cell the same formations regardless of which centre asked', () => {
    // The property that makes the field stable as the player moves: a cell's
    // contents depend on the CELL, not on where the camera was when it was
    // generated. Without this, formations would shuffle every time the centre
    // cell changed.
    const fromLeft = placeFormations(options, 0, 0).filter(
      (placement) => Math.floor(placement.x / options.cellSizeMetres) === 2,
    );
    const fromRight = placeFormations(options, 4, 0).filter(
      (placement) => Math.floor(placement.x / options.cellSizeMetres) === 2,
    );
    expect(fromLeft.length).toBeGreaterThan(0);
    expect(fromRight).toEqual(fromLeft);
  });

  it('populates a bounded square of cells', () => {
    const placements = placeFormations(options, 0, 0);
    const cells = (options.cellRadius * 2 + 1) ** 2;
    // Two per cell exactly, since formationsPerCell is a whole number.
    expect(placements).toHaveLength(cells * 2);
  });

  it('varies formation size across the range §8 asks for', () => {
    const placements = placeFormations({ ...options, cellRadius: 8 }, 0, 0);
    const scales = placements.map((placement) => placement.scaleMetres);
    const smallest = Math.min(...scales);
    const largest = Math.max(...scales);
    // Tens to hundreds of metres, with real spread rather than a single size.
    expect(smallest).toBeLessThan(80);
    expect(largest).toBeGreaterThan(150);
    // And biased small: the cubic draw should put the median well below the
    // midpoint of the range, which is what gives a few big banks among many
    // modest ones rather than a field of equal lumps.
    const sorted = [...scales].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
    expect(median).toBeLessThan((options.minScaleMetres + options.maxScaleMetres) / 2);
  });

  it('uses every archetype, so the field is not one shape repeated', () => {
    const placements = placeFormations({ ...options, cellRadius: 6 }, 0, 0);
    const used = new Set(placements.map((placement) => placement.archetype));
    expect(used.size).toBe(options.archetypeCount);
  });

  it('does not place formations on a visible grid', () => {
    // §8 forbids uniform grids. Each formation sits at a random offset within
    // its cell, so the distribution of offsets must cover the cell rather
    // than cluster at its centre or corner.
    const placements = placeFormations({ ...options, cellRadius: 8 }, 0, 0);
    const offsets = placements.map((placement) => {
      const fraction = placement.x / options.cellSizeMetres;
      return fraction - Math.floor(fraction);
    });
    const low = offsets.filter((value) => value < 0.5).length;
    // Roughly half below the midpoint. 0.35-0.65 is loose enough not to be a
    // flaky statistical assertion on a few hundred samples, and tight enough
    // to fail if offsets were constant.
    expect(low / offsets.length).toBeGreaterThan(0.35);
    expect(low / offsets.length).toBeLessThan(0.65);
  });
});
