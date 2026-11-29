/**
 * M1.1 section 5 — measured terrain distribution.
 *
 * Run with:  npm run report:terrain
 * Output:    stdout, and docs/evidence/terrain-distribution.txt
 *
 * Section 5 sets an experimental target distribution and asks for the result to
 * be measured, with "median and percentile formation lengths" rather than
 * aggregate averages alone. Everything here is exact over all 50,000 cells --
 * no chunk is built, so it costs seconds rather than minutes.
 *
 * It also reports the M1 distribution for comparison, from the retained M1
 * weights, so the before/after the handoff asks for is regenerated rather than
 * quoted from memory.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import {
  DEFAULT_CONFIG,
  DEFAULT_WORLD_SEED,
  PRODUCTION_MAX_RUN_SPEED_METRES_PER_SECOND,
  ROUTE_LENGTH_METRES,
} from '../src/config/GameConfig.js';
import { hashSeedString } from '../src/core/Rng.js';
import {
  formationForCell,
  FORMATION_CATEGORY,
  FORMATION_CELL_LENGTH_METRES,
  HIGH_SPEED_MINIMUM_RADIUS_METRES,
  stretchIndexForCell,
  YAW_RATE_AT_CAP_RADIANS_PER_SECOND,
  type FormationCategory,
  type FormationType,
} from '../src/world/Formations.js';
import { regionForStation } from '../src/world/MacroRoute.js';

const route = DEFAULT_CONFIG.route;
const seedWord = hashSeedString(DEFAULT_WORLD_SEED);
const cellCount = Math.ceil(ROUTE_LENGTH_METRES / FORMATION_CELL_LENGTH_METRES);

/**
 * M1's formation weights, retained so the before/after is computed rather than
 * remembered (commit b925f44, `DENSITY_WEIGHTS`).
 *
 * This produces the EXPECTED distribution of M1's weights against the current
 * region layout. It is not a re-run of M1's generator: M1 used a different
 * seed and generation version, so its per-cell draws cannot be reproduced
 * without reverting the generator. The expected shares are what the weights
 * were chosen to deliver, which is the right thing to compare a target
 * against.
 */
const M1_DENSITY_WEIGHTS: Record<string, ReadonlyArray<readonly [FormationType, number]>> = {
  open: [
    ['straightaway', 0.44],
    ['sweeping', 0.36],
    ['serpentine', 0.12],
    ['coil', 0.05],
    ['vertical-stack', 0.02],
    ['hairpins', 0.01],
  ],
  mixed: [
    ['straightaway', 0.2],
    ['sweeping', 0.26],
    ['serpentine', 0.2],
    ['coil', 0.16],
    ['vertical-stack', 0.06],
    ['hairpins', 0.08],
    ['coil-gate', 0.04],
  ],
  coiled: [
    ['straightaway', 0.05],
    ['sweeping', 0.11],
    ['serpentine', 0.24],
    ['coil', 0.28],
    ['vertical-stack', 0.1],
    ['hairpins', 0.14],
    ['coil-gate', 0.08],
  ],
};

/** Section 5's experimental targets, by total route length. */
const TARGETS: Readonly<Record<FormationCategory, number>> = {
  straightaway: 0.15,
  winding: 0.3,
  rolling: 0.3,
  serpentine: 0.2,
  // Section 5 gives "tight coils and exceptional formations" a single 5%
  // target. Split here because they are separate categories in the generator,
  // and the report prints their sum against the brief's figure.
  tight: 0.035,
  exceptional: 0.015,
};

const categoryCells: Record<FormationCategory, number> = {
  straightaway: 0,
  winding: 0,
  rolling: 0,
  serpentine: 0,
  tight: 0,
  exceptional: 0,
};
const typeCells = new Map<FormationType, number>();
const densityCells = new Map<string, number>();

/** Runs of consecutive cells sharing a category, in cells. */
const runLengths: Record<FormationCategory, number[]> = {
  straightaway: [],
  winding: [],
  rolling: [],
  serpentine: [],
  tight: [],
  exceptional: [],
};

const radii: number[] = [];
const grades: number[] = [];
let transitions = 0;
let proximityOpportunities = 0;
let bypassableMetres = 0;

let runCategory: FormationCategory | null = null;
let runCells = 0;

for (let cell = 0; cell < cellCount; cell += 1) {
  const formation = formationForCell(seedWord, cell, route);
  const category = FORMATION_CATEGORY[formation.type];
  categoryCells[category] += 1;
  typeCells.set(formation.type, (typeCells.get(formation.type) ?? 0) + 1);
  const density = regionForStation(seedWord, formation.startStationMetres).density;
  densityCells.set(density, (densityCells.get(density) ?? 0) + 1);

  if (runCategory === category) {
    runCells += 1;
  } else {
    if (runCategory !== null) {
      runLengths[runCategory].push(runCells);
      transitions += 1;
    }
    runCategory = category;
    runCells = 1;
  }

  // Geometry samples: the primary radius, and the steepest grade in the plan.
  radii.push(formation.radiusMetres);
  let steepest = 0;
  for (const primitive of formation.plan.primitives) {
    steepest = Math.max(steepest, Math.abs(primitive.grade));
  }
  grades.push(steepest);

  if (formation.proximity !== null) {
    proximityOpportunities += formation.proximity.opportunities;
    bypassableMetres +=
      formation.proximity.opportunities * formation.proximity.routeSeparationMetres;
  }
}
if (runCategory !== null) {
  runLengths[runCategory].push(runCells);
}

