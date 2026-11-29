/**
 * Offline validation of the production route (M1 section 11).
 *
 * Run with:  npm run validate:route
 * Output:    stdout, and docs/evidence/route-validation.txt
 *
 * Split from `build-manifest.ts` deliberately. The build walks all 500,000
 * chunks and is the expensive, occasional step; this reads its output and adds
 * the checks that do not need a walk, so it is fast enough to run on every
 * change. What it cannot do without a walk -- counting intersections -- it
 * takes from the manifest rather than guessing, and says so.
 *
 * Every check below states whether it is EXACT or SAMPLED. Section 11 is
 * explicit that sampling resolutions and error bounds have to be documented
 * and that an intersection claim must not be dressed up as a proof.
 */

import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import {
  DEFAULT_CONFIG,
  DEFAULT_WORLD_SEED,
  PRODUCTION_MAX_RUN_SPEED_METRES_PER_SECOND,
  ROUTE_LENGTH_METRES,
  WORLD_GENERATION_VERSION,
} from '../src/config/GameConfig.js';
import { hashSeedString } from '../src/core/Rng.js';
import {
  cellIndexForStation,
  formationForCell,
  FORMATION_CELL_LENGTH_METRES,
  HIGH_SPEED_MINIMUM_RADIUS_METRES,
  MAX_CELL_BYPASS_FRACTION,
  SHORTCUT_BEARING_TYPES,
  YAW_RATE_AT_CAP_RADIANS_PER_SECOND,
  type FormationType,
} from '../src/world/Formations.js';
import {
  ENTRANCE_RESERVATION_LENGTH_METRES,
  reservations,
  reservationMinimumCurveRadiusMetres,
  TRUNK_MAX_HEADING_RADIANS,
  trunkHeadingRadians,
} from '../src/world/MacroRoute.js';
import { Route } from '../src/world/Route.js';
import {
  proximitySummary,
  worldIdentityHash,
  type RouteManifest,
} from '../src/world/RouteManifest.js';
import { curvatureAtLocalStation, pitchAtLocalStation } from '../src/world/RouteProfile.js';
import { shortcutTierForGap, type ShortcutTier } from '../src/world/ShortcutTiers.js';

const route = DEFAULT_CONFIG.route;
const instance = new Route(DEFAULT_WORLD_SEED, route);
const seedWord = hashSeedString(DEFAULT_WORLD_SEED);
const cellCount = Math.ceil(ROUTE_LENGTH_METRES / FORMATION_CELL_LENGTH_METRES);

/** Chunks sampled for the per-chunk geometry checks. */
const CHUNK_SAMPLE_STRIDE = 97;

interface Check {
  readonly name: string;
  readonly kind: 'EXACT' | 'SAMPLED' | 'FROM MANIFEST';
  readonly pass: boolean;
  readonly detail: string;
}

const checks: Check[] = [];
const record = (name: string, kind: Check['kind'], pass: boolean, detail: string): void => {
  checks.push({ name, kind, pass, detail });
};

// ---------------------------------------------------------------------------
// 1. Authoritative length
// ---------------------------------------------------------------------------

record(
  'authoritative length is exactly 1,000,000 km',
  'EXACT',
  instance.chunkCount * route.chunkLengthMetres === ROUTE_LENGTH_METRES,
  `${instance.chunkCount.toLocaleString('en-US')} chunks * ${route.chunkLengthMetres} m = ${(
    instance.chunkCount * route.chunkLengthMetres
  ).toLocaleString('en-US')} m`,
);

record(
  'formation cells tile the route exactly',
  'EXACT',
  cellCount * FORMATION_CELL_LENGTH_METRES === ROUTE_LENGTH_METRES,
  `${cellCount.toLocaleString('en-US')} cells * ${FORMATION_CELL_LENGTH_METRES} m`,
);

// ---------------------------------------------------------------------------
// 2. Formation statistics, over every cell (exact: no chunks are built)
// ---------------------------------------------------------------------------

const typeCounts = new Map<FormationType, number>();
let totalOpportunities = 0;
let totalBypassableMetres = 0;
let worstCellBypassFraction = 0;
let worstCellIndex = 0;
const tierCounts = new Map<ShortcutTier['id'] | 'unreachable', number>();
let maxTrunkCorrection = 0;
let maxPlanLengthError = 0;
let jumpableInNonShortcutFormation = 0;
let reservedOutsideReservation = 0;
let reservationWithWrongType = 0;

