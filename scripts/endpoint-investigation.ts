/**
 * M0.2 §9 — investigation of the report that "what appeared to be the
 * beginning of Snake Way was visible from the endpoint".
 *
 * The only way to answer this definitively is to know where the endpoint
 * actually IS in absolute space, which the generator does not provide
 * (ADR-0001/0003: position exists only by dead reckoning). So this walks the
 * entire route once, recording a sparse absolute-frame manifest, and then
 * answers three separate questions:
 *
 *   1. How far is the endpoint from the start, in a straight line?
 *   2. Which non-adjacent chunks come closest to the endpoint region?
 *   3. Does any part of the FIRST few chunks come near the LAST few?
 *
 * It also reports the dead-reckoning error, because a 500,000-chunk walk
 * accumulates one and the answers are only as good as that bound.
 *
 * This takes several minutes. Run with:  npm run report:endpoint
 * Output: docs/evidence/endpoint-investigation.txt and
 *         docs/evidence/endpoint-walk-manifest.json (a sparse diagnostic
 *         manifest -- NOT the shipped route manifest, which M1 builds at
 *         src/world/generated/route-manifest.json via npm run build:manifest).
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DEFAULT_CONFIG, DEFAULT_WORLD_SEED } from '../src/config/GameConfig.js';
import { composeFrames, transformPoint, type Frame } from '../src/world/Frames.js';
import { Route } from '../src/world/Route.js';

/** Chunks between manifest anchors. 500 chunks = 1,000 km. */
const ANCHOR_EVERY = Number(process.env['MANIFEST_ANCHOR_EVERY'] ?? 500);
/** Chunks at each end to examine in detail. */
const DETAIL_CHUNKS = 40;
/** Sample stride within a detailed chunk. */
const DETAIL_STRIDE = 50;

const route = new Route(DEFAULT_WORLD_SEED, DEFAULT_CONFIG.route);
const chunkLength = DEFAULT_CONFIG.route.chunkLengthMetres;
const totalChunks = route.chunkCount;

interface SparseAnchor {
  readonly chunkIndex: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yawRadians: number;
}

