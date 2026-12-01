/**
 * M1.4-D2-R §5 — procedural cloud formation geometry. Pure maths, no three.js.
 *
 * This module answers one question: can a stylised isosurface over a handful of
 * rounded density lobes produce a convincing billowing golden cloud? Everything
 * here is deterministic and testable without a browser, which is why the
 * three.js side lives separately in `ProceduralCloudLayer.ts`.
 *
 * ## Why an isosurface over lobes, and not the alternatives
 *
 * §5 lists five candidate techniques and asks for the simplest that is
 * technically feasible.
 *
 * | Technique | Verdict |
 * | --- | --- |
 * | Overlapping ellipsoid meshes | Rejected. §6 forbids "visible collections of identical spheres", and separate ellipsoids show exactly that: each one keeps its own silhouette and its own hard edge where it intersects its neighbour. |
 * | Metaball / density-lobe isosurface | **Chosen.** The union is computed in the density field, so neighbouring lobes WELD into one organic mass with no internal boundary. That is the difference between a cluster of balls and a cloud. |
 * | Noise-displaced rounded surfaces | Rejected as the primary form. Displacement roughens a silhouette it cannot change; a displaced sphere is still a sphere. Noise is useful on top of a good silhouette, not instead of one. |
 * | Marching cubes | Rejected in favour of surface nets, below. |
 * | Ray-marched volumetrics | Out of scope by §12 unless this prototype fails. |
 *
 * ## Why surface nets rather than marching cubes
 *
 * Both extract an isosurface. Marching cubes needs a 256-entry triangle table
 * that is impossible to verify by reading it, and a transcription error in one
 * entry produces holes that only show from one angle. Surface nets ("naive"
 * dual contouring) needs no table at all: one vertex per cell at the average of
 * its edge crossings, then a quad across every grid edge whose sign changes.
 * It is about sixty lines, it is checkable by reasoning, and it produces
 * smoother, rounder output than marching cubes at the same grid resolution --
 * which is the whole point here.
 *
 * Its known weakness is that it cannot represent two surfaces inside one cell.
 * That is NOT irrelevant here, which an earlier version of this comment
 * claimed: the lobes are far larger than a cell, but the NECK where two lobes
 * meet need not be, and a neck thinner than a cell leaves one quad unjoined.
 * MEASURED at 1.2-4.7% of formations depending on grid resolution, always
 * exactly one quad, never more. See WELD_TIGHTNESS for the measurements and
 * for why fattening the welds -- not raising the resolution -- is the lever.
 *
 * ## Normals come from the field, not from the mesh
 *
 * Normals are the analytic gradient of the density field at the vertex, not an
 * average of adjacent face normals. The field is smooth everywhere, so the
 * normals are smooth everywhere, and the faceting that would otherwise reveal
 * the grid resolution disappears. This is what keeps §6's "excessively hard
 * mesh boundaries" away. The falloff below was chosen partly because its
 * gradient is trivial to differentiate exactly.
 */

import { combine32, createRngFromWords, mix32, type Rng } from '../../core/Rng.js';

/** One rounded density lobe, in formation-local units. */
export interface CloudLobe {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Radius of the lobe's support. Density is exactly zero beyond it. */
  readonly radius: number;
}

export interface CloudMeshData {
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly indices: Uint32Array;
  readonly vertexCount: number;
  readonly triangleCount: number;
}

/**
 * The density threshold the surface is extracted at.
 *
 * Not arbitrary. A single lobe's density at its own centre is 1, falling to 0
 * at its radius, so an isolated lobe's surface sits where `(1 - d²/r²)³ =
 * ISO_LEVEL`. At 0.5 that is d = 0.5581r -- comfortably inside the support, so
 * the surface is in the smooth interior of the falloff rather than out at the
 * flat tail where the gradient vanishes and normals become unstable.
 *
 * Lower values inflate every lobe and merge the whole formation into one
 * balloon; higher values shrink the lobes apart until they stop welding and
 * become the sphere cluster §6 forbids.
 */
export const ISO_LEVEL = 0.5;

/**
 * Density of the lobe field at a point.
 *
 * `(1 - d²/r²)³` for each lobe, summed, clamped to zero outside each radius.
 * Compact support matters: it bounds the formation exactly, so the grid can be
 * sized from the lobes, and it means a lobe costs nothing at distance.
 */
export function densityAt(lobes: readonly CloudLobe[], x: number, y: number, z: number): number {
  let total = 0;
  for (const lobe of lobes) {
    const dx = x - lobe.x;
    const dy = y - lobe.y;
    const dz = z - lobe.z;
    const squared = (dx * dx + dy * dy + dz * dz) / (lobe.radius * lobe.radius);
    if (squared >= 1) {
      continue;
    }
    const falloff = 1 - squared;
    total += falloff * falloff * falloff;
  }
  return total;
}

/**
 * Analytic gradient of {@link densityAt}.
 *
 * d/dx of `(1 - d²/r²)³` is `3(1 - d²/r²)² · (-2dx/r²)`. Exact, so the normals
 * carry no finite-difference error and no dependence on a step size.
 */
export function gradientAt(
  lobes: readonly CloudLobe[],
  x: number,
  y: number,
  z: number,
): { x: number; y: number; z: number } {
  let gx = 0;
  let gy = 0;
  let gz = 0;
  for (const lobe of lobes) {
    const dx = x - lobe.x;
    const dy = y - lobe.y;
    const dz = z - lobe.z;
    const radiusSquared = lobe.radius * lobe.radius;
    const squared = (dx * dx + dy * dy + dz * dz) / radiusSquared;
    if (squared >= 1) {
      continue;
    }
    const falloff = 1 - squared;
    // -6(1 - d²/r²)² / r², the common factor of all three components.
    const scale = (-6 * falloff * falloff) / radiusSquared;
    gx += scale * dx;
    gy += scale * dy;
    gz += scale * dz;
  }
  return { x: gx, y: gy, z: gz };
}