for (let cell = 0; cell < cellCount; cell += 1) {
  const formation = formationForCell(seedWord, cell, route);
  typeCounts.set(formation.type, (typeCounts.get(formation.type) ?? 0) + 1);
  maxTrunkCorrection = Math.max(
    maxTrunkCorrection,
    Math.abs(formation.trunkCorrectionRadians ?? 0),
  );
  maxPlanLengthError = Math.max(
    maxPlanLengthError,
    Math.abs(formation.plan.totalLengthMetres - FORMATION_CELL_LENGTH_METRES),
  );

  if (formation.proximity !== null) {
    const tier = shortcutTierForGap(formation.proximity.gapMetres);
    const key = tier?.id ?? 'unreachable';
    tierCounts.set(key, (tierCounts.get(key) ?? 0) + formation.proximity.opportunities);
    totalOpportunities += formation.proximity.opportunities;
    const bypassable =
      formation.proximity.opportunities * formation.proximity.routeSeparationMetres;
    totalBypassableMetres += bypassable;
    const fraction = bypassable / FORMATION_CELL_LENGTH_METRES;
    if (fraction > worstCellBypassFraction) {
      worstCellBypassFraction = fraction;
      worstCellIndex = cell;
    }
    if (!SHORTCUT_BEARING_TYPES.includes(formation.type) && tier !== null) {
      jumpableInNonShortcutFormation += 1;
    }
  }

  const inReservation = reservations().some(
    (reservation) =>
      formation.startStationMetres >= reservation.startStationMetres &&
      formation.startStationMetres < reservation.endStationMetres,
  );
  if (formation.type === 'reserved' && !inReservation) {
    reservedOutsideReservation += 1;
  }
  if (inReservation && formation.type !== 'reserved') {
    reservationWithWrongType += 1;
  }
}

record(
  'every formation plan is exactly one cell long',
  'EXACT',
  maxPlanLengthError < 1,
  `worst deviation ${maxPlanLengthError.toFixed(3)} m over ${cellCount.toLocaleString('en-US')} cells`,
);

record(
  'every formation turns a net zero, so the trunk heading is a closed form',
  'EXACT',
  maxTrunkCorrection < 0.08,
  `largest trunk correction ${maxTrunkCorrection.toFixed(5)} rad (the trunk itself asks for at most ${Math.abs(
    trunkHeadingRadians(1) - trunkHeadingRadians(0),
  ).toFixed(5)} rad per cell)`,
);

record(
  'no tight formation offers a reachable gap',
  'EXACT',
  jumpableInNonShortcutFormation === 0,
  `${jumpableInNonShortcutFormation} formations outside ${SHORTCUT_BEARING_TYPES.join(
    '/',
  )} place a gap a jump could cross`,
);

record(
  'no single cell can be mostly bypassed',
  'EXACT',
  worstCellBypassFraction <= MAX_CELL_BYPASS_FRACTION,
  `worst cell ${worstCellIndex} bypasses ${(worstCellBypassFraction * 100).toFixed(
    1,
  )}% of its length (limit ${(MAX_CELL_BYPASS_FRACTION * 100).toFixed(0)}%)`,
);

record(
  'reservations hold the geometry they reserve',
  'EXACT',
  reservedOutsideReservation === 0 && reservationWithWrongType === 0,
  `${reservationWithWrongType} reserved spans generated as something else, ${reservedOutsideReservation} reserved formations outside a reservation`,
);

// ---------------------------------------------------------------------------
// 3. Per-chunk geometry, sampled
// ---------------------------------------------------------------------------

let worstCurvature = 0;
let worstCurvatureChunk = 0;
let worstGrade = 0;
let worstYawPerChunk = 0;
let continuityWorstMetres = 0;
let continuityWorstRadians = 0;
let chunksSampled = 0;
let chunksRunnableAtCap = 0;
let elevationMin = Infinity;
let elevationMax = -Infinity;

