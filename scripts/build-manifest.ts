/**
 * Builds the route manifest and the proximity table (M1 sections 6 and 11).
 *
 * Run with:  npm run build:manifest
 * Outputs:   src/world/generated/route-manifest.json   (shipped as data)
 *            docs/evidence/manifest-build.txt          (measured costs)
 *
 * This is the one place the whole route is generated. It walks all 500,000
 * chunks by dead reckoning, records anchor frames at a stride, builds a hash
 * grid over per-chunk bounding boxes, and finds every pair of non-adjacent
 * chunks whose road comes close enough to matter.
 *
 * Two properties are deliberate and worth stating because they are what make
 * the result trustworthy:
 *
 *  - **Narrow-phase gaps are measured LOCALLY.** A pair's gap is measured
 *    using a frame composed over the shorter way round between the two chunks,
 *    not by subtracting two absolute positions. Absolute positions carry the
 *    accumulated bias of up to 500,000 compositions; a local composition
 *    carries only the bias of the chunks actually between them. The broad
 *    phase uses absolute positions, where an error of metres is irrelevant,
 *    and the narrow phase does not.
 *  - **Nothing is rounded into a verdict.** The report prints the measured
 *    separation distribution, not just the counts, so a claim of zero
 *    intersections can be checked against how close the nearest non-overlap
 *    actually came.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import {
  DEFAULT_CONFIG,
  DEFAULT_WORLD_SEED,
  ROUTE_LENGTH_METRES,
  WORLD_GENERATION_VERSION,
} from '../src/config/GameConfig.js';
import { hashSeedString } from '../src/core/Rng.js';
import { formationForStation } from '../src/world/Formations.js';
import { composeFrames, type Frame } from '../src/world/Frames.js';
import { Route } from '../src/world/Route.js';
import {
  classifyProximity,
  MINIMUM_OVERPASS_CLEARANCE_METRES,
  PROXIMITY_SEARCH_RADIUS_METRES,
  worldIdentityHash,
  type ProximityClass,
  type ProximityPair,
  type RouteManifest,
} from '../src/world/RouteManifest.js';

const route = DEFAULT_CONFIG.route;
const instance = new Route(DEFAULT_WORLD_SEED, route);
const seedWord = hashSeedString(DEFAULT_WORLD_SEED);

/**
 * Developer aid: build only the first N chunks.
 *
 * The full route takes minutes. While iterating on the classifier or the
 * formation templates, a 5,000-chunk prefix exercises every code path in
 * seconds. A partial build is labelled as such in the report so it can never
 * be mistaken for a full-route validation.
 */
const chunkLimit = Number(process.env.MANIFEST_CHUNK_LIMIT ?? '0');
const chunkCount =
  chunkLimit > 0 ? Math.min(instance.chunkCount, Math.floor(chunkLimit)) : instance.chunkCount;
const partial = chunkCount < instance.chunkCount;

/** Anchor every 50 chunks (100 km). Reconstruction walks at most 49 chunks. */
const STRIDE_CHUNKS = 50;
/** Hash grid cell size. Comfortably larger than the search radius. */
const GRID_CELL_METRES = 1_000;
/**
 * How far apart in ROUTE DISTANCE two pieces of road must be to count as a
 * genuine approach rather than as the road being near itself, metres.
 *
 * This replaced a whole-chunk filter (2 chunks, so 4 km), and the change
 * mattered more than it looks. A hairpin's two legs are 500 to 900 m apart
 * along the route and a vertical stack's decks are 1 to 2 km apart, so a 4 km
 * filter excluded *every intentional shortcut the generator places* and every
 * overpass it builds -- the table reported 150 intentional pairs when the
 * formations had placed thousands, and zero overpasses when the stacks were
 * working correctly. Any self-intersection tighter than 4 km of route was
 * equally invisible, which is the part that matters for AC08.
 *
 * 300 m is chosen as comfortably more than the longest single turn the
 * generator emits at its tightest radius (pi * 12 m = 38 m) and more than the
 * road is wide, so continuous road is never reported as approaching itself.
 */