/**
 * Radius of a sphere about the origin containing the whole lobe field.
 *
 * Measured from the lobes rather than assumed, because it is the conservative
 * bound frustum culling depends on (M1.4-D2-O §4): an underestimate culls a
 * formation that is partly on screen and pops it out at the frame edge. The
 * formation's pivot is its recentred middle, so this is `max(|centre| +
 * radius)` over the lobes.
 */
export function lobeBoundingRadius(lobes: readonly CloudLobe[]): number {
  let worst = 0;
  for (const lobe of lobes) {
    worst = Math.max(worst, Math.hypot(lobe.x, lobe.y, lobe.z) + lobe.radius);
  }
  return worst;
}

/** Axis-aligned bounds of the field's support, with one cell of margin. */
export function lobeBounds(
  lobes: readonly CloudLobe[],
  margin: number,
): { min: [number, number, number]; max: [number, number, number] } {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  for (const lobe of lobes) {
    minX = Math.min(minX, lobe.x - lobe.radius);
    minY = Math.min(minY, lobe.y - lobe.radius);
    minZ = Math.min(minZ, lobe.z - lobe.radius);
    maxX = Math.max(maxX, lobe.x + lobe.radius);
    maxY = Math.max(maxY, lobe.y + lobe.radius);
    maxZ = Math.max(maxZ, lobe.z + lobe.radius);
  }
  return {
    min: [minX - margin, minY - margin, minZ - margin],
    max: [maxX + margin, maxY + margin, maxZ + margin],
  };
}

/**
 * Extracts the isosurface of a lobe field as a triangle mesh (surface nets).
 *
 * `resolution` is the number of grid CELLS along the longest axis; the other
 * axes get proportionally fewer, so cells stay close to cubic and the surface
 * is not finer in one direction than another.
 *
 * The two passes are the whole algorithm:
 *
 *  1. For every cell whose eight corners do not all share a sign, place one
 *     vertex at the mean of the cell's edge crossings and record its index.
 *  2. For every grid edge whose two ends differ in sign, emit a quad joining
 *     the four cells around that edge. Those cells are guaranteed to hold
 *     vertices, because an edge that crosses the surface is an edge of all
 *     four.
 */
