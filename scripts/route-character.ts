/**
 * M1.4-D1 supplemental — route character and rounded-body clearance.
 *
 * Run with:  npm run report:character
 * Output:    stdout, and docs/evidence/route-character.txt
 *
 * Answers two questions that the existing reports do not:
 *
 *  1. How far apart, VERTICALLY, are road sections that overlap in plan? That
 *     is the number the rounded serpent body spends: a 5.5 m belly under a
 *     section with 4 m of clearance intersects the road beneath it.
 *  2. How often does the road actually reverse or stack, per unit length?
 *
 * DEFINITIONS, stated before any number, because §3 and §4 both require the
 * metrics to be defined first and because the answer depends entirely on them:
 *
 *  - ADJACENT: two samples whose station difference is below
 *    `ADJACENT_STATION_METRES`. The road is continuous, so every sample is
 *    metres from its neighbours in space; counting those as overlaps would
 *    report the whole route as self-intersecting. Excluded from overlap
 *    statistics.
 *  - PLAN OVERLAP: two non-adjacent samples whose horizontal separation is
 *    below one road width. Their painted footprints touch when seen from
 *    above. This is NOT an intersection: the road may pass well above or
 *    below.
 *  - VERTICAL SEPARATION: the absolute height difference of a plan-overlapping
 *    pair. This is what decides whether a body of a given depth intersects.
 *  - BODY INTERSECTION: a plan-overlapping pair whose vertical separation is
 *    less than the body depth of the upper section. Reported per profile.
 *
 * SAMPLING: the route is 1,000,000 km and exhaustive pairwise comparison is
 * not practical, so a contiguous span is walked at a fixed stride and the
 * coverage is reported with the result. A sampled audit cannot prove global
 * clearance and this script does not claim it does.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { DEFAULT_CONFIG, DEFAULT_WORLD_SEED } from '../src/config/GameConfig.js';
import { Route } from '../src/world/Route.js';
import { bodyDepthMetres } from '../src/rendering/RoadMeshBuilder.js';

const OUT = 'docs/evidence/route-character.txt';

/** Station gap below which two samples are the same stretch of road. */
const ADJACENT_STATION_METRES = 400;
/** Longitudinal sampling stride, metres. */
const STRIDE_METRES = 40;
/** Formation cell length, metres. Each audited window is one cell. */
const CELL_LENGTH_METRES = 20_000;

/**
 * The formation cells audited.
 *
 * TARGETED, not a contiguous span, and that is the whole design. A
 * contiguous walk anchored to one chunk forces coordinate reconstruction
 * across every chunk between -- 1,500 of them for 3,000 km -- and does not
 * finish. It also spends almost all its samples on straightaways, which
 * cannot overlap anything.
 *
 * These cells are the formations that CAN fold back on themselves, taken
 * from the same set `scripts/visual-report.ts` uses for its visibility
 * audit: folds, parallel legs, switchbacks and vertical stacks. If a
 * rounded body intersects road anywhere, it is here.
 *
 * Each cell is anchored to its own first chunk, so positions within a cell
 * share one frame and are directly comparable.
 */
const AUDIT_CELLS = [60, 61, 62, 63, 612, 613, 614, 615, 1060, 1061, 1062, 1063] as const;

interface Sample {
  readonly station: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly halfWidth: number;
}

interface Overlap {
  readonly a: Sample;
  readonly b: Sample;
  readonly horizontal: number;
  readonly vertical: number;
  readonly cell: number;
}

const lines: string[] = [];
const say = (text = ''): void => {
  lines.push(text);
  console.log(text);
};

const route = new Route(DEFAULT_WORLD_SEED, DEFAULT_CONFIG.route);
const visual = DEFAULT_CONFIG.visual.road;
const roadWidth = DEFAULT_CONFIG.route.roadWidthMetres;
const chunkLength = DEFAULT_CONFIG.route.chunkLengthMetres;

const overlaps: Overlap[] = [];
let sampleCount = 0;
const turns: number[] = [];
let reversals = 0;
let hairpins = 0;
const WINDOW = 400;