const MIN_ROUTE_SEPARATION_METRES = 300;
/**
 * The collision search window, in chunks, as `World` uses it.
 *
 * Imported as a number rather than from `DEFAULT_FIND_SURFACE_OPTIONS` so the
 * builder does not depend on the renderer's defaults, and asserted equal in
 * `tests/unit/routeManifest.test.ts`.
 */
const FIND_SURFACE_ANCHOR_WINDOW_CHUNKS = 2;
/** Chunks to compare against each chunk: itself, and this many after it. */
const NEIGHBOUR_CHUNK_SPAN = 2;

const startedAt = Date.now();

// ---------------------------------------------------------------------------
// Pass 1 — walk the route, record anchors and per-chunk bounds
// ---------------------------------------------------------------------------

const boundsMinX = new Float64Array(chunkCount);
const boundsMaxX = new Float64Array(chunkCount);
const boundsMinY = new Float64Array(chunkCount);
const boundsMaxY = new Float64Array(chunkCount);
const boundsMinZ = new Float64Array(chunkCount);
const boundsMaxZ = new Float64Array(chunkCount);
const startX = new Float64Array(chunkCount);
const startY = new Float64Array(chunkCount);
const startZ = new Float64Array(chunkCount);
const startYaw = new Float64Array(chunkCount);

const anchors: { chunkIndex: number; x: number; y: number; z: number; yawRadians: number }[] = [];

let frame: Frame = { x: 0, y: 0, z: 0, yawRadians: 0 };
/** Coarse sample stride within a chunk for the bounding box, in samples. */
const BOUNDS_SAMPLE_STRIDE = 10;

for (let index = 0; index < chunkCount; index += 1) {
  const chunk = instance.getChunk(index);
  startX[index] = frame.x;
  startY[index] = frame.y;
  startZ[index] = frame.z;
  startYaw[index] = frame.yawRadians;
  if (index % STRIDE_CHUNKS === 0) {
    anchors.push({
      chunkIndex: index,
      x: frame.x,
      y: frame.y,
      z: frame.z,
      yawRadians: frame.yawRadians,
    });
  }

  const cos = Math.cos(frame.yawRadians);
  const sin = Math.sin(frame.yawRadians);
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < chunk.sampleCount; i += BOUNDS_SAMPLE_STRIDE) {
    const lx = chunk.positionX[i] ?? 0;
    const ly = chunk.positionY[i] ?? 0;
    const lz = chunk.positionZ[i] ?? 0;
    const wx = frame.x + lx * cos + lz * sin;
    const wz = frame.z - lx * sin + lz * cos;
    const wy = frame.y + ly;
    minX = Math.min(minX, wx);
    maxX = Math.max(maxX, wx);
    minY = Math.min(minY, wy);
    maxY = Math.max(maxY, wy);
    minZ = Math.min(minZ, wz);
    maxZ = Math.max(maxZ, wz);
  }
  // Inflate by half the road width plus the search radius so the broad phase
  // cannot miss a pair whose closest approach falls between coarse samples.
  const pad = route.roadWidthMetres / 2 + PROXIMITY_SEARCH_RADIUS_METRES;
  boundsMinX[index] = minX - pad;
  boundsMaxX[index] = maxX + pad;
  boundsMinY[index] = minY - pad;
  boundsMaxY[index] = maxY + pad;
  boundsMinZ[index] = minZ - pad;
  boundsMaxZ[index] = maxZ + pad;

  frame = composeFrames(frame, chunk.endDelta);

  if (index % 50_000 === 0) {
    const elapsed = ((Date.now() - startedAt) / 1000).toFixed(0);
    console.log(`  walked ${index.toLocaleString('en-US')} chunks (${elapsed}s)`);
  }
}

const walkSeconds = (Date.now() - startedAt) / 1000;
const endFrame = frame;
console.log(`walk complete in ${walkSeconds.toFixed(1)}s`);

// ---------------------------------------------------------------------------
// Pass 2 — hash grid broad phase
// ---------------------------------------------------------------------------

const gridStartedAt = Date.now();
const grid = new Map<string, number[]>();
const cellKey = (cx: number, cz: number): string => `${cx},${cz}`;