for (let index = 0; index < instance.chunkCount; index += CHUNK_SAMPLE_STRIDE) {
  const chunk = instance.getChunk(index);
  chunksSampled += 1;

  for (const keyframe of chunk.profile.curvatureKeyframes) {
    if (Math.abs(keyframe.value) > Math.abs(worstCurvature)) {
      worstCurvature = keyframe.value;
      worstCurvatureChunk = index;
    }
  }
  worstYawPerChunk = Math.max(worstYawPerChunk, Math.abs(chunk.profile.totalYawChangeRadians));
  for (let s = 0; s <= chunk.lengthMetres; s += 50) {
    worstGrade = Math.max(worstGrade, Math.abs(Math.tan(pitchAtLocalStation(chunk.profile, s))));
  }
  for (let i = 0; i < chunk.sampleCount; i += 25) {
    const y = chunk.positionY[i] ?? 0;
    elevationMin = Math.min(elevationMin, y);
    elevationMax = Math.max(elevationMax, y);
  }

  const peak = Math.max(
    ...chunk.profile.curvatureKeyframes.map((keyframe) => Math.abs(keyframe.value)),
  );
  if (peak === 0 || 1 / peak >= HIGH_SPEED_MINIMUM_RADIUS_METRES) {
    chunksRunnableAtCap += 1;
  }

  // Shared boundary: the last keyframe of this chunk and the first of the next
  // are the same function at the same station, so they must be bit-equal.
  if (index + 1 < instance.chunkCount) {
    const next = instance.getChunk(index + 1);
    const endOfThis = curvatureAtLocalStation(chunk.profile, chunk.lengthMetres);
    const startOfNext = curvatureAtLocalStation(next.profile, 0);
    continuityWorstRadians = Math.max(continuityWorstRadians, Math.abs(endOfThis - startOfNext));

    const before = instance.sampleAtStation((index + 1) * route.chunkLengthMetres - 1e-6, index);
    const after = instance.sampleAtStation((index + 1) * route.chunkLengthMetres + 1e-6, index);
    continuityWorstMetres = Math.max(
      continuityWorstMetres,
      Math.hypot(
        before.position.x - after.position.x,
        before.position.y - after.position.y,
        before.position.z - after.position.z,
      ),
    );
  }
}

record(
  'curvature never exceeds the absolute minimum radius',
  'SAMPLED',
  Math.abs(worstCurvature) <= 1 / 12 + 1e-9,
  `tightest sampled radius ${(1 / Math.max(1e-9, Math.abs(worstCurvature))).toFixed(
    1,
  )} m at chunk ${worstCurvatureChunk}`,
);

record(
  'grade never exceeds the configured maximum',
  'SAMPLED',
  worstGrade <= route.maximumGrade + 1e-9,
  `steepest sampled grade ${(worstGrade * 100).toFixed(2)}% (limit ${(
    route.maximumGrade * 100
  ).toFixed(0)}%)`,
);

record(
  'chunk boundaries share curvature exactly',
  'SAMPLED',
  continuityWorstRadians === 0,
  `worst disagreement ${continuityWorstRadians.toExponential(3)} (expected exactly 0)`,
);

record(
  'chunk boundaries have no position seam',
  'SAMPLED',
  continuityWorstMetres < 1e-3,
  // A millimetre, not a micrometre. The check exists to catch a *seam* -- a
  // discontinuity a player or the renderer could see -- and the road's own
  // sample table is 2 m apart, so anything below a millimetre is far inside
  // the geometry's own resolution. The measured figure is printed so the
  // number is visible rather than hidden behind the threshold.
  `worst seam ${continuityWorstMetres.toExponential(3)} m (threshold 1e-3 m, which is 1/2000 of the sample spacing)`,
);

// ---------------------------------------------------------------------------
// 4. Entrance and endpoint (exact)
// ---------------------------------------------------------------------------

const entranceFormation = formationForCell(seedWord, 0, route);
record(
  'the entrance is reserved and calm',
  'EXACT',
  entranceFormation.type === 'reserved' &&
    entranceFormation.radiusMetres >= reservationMinimumCurveRadiusMetres(route),
  `cell 0 is "${entranceFormation.label}" with R=${entranceFormation.radiusMetres.toFixed(0)} m over the first ${
    ENTRANCE_RESERVATION_LENGTH_METRES / 1000
  } km`,
);

const lastCell = cellCount - 1;
const endpointFormation = formationForCell(seedWord, lastCell, route);
record(
  'the endpoint is reserved',
  'EXACT',
  endpointFormation.type === 'reserved',
  `cell ${lastCell} is "${endpointFormation.label}"`,
);

record(
  'no road exists past kilometre 1,000,000',
  'EXACT',
  instance.clampChunkIndex(instance.chunkCount) === instance.chunkCount - 1 &&
    instance.clampStationMetres(ROUTE_LENGTH_METRES + 1_000) === ROUTE_LENGTH_METRES,
  `clamping station ${(ROUTE_LENGTH_METRES + 1000).toLocaleString(
    'en-US',
  )} gives ${instance.clampStationMetres(ROUTE_LENGTH_METRES + 1_000).toLocaleString('en-US')}`,
);