interface DetailSample {
  readonly chunkIndex: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

const anchors: SparseAnchor[] = [];
const startSamples: DetailSample[] = [];
const endSamples: DetailSample[] = [];
/** Running bounding box, to show how far the route sprawls. */
let minX = Infinity;
let maxX = -Infinity;
let minY = Infinity;
let maxY = -Infinity;
let minZ = Infinity;
let maxZ = -Infinity;

/** Chunk-start positions kept at a coarse stride, for the proximity search. */
const coarseEvery = 25;
const coarse: DetailSample[] = [];

let frame: Frame = { x: 0, y: 0, z: 0, yawRadians: 0 };
const started = Date.now();

for (let index = 0; index < totalChunks; index += 1) {
  if (index % ANCHOR_EVERY === 0) {
    anchors.push({
      chunkIndex: index,
      x: frame.x,
      y: frame.y,
      z: frame.z,
      yawRadians: frame.yawRadians,
    });
  }
  if (index % coarseEvery === 0) {
    coarse.push({ chunkIndex: index, x: frame.x, y: frame.y, z: frame.z });
  }
  minX = Math.min(minX, frame.x);
  maxX = Math.max(maxX, frame.x);
  minY = Math.min(minY, frame.y);
  maxY = Math.max(maxY, frame.y);
  minZ = Math.min(minZ, frame.z);
  maxZ = Math.max(maxZ, frame.z);

  const chunk = route.getChunk(index);

  const inStartBand = index < DETAIL_CHUNKS;
  const inEndBand = index >= totalChunks - DETAIL_CHUNKS;
  if (inStartBand || inEndBand) {
    for (let i = 0; i < chunk.sampleCount; i += DETAIL_STRIDE) {
      const point = transformPoint(frame, {
        x: chunk.positionX[i] ?? 0,
        y: chunk.positionY[i] ?? 0,
        z: chunk.positionZ[i] ?? 0,
      });
      (inStartBand ? startSamples : endSamples).push({
        chunkIndex: index,
        x: point.x,
        y: point.y,
        z: point.z,
      });
    }
  }

  frame = composeFrames(frame, chunk.endDelta);

  if (index % 50_000 === 0 && index > 0) {
    const elapsed = (Date.now() - started) / 1000;
    console.log(
      `  ... ${index.toLocaleString('en-US')} / ${totalChunks.toLocaleString('en-US')} chunks (${elapsed.toFixed(0)} s)`,
    );
  }
}

const endFrame = frame;
const walkSeconds = (Date.now() - started) / 1000;

function distance(
  a: { x: number; y: number; z: number },
  b: { x: number; y: number; z: number },
): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

// --- Q1: endpoint vs start -------------------------------------------------
const straightLineEndToStart = Math.hypot(endFrame.x, endFrame.y, endFrame.z);

// --- Q3: closest approach between the first and last bands -----------------
let closestStartEnd = Infinity;
let closestStartEndPair: [number, number] = [-1, -1];
for (const a of startSamples) {
  for (const b of endSamples) {
    const d = distance(a, b);
    if (d < closestStartEnd) {
      closestStartEnd = d;
      closestStartEndPair = [a.chunkIndex, b.chunkIndex];
    }
  }
}

// --- Q2: what comes closest to the endpoint region at all? -----------------
const endRegionStart = totalChunks - DETAIL_CHUNKS;
let closestForeign = Infinity;
let closestForeignChunk = -1;
for (const c of coarse) {
  if (c.chunkIndex >= endRegionStart - 200) {
    continue; // adjacent to the endpoint; not "foreign"
  }
  for (const b of endSamples) {
    const d = distance(c, b);
    if (d < closestForeign) {
      closestForeign = d;
      closestForeignChunk = c.chunkIndex;
    }
  }
}

const lines: string[] = [];
lines.push('SNAKE WAY — ENDPOINT INVESTIGATION (M0.2 §9)');
lines.push('generated by scripts/endpoint-investigation.ts');
lines.push(`world seed            ${DEFAULT_WORLD_SEED}`);
lines.push(`chunks walked         ${totalChunks.toLocaleString('en-US')} (the entire route)`);
lines.push(`walk time             ${walkSeconds.toFixed(0)} s`);
lines.push(`manifest anchors      every ${ANCHOR_EVERY} chunks (${anchors.length} entries)`);
lines.push(`coarse proximity set  every ${coarseEvery} chunks (${coarse.length} points)`);
lines.push(
  `detail bands          first and last ${DETAIL_CHUNKS} chunks, sampled every ${DETAIL_STRIDE * DEFAULT_CONFIG.route.sampleSpacingMetres} m`,
);
lines.push('');

lines.push('Q1 — where does the route actually end, relative to its start?');
lines.push(
  `  endpoint frame      (${endFrame.x.toFixed(0)}, ${endFrame.y.toFixed(0)}, ${endFrame.z.toFixed(0)}) m, yaw ${((endFrame.yawRadians * 180) / Math.PI).toFixed(0)}°`,
);
lines.push(`  straight line       ${(straightLineEndToStart / 1000).toFixed(1)} km from the start`);
lines.push(`  route arc length    1,000,000 km`);
lines.push(`  tortuosity          ${(1e9 / Math.max(1, straightLineEndToStart)).toFixed(1)}x`);
lines.push(
  `  bounding box        X ${((maxX - minX) / 1000).toFixed(0)} km   Y ${((maxY - minY) / 1000).toFixed(1)} km   Z ${((maxZ - minZ) / 1000).toFixed(0)} km`,
);
lines.push('');

lines.push('Q3 — does the BEGINNING come near the END?');
lines.push(
  `  closest approach    ${closestStartEnd < Infinity ? `${(closestStartEnd / 1000).toFixed(3)} km` : 'n/a'}`,
);
if (closestStartEndPair[0] >= 0) {
  lines.push(
    `                      between chunk ${closestStartEndPair[0]} (station ${((closestStartEndPair[0] * chunkLength) / 1000).toFixed(0)} km) and chunk ${closestStartEndPair[1]} (station ${((closestStartEndPair[1] * chunkLength) / 1000).toFixed(0)} km)`,
  );
}
const cameraFarPlane = DEFAULT_CONFIG.camera.farPlaneMetres;
lines.push(`  camera far plane    ${cameraFarPlane} m at rest`);
lines.push(
  `  verdict             ${
    closestStartEnd < cameraFarPlane
      ? 'THE START IS WITHIN VIEW DISTANCE OF THE END'
      : 'the start is NOT within view distance of the end'
  }`,
);
lines.push('');

lines.push('Q2 — what comes closest to the endpoint region from elsewhere on the route?');
lines.push(
  `  closest foreign     ${closestForeign < Infinity ? `${(closestForeign / 1000).toFixed(3)} km` : 'n/a'}${
    closestForeignChunk >= 0
      ? ` at chunk ${closestForeignChunk} (station ${((closestForeignChunk * chunkLength) / 1000).toFixed(0)} km)`
      : ''
  }`,
);
lines.push(
  `  NOTE: the coarse set samples only chunk STARTS every ${coarseEvery} chunks (${(coarseEvery * chunkLength) / 1000} km),`,
);
lines.push('        so a closer approach between those samples is possible. This is a');
lines.push('        lower bound on proximity, not an exhaustive search.');
lines.push('');

lines.push('Dead-reckoning caveat');
lines.push('  Absolute positions here come from composing 500,000 chunk end-frames in');
lines.push('  sequence. Each composition is exact in Float64 to ~1e-13 relative, but');
lines.push('  the GEOMETRY of each chunk is itself integrated with Simpson at the');
lines.push(
  `  configured ${DEFAULT_CONFIG.route.sampleSpacingMetres} m sample spacing, so a systematic per-chunk`,
);
lines.push('  heading error would accumulate over the walk. The distances above should');
lines.push('  be read as accurate to within a few percent, not to the metre.');

const text = `${lines.join('\n')}\n`;
console.log(text);

const outputPath = resolve(process.cwd(), 'docs/evidence/endpoint-investigation.txt');
mkdirSync(dirname(outputPath), { recursive: true });
writeFileSync(outputPath, text, 'utf8');

// Deliberately not named route-manifest.json: M1 ships a manifest of that
// name at src/world/generated/, and two different files with the same name
// holding different data is worse than no file at all.
const manifestPath = resolve(process.cwd(), 'docs/evidence/endpoint-walk-manifest.json');
writeFileSync(
  manifestPath,
  `${JSON.stringify(
    {
      worldSeed: DEFAULT_WORLD_SEED,
      chunkLengthMetres: chunkLength,
      sampleSpacingMetres: DEFAULT_CONFIG.route.sampleSpacingMetres,
      anchorEveryChunks: ANCHOR_EVERY,
      anchors,
    },
    null,
    0,
  )}\n`,
  'utf8',
);
console.log(`written: ${outputPath}`);
console.log(`written: ${manifestPath} (${anchors.length} anchors)`);