for (let index = 0; index < chunkCount; index += 1) {
  const cx0 = Math.floor((boundsMinX[index] ?? 0) / GRID_CELL_METRES);
  const cx1 = Math.floor((boundsMaxX[index] ?? 0) / GRID_CELL_METRES);
  const cz0 = Math.floor((boundsMinZ[index] ?? 0) / GRID_CELL_METRES);
  const cz1 = Math.floor((boundsMaxZ[index] ?? 0) / GRID_CELL_METRES);
  for (let cx = cx0; cx <= cx1; cx += 1) {
    for (let cz = cz0; cz <= cz1; cz += 1) {
      const key = cellKey(cx, cz);
      const bucket = grid.get(key);
      if (bucket === undefined) {
        grid.set(key, [index]);
      } else {
        bucket.push(index);
      }
    }
  }
}

const candidatePairs = new Set<string>();
// Every chunk against itself and its near neighbours, unconditionally: a
// formation's own shortcuts and any tight self-intersection live here, and the
// broad phase would not necessarily surface them because a chunk's bounding
// box trivially overlaps its own.
for (let index = 0; index < chunkCount; index += 1) {
  for (let offset = 0; offset <= NEIGHBOUR_CHUNK_SPAN; offset += 1) {
    const other = index + offset;
    if (other < chunkCount) {
      candidatePairs.add(`${index}:${other}`);
    }
  }
}
for (const bucket of grid.values()) {
  if (bucket.length < 2) {
    continue;
  }
  for (let a = 0; a < bucket.length; a += 1) {
    for (let b = a + 1; b < bucket.length; b += 1) {
      const ia = bucket[a];
      const ib = bucket[b];
      if (ia === undefined || ib === undefined) {
        continue;
      }

      // AABB overlap in all three axes.
      if ((boundsMaxX[ia] ?? 0) < (boundsMinX[ib] ?? 0)) continue;
      if ((boundsMinX[ia] ?? 0) > (boundsMaxX[ib] ?? 0)) continue;
      if ((boundsMaxY[ia] ?? 0) < (boundsMinY[ib] ?? 0)) continue;
      if ((boundsMinY[ia] ?? 0) > (boundsMaxY[ib] ?? 0)) continue;
      if ((boundsMaxZ[ia] ?? 0) < (boundsMinZ[ib] ?? 0)) continue;
      if ((boundsMinZ[ia] ?? 0) > (boundsMaxZ[ib] ?? 0)) continue;
      candidatePairs.add(ia < ib ? `${ia}:${ib}` : `${ib}:${ia}`);
    }
  }
}

const broadSeconds = (Date.now() - gridStartedAt) / 1000;
console.log(
  `broad phase: ${grid.size.toLocaleString('en-US')} grid cells, ${candidatePairs.size.toLocaleString(
    'en-US',
  )} candidate pairs in ${broadSeconds.toFixed(1)}s`,
);

// ---------------------------------------------------------------------------
// Pass 3 — narrow phase, measured locally
// ---------------------------------------------------------------------------

const narrowStartedAt = Date.now();

/**
 * Closest approach between two chunks' centrelines, measured in a frame
 * composed LOCALLY between them rather than from absolute positions.
 */
/**
 * Coarse-then-fine, because the naive form is too slow to run at all.
 *
 * Comparing every sample against every sample at stride 5 is
 * (1001/5)^2 = 40,000 distance computations per pair, and there are tens of
 * thousands of pairs -- about 2e9 operations. A coarse pass at stride 50 finds
 * the approximate closest sample pair in 400 comparisons, then a window of
 * +/- 50 samples at stride 2 refines it in about 2,500 more.
 *
 * The risk of coarse-then-fine is a missed global minimum when two centrelines
 * approach twice within one chunk pair. `COARSE_WINDOW_SAMPLES` is wider than
 * the coarse stride for exactly that reason, and the sampling resolutions and
 * this limitation are recorded in the validation report rather than assumed
 * away. Section 11: "Do not claim mathematical intersection guarantees from
 * insufficiently dense sampling."
 */