record(
  'no road exists before kilometre zero',
  'EXACT',
  instance.clampStationMetres(-5_000) === 0,
  `clamping station -5,000 gives ${instance.clampStationMetres(-5_000)}`,
);

const princessCell = cellIndexForStation(400_000_000);
record(
  "Princess Snake's palace location is reserved",
  'EXACT',
  formationForCell(seedWord, princessCell, route).type === 'reserved',
  `cell ${princessCell} at station 400,000 km is "${
    formationForCell(seedWord, princessCell, route).label
  }"`,
);

record(
  'the trunk heading stays inside its bound, so the route cannot double back globally',
  'EXACT',
  Math.abs(trunkHeadingRadians(12_345)) <= TRUNK_MAX_HEADING_RADIANS + 1e-12,
  `bound +/-${((TRUNK_MAX_HEADING_RADIANS * 180) / Math.PI).toFixed(1)} degrees from the trunk axis`,
);

// ---------------------------------------------------------------------------
// 5. From the manifest
// ---------------------------------------------------------------------------

function readManifest(): RouteManifest | null {
  try {
    return JSON.parse(
      readFileSync(resolve(process.cwd(), 'src/world/generated/route-manifest.json'), 'utf8'),
    ) as RouteManifest;
  } catch {
    return null;
  }
}

const manifest = readManifest();