function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) {
    return 0;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.floor(sorted.length * p)));
  return sorted[index] ?? 0;
}

const lines: string[] = [];
lines.push('SNAKE WAY — TERRAIN DISTRIBUTION (M1.1 section 5)');
lines.push('generated by scripts/terrain-report.ts');
lines.push('');
lines.push(`world seed            ${DEFAULT_WORLD_SEED}`);
lines.push(
  `formation cells       ${cellCount.toLocaleString('en-US')} of ${FORMATION_CELL_LENGTH_METRES / 1000} km`,
);
lines.push(`coherent stretch      ${(FORMATION_CELL_LENGTH_METRES * 4) / 1000} km (4 cells)`);
lines.push('');

lines.push('Category distribution by route length, against section 5 targets');
lines.push('');
lines.push('  category        cells      share   target   difference');
for (const category of Object.keys(TARGETS) as FormationCategory[]) {
  const share = categoryCells[category] / cellCount;
  const target = TARGETS[category];
  const delta = share - target;
  lines.push(
    `  ${category.padEnd(14)} ${String(categoryCells[category]).padStart(6)}  ${(share * 100)
      .toFixed(1)
      .padStart(6)}%  ${(target * 100).toFixed(0).padStart(5)}%   ${
      delta >= 0 ? '+' : ''
    }${(delta * 100).toFixed(1)} points`,
  );
}
lines.push('');
lines.push(
  `  total road per category, Mm: ${(Object.keys(TARGETS) as FormationCategory[])
    .map(
      (category) =>
        `${category} ${((categoryCells[category] * FORMATION_CELL_LENGTH_METRES) / 1e6).toFixed(0)}`,
    )
    .join(', ')}`,
);
lines.push('');

// ---- before/after against M1 -------------------------------------------------
//
// Section 5 asked for the distribution to be measured and the handoff asks for
// the change to be shown, so M1's shares are computed from its own weights
// rather than quoted.
const m1CategoryShare: Record<FormationCategory, number> = {
  straightaway: 0,
  winding: 0,
  rolling: 0,
  serpentine: 0,
  tight: 0,
  exceptional: 0,
};
for (const [density, cells] of densityCells) {
  const weights = M1_DENSITY_WEIGHTS[density];
  if (weights === undefined) {
    throw new Error(`no retained M1 weights for region density "${density}"`);
  }
  const densityShare = cells / cellCount;
  for (const [type, weight] of weights) {
    m1CategoryShare[FORMATION_CATEGORY[type]] += densityShare * weight;
  }
}

lines.push("Before and after: M1's expected shares against M1.1's measured ones");
lines.push('');
lines.push('  category        M1 expected   M1.1 measured   target   change');
for (const category of Object.keys(TARGETS) as FormationCategory[]) {
  const before = m1CategoryShare[category];
  const after = categoryCells[category] / cellCount;
  lines.push(
    `  ${category.padEnd(14)} ${(before * 100).toFixed(1).padStart(10)}%  ${(after * 100)
      .toFixed(1)
      .padStart(13)}%  ${(TARGETS[category] * 100).toFixed(0).padStart(6)}%   ${
      after - before >= 0 ? '+' : ''
    }${((after - before) * 100).toFixed(1)} points`,
  );
}
lines.push('');
lines.push('  M1 had no rolling terrain at all, which is the finding the owner reported as');
lines.push('  "needs a better balance of straightaways, hilly sections and serpentine".');
lines.push('  M1 is an EXPECTED distribution from its weights, not a re-run of its generator:');
lines.push('  M1 used a different seed and generation version, so its draws cannot be');
lines.push('  reproduced without reverting the generator.');
lines.push('');

lines.push('Formation types within those categories');
lines.push('');
for (const [type, count] of [...typeCells].sort((a, b) => b[1] - a[1])) {
  lines.push(
    `  ${type.padEnd(16)} ${String(count).padStart(6)}  ${((count / cellCount) * 100)
      .toFixed(1)
      .padStart(5)}%  category ${FORMATION_CATEGORY[type]}`,
  );
}
lines.push('');