export function extractSurfaceNet(
  lobes: readonly CloudLobe[],
  resolution: number,
  isoLevel: number = ISO_LEVEL,
): CloudMeshData {
  const cells = Math.max(4, Math.floor(resolution));
  const bounds = lobeBounds(lobes, 0);
  const span = [
    bounds.max[0] - bounds.min[0],
    bounds.max[1] - bounds.min[1],
    bounds.max[2] - bounds.min[2],
  ] as const;
  const longest = Math.max(span[0], span[1], span[2]);
  // Cell size from the longest axis, then each axis gets whole cells plus a
  // ring of margin so the surface always closes inside the grid.
  const cellSize = longest / cells;
  const counts: [number, number, number] = [0, 0, 0];
  const origin: [number, number, number] = [0, 0, 0];
  for (let axis = 0; axis < 3; axis += 1) {
    const needed = Math.ceil((span[axis] ?? 0) / cellSize) + 2;
    counts[axis] = needed;
    // Centre the grid on the field so the margin is even on both sides.
    const gridSpan = needed * cellSize;
    origin[axis] = (bounds.min[axis] ?? 0) - (gridSpan - (span[axis] ?? 0)) / 2;
  }

  const [cx, cy, cz] = counts;
  const sampleCountX = cx + 1;
  const sampleCountY = cy + 1;
  const sampleCountZ = cz + 1;

  // Sample the field once per grid corner. Sampling inside the cell loop would
  // evaluate every interior corner eight times.
  const field = new Float32Array(sampleCountX * sampleCountY * sampleCountZ);
  const sampleIndex = (i: number, j: number, k: number): number =>
    (k * sampleCountY + j) * sampleCountX + i;
  for (let k = 0; k < sampleCountZ; k += 1) {
    const z = origin[2] + k * cellSize;
    for (let j = 0; j < sampleCountY; j += 1) {
      const y = origin[1] + j * cellSize;
      for (let i = 0; i < sampleCountX; i += 1) {
        const x = origin[0] + i * cellSize;
        field[sampleIndex(i, j, k)] = densityAt(lobes, x, y, z) - isoLevel;
      }
    }
  }

  // The twelve edges of a cell, as pairs of corner offsets.
  const CORNERS: readonly (readonly [number, number, number])[] = [
    [0, 0, 0],
    [1, 0, 0],
    [1, 1, 0],
    [0, 1, 0],
    [0, 0, 1],
    [1, 0, 1],
    [1, 1, 1],
    [0, 1, 1],
  ];
  const EDGES: readonly (readonly [number, number])[] = [
    [0, 1],
    [1, 2],
    [2, 3],
    [3, 0],
    [4, 5],
    [5, 6],
    [6, 7],
    [7, 4],
    [0, 4],
    [1, 5],
    [2, 6],
    [3, 7],
  ];

  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  // -1 means "no vertex in this cell".
  const cellVertex = new Int32Array(cx * cy * cz).fill(-1);
  const cellIndex = (i: number, j: number, k: number): number => (k * cy + j) * cx + i;

  const corner = [0, 0, 0, 0, 0, 0, 0, 0];
  for (let k = 0; k < cz; k += 1) {
    for (let j = 0; j < cy; j += 1) {
      for (let i = 0; i < cx; i += 1) {
        let negative = 0;
        for (let c = 0; c < 8; c += 1) {
          const offset = CORNERS[c] ?? [0, 0, 0];
          const value =
            field[sampleIndex(i + (offset[0] ?? 0), j + (offset[1] ?? 0), k + (offset[2] ?? 0))] ??
            0;
          corner[c] = value;
          if (value < 0) {
            negative += 1;
          }
        }
        if (negative === 0 || negative === 8) {
          continue;
        }

        // Mean of the crossings on this cell's edges. Averaging rather than
        // solving a QEF is what makes this "naive" surface nets, and it is the
        // right trade here: the extra smoothing it introduces is exactly the
        // soft, rounded look the clouds want.
        let sumX = 0;
        let sumY = 0;
        let sumZ = 0;
        let crossings = 0;
        for (const edge of EDGES) {
          const a = corner[edge[0]] ?? 0;
          const b = corner[edge[1]] ?? 0;
          if (a < 0 === b < 0) {
            continue;
          }
          const t = a / (a - b);
          const ca = CORNERS[edge[0]] ?? [0, 0, 0];
          const cb = CORNERS[edge[1]] ?? [0, 0, 0];
          sumX += (ca[0] ?? 0) + t * ((cb[0] ?? 0) - (ca[0] ?? 0));
          sumY += (ca[1] ?? 0) + t * ((cb[1] ?? 0) - (ca[1] ?? 0));
          sumZ += (ca[2] ?? 0) + t * ((cb[2] ?? 0) - (ca[2] ?? 0));
          crossings += 1;
        }
        if (crossings === 0) {
          continue;
        }
        const x = origin[0] + (i + sumX / crossings) * cellSize;
        const y = origin[1] + (j + sumY / crossings) * cellSize;
        const z = origin[2] + (k + sumZ / crossings) * cellSize;

        cellVertex[cellIndex(i, j, k)] = positions.length / 3;
        positions.push(x, y, z);

        // Outward normal is the NEGATIVE gradient: density decreases outward,
        // so the gradient points into the cloud.
        const gradient = gradientAt(lobes, x, y, z);
        const length = Math.hypot(gradient.x, gradient.y, gradient.z);
        if (length > 1e-12) {
          normals.push(-gradient.x / length, -gradient.y / length, -gradient.z / length);
        } else {
          normals.push(0, 1, 0);
        }
      }
    }
  }

  // Pass two: a quad per sign-changing grid edge, joining the four cells that
  // share it. Winding follows the sign of the edge's first end, so every
  // triangle faces outward.
  for (let k = 0; k < cz; k += 1) {
    for (let j = 0; j < cy; j += 1) {
      for (let i = 0; i < cx; i += 1) {
        const base = field[sampleIndex(i, j, k)] ?? 0;
        const baseNegative = base < 0;

        // Along +x: the four cells around it differ in j and k.
        if (j > 0 && k > 0) {
          const other = field[sampleIndex(i + 1, j, k)] ?? 0;
          if (baseNegative !== other < 0) {
            addQuad(
              indices,
              cellVertex[cellIndex(i, j, k)] ?? -1,
              cellVertex[cellIndex(i, j - 1, k)] ?? -1,
              cellVertex[cellIndex(i, j - 1, k - 1)] ?? -1,
              cellVertex[cellIndex(i, j, k - 1)] ?? -1,
              baseNegative,
            );
          }
        }
        // Along +y: the four cells differ in i and k.
        if (i > 0 && k > 0) {
          const other = field[sampleIndex(i, j + 1, k)] ?? 0;
          if (baseNegative !== other < 0) {
            addQuad(
              indices,
              cellVertex[cellIndex(i, j, k)] ?? -1,
              cellVertex[cellIndex(i, j, k - 1)] ?? -1,
              cellVertex[cellIndex(i - 1, j, k - 1)] ?? -1,
              cellVertex[cellIndex(i - 1, j, k)] ?? -1,
              baseNegative,
            );
          }
        }
        // Along +z: the four cells differ in i and j.
        if (i > 0 && j > 0) {
          const other = field[sampleIndex(i, j, k + 1)] ?? 0;
          if (baseNegative !== other < 0) {
            addQuad(
              indices,
              cellVertex[cellIndex(i, j, k)] ?? -1,
              cellVertex[cellIndex(i - 1, j, k)] ?? -1,
              cellVertex[cellIndex(i - 1, j - 1, k)] ?? -1,
              cellVertex[cellIndex(i, j - 1, k)] ?? -1,
              baseNegative,
            );
          }
        }
      }
    }
  }

  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    indices: new Uint32Array(indices),
    vertexCount: positions.length / 3,
    triangleCount: indices.length / 3,
  };
}

/** Two triangles for a quad of cell vertices, wound by the edge's sign. */
function addQuad(
  indices: number[],
  a: number,
  b: number,
  c: number,
  d: number,
  flip: boolean,
): void {
  // A cell adjacent to a sign-changing edge always holds a vertex, so this
  // guard should never fire. It is here because a silent hole is the failure
  // mode of a dual-contouring bug and a missing index would otherwise become
  // triangle (0,0,0) rather than an error.
  if (a < 0 || b < 0 || c < 0 || d < 0) {
    return;
  }
  // Which way round is NOT derivable by inspection -- it depends jointly on the
  // corner ordering, the per-axis cell ordering above and the handedness of the
  // coordinate system. It was determined by measurement: the winding test in
  // `cloudFormationField.test.ts` reported 0 of 1164 triangles facing outward
  // with the branches the other way round, which is a clean inversion rather
  // than a partial error.
  if (flip) {
    indices.push(a, d, c, a, c, b);
  } else {
    indices.push(a, b, c, a, c, d);
  }
}

/**
 * Builds one formation's lobes.
 *
 * The shape rules come from §6: "broad rounded lobes", "organic silhouettes",
 * "natural variation in formation size", and no visible sphere cluster. So:
 *
 *  - a horizontal SPINE of large lobes, which makes the mass wider than tall
 *    and gives the broad connected bank §8 asks for rather than a ball;
 *  - CROWN lobes above the spine, smaller and clustered, which is what
 *    produces a billowing cauliflower top instead of a smooth dome;
 *  - a flattened base, because cloud sits on its own condensation level and a
 *    spherical underside reads as a boulder.
 *
 * Lobe radii overlap generously -- neighbouring spine lobes are placed closer
 * than the sum of their radii -- because a gap between lobes is what makes a
 * formation read as separate balls.
 *
 * Output is in formation-local units of roughly unit height, so the caller's
 * instance scale sets the real size in metres.
 */