const COARSE_STRIDE_SAMPLES = 50;
const FINE_STRIDE_SAMPLES = 2;
const COARSE_WINDOW_SAMPLES = 60;

function measurePair(
  chunkA: number,
  chunkB: number,
): { gap: number; vertical: number; stationA: number; stationB: number } {
  const a = instance.getChunk(chunkA);
  const b = instance.getChunk(chunkB);
  // Frame of B relative to A, composed over the chunks between them.
  const relative = instance.chunkFrameRelativeTo(chunkB, chunkA);
  const cos = Math.cos(relative.yawRadians);
  const sin = Math.sin(relative.yawRadians);

  const stationOffsetA = chunkA * route.chunkLengthMetres;
  const stationOffsetB = chunkB * route.chunkLengthMetres;

  const scan = (
    iFrom: number,
    iTo: number,
    iStride: number,
    jFrom: number,
    jTo: number,
    jStride: number,
  ): { best: number; vertical: number; i: number; j: number } => {
    let best = Infinity;
    let bestVertical = 0;
    let bestI = 0;
    let bestJ = 0;
    for (let i = Math.max(0, iFrom); i < Math.min(a.sampleCount, iTo); i += iStride) {
      const ax = a.positionX[i] ?? 0;
      const ay = a.positionY[i] ?? 0;
      const az = a.positionZ[i] ?? 0;
      for (let j = Math.max(0, jFrom); j < Math.min(b.sampleCount, jTo); j += jStride) {
        // Reject sample pairs that are simply continuous road.
        if (
          Math.abs(
            stationOffsetB +
              j * b.sampleSpacingMetres -
              (stationOffsetA + i * a.sampleSpacingMetres),
          ) < MIN_ROUTE_SEPARATION_METRES
        ) {
          continue;
        }
        const bxl = b.positionX[j] ?? 0;
        const byl = b.positionY[j] ?? 0;
        const bzl = b.positionZ[j] ?? 0;
        const bx = relative.x + bxl * cos + bzl * sin;
        const bz = relative.z - bxl * sin + bzl * cos;
        const by = relative.y + byl;
        const dx = ax - bx;
        const dy = ay - by;
        const dz = az - bz;
        const distance = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (distance < best) {
          best = distance;
          bestVertical = Math.abs(dy);
          bestI = i;
          bestJ = j;
        }
      }
    }
    return { best, vertical: bestVertical, i: bestI, j: bestJ };
  };

  const coarse = scan(
    0,
    a.sampleCount,
    COARSE_STRIDE_SAMPLES,
    0,
    b.sampleCount,
    COARSE_STRIDE_SAMPLES,
  );
  const fine = scan(
    coarse.i - COARSE_WINDOW_SAMPLES,
    coarse.i + COARSE_WINDOW_SAMPLES,
    FINE_STRIDE_SAMPLES,
    coarse.j - COARSE_WINDOW_SAMPLES,
    coarse.j + COARSE_WINDOW_SAMPLES,
    FINE_STRIDE_SAMPLES,
  );
  const chosen = fine.best <= coarse.best ? fine : coarse;

  return {
    gap: chosen.best - route.roadWidthMetres,
    vertical: chosen.vertical,
    stationA: chosen.i * a.sampleSpacingMetres,
    stationB: chosen.j * b.sampleSpacingMetres,
  };
}

const pairs: ProximityPair[] = [];
const classificationCounts: Record<ProximityClass, number> = {
  intersection: 0,
  overpass: 0,
  intentional: 0,
  reachable: 0,
  incidental: 0,
};
const separations: number[] = [];
let examined = 0;