lines.push('Formation rhythm: runs of consecutive cells sharing a category');
lines.push('');
lines.push('  category        runs   median   p90    max     median km');
for (const category of Object.keys(TARGETS) as FormationCategory[]) {
  const runs = runLengths[category];
  const median = percentile(runs, 0.5);
  lines.push(
    `  ${category.padEnd(14)} ${String(runs.length).padStart(5)}  ${String(median).padStart(
      6,
    )}  ${String(percentile(runs, 0.9)).padStart(4)}  ${String(
      runs.length === 0 ? 0 : Math.max(...runs),
    ).padStart(5)}    ${((median * FORMATION_CELL_LENGTH_METRES) / 1000).toFixed(0)} km`,
  );
}
lines.push('');
lines.push(
  `  category transitions   ${transitions.toLocaleString('en-US')} over 1,000,000 km = one every ${(
    ROUTE_LENGTH_METRES /
    1000 /
    Math.max(1, transitions)
  ).toFixed(0)} km`,
);
lines.push(
  `  at ${PRODUCTION_MAX_RUN_SPEED_METRES_PER_SECOND} m/s that is one every ${(
    ROUTE_LENGTH_METRES /
    Math.max(1, transitions) /
    PRODUCTION_MAX_RUN_SPEED_METRES_PER_SECOND /
    60
  ).toFixed(1)} minutes; at 100 m/s, ${(
    ROUTE_LENGTH_METRES /
    Math.max(1, transitions) /
    100 /
    60
  ).toFixed(1)} minutes`,
);
lines.push('  Section 5 asks not to alternate terrain types every few seconds. The stretch');
lines.push('  layer is what prevents it: a category is fixed for four cells at a time.');
lines.push('');

lines.push('Horizontal curvature, by formation primary radius');
lines.push('');
lines.push(`  minimum          ${percentile(radii, 0).toFixed(0).padStart(8)} m`);
lines.push(`  5th percentile   ${percentile(radii, 0.05).toFixed(0).padStart(8)} m`);
lines.push(`  median           ${percentile(radii, 0.5).toFixed(0).padStart(8)} m`);
lines.push(`  95th percentile  ${percentile(radii, 0.95).toFixed(0).padStart(8)} m`);
lines.push(`  maximum          ${percentile(radii, 1).toFixed(0).padStart(8)} m`);
lines.push('');
lines.push(
  `  runnable at the ${PRODUCTION_MAX_RUN_SPEED_METRES_PER_SECOND} m/s cap needs R >= ${HIGH_SPEED_MINIMUM_RADIUS_METRES} m`,
);
lines.push(
  `  formations at or above that radius: ${(
    (radii.filter((r) => r >= HIGH_SPEED_MINIMUM_RADIUS_METRES).length / radii.length) *
    100
  ).toFixed(1)}%`,
);
lines.push('');

lines.push('Vertical grade, by formation steepest primitive');
lines.push('');
lines.push(`  median           ${(percentile(grades, 0.5) * 100).toFixed(2).padStart(6)}%`);
lines.push(`  95th percentile  ${(percentile(grades, 0.95) * 100).toFixed(2).padStart(6)}%`);
lines.push(`  maximum          ${(percentile(grades, 1) * 100).toFixed(2).padStart(6)}%`);
lines.push(`  configured limit ${(route.maximumGrade * 100).toFixed(0).padStart(6)}%`);
lines.push('');

lines.push('Shortcut opportunities (exact, from the formations)');
lines.push('');
lines.push(`  opportunities          ${proximityOpportunities.toLocaleString('en-US')}`);
lines.push(
  `  per 1,000 km           ${(proximityOpportunities / (ROUTE_LENGTH_METRES / 1e6)).toFixed(1)}`,
);
lines.push(
  `  bypassable if ALL taken ${(bypassableMetres / 1e6).toFixed(0)} Mm = ${(
    (bypassableMetres / ROUTE_LENGTH_METRES) *
    100
  ).toFixed(2)}% of the route`,
);
lines.push('');

lines.push('Steering calibration this geometry is built against (section 8)');
lines.push('');
lines.push(`  yaw rate at the cap     ${YAW_RATE_AT_CAP_RADIANS_PER_SECOND.toFixed(3)} rad/s`);
lines.push(
  `  tightest followable     ${(
    PRODUCTION_MAX_RUN_SPEED_METRES_PER_SECOND / YAW_RATE_AT_CAP_RADIANS_PER_SECOND
  ).toFixed(0)} m at full stick`,
);
lines.push(
  `  high-speed road radius  ${HIGH_SPEED_MINIMUM_RADIUS_METRES} m (a third of that authority)`,
);
lines.push('');
lines.push('Reading this');
lines.push('  A category is assigned by what the road DOES -- the radius it holds, the grade');
lines.push('  it carries, whether it folds back -- not by its net heading change, which is');
lines.push('  zero for every formation by construction (ADR-0010) and would classify the');
lines.push('  entire route as straight.');
lines.push(`  Stretch index of the last cell: ${stretchIndexForCell(cellCount - 1)}.`);

const text = `${lines.join('\n')}\n`;
console.log(text);
const outputPath = resolve(process.cwd(), 'docs/evidence/terrain-distribution.txt');
mkdirSync(dirname(outputPath), { recursive: true });
writeFileSync(outputPath, text, 'utf8');
console.log(`written: ${outputPath}`);