export function buildFormationLobes(
  rng: Rng,
  options?: { readonly lobeCount?: number },
): CloudLobe[] {
  const lobes: CloudLobe[] = [];
  const spineCount = 3 + rng.nextInt(3);

  // Each lobe is placed a bridging distance from the one it grows out of,
  // rather than at a position chosen independently. That is the difference
  // between a formation and a scatter of balls: see BRIDGE_FRACTION.
  let previousX = 0;
  let previousZ = 0;
  let heading = rng.nextFloat() * Math.PI * 2;
  let previousRadius = rng.nextRange(0.42, 0.62);
  lobes.push({
    x: 0,
    // Sunk slightly, so the flat-ish base sits near y = 0.
    y: rng.nextRange(-0.04, 0.08),
    z: rng.nextRange(-0.22, 0.22),
    radius: previousRadius,
  });

  for (let index = 1; index < spineCount; index += 1) {
    const radius = rng.nextRange(0.42, 0.62);
    // Distance measured against the SMALLER of the two radii, so the bridge
    // holds whichever lobe is smaller, and scaled below BRIDGE_FRACTION so
    // there is margin rather than a surface that only just connects.
    const step = bridgingDistance(previousRadius, radius, WELD_TIGHTNESS(rng));
    // The spine MEANDERS: each step turns within +/-50 degrees of the last
    // rather than running straight down x. A straight spine made formations
    // read as sausages -- a linear chain of bulges -- where a wandering one
    // reads as a bank. The turn is bounded so the spine cannot fold back on
    // itself and self-intersect.
    heading += rng.nextRange(-0.9, 0.9);
    const x = previousX + Math.cos(heading) * step;
    const z = previousZ + Math.sin(heading) * step;
    lobes.push({
      x,
      y: rng.nextRange(-0.04, 0.08),
      z,
      radius,
    });
    previousX = x;
    previousZ = z;
    previousRadius = radius;
  }

  // Recentre the spine on the origin, so a formation's pivot is its middle and
  // the instance yaw spins it about itself rather than swinging it. Both
  // horizontal axes, now that the spine wanders in z as well as x.
  const centreX = previousX / 2;
  const centreZ = previousZ / 2;
  for (let index = 0; index < lobes.length; index += 1) {
    const lobe = lobes[index];
    if (lobe !== undefined) {
      lobes[index] = { ...lobe, x: lobe.x - centreX, z: lobe.z - centreZ };
    }
  }

  const crownCount = options?.lobeCount ?? 6 + rng.nextInt(6);
  for (let index = 0; index < crownCount; index += 1) {
    const radius = rng.nextRange(0.24, 0.44);
    // Every crown lobe grows out of an EXISTING lobe, at a bridging distance,
    // in a mostly-upward direction. Choosing a position independently is what
    // produced disconnected lobes before: a crown lobe floating above the
    // spine is a separate ball, however close it looks.
    // Hosted on a SPINE lobe only, never on another crown lobe. Allowing
    // crown-on-crown hosting let formations grow vertical chains -- formation 5
    // came out 1.2664 tall against 1.2498 wide, a pillar rather than a bank,
    // which the shape test caught. Billowing comes from several crown lobes of
    // varied size on one spine, not from stacking them.
    const host = lobes[rng.nextInt(spineCount)];
    if (host === undefined) {
      continue;
    }
    const step = bridgingDistance(host.radius, radius, WELD_TIGHTNESS(rng));
    // Mostly up: a polar angle inside 60 degrees of vertical, so the crown
    // billows above the mass instead of widening it.
    const polar = rng.nextRange(0, Math.PI / 3);
    const azimuth = rng.nextFloat() * Math.PI * 2;
    const horizontal = Math.sin(polar) * step;
    lobes.push({
      x: host.x + Math.cos(azimuth) * horizontal,
      y: host.y + Math.cos(polar) * step,
      z: host.z + Math.sin(azimuth) * horizontal,
      radius,
    });
  }

  return flattenToBank(lobes);
}

/**
 * Compresses a formation's Y positions until it is wider than it is tall.
 *
 * Lobe radii are untouched, so the lobes stay spherical and only their
 * arrangement flattens; moving them closer together vertically can only
 * strengthen the welds, never break them.
 */
function flattenToBank(lobes: readonly CloudLobe[]): CloudLobe[] {
  let current = [...lobes];
  // Iterated rather than solved in one step: the vertical extent includes the
  // lobe RADII, which compressing the centres does not shrink, so one pass
  // overshoots or undershoots depending on how much of the height is radius.
  // Six passes converge well inside the tolerance for every formation
  // measured; the loop is bounded because a formation whose height is mostly
  // one large radius cannot be flattened by moving centres at all, and
  // spinning on it would be worse than leaving it slightly tall.
  for (let pass = 0; pass < 6; pass += 1) {
    const bounds = lobeBounds(current, 0);
    const width = Math.max(bounds.max[0] - bounds.min[0], bounds.max[2] - bounds.min[2]);
    const height = bounds.max[1] - bounds.min[1];
    const limit = width * MAX_HEIGHT_FRACTION;
    if (height <= limit || height <= 1e-6) {
      return current;
    }
    const scale = Math.max(0.3, limit / height);
    current = current.map((lobe) => ({ ...lobe, y: lobe.y * scale }));
  }
  return current;
}