for (const cell of AUDIT_CELLS) {
  const cellStart = cell * CELL_LENGTH_METRES;
  const anchor = Math.floor(cellStart / chunkLength);
  const samples: Sample[] = [];
  for (let offset = 0; offset < CELL_LENGTH_METRES; offset += STRIDE_METRES) {
    const station = cellStart + offset;
    const point = route.sampleAtStation(station, anchor);
    samples.push({
      station,
      x: point.position.x,
      y: point.position.y,
      z: point.position.z,
      halfWidth: route.halfWidthAtStation(station),
    });
  }
  sampleCount += samples.length;

  // Heading change over a 400 m window, within this cell.
  for (let index = 0; index * STRIDE_METRES + WINDOW < CELL_LENGTH_METRES; index += 1) {
    const a = samples[index];
    const b = samples[index + WINDOW / STRIDE_METRES];
    if (a === undefined || b === undefined) continue;
    const ax = b.x - a.x;
    const az = b.z - a.z;
    const previous = samples[Math.max(0, index - WINDOW / STRIDE_METRES)];
    if (previous === undefined) continue;
    const px = a.x - previous.x;
    const pz = a.z - previous.z;
    const la = Math.hypot(px, pz) || 1;
    const lb = Math.hypot(ax, az) || 1;
    const dot = (px * ax + pz * az) / (la * lb);
    const turn = (Math.acos(Math.max(-1, Math.min(1, dot))) * 180) / Math.PI;
    turns.push(turn);
    if (turn > 150) hairpins += 1;
    else if (turn > 120) reversals += 1;
  }

  // Plan overlaps within the cell, by spatial grid.
  const CELL_GRID = roadWidth;
  const buckets = new Map<string, Sample[]>();
  for (const sample of samples) {
    const key = `${Math.floor(sample.x / CELL_GRID)}:${Math.floor(sample.z / CELL_GRID)}`;
    const bucket = buckets.get(key);
    if (bucket === undefined) buckets.set(key, [sample]);
    else bucket.push(sample);
  }
  const seen = new Set<string>();
  for (const sample of samples) {
    const cx = Math.floor(sample.x / CELL_GRID);
    const cz = Math.floor(sample.z / CELL_GRID);
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dz = -1; dz <= 1; dz += 1) {
        const bucket = buckets.get(`${cx + dx}:${cz + dz}`);
        if (bucket === undefined) continue;
        for (const other of bucket) {
          if (other.station <= sample.station) continue;
          if (other.station - sample.station < ADJACENT_STATION_METRES) continue;
          const horizontal = Math.hypot(other.x - sample.x, other.z - sample.z);
          if (horizontal >= sample.halfWidth + other.halfWidth) continue;
          const pairKey = `${sample.station}-${other.station}`;
          if (seen.has(pairKey)) continue;
          seen.add(pairKey);
          overlaps.push({
            a: sample,
            b: other,
            horizontal,
            vertical: Math.abs(other.y - sample.y),
            cell,
          });
        }
      }
    }
  }
}

const auditedMetres = AUDIT_CELLS.length * CELL_LENGTH_METRES;
// 1e6 metres IS 1,000 km, so dividing by `auditedMetres / 1e6` already gives
// the per-1,000-km rate. An earlier version also multiplied by 1,000 and
// reported 120,833 overlaps per 1,000 km on a 240 km sample -- a figure large
// enough to be obviously wrong, which is the only reason it was caught.
const perThousandKm = (count: number): string =>
  `${(count / (auditedMetres / 1e6)).toFixed(2)} per 1,000 km of audited road`;

say('SNAKE WAY — ROUTE CHARACTER AND ROUNDED-BODY CLEARANCE');
say('='.repeat(72));
say('');
say(`world seed            ${DEFAULT_WORLD_SEED}`);
say(`formation cells       ${AUDIT_CELLS.length}, chosen for fold potential`);
say(`road audited          ${(auditedMetres / 1000).toFixed(0)} km`);
say(`coverage              ${((auditedMetres / 1e9) * 100).toFixed(4)}% of the route`);
say(`stride                ${STRIDE_METRES} m, ${sampleCount.toLocaleString()} samples`);
say(`adjacency exclusion   station gap < ${ADJACENT_STATION_METRES} m`);
say(`road width            ${roadWidth} m`);
say('');
say('A SAMPLED AUDIT. It cannot prove the route is clear, and does not claim');
say('to. What it can do is find overlaps that DO exist and measure them.');
say('');