for (const key of candidatePairs) {
  const [left, right] = key.split(':');
  const chunkA = Number(left);
  const chunkB = Number(right);
  examined += 1;
  if (examined % 20_000 === 0) {
    console.log(`  narrow phase ${examined.toLocaleString('en-US')}/${candidatePairs.size}`);
  }

  const measured = measurePair(chunkA, chunkB);
  if (measured.gap > PROXIMITY_SEARCH_RADIUS_METRES) {
    continue;
  }
  separations.push(measured.gap);

  const stationA = chunkA * route.chunkLengthMetres + measured.stationA;
  const stationB = chunkB * route.chunkLengthMetres + measured.stationB;
  const formation = formationForStation(seedWord, stationA, route);
  const sameFormation =
    formationForStation(seedWord, stationB, route).cellIndex === formation.cellIndex;
  const intendedByFormation = sameFormation && formation.proximity !== null;

  const { classification, tierId } = classifyProximity({
    gapMetres: measured.gap,
    verticalSeparationMetres: measured.vertical,
    intendedByFormation,
  });

  const pair: ProximityPair = {
    chunkA,
    chunkB,
    gapMetres: measured.gap,
    verticalSeparationMetres: measured.vertical,
    classification,
    tierId,
    routeSeparationMetres: Math.abs(stationB - stationA),
  };
  classificationCounts[classification] += 1;
  // Only pairs the runtime or the validator can ACT on are stored.
  //
  //  - incidental approaches are counted and reported but not stored: they
  //    outnumber everything else 27 to 1, and over the full route that is a
  //    70 MB file describing road too far apart to jump between or collide
  //    with;
  //  - a reachable pair whose route separation is inside the collision search
  //    window is not stored either, because `findSurface` already searches
  //    those chunks. A switchback's legs are 850 m apart along the route,
  //    which is well inside a +/-2 chunk (4 km) window, so the overwhelming
  //    majority of intentional shortcuts need no table entry at all. That
  //    takes the file from 6.7 MB to a few hundred kilobytes.
  //
  // Intersections and overpasses are always stored regardless of separation,
  // because they are diagnostics rather than collision data.
  const windowMetres = (FIND_SURFACE_ANCHOR_WINDOW_CHUNKS + 1) * route.chunkLengthMetres;
  const runtimeNeedsIt =
    (classification === 'intentional' || classification === 'reachable') &&
    pair.routeSeparationMetres > windowMetres;
  if (classification === 'intersection' || classification === 'overpass' || runtimeNeedsIt) {
    pairs.push(pair);
  }
}

const narrowSeconds = (Date.now() - narrowStartedAt) / 1000;

// ---------------------------------------------------------------------------
// Bias estimate
// ---------------------------------------------------------------------------

/**
 * Dead-reckoning bias, metres per chunk composed.
 *
 * Measured by re-walking a span two ways: once chunk by chunk, and once from
 * an anchor. The difference is the error the compositions introduced over that
 * span. This is the figure M0.2 said had to exist before the manifest could be
 * used for anything but diagnostics.
 */
function estimateBias(): number {
  const spanChunks = 2_000;
  const from = 100_000;
  let direct: Frame = { x: 0, y: 0, z: 0, yawRadians: 0 };
  for (let i = from; i < from + spanChunks; i += 1) {
    direct = composeFrames(direct, instance.getChunk(i).endDelta);
  }
  const viaRoute = instance.chunkFrameRelativeTo(from + spanChunks, from);
  const delta = Math.hypot(direct.x - viaRoute.x, direct.y - viaRoute.y, direct.z - viaRoute.z);
  return delta / spanChunks;
}

const biasPerChunk = estimateBias();

// ---------------------------------------------------------------------------
// Emit
// ---------------------------------------------------------------------------

const manifest: RouteManifest = {
  generationVersion: WORLD_GENERATION_VERSION,
  worldSeed: DEFAULT_WORLD_SEED,
  chunkCount,
  chunkLengthMetres: route.chunkLengthMetres,
  strideChunks: STRIDE_CHUNKS,
  anchors,
  proximityPairs: pairs,
  contentHash: worldIdentityHash(DEFAULT_WORLD_SEED, WORLD_GENERATION_VERSION, route),
  estimatedBiasMetresPerChunk: biasPerChunk,
};