/**
 * How far apart two lobes can sit and still weld into one surface.
 *
 * Derived, not chosen. Two lobes of radius r at separation d have density
 * `2(1 - (d/2r)²)³` at their midpoint. Setting that equal to {@link ISO_LEVEL}
 * gives `d = 1.216r`, so beyond that the surface pinches off and the lobes
 * become separate blobs. Against the SMALLER radius, since that is the lobe
 * whose support runs out first.
 *
 * The first version of this file placed spine lobes up to 1.1 apart at radius
 * 0.5 -- beyond even the point where their supports touched -- so formations
 * really were "visible collections of identical spheres", and small outlying
 * lobes produced blobs narrower than one grid cell that the extractor cannot
 * close. The connectivity test in `cloudFormationField.test.ts` is what caught
 * it.
 */
export const BRIDGE_FRACTION = 1.216;

/**
 * How tightly lobes are welded, as a fraction of {@link BRIDGE_FRACTION}.
 *
 * MEASURED, over 96 formations at grid resolution 28, counting formations
 * containing at least one non-manifold edge:
 *
 * | tightness   | cracked formations |
 * | ----------- | ------------------ |
 * | 0.50 – 0.78 | 10 / 96            |
 * | 0.35 – 0.60 | 6 / 96             |
 * | 0.30 – 0.50 | **0 / 96**         |
 *
 * The reason is a genuine limitation of naive surface nets rather than a bug:
 * a cell can hold only one vertex, so where two lobes meet in a NECK thinner
 * than a cell the extractor cannot represent the two surface sheets passing
 * through it, and leaves a one-quad crack. Raising the grid resolution does
 * not help -- measured at 12% of formations across every resolution from 14 to
 * 32 -- because a thin neck is thin relative to whatever cell size it is
 * measured against. Fattening the weld removes the thin necks instead, and it
 * is also the better shape: a generous weld reads as one billowing mass, a
 * minimal one as a dumbbell.
 */
const WELD_TIGHTNESS = (rng: Rng): number => rng.nextRange(0.52, 0.74);

/**
 * Greatest vertical extent a formation may have, as a fraction of horizontal.
 *
 * §6 asks for broad rounded lobes and §8 for connected banks, so a formation
 * taller than it is wide is wrong by art direction -- it reads as a pillar.
 * Rather than rejecting and re-rolling such a formation, the Y positions are
 * compressed until it complies, which also tightens the vertical welds and so
 * cannot break connectivity.
 */
const MAX_HEIGHT_FRACTION = 0.8;

function bridgingDistance(radiusA: number, radiusB: number, tightness: number): number {
  return BRIDGE_FRACTION * Math.min(radiusA, radiusB) * tightness;
}

/**
 * Whether two lobes' densities bridge above the iso level between them.
 *
 * The exact condition, evaluated on the field itself rather than through a
 * distance proxy. Used by the tests to assert a formation is one connected
 * mass.
 */
export function lobesBridge(a: CloudLobe, b: CloudLobe): boolean {
  const midX = (a.x + b.x) / 2;
  const midY = (a.y + b.y) / 2;
  const midZ = (a.z + b.z) / 2;
  return densityAt([a, b], midX, midY, midZ) > ISO_LEVEL;
}

/**
 * A mesh's topology, classified by defect type (M1.4-D2-R §4).
 *
 * §4 asks for these to be distinguished rather than lumped together as "a
 * crack", because they have different causes and different consequences:
 *
 *  - `openEdges` — an edge used by ONE triangle. A genuine hole: the surface
 *    is not closed and you can see inside the formation through it. This is
 *    what the surface-net neck limitation produces.
 *  - `nonManifoldEdges` — an edge used by THREE OR MORE triangles. The surface
 *    passes through itself; usually invisible, but it breaks any later
 *    operation that assumes a manifold (smoothing, offsetting, CSG).
 *  - `degenerateTriangles` — zero area, or a repeated vertex index. Renders as
 *    nothing and produces undefined normals.
 *  - `components` — disconnected pieces. More than one means the formation is
 *    not a single mass, which §6 forbids independently of any crack.
 */
export interface TopologyReport {
  readonly openEdges: number;
  readonly nonManifoldEdges: number;
  readonly degenerateTriangles: number;
  readonly components: number;
  readonly triangleCount: number;
  readonly vertexCount: number;
}

export function classifyTopology(mesh: CloudMeshData): TopologyReport {
  const edgeUse = new Map<number, number>();
  let degenerate = 0;
  // Union-find over VERTICES, which gives the mesh's connected components:
  // two triangles are in the same component exactly when they share a vertex
  // path, and unioning each triangle's three corners builds that.
  const parent = new Int32Array(mesh.vertexCount);
  for (let index = 0; index < parent.length; index += 1) {
    parent[index] = index;
  }
  const find = (value: number): number => {
    let root = value;
    while ((parent[root] ?? root) !== root) {
      root = parent[root] ?? root;
    }
    // Path compression, so classifying a 4,000-triangle mesh stays linear.
    let walk = value;
    while ((parent[walk] ?? walk) !== root) {
      const next = parent[walk] ?? walk;
      parent[walk] = root;
      walk = next;
    }
    return root;
  };
  const union = (a: number, b: number): void => {
    const rootA = find(a);
    const rootB = find(b);
    if (rootA !== rootB) {
      parent[rootB] = rootA;
    }
  };

  for (let triangle = 0; triangle < mesh.triangleCount; triangle += 1) {
    const a = mesh.indices[triangle * 3] ?? 0;
    const b = mesh.indices[triangle * 3 + 1] ?? 0;
    const c = mesh.indices[triangle * 3 + 2] ?? 0;
    if (a === b || b === c || c === a) {
      degenerate += 1;
      continue;
    }
    const area = triangleArea(mesh.positions, a, b, c);
    // 1e-18 m^2: far below any area a real cell-sized triangle can have, and
    // above the float noise of a cross product on near-identical positions.
    if (area < 1e-18) {
      degenerate += 1;
      continue;
    }
    union(a, b);
    union(b, c);
    for (const [from, to] of [
      [a, b],
      [b, c],
      [c, a],
    ] as const) {
      const low = from < to ? from : to;
      const high = from < to ? to : from;
      // Pack the pair into one number. Vertex counts here are in the
      // thousands, so 2^20 per index is ample and avoids string keys.
      const key = low * 1048576 + high;
      edgeUse.set(key, (edgeUse.get(key) ?? 0) + 1);
    }
  }

  let openEdges = 0;
  let nonManifoldEdges = 0;
  for (const uses of edgeUse.values()) {
    if (uses === 1) {
      openEdges += 1;
    } else if (uses > 2) {
      nonManifoldEdges += 1;
    }
  }

  const roots = new Set<number>();
  for (let index = 0; index < mesh.vertexCount; index += 1) {
    roots.add(find(index));
  }

  return {
    openEdges,
    nonManifoldEdges,
    degenerateTriangles: degenerate,
    components: roots.size,
    triangleCount: mesh.triangleCount,
    vertexCount: mesh.vertexCount,
  };
}