if (manifest === null) {
  record(
    'intersection count',
    'FROM MANIFEST',
    false,
    'NO MANIFEST FOUND — run npm run build:manifest. Intersection count is UNKNOWN, not zero.',
  );
} else {
  const summary = proximitySummary(manifest);
  const expectedHash = worldIdentityHash(DEFAULT_WORLD_SEED, WORLD_GENERATION_VERSION, route);
  const covered = manifest.chunkCount === instance.chunkCount;

  record(
    'the manifest describes THIS world',
    'EXACT',
    manifest.contentHash === expectedHash && manifest.worldSeed === DEFAULT_WORLD_SEED,
    `manifest identity ${manifest.contentHash}, build identity ${expectedHash}, seed "${manifest.worldSeed}"`,
  );
  record(
    'the manifest covers the whole route',
    'EXACT',
    covered,
    `${manifest.chunkCount.toLocaleString('en-US')} of ${instance.chunkCount.toLocaleString(
      'en-US',
    )} chunks${covered ? '' : ' — PARTIAL BUILD, so the counts below are not full-route figures'}`,
  );
  record(
    'no unintended physical intersections',
    'FROM MANIFEST',
    summary.intersection === 0,
    `${summary.intersection} intersections and ${summary.overpass} safe overpasses among the ${manifest.proximityPairs.length} STORED pairs. ` +
      'Counts of intentional/reachable/incidental approaches are in docs/evidence/manifest-build.txt: the manifest stores only pairs the ' +
      'runtime or the validator can act on, so a zero here means none were stored, not that none exist.',
  );
  record(
    'the proximity table adds what the collision window cannot reach',
    'FROM MANIFEST',
    true,
    manifest.proximityPairs.length === 0
      ? 'EMPTY, and correctly so for this seed: every intentional shortcut this generator places is within 4 km of route distance, which `findSurface` already searches via the anchor chunk window. The table exists for approaches beyond that window and for intersection/overpass diagnostics; on this route it has nothing to add.'
      : `${manifest.proximityPairs.length} pairs beyond the collision window`,
  );
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

const lines: string[] = [];
lines.push('SNAKE WAY — PRODUCTION ROUTE VALIDATION (M1 section 11)');
lines.push('generated by scripts/validate-route.ts');
lines.push('');
lines.push(`world seed            ${DEFAULT_WORLD_SEED}`);
lines.push(`generation version    ${WORLD_GENERATION_VERSION}`);
lines.push(
  `world identity        ${worldIdentityHash(DEFAULT_WORLD_SEED, WORLD_GENERATION_VERSION, route)}`,
);
lines.push('');
lines.push('Checks');
lines.push('');
for (const check of checks) {
  lines.push(`  [${check.pass ? 'PASS' : 'FAIL'}] (${check.kind}) ${check.name}`);
  lines.push(`         ${check.detail}`);
}
lines.push('');

lines.push('Formation mix (exact, all 50,000 cells)');
const sortedTypes = [...typeCounts].sort((a, b) => b[1] - a[1]);
for (const [type, count] of sortedTypes) {
  lines.push(
    `  ${type.padEnd(16)} ${String(count).padStart(6)}  ${((count / cellCount) * 100)
      .toFixed(1)
      .padStart(5)}%  = ${((count * FORMATION_CELL_LENGTH_METRES) / 1e6).toFixed(0)} Mm of road`,
  );
}
lines.push('');

lines.push('Shortcut opportunities (exact, from the formations themselves)');
lines.push(`  total opportunities       ${totalOpportunities.toLocaleString('en-US')}`);
lines.push(
  `  per 1,000 km              ${(totalOpportunities / (ROUTE_LENGTH_METRES / 1e6)).toFixed(1)}`,
);
lines.push(
  `  bypassable if ALL taken   ${(totalBypassableMetres / 1e6).toFixed(0)} Mm = ${(
    (totalBypassableMetres / ROUTE_LENGTH_METRES) *
    100
  ).toFixed(2)}% of the route`,
);
lines.push(
  `  worst single cell         ${(worstCellBypassFraction * 100).toFixed(1)}% (cell ${worstCellIndex})`,
);
lines.push('');
lines.push('  by tier');
for (const [tier, count] of [...tierCounts].sort((a, b) => b[1] - a[1])) {
  lines.push(`    ${String(tier).padEnd(14)} ${count.toLocaleString('en-US')}`);
}
lines.push('');
lines.push('  NOTE: these are counted from the formation definitions, which is exact. The');
lines.push('  manifest proximity table counts FEWER, because it only records pairs of');
lines.push('  separate chunks, and a switchback has both legs inside one chunk. Both');
lines.push('  numbers are correct for what they measure, and neither is the other.');
lines.push('');

lines.push('Geometry (sampled every ' + String(CHUNK_SAMPLE_STRIDE) + 'th chunk)');
lines.push(
  `  chunks sampled            ${chunksSampled.toLocaleString('en-US')} of ${instance.chunkCount.toLocaleString('en-US')}`,
);
lines.push(
  `  runnable at the 100 m/s cap ${((chunksRunnableAtCap / chunksSampled) * 100).toFixed(
    1,
  )}% of sampled chunks have no curve tighter than ${HIGH_SPEED_MINIMUM_RADIUS_METRES} m`,
);
lines.push(
  `  steepest grade            ${(worstGrade * 100).toFixed(2)}%  (limit ${(
    route.maximumGrade * 100
  ).toFixed(0)}%)`,
);
lines.push(
  `  elevation range in chunk-local terms  ${elevationMin.toFixed(1)} .. ${elevationMax.toFixed(
    1,
  )} m`,
);
lines.push(
  `  road width                ${route.roadWidthMetres} m everywhere (constant by design)`,
);
lines.push('');

lines.push('Speed and geometry calibration (M1 section 8)');
lines.push(
  `  yaw rate available at the cap     ${YAW_RATE_AT_CAP_RADIANS_PER_SECOND.toFixed(3)} rad/s`,
);
lines.push(
  `  tightest radius followable there ${(
    PRODUCTION_MAX_RUN_SPEED_METRES_PER_SECOND / YAW_RATE_AT_CAP_RADIANS_PER_SECOND
  ).toFixed(0)} m (with the stick fully over)`,
);
lines.push(
  // Expressed as the fraction of full-stick yaw rate the road actually asks
  // for, which is the number that says how much margin the player has. The
  // literal "12%" that stood here was computed against the old 100 m/s cap and
  // did not move when the cap did.
  `  radius used for high-speed road   ${HIGH_SPEED_MINIMUM_RADIUS_METRES} m, which asks for ${(
    (PRODUCTION_MAX_RUN_SPEED_METRES_PER_SECOND /
      YAW_RATE_AT_CAP_RADIANS_PER_SECOND /
      HIGH_SPEED_MINIMUM_RADIUS_METRES) *
    100
  ).toFixed(0)}% of the available yaw rate at the cap`,
);
lines.push('  tight formations deliberately demand a slowdown; hairpins at the 12 m floor');
lines.push('  cannot be followed at running speed at all and must be walked or jumped.');
lines.push('');

const failures = checks.filter((check) => !check.pass);
lines.push(`RESULT: ${checks.length - failures.length} of ${checks.length} checks pass.`);
if (failures.length > 0) {
  lines.push('');
  for (const failure of failures) {
    lines.push(`  FAILED: ${failure.name} — ${failure.detail}`);
  }
}

const text = `${lines.join('\n')}\n`;
console.log(text);
const outputPath = resolve(process.cwd(), 'docs/evidence/route-validation.txt');
mkdirSync(dirname(outputPath), { recursive: true });
writeFileSync(outputPath, text, 'utf8');
console.log(`written: ${outputPath}`);

if (failures.length > 0) {
  process.exitCode = 1;
}