const manifestPath = resolve(process.cwd(), 'src/world/generated/route-manifest.json');
mkdirSync(dirname(manifestPath), { recursive: true });
// Positions are rounded to a centimetre. They are diagnostic, and the
// precision beyond that is accumulated noise rather than information.
const compact = {
  ...manifest,
  anchors: anchors.map((anchor) => ({
    chunkIndex: anchor.chunkIndex,
    x: Number(anchor.x.toFixed(2)),
    y: Number(anchor.y.toFixed(2)),
    z: Number(anchor.z.toFixed(2)),
    yawRadians: Number(anchor.yawRadians.toFixed(9)),
  })),
  proximityPairs: pairs.map((pair) => ({
    ...pair,
    gapMetres: Number(pair.gapMetres.toFixed(2)),
    verticalSeparationMetres: Number(pair.verticalSeparationMetres.toFixed(2)),
    routeSeparationMetres: Number(pair.routeSeparationMetres.toFixed(1)),
  })),
};
writeFileSync(manifestPath, `${JSON.stringify(compact)}\n`, 'utf8');

const counts = classificationCounts;

separations.sort((a, b) => a - b);
const percentile = (p: number): number => separations[Math.floor(separations.length * p)] ?? 0;

const manifestBytes = Buffer.byteLength(JSON.stringify(compact));
const lines: string[] = [];
lines.push('SNAKE WAY — ROUTE MANIFEST BUILD (M1 sections 6 and 11)');
lines.push('generated by scripts/build-manifest.ts');
lines.push('');
if (partial) {
  lines.push('*** PARTIAL BUILD -- NOT A FULL-ROUTE VALIDATION ***');
  lines.push(
    `*** MANIFEST_CHUNK_LIMIT=${chunkCount} of ${instance.chunkCount} chunks (${(
      (chunkCount * route.chunkLengthMetres) /
      1e6
    ).toFixed(1)} Mm of 1000 Mm) ***`,
  );
  lines.push('');
}
lines.push(`world seed                ${DEFAULT_WORLD_SEED}`);
lines.push(`generation version        ${WORLD_GENERATION_VERSION}`);
lines.push(`world identity hash       ${manifest.contentHash}`);
lines.push(`chunks                    ${chunkCount.toLocaleString('en-US')}`);
lines.push(`route length              ${(ROUTE_LENGTH_METRES / 1e9).toFixed(3)} Gm (1,000,000 km)`);
lines.push('');
lines.push('Costs (measured on this run)');
lines.push(`  full-route walk         ${walkSeconds.toFixed(1)} s`);
lines.push(`  broad phase             ${broadSeconds.toFixed(1)} s`);
lines.push(`  narrow phase            ${narrowSeconds.toFixed(1)} s`);
lines.push(`  total                   ${((Date.now() - startedAt) / 1000).toFixed(1)} s`);
lines.push(
  `  manifest size           ${(manifestBytes / 1024).toFixed(1)} kB (JSON, uncompressed)`,
);
lines.push(
  `  anchors                 ${anchors.length.toLocaleString('en-US')} every ${STRIDE_CHUNKS} chunks (${(STRIDE_CHUNKS * route.chunkLengthMetres) / 1000} km)`,
);
lines.push(`  worst reconstruction    ${STRIDE_CHUNKS - 1} chunk compositions from an anchor`);
lines.push('');
lines.push('Geometry');
lines.push(
  `  endpoint position       (${endFrame.x.toFixed(0)}, ${endFrame.y.toFixed(0)}, ${endFrame.z.toFixed(0)}) m`,
);
lines.push(
  `  straight-line start..end ${(Math.hypot(endFrame.x, endFrame.y, endFrame.z) / 1000).toFixed(1)} km`,
);
lines.push(`  dead-reckoning bias     ${biasPerChunk.toExponential(3)} m per chunk composed`);
lines.push(
  `                          = ${(biasPerChunk * chunkCount).toFixed(1)} m over the full route`,
);
lines.push('');
lines.push(`Proximity (road at least ${MIN_ROUTE_SEPARATION_METRES} m apart along the route)`);
lines.push(
  `  grid cells              ${grid.size.toLocaleString('en-US')} of ${GRID_CELL_METRES} m`,
);
lines.push(`  broad-phase candidates  ${candidatePairs.size.toLocaleString('en-US')}`);
lines.push(`  within search radius    ${examined.toLocaleString('en-US')} examined`);
lines.push(
  `  stored in the manifest  ${pairs.length.toLocaleString(
    'en-US',
  )} (everything except incidental)`,
);
lines.push('');
lines.push('  classification          count');
lines.push(`    intersection          ${counts.intersection}   <-- MUST BE ZERO`);
lines.push(
  `    overpass              ${counts.overpass}   (road over road with >= ${MINIMUM_OVERPASS_CLEARANCE_METRES} m clearance)`,
);
lines.push(
  `    intentional           ${counts.intentional}   (a shortcut-bearing formation placed it)`,
);
lines.push(`    reachable             ${counts.reachable}   (jumpable but not placed on purpose)`);
lines.push(`    incidental            ${counts.incidental}   (close, but wider than any jump)`);
lines.push('');
if (separations.length > 0) {
  lines.push('  measured gap distribution (metres between road edges)');
  lines.push(`    minimum               ${separations[0]?.toFixed(2) ?? 'n/a'}`);
  lines.push(`    5th percentile        ${percentile(0.05).toFixed(2)}`);
  lines.push(`    median                ${percentile(0.5).toFixed(2)}`);
  lines.push(`    95th percentile       ${percentile(0.95).toFixed(2)}`);
  lines.push(
    `    maximum               ${separations[separations.length - 1]?.toFixed(2) ?? 'n/a'}`,
  );
}
lines.push('');
lines.push('Reading this');
lines.push('  A gap is the distance between road EDGES, so a negative gap means the two');
lines.push('  slabs overlap in plan view. That is an INTERSECTION only if they are also');
lines.push('  within the overpass clearance vertically; a vertical-stack formation');
lines.push('  overlaps in plan on purpose and is correct.');
lines.push('  Narrow-phase gaps are measured in a frame composed locally between the two');
lines.push('  chunks, not by subtracting absolute positions, so they do not inherit the');
lines.push('  accumulated bias reported above.');
lines.push('');
lines.push('Sampling resolutions and error bounds (section 11 requires these stated)');
lines.push(
  `  bounding boxes          every ${BOUNDS_SAMPLE_STRIDE}th centreline sample (${
    BOUNDS_SAMPLE_STRIDE * route.sampleSpacingMetres
  } m), inflated by`,
);
lines.push(
  `                          ${(route.roadWidthMetres / 2 + PROXIMITY_SEARCH_RADIUS_METRES).toFixed(1)} m so a between-sample approach cannot escape the broad phase`,
);
lines.push(
  `  narrow phase coarse     every ${COARSE_STRIDE_SAMPLES}th sample (${
    COARSE_STRIDE_SAMPLES * route.sampleSpacingMetres
  } m)`,
);
lines.push(
  `  narrow phase fine       every ${FINE_STRIDE_SAMPLES}nd sample (${
    FINE_STRIDE_SAMPLES * route.sampleSpacingMetres
  } m) within +/-${COARSE_WINDOW_SAMPLES * route.sampleSpacingMetres} m of the coarse minimum`,
);
lines.push('  LIMITATION: coarse-then-fine can miss the global minimum if two centrelines');
lines.push('  approach twice inside one chunk pair and the second approach is outside the');
lines.push('  refinement window. The fine result is only accepted when it beats the coarse');
lines.push('  one, so the reported gap is never worse than the coarse scan, but it is a');
lines.push('  SAMPLED bound and not a proof. Zero intersections below means none were');
lines.push('  found at this resolution, not that none can exist.');

const text = `${lines.join('\n')}\n`;
console.log(`\n${text}`);
const reportPath = resolve(process.cwd(), 'docs/evidence/manifest-build.txt');
mkdirSync(dirname(reportPath), { recursive: true });
writeFileSync(reportPath, text, 'utf8');
console.log(`written: ${manifestPath}`);
console.log(`written: ${reportPath}`);

if (counts.intersection > 0) {
  console.error(`\nFAIL: ${counts.intersection} unintended physical intersections.`);
  process.exitCode = 1;
}