function triangleArea(positions: Float32Array, a: number, b: number, c: number): number {
  const ax = positions[a * 3] ?? 0;
  const ay = positions[a * 3 + 1] ?? 0;
  const az = positions[a * 3 + 2] ?? 0;
  const bx = (positions[b * 3] ?? 0) - ax;
  const by = (positions[b * 3 + 1] ?? 0) - ay;
  const bz = (positions[b * 3 + 2] ?? 0) - az;
  const cx = (positions[c * 3] ?? 0) - ax;
  const cy = (positions[c * 3 + 1] ?? 0) - ay;
  const cz = (positions[c * 3 + 2] ?? 0) - az;
  const nx = by * cz - bz * cy;
  const ny = bz * cx - bx * cz;
  const nz = bx * cy - by * cx;
  return (nx * nx + ny * ny + nz * nz) / 4;
}

/**
 * Bakes an ambient-occlusion term per vertex, from the density field (§2).
 *
 * §2 asks for "darker shading in natural recesses between cloud lobes" and an
 * "approximate ambient occlusion". For this representation the approximation
 * can be very direct and needs no screen-space trickery: the field already
 * says where the cloud is, so occlusion at a vertex is simply **how much of
 * the space around it is still inside the cloud**. In the open, on top of a
 * lobe, almost nothing nearby is inside; down in the crevice where two lobes
 * weld, a large fraction is.
 *
 * Sampled on the hemisphere about the outward normal, at three radii, so the
 * term responds to geometry at the scale of a lobe rather than at the scale of
 * a grid cell. Computed once per archetype at startup and stored as a vertex
 * attribute, so it costs nothing per frame and is identical on every machine.
 *
 * Returns 0 for fully open and 1 for fully enclosed.
 */
export function computeOcclusion(
  lobes: readonly CloudLobe[],
  positions: Float32Array,
  normals: Float32Array,
  options?: { readonly radii?: readonly number[]; readonly directions?: number },
): Float32Array {
  // Three radii spanning a lobe, and 14 directions. MEASURED at ~5 ms per
  // formation, so roughly 80 ms across the eight archetypes at both
  // resolutions, paid once when the prototype is enabled. Wider radii and up
  // to 24 directions were measured and move the mean by under 0.01, so this is
  // where the curve flattens.
  const radii = options?.radii ?? [0.18, 0.35, 0.55];
  const directionCount = Math.max(3, options?.directions ?? 14);
  const vertexCount = Math.floor(positions.length / 3);
  const occlusion = new Float32Array(vertexCount);

  // A fixed, evenly spread set of hemisphere directions, generated once by the
  // spiral construction so the sampling has no preferred axis and no random
  // component -- the result must be reproducible exactly.
  const directions: [number, number, number][] = [];
  for (let index = 0; index < directionCount; index += 1) {
    const t = (index + 0.5) / directionCount;
    // Cosine-ish distribution over the hemisphere: z is the normal direction.
    const z = Math.sqrt(1 - t);
    const radius = Math.sqrt(t);
    const angle = index * 2.399963229728653; // the golden angle, in radians
    directions.push([Math.cos(angle) * radius, Math.sin(angle) * radius, z]);
  }

  for (let vertex = 0; vertex < vertexCount; vertex += 1) {
    const px = positions[vertex * 3] ?? 0;
    const py = positions[vertex * 3 + 1] ?? 0;
    const pz = positions[vertex * 3 + 2] ?? 0;
    const nx = normals[vertex * 3] ?? 0;
    const ny = normals[vertex * 3 + 1] ?? 1;
    const nz = normals[vertex * 3 + 2] ?? 0;

    // An orthonormal basis about the normal. The helper axis is chosen away
    // from the normal so the cross product cannot collapse.
    const helperX = Math.abs(ny) < 0.9 ? 0 : 1;
    const helperY = Math.abs(ny) < 0.9 ? 1 : 0;
    let tangentX = helperY * nz - 0 * ny;
    let tangentY = 0 * nx - helperX * nz;
    let tangentZ = helperX * ny - helperY * nx;
    const tangentLength = Math.hypot(tangentX, tangentY, tangentZ) || 1;
    tangentX /= tangentLength;
    tangentY /= tangentLength;
    tangentZ /= tangentLength;
    const bitangentX = ny * tangentZ - nz * tangentY;
    const bitangentY = nz * tangentX - nx * tangentZ;
    const bitangentZ = nx * tangentY - ny * tangentX;

    let inside = 0;
    let taken = 0;
    for (const radius of radii) {
      for (const direction of directions) {
        const dx = tangentX * direction[0] + bitangentX * direction[1] + nx * direction[2];
        const dy = tangentY * direction[0] + bitangentY * direction[1] + ny * direction[2];
        const dz = tangentZ * direction[0] + bitangentZ * direction[1] + nz * direction[2];
        if (densityAt(lobes, px + dx * radius, py + dy * radius, pz + dz * radius) > ISO_LEVEL) {
          inside += 1;
        }
        taken += 1;
      }
    }
    occlusion[vertex] = taken === 0 ? 0 : inside / taken;
  }
  return occlusion;
}

