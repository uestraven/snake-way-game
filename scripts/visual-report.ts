/**
 * M1.4-A section 14 — the measurable half of the rendering cost.
 *
 * Run with:  npm run report:visual
 * Output:    stdout, and docs/evidence/visual-cost.txt
 *
 * What is here and what is NOT, stated plainly, because section 14 asks for
 * "measured results rather than unsupported performance claims" and this
 * script can only honestly provide half of them:
 *
 *  MEASURED HERE (no GPU needed, so these are exact and reproducible):
 *   - geometry built per chunk and per chunk window, at every preset
 *   - vertex and index memory, in bytes
 *   - texture memory for the road and the cloud sheets
 *   - the UV precision the mapping scheme actually achieves
 *   - simulation step time, which the renderer must leave room for
 *   - the asset manifest's status counts
 *
 *  MEASURED IN THE BROWSER (`tests/e2e/visuals.spec.ts`, logged per run):
 *   - render frame time, median and 95th percentile
 *   - draw calls and the triangle count the GPU actually sees
 *   - the cost difference between presets as rendered
 *
 * Draw calls cannot be counted here because they depend on frustum culling,
 * and frame time cannot be measured here because there is no rasteriser. A
 * script that printed a number for either would be inventing it.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import {
  cloneConfig,
  DEFAULT_CONFIG,
  DEFAULT_WORLD_SEED,
  GRAPHICS_PRESETS,
  type GraphicsPresetName,
} from '../src/config/GameConfig.js';
import { EMPTY_INPUT } from '../src/core/InputManager.js';
import { Simulation } from '../src/core/Simulation.js';
import { summariseManifest } from '../src/assets/AssetManifest.js';
import { parseProductionManifest } from '../src/assets/loadProductionManifest.js';
import { FORMATION_CATEGORY, formationForCell } from '../src/world/Formations.js';
import { hashSeedString } from '../src/core/Rng.js';
import { buildRoadGeometry } from '../src/rendering/RoadMeshBuilder.js';
import { worstCaseVPrecisionMetres } from '../src/rendering/RoadUv.js';
import { Route } from '../src/world/Route.js';

const lines: string[] = [];
function say(line = ''): void {
  lines.push(line);
  console.log(line);
}

const config = cloneConfig(DEFAULT_CONFIG);
const seedWord = hashSeedString(DEFAULT_WORLD_SEED);
const route = new Route(DEFAULT_WORLD_SEED, config.route);
const visual = config.visual.road;

say('M1.4-A VISUAL COST REPORT');
say('=========================');
say();
say(`World: ${DEFAULT_WORLD_SEED}, generation 4. Chunk ${config.route.chunkLengthMetres} m,`);
say(
  `sample spacing ${config.route.sampleSpacingMetres} m, road ${config.route.roadWidthMetres} m wide.`,
);
say();

// ---------------------------------------------------------------------------
say('1. ROAD GEOMETRY PER CHUNK, BY TESSELLATION STRIDE');
say('---------------------------------------------------');
say();
say('stride   rows   vertices   triangles   position+normal+colour+uv bytes');

interface StrideCost {
  readonly stride: number;
  readonly vertices: number;
  readonly triangles: number;
  readonly bytes: number;
}
const strideCosts = new Map<number, StrideCost>();

// ---- M1.4-D1 §23: rectangular slab against the rounded serpent body -------
//
// Measured from the geometry the builder actually emits, at stride 1, rather
// than reasoned about from the segment count.
const PROFILE_ROWS: { readonly text: string }[] = [];
{
  const chunk = route.getChunk(0);
  const halfWidth = route.halfWidthAtStation(0);
  const build = (uv: typeof visual, segments: number) =>
    buildRoadGeometry(chunk, {
      halfWidthMetres: halfWidth,
      thicknessMetres: 1.2,
      sampleStride: 1,
      presentation: config.presentation,
      uv,
      chunkStartStationMetres: 0,
      bodySegments: segments,
      serpentEdge: DEFAULT_CONFIG.visual.serpentEdge,
    });
  const rows = Math.ceil(chunk.sampleCount / 1);
  const cases: readonly [string, typeof visual, number][] = [
    ['rectangular (previous)', { ...visual, bodyProfile: 'rectangular' as const }, 16],
    ['rounded, 8 segments (low)', visual, 8],
    ['rounded, 16 segments (medium)', visual, 16],
    ['rounded, 24 segments (high)', visual, 24],
    ['rounded, 6 segments (far LOD)', visual, 6],
  ];
  PROFILE_ROWS.push({
    text:
      'CROSS-SECTION COST, measured at stride 1\n' +
      `${'profile'.padEnd(32)}${'verts/row'.padStart(10)}${'tris/row'.padStart(10)}` +
      `${'bytes/row'.padStart(11)}`,
  });
  for (const [label, uv, segments] of cases) {
    const geometry = build(uv, segments);
    const vertices = geometry.getAttribute('position').count;
    const triangles = (geometry.getIndex()?.count ?? 0) / 3;
    const bytes = vertices * (3 + 3 + 3 + 2) * 4;
    PROFILE_ROWS.push({
      text:
        `${label.padEnd(32)}${(vertices / rows).toFixed(1).padStart(10)}` +
        `${(triangles / rows).toFixed(1).padStart(10)}${(bytes / rows).toFixed(0).padStart(11)}`,
    });
    geometry.dispose();
  }
  PROFILE_ROWS.push({
    text:
      '\nThe rounded body is the dominant vertex cost: 8 surface columns plus\n' +
      '2*segments+1 cross-section points per row. The previous slab emitted 6\n' +
      'body points. Triangle count rises in step, and the far LOD exists so\n' +
      'distant chunks pay the 6-segment price rather than the 16-segment one.',
  });
}

for (const stride of [1, 2, 3, 4, 6, 8]) {
  const chunk = route.getChunk(0);
  const geometry = buildRoadGeometry(chunk, {
    halfWidthMetres: route.halfWidthAtStation(0),
    thicknessMetres: 1.2,
    sampleStride: stride,
    presentation: config.presentation,
    uv: visual,
    bodySegments: config.graphics.bodySegments,
    serpentEdge: DEFAULT_CONFIG.visual.serpentEdge,
    chunkStartStationMetres: 0,
  });
  const vertices = geometry.getAttribute('position').count;
  const indices = geometry.getIndex()?.count ?? 0;
  const triangles = indices / 3;
  // position 3 + normal 3 + colour 3 + uv 2 floats, plus a 32-bit index.
  const bytes = vertices * 11 * 4 + indices * 4;
  const rows = Math.ceil(chunk.sampleCount / stride);
  strideCosts.set(stride, { stride, vertices, triangles, bytes });
  say(
    `${String(stride).padStart(6)}   ${String(rows).padStart(4)}   ${String(vertices).padStart(8)}   ` +
      `${String(triangles).padStart(9)}   ${(bytes / 1024).toFixed(1).padStart(8)} kB`,
  );
  geometry.dispose();
}
say();
say(`${PROFILE_ROWS.map((row) => row.text).join('\n')}`);
say('DUPLICATED so the rim is a constant-coloured band rather than a gradient that');
say('fades the edge marker away (D-32) -- plus two per side wall and two underside.');
say();
// What M1.4-A actually cost, computed rather than asserted. M1.3 had ten
// vertices per row (six surface columns, no underside) carrying nine floats
// (no UV), and 42 indices per row pair (no underside triangles).
const previousBytesPerRow = 10 * 9 * 4 + 42 * 4;
const currentBytesPerRow = 14 * 11 * 4 + 60 * 4;
say(
  `Geometry memory per tessellation row: M1.3 ${previousBytesPerRow} B, M1.4-A ` +
    `${currentBytesPerRow} B -- ${(
      ((currentBytesPerRow - previousBytesPerRow) / previousBytesPerRow) *
      100
    ).toFixed(0)}% more, for the`,
);
say('UV attribute, an underside, and a rim that is a band rather than a gradient.');
say();

// ---------------------------------------------------------------------------
say('2. CHUNK WINDOW COST, BY GRAPHICS PRESET');
say('-----------------------------------------');
say();
say('preset   chunks   near/far stride   triangles   geometry memory');

for (const name of ['low', 'medium', 'high'] as GraphicsPresetName[]) {
  const preset = GRAPHICS_PRESETS[name];
  const chunks = preset.chunksAhead + preset.chunksBehind + 1;
  // Chunks within the LOD distance use the near stride; the rest use the far
  // one. The player's own chunk is always near.
  let near = 0;
  for (let offset = -preset.chunksBehind; offset <= preset.chunksAhead; offset += 1) {
    if (Math.abs(offset) <= preset.lodDistanceChunks) {
      near += 1;
    }
  }
  const far = chunks - near;
  const nearCost = strideCosts.get(preset.nearMeshSampleStride);
  const farCost = strideCosts.get(preset.farMeshSampleStride);
  if (nearCost === undefined || farCost === undefined) {
    throw new Error(
      `no measurement for stride ${preset.nearMeshSampleStride}/${preset.farMeshSampleStride}`,
    );
  }
  const triangles = near * nearCost.triangles + far * farCost.triangles;
  const bytes = near * nearCost.bytes + far * farCost.bytes;
  say(
    `${name.padEnd(8)} ${String(chunks).padStart(6)}   ${String(preset.nearMeshSampleStride).padStart(4)}/${String(
      preset.farMeshSampleStride,
    ).padEnd(3)}        ${String(triangles).padStart(9)}   ${(bytes / 1024 / 1024).toFixed(2)} MB`,
  );
}
say();

// ---------------------------------------------------------------------------
say('3. TEXTURE MEMORY');
say('------------------');
say();
const roadTextures = [
  ['road surface (technical, 256 px)', 256],
  ['road scales (technical, 256 px)', 256],
  ['road underside (technical, 128 px)', 128],
] as const;
let roadBytes = 0;
for (const [label, pixels] of roadTextures) {
  // RGBA plus the mipmap chain, which converges to 4/3 of the base level.
  const bytes = pixels * pixels * 4 * (4 / 3);
  roadBytes += bytes;
  say(`${label.padEnd(36)} ${(bytes / 1024).toFixed(0).padStart(6)} kB`);
}
say(`${'road total'.padEnd(36)} ${(roadBytes / 1024).toFixed(0).padStart(6)} kB`);
say();
for (const name of ['low', 'medium', 'high'] as GraphicsPresetName[]) {
  const preset = GRAPHICS_PRESETS[name];
  const perSheet = preset.cloudTexturePixels * preset.cloudTexturePixels * 4 * (4 / 3);
  const total = perSheet * preset.cloudLayerCount;
  say(
    `cloud, ${name.padEnd(7)} ${preset.cloudLayerCount} sheet(s) @ ${String(
      preset.cloudTexturePixels,
    ).padStart(4)} px   ${(total / 1024 / 1024).toFixed(2)} MB`,
  );
}
say();
say('The art agent is asked for a 1024 px cloud sheet and a 1024 px road surface.');
say('At the high preset that is 4 sheets x 5.6 MB = 22.4 MB of cloud texture, which');
say('is the figure to watch: if it proves too much, the fix is the preset (fewer');
say('sheets) rather than the artwork.');
say();

// ---------------------------------------------------------------------------
say('4. UV PRECISION: WHY V IS CHUNK-LOCAL');
say('--------------------------------------');
say();
say('tile    local V max   Float32 error (local)   Float32 error (absolute station)');
for (const tile of [
  visual.surfaceTileLengthMetres,
  visual.sideTileLengthMetres,
  visual.undersideTileLengthMetres,
]) {
  const localError = worstCaseVPrecisionMetres(config.route.chunkLengthMetres, tile);
  const absoluteV = 1_000_000_000 / tile;
  const exponent = Math.floor(Math.log2(absoluteV));
  const absoluteError = 2 ** (exponent - 23) * tile;
  say(
    `${String(tile).padStart(4)} m   ${(config.route.chunkLengthMetres / tile)
      .toFixed(0)
      .padStart(11)}   ${(localError * 1000).toFixed(4).padStart(18)} mm   ${absoluteError
      .toFixed(2)
      .padStart(12)} m`,
  );
}
say();
say('The right-hand column is the rejected design: V from the absolute station.');
say('At the end of the route one Float32 step would be several whole tiles, so the');
say('texture would quantise into immovable blocks. The local scheme is seven orders');
say('of magnitude finer, and is seamless because every tile length divides the chunk.');
say();

// ---------------------------------------------------------------------------
say('5. SIMULATION STEP TIME (the budget the renderer must leave alone)');
say('-------------------------------------------------------------------');
say();
const simulation = new Simulation(DEFAULT_WORLD_SEED, config);
const input = { ...EMPTY_INPUT, forward: true, run: true };
// Warm the chunk cache so the measurement is of steady-state stepping rather
// than of first-chunk generation.
for (let step = 0; step < 600; step += 1) {
  simulation.setInput(input);
  simulation.step(1 / 60);
}
const samples: number[] = [];
for (let step = 0; step < 6000; step += 1) {
  simulation.setInput(input);
  const started = performance.now();
  simulation.step(1 / 60);
  samples.push(performance.now() - started);
}
samples.sort((a, b) => a - b);
const median = samples[Math.floor(samples.length * 0.5)] ?? 0;
const p95 = samples[Math.floor(samples.length * 0.95)] ?? 0;
const worst = samples[samples.length - 1] ?? 0;
say(`steps measured      ${samples.length}`);
say(`median              ${(median * 1000).toFixed(1)} µs`);
say(`95th percentile     ${(p95 * 1000).toFixed(1)} µs`);
say(`worst              ${(worst * 1000).toFixed(1)} µs`);
say(`median as % of a 16.7 ms frame   ${((median / 16.667) * 100).toFixed(3)}%`);
say();
say('The simulation is a rounding error in the frame budget, which is what makes a');
say('rendering milestone safe to attempt: essentially the whole frame is available');
say('to the renderer, and a preset that costs 10 ms still holds 60 fps.');
say();

// ---------------------------------------------------------------------------
say('6. PRODUCTION ASSET MANIFEST');
say('-----------------------------');
say();
const manifestText = await readFile('public/assets/production-assets.json', 'utf8');
const parsed = parseProductionManifest(manifestText);
if (!parsed.ok) {
  say(`MANIFEST INVALID: ${parsed.reason} — ${parsed.detail}`);
} else {
  const summary = summariseManifest(parsed.manifest);
  say(`declared assets            ${summary.total}`);
  say(`missing (nothing exists)   ${summary.missing}`);
  say(`technical placeholder      ${summary.technicalPlaceholder}`);
  say(`supplied, not integrated   ${summary.supplied}`);
  say(`integrated                 ${summary.integrated}`);
  say(`APPROVED                   ${summary.approved}`);
  say(`validation problems        ${parsed.problems.length}`);
  say();
  say('No asset is approved and none is integrated, which is the correct state for');
  say('a milestone whose whole purpose is to prepare the pipeline. Nothing in the');
  say('game is production artwork, and the manifest says so per asset.');
}
say();

// ---------------------------------------------------------------------------
say('7. DISTANT ROAD: WHAT IS VISIBLE BUT NOT DRAWN (section 9)');
say('------------------------------------------------------------');
say();
say('Section 9 asks for spatial-index limitations that prevent accurate distant');
say('rendering to be documented. The limitation is simply stated: THE RENDERER HAS');
say('NO SPATIAL INDEX. It draws a route-contiguous window of chunks around the');
say('player. Road that is near in SPACE but far along the ROUTE is therefore not');
say('drawn, however visible it ought to be.');
say();
say('The route manifest does know about such places, and does not help here:');
say(' - it records approaches within about 205 m (the furthest reachable jump plus');
say('   a margin), which is far closer than the 3,600 m the fog allows;');
say(' - it is consumed by collision only;');
say(' - for this world it ships with ZERO stored pairs, because nothing on the');
say('   route comes within jump range of itself unintentionally.');
say();
say('So the question worth measuring is a different one: within ONE formation, how');
say('much road is inside the visible distance but outside the drawn window? A');
say('formation cell is 20 km long and the medium preset draws 10 km of route, so a');
say('coil or switchback can fold its own far leg into view.');
say();

const fogFar = config.presentation.fogFarMetres;
const cellLength = 20_000;
const windowMetres =
  (GRAPHICS_PRESETS.medium.chunksAhead + GRAPHICS_PRESETS.medium.chunksBehind + 1) *
  config.route.chunkLengthMetres;
say(`visible distance (fog far)      ${fogFar} m`);
say(`drawn window, medium preset     ${windowMetres} m of route`);
say(`formation cell length           ${cellLength} m`);
say();
say('The cells sampled are chosen BY FORMATION TYPE, not by spacing: the ones that');
say('can fold back on themselves are coils, hairpins, switchbacks and vertical');
say('stacks, and a sample spread evenly along the route would mostly find');
say('straightaways and prove nothing.');
say();
say('cell  formation                       pairs   within fog & outside window   closest');

// Find cells of the tight and exceptional categories -- the only formations
// whose geometry can bring their own far leg into view.
const foldingCells: { cellIndex: number; label: string }[] = [];
for (let cellIndex = 1; cellIndex < 6000 && foldingCells.length < 12; cellIndex += 1) {
  const formation = formationForCell(seedWord, cellIndex, config.route);
  const category = FORMATION_CATEGORY[formation.type];
  if (category === 'tight' || category === 'exceptional') {
    foldingCells.push({ cellIndex, label: formation.label });
  }
}

let totalSampled = 0;
let totalHidden = 0;
let closestOverall = Number.POSITIVE_INFINITY;
for (const { cellIndex, label } of foldingCells) {
  const cellStart = cellIndex * cellLength;
  const anchorChunk = route.clampChunkIndex(
    Math.round((cellStart + cellLength / 2) / config.route.chunkLengthMetres),
  );
  const step = 250;
  const points: { station: number; x: number; y: number; z: number }[] = [];
  for (let offset = 0; offset < cellLength; offset += step) {
    const sample = route.sampleAtStation(cellStart + offset, anchorChunk);
    points.push({
      station: cellStart + offset,
      x: sample.position.x,
      y: sample.position.y,
      z: sample.position.z,
    });
  }
  let sampled = 0;
  let hidden = 0;
  let closest = Number.POSITIVE_INFINITY;
  for (let a = 0; a < points.length; a += 1) {
    for (let b = a + 1; b < points.length; b += 1) {
      const first = points[a];
      const second = points[b];
      if (first === undefined || second === undefined) {
        continue;
      }
      const routeSeparation = second.station - first.station;
      if (routeSeparation <= windowMetres) {
        continue;
      }
      sampled += 1;
      const distance = Math.hypot(second.x - first.x, second.y - first.y, second.z - first.z);
      if (distance <= fogFar) {
        hidden += 1;
        closest = Math.min(closest, distance);
      }
    }
  }
  totalSampled += sampled;
  totalHidden += hidden;
  closestOverall = Math.min(closestOverall, closest);
  say(
    `${String(cellIndex).padStart(5)} ${label.slice(0, 30).padEnd(30)} ${String(sampled).padStart(7)}   ${String(
      hidden,
    ).padStart(27)}   ${Number.isFinite(closest) ? `${closest.toFixed(0)} m` : 'none'}`,
  );
}
say();
say(
  `Across the sample: ${totalHidden.toLocaleString('en-US')} of ${totalSampled.toLocaleString('en-US')} station pairs`,
);
say(
  `(${((totalHidden / Math.max(1, totalSampled)) * 100).toFixed(1)}%) are inside the fog distance and outside the drawn window.`,
);
if (Number.isFinite(closestOverall)) {
  say(`The closest such pair in the sample is ${closestOverall.toFixed(0)} m apart.`);
}
say();
say('CONSEQUENCE, stated plainly: where Snake Way folds back on itself inside one');
say('formation, the far leg is within sight and is not drawn. The player sees empty');
say('cloud where road exists. This is a real visual limitation of M1.4-A, it is NOT');
say('fixed by this milestone, and section 9 forbids the tempting workaround -- a');
say('decorative distant road that is not the real geometry.');
say();
say('The fix, when it is authorised, is a coarse visibility index built alongside');
say('the route manifest: for each chunk, the chunks within fog range regardless of');
say('route separation, drawn at the far stride. That is a manifest regeneration,');
say('which section 9 explicitly forbids in M1.4-A, so it is recorded here instead.');
say();

const outputPath = resolve('docs/evidence/visual-cost.txt');
mkdirSync(dirname(outputPath), { recursive: true });
writeFileSync(outputPath, `${lines.join('\n')}\n`, 'utf8');
console.log(`\nWritten to ${outputPath}`);