say('-'.repeat(72));
say('PLAN OVERLAPS — footprints that touch seen from above');
say('-'.repeat(72));
say('');
say(`  non-adjacent pairs overlapping in plan   ${overlaps.length.toLocaleString()}`);
say(`  normalised                               ${perThousandKm(overlaps.length)}`);
say('');
if (overlaps.length > 0) {
  const verticals = overlaps.map((o) => o.vertical).sort((x, y) => x - y);
  const at = (q: number): number =>
    verticals[Math.min(verticals.length - 1, Math.floor(q * verticals.length))] ?? 0;
  say('  vertical separation of those pairs, metres');
  say(`    minimum        ${at(0).toFixed(2)}`);
  say(`    5th percentile ${at(0.05).toFixed(2)}`);
  say(`    median         ${at(0.5).toFixed(2)}`);
  say(`    95th           ${at(0.95).toFixed(2)}`);
  say(`    maximum        ${at(1).toFixed(2)}`);
  say('');

  say('-'.repeat(72));
  say('BODY INTERSECTIONS, BY PROFILE');
  say('-'.repeat(72));
  say('');
  say("  A plan-overlapping pair intersects if the upper section's visual body");
  say('  reaches the road below it -- vertical separation < body depth.');
  say('');
  say(
    `  ${'profile'.padEnd(26)}${'depth'.padStart(8)}${'intersecting'.padStart(14)}${'per 1,000 km'.padStart(16)}`,
  );
  for (const [label, profile, fraction] of [
    ['rectangular (previous)', 'rectangular', 0.5],
    ['shallow 25%', 'rounded', 0.25],
    ['rounded 50%', 'rounded', 0.5],
    ['deep 85%', 'rounded', 0.85],
  ] as const) {
    let hit = 0;
    let worst = Number.POSITIVE_INFINITY;
    for (const overlap of overlaps) {
      const upper = overlap.a.y >= overlap.b.y ? overlap.a : overlap.b;
      const depth =
        profile === 'rectangular'
          ? DEFAULT_CONFIG.route.roadThicknessMetres
          : bodyDepthMetres(upper.halfWidth, fraction, visual.bodyMaximumDepthMetres);
      if (overlap.vertical < depth) {
        hit += 1;
        worst = Math.min(worst, overlap.vertical);
      }
    }
    const depthHere =
      profile === 'rectangular'
        ? DEFAULT_CONFIG.route.roadThicknessMetres
        : bodyDepthMetres(roadWidth / 2, fraction, visual.bodyMaximumDepthMetres);
    say(
      `  ${label.padEnd(26)}${depthHere.toFixed(2).padStart(8)}${String(hit).padStart(14)}` +
        `${perThousandKm(hit).padStart(16)}`,
    );
  }
  say('');
  // The worst cases, so they can be looked at.
  const tightest = [...overlaps].sort((x, y) => x.vertical - y.vertical).slice(0, 8);
  say('  tightest overlaps found, for inspection');
  say(
    `    ${'station A'.padStart(12)}${'station B'.padStart(12)}${'horiz'.padStart(9)}${'vert'.padStart(9)}`,
  );
  for (const overlap of tightest) {
    say(
      `    ${overlap.a.station.toFixed(0).padStart(12)}${overlap.b.station.toFixed(0).padStart(12)}` +
        `${overlap.horizontal.toFixed(2).padStart(9)}${overlap.vertical.toFixed(2).padStart(9)}`,
    );
  }
} else {
  say('  No non-adjacent plan overlaps in the walked span.');
}
say('');

// ---- heading reversals ---------------------------------------------------
say('-'.repeat(72));
say('DIRECTIONAL REVERSALS — how often the road turns back on itself');
say('-'.repeat(72));
say('');
say('  Measured within the audited cells only, which are the FOLD-PRONE');
say('  formations -- so these rates are an upper bound on the route at large,');
say('  not an average over it. The angle is between the road direction over');
say('  the preceding 400 m and the following 400 m.');
say('');
turns.sort((x, y) => x - y);
const turnAt = (q: number): number =>
  turns[Math.min(turns.length - 1, Math.floor(q * turns.length))] ?? 0;
say(`  windows measured    ${turns.length.toLocaleString()}`);
say(`  median turn         ${turnAt(0.5).toFixed(2)} degrees over 800 m`);
say(`  95th percentile     ${turnAt(0.95).toFixed(2)}`);
say(`  99th percentile     ${turnAt(0.99).toFixed(2)}`);
say(`  maximum             ${turnAt(1).toFixed(2)}`);
say(`  reversals (>120)    ${reversals}  (${perThousandKm(reversals)})`);
say(`  hairpins   (>150)   ${hairpins}  (${perThousandKm(hairpins)})`);
say('');

mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, `${lines.join('\n')}\n`, 'utf8');
console.log(`\nWritten to ${OUT}`);