/**
 * Bakes a smooth low-frequency scalar per vertex (§2, §3).
 *
 * §2 asks for "low-frequency procedural shading variation" and §3 is emphatic
 * about what to avoid: photorealistic noise, grain, rocky surfaces, patterns.
 * So this is value noise on a deliberately COARSE lattice -- the wavelength is
 * comparable to a whole lobe, not to a grid cell -- interpolated with a
 * smoothstep. At that scale it cannot read as grain or as a texture; it reads
 * as one side of a billow being a shade warmer than the other, which is what
 * reinforces the form rather than decorating it.
 *
 * Returns values in 0..1.
 */
export function computeLowFrequencyVariation(
  positions: Float32Array,
  seedWord: number,
  wavelength = 0.85,
): Float32Array {
  const vertexCount = Math.floor(positions.length / 3);
  const variation = new Float32Array(vertexCount);
  const frequency = 1 / Math.max(1e-3, wavelength);

  const latticeValue = (ix: number, iy: number, iz: number): number => {
    const hashed = mix32(
      combine32(combine32(seedWord, mix32(ix | 0)), combine32(mix32(iy | 0), mix32(iz | 0))),
    );
    // Top 24 bits, so the value does not depend on the hash's weakest bits.
    return (hashed >>> 8) / 0x1000000;
  };

  for (let vertex = 0; vertex < vertexCount; vertex += 1) {
    const x = (positions[vertex * 3] ?? 0) * frequency;
    const y = (positions[vertex * 3 + 1] ?? 0) * frequency;
    const z = (positions[vertex * 3 + 2] ?? 0) * frequency;
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const iz = Math.floor(z);
    const fx = smootherstep(x - ix);
    const fy = smootherstep(y - iy);
    const fz = smootherstep(z - iz);

    let total = 0;
    for (let cornerZ = 0; cornerZ <= 1; cornerZ += 1) {
      for (let cornerY = 0; cornerY <= 1; cornerY += 1) {
        for (let cornerX = 0; cornerX <= 1; cornerX += 1) {
          const weight =
            (cornerX === 1 ? fx : 1 - fx) *
            (cornerY === 1 ? fy : 1 - fy) *
            (cornerZ === 1 ? fz : 1 - fz);
          total += weight * latticeValue(ix + cornerX, iy + cornerY, iz + cornerZ);
        }
      }
    }
    variation[vertex] = Math.min(1, Math.max(0, total));
  }
  return variation;
}

function smootherstep(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

export interface CleanFormationResult {
  readonly lobes: CloudLobe[];
  /** How many candidates were drawn before one extracted cleanly. */
  readonly attempts: number;
  /** False if no candidate was clean and the last one is being used anyway. */
  readonly clean: boolean;
  readonly reports: readonly TopologyReport[];
}

/**
 * Draws formations until one extracts cleanly at every resolution it will be
 * drawn at (M1.4-D2-R §4).
 *
 * This is the "deterministic rejection of defective archetypes" option, and it
 * is the right one here because of how the renderer works: only EIGHT
 * archetype meshes are ever built, and every formation on screen is an
 * instance of one of them. So the crack rate on screen is not the 16% measured
 * across arbitrary formations -- it is entirely determined by whether those
 * eight are clean. Rejecting a defective candidate costs one extra extraction
 * at startup and nothing at all per frame.
 *
 * Crucially it does NOT change the silhouettes: a rejected formation is
 * replaced by a different formation drawn from the same distribution, not by a
 * smoothed or thickened version of itself. §4 forbids thickening the
 * connections to remove cracks, because that is what destroyed the billowing
 * appearance when it was tried.
 *
 * Deterministic: the candidate sequence comes from the supplied generator, so
 * the same seed always yields the same accepted archetype.
 */
/**
 * The attempt index that yields a topologically clean archetype, per archetype,
 * for the production world seed (M1.4-D2-P §5).
 *
 * This is the startup optimisation, and it is worth explaining why it takes
 * this form rather than the shipped-geometry form §5 lists first.
 *
 * MEASURED breakdown of the 458 ms archetype build: 236 ms of it is the
 * rejection loop, which extracts every candidate at BOTH resolutions purely to
 * test its topology and then throws the meshes away. Only the accepted
 * candidate's geometry is kept. So more than half the cost is spent
 * DISCOVERING which candidate to use -- and that answer is deterministic, eight
 * small integers, which is a far cheaper thing to precompute than 767 KB of
 * vertex attributes.
 *
 * Caching it preserves everything §5 requires by construction, because the
 * geometry is still generated at runtime from the same lobes: identical
 * silhouettes, normals, occlusion, shading attributes, both LOD meshes, and
 * determinism. Nothing is baked, so nothing can drift from the approved look.
 *
 * Keyed to the production seed word because the accepted indices depend on it.
 * Any other seed falls back to full rejection, so a developer world is still
 * correct, just slower. `cloudArchetypeAttempts.test.ts` asserts the cached
 * indices really do produce clean archetypes and that the preceding candidates
 * really are defective -- so a change to the generator fails a test rather
 * than silently shipping a cracked mesh.
 */
export const PRODUCTION_SEED_WORD = 0x1915ed1;

export const PRODUCTION_ARCHETYPE_ATTEMPTS: readonly number[] = [1, 2, 1, 1, 1, 2, 1, 1];

/**
 * Reproduces an accepted archetype's lobes without any topology testing.
 *
 * Draws exactly `attempts` candidates from the generator and returns the last,
 * which is the one `buildCleanFormationLobes` would have accepted.
 */
export function formationLobesAtAttempt(rng: Rng, attempts: number): CloudLobe[] {
  let lobes: CloudLobe[] = [];
  for (let attempt = 0; attempt < Math.max(1, attempts); attempt += 1) {
    lobes = buildFormationLobes(rng);
  }
  return lobes;
}

export function buildCleanFormationLobes(
  rng: Rng,
  resolutions: readonly number[],
  maxAttempts = 24,
): CleanFormationResult {
  let last: CloudLobe[] = [];
  let lastReports: TopologyReport[] = [];
  for (let attempt = 1; attempt <= Math.max(1, maxAttempts); attempt += 1) {
    const lobes = buildFormationLobes(rng);
    const reports = resolutions.map((resolution) =>
      classifyTopology(extractSurfaceNet(lobes, resolution)),
    );
    const clean = reports.every(
      (report) =>
        report.openEdges === 0 &&
        report.nonManifoldEdges === 0 &&
        report.degenerateTriangles === 0 &&
        report.components === 1,
    );
    if (clean) {
      return { lobes, attempts: attempt, clean: true, reports };
    }
    last = lobes;
    lastReports = reports;
  }
  // Exhausted. Returning the last candidate rather than throwing: a prototype
  // that refuses to draw is worse than one that draws a single-quad crack, and
  // `clean: false` is reported upward so the limitation is visible rather than
  // silent.
  return { lobes: last, attempts: maxAttempts, clean: false, reports: lastReports };
}

/** A formation placed in the cloud field. */
export interface CloudPlacement {
  /** Field-space position, metres. */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** Which cached archetype mesh to draw. */
  readonly archetype: number;
  /** Uniform scale, metres per formation-local unit. */
  readonly scaleMetres: number;
  /** Extra vertical squash, so formations are not all the same proportion. */
  readonly verticalScale: number;
  readonly yawRadians: number;
  /** 0..1 shading variation, so neighbouring formations differ in tone. */
  readonly tint: number;
}

/** A placement tagged with which cloud layer it belongs to (§6). */
export interface LayeredCloudPlacement extends CloudPlacement {
  /** True for the valley-filling lower layer, false for the upper tops. */
  readonly lower: boolean;
}

export interface CloudFieldOptions {
  readonly worldSeedWord: number;
  /** Size of one placement cell, metres. */
  readonly cellSizeMetres: number;
  /** How many cells out from the centre cell to populate. */
  readonly cellRadius: number;
  /** Mean formations per cell. */
  readonly formationsPerCell: number;
  readonly archetypeCount: number;
  /** Smallest and largest formation width, metres (§8: tens to hundreds). */
  readonly minScaleMetres: number;
  readonly maxScaleMetres: number;
  /** Vertical spread of formation centres about the cloud surface, metres. */
  readonly verticalSpreadMetres: number;
}

/**
 * Deterministically places formations in the cells around a centre cell.
 *
 * A pure function of `(seed, cellX, cellZ)`: the same cell always produces the
 * same formations, so a player who leaves and returns sees the same sky, and
 * two attempts along the same route are identical. This is the cloud-side
 * equivalent of the route's own determinism rule.
 *
 * Cells are populated in a square rather than a disc because the square is the
 * set whose membership does not change as the camera rotates -- a disc of cells
 * would pop formations in and out on a pure turn.
 */
export function placeFormations(
  options: CloudFieldOptions,
  centreCellX: number,
  centreCellZ: number,
  /**
   * Distinguishes independent populations in the same cells (M1.4-D2-O §6).
   *
   * Mixed into every cell's stream, so the upper and lower cloud layers draw
   * from unrelated sequences. Without it the two layers would share a stream
   * and changing one layer's density would reshuffle the other's formations --
   * which would make a density comparison compare two different skies.
   */
  purpose = 0,
): CloudPlacement[] {
  const placements: CloudPlacement[] = [];
  for (let dz = -options.cellRadius; dz <= options.cellRadius; dz += 1) {
    for (let dx = -options.cellRadius; dx <= options.cellRadius; dx += 1) {
      const cellX = centreCellX + dx;
      const cellZ = centreCellZ + dz;
      // Two 32-bit combines, so (cellX, cellZ) maps to a well-mixed stream
      // and neighbouring cells share no structure.
      const key = combine32(combine32(mix32(cellX | 0), mix32(cellZ | 0)), mix32(purpose | 0));
      const rng = createRngFromWords(
        combine32(options.worldSeedWord, key),
        mix32(key ^ 0x5bf03635),
        combine32(key, options.worldSeedWord),
        mix32(key + 0x9e3779b9),
      );

      // A fractional mean becomes a probability for the last formation, so
      // density can be tuned below one per cell without emptying whole
      // regions in a pattern.
      const whole = Math.floor(options.formationsPerCell);
      const fraction = options.formationsPerCell - whole;
      const count = whole + (rng.nextFloat() < fraction ? 1 : 0);

      for (let index = 0; index < count; index += 1) {
        // Scale is biased toward the small end: a cube of a uniform draw gives
        // many modest formations and a few large banks, which reads as natural
        // variation. A uniform draw makes everything mid-sized.
        const roll = rng.nextFloat();
        const scaleMetres =
          options.minScaleMetres +
          (options.maxScaleMetres - options.minScaleMetres) * roll * roll * roll;
        placements.push({
          x: (cellX + rng.nextFloat()) * options.cellSizeMetres,
          y: rng.nextRange(-options.verticalSpreadMetres, options.verticalSpreadMetres),
          z: (cellZ + rng.nextFloat()) * options.cellSizeMetres,
          archetype: rng.nextInt(options.archetypeCount),
          scaleMetres,
          verticalScale: rng.nextRange(0.55, 1.0),
          yawRadians: rng.nextFloat() * Math.PI * 2,
          tint: rng.nextFloat(),
        });
      }
    }
  }
  return placements;
}
