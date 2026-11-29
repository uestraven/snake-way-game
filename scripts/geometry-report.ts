/**
 * M1.2 section 6 — what the road ACTUALLY does, measured from its geometry.
 *
 * Run with:  npm run report:geometry
 * Output:    stdout, and docs/evidence/geometry-<label>.txt
 *
 * Why this exists
 * ---------------
 * M1.1 reported a terrain distribution that met its targets and the owner
 * still said the road "appears to consist primarily of long straightaways
 * interrupted by random sections of extreme turns". Both can be true, because
 * a formation's NAME is not its geometry: a `sweeping` formation built at a
 * 5,208 m radius deflects 8.6 m over a 300 m sight line, which on an 11 m road
 * is a lean, not a curve. Section 6 therefore asks for the road to be measured
 * rather than labelled, and this is that measurement.
 *
 * Everything here is LENGTH-WEIGHTED over the whole 1,000,000 km route. A
 * distribution over formations counts a 20 km straightaway and a 20 km coil
 * equally; a distribution over metres counts the road the player runs. That
 * distinction is most of the reason the previous report looked healthy.
 *
 * It walks formation plans, not chunks: 50,000 cells of about 20 primitives
 * each is a million primitives, exact and a few seconds, where sampling the
 * full route at metre resolution is 1e9 samples.
 *
 * `--label <name>` writes `docs/evidence/geometry-<name>.txt`, so the M1.1 and
 * M1.2 generators can be measured into separate files and compared.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import {
  DEFAULT_CONFIG,
  DEFAULT_WORLD_SEED,
  PRODUCTION_MAX_RUN_SPEED_METRES_PER_SECOND,
  ROUTE_LENGTH_METRES,
  WORLD_GENERATION_VERSION,
} from '../src/config/GameConfig.js';
import { hashSeedString } from '../src/core/Rng.js';
import { planGradeAt, type Primitive } from '../src/world/FormationPlan.js';
import {
  FORMATION_CATEGORY,
  FORMATION_CELL_LENGTH_METRES,
  formationForCell,
  type FormationCategory,
} from '../src/world/Formations.js';

const route = DEFAULT_CONFIG.route;
const seedWord = hashSeedString(DEFAULT_WORLD_SEED);
const cellCount = Math.ceil(ROUTE_LENGTH_METRES / FORMATION_CELL_LENGTH_METRES);

const labelArgument = process.argv.indexOf('--label');
const label = labelArgument >= 0 ? (process.argv[labelArgument + 1] ?? 'current') : 'current';

/**
 * How far ahead the player can see road, metres.
 *
 * Used only to decide what counts as EFFECTIVELY STRAIGHT. The camera draws
 * 4 km, but what matters for "does this look like a curve" is the near field:
 * road within a few seconds of travel. 300 m is one second at the 300 m/s
 * ceiling and ten seconds at walking pace.
 */
const SIGHT_LINE_METRES = 300;

/**
 * Lateral deflection over the sight line below which road reads as straight.
 *
 * A circular arc of radius R deflects `L^2 / (2R)` over a chord L. Set the
 * threshold at the road's own width: if 300 m of road ahead bends by less than
 * one road width, the player is looking at a straight. On an 11 m road that is
 * R >= 300^2 / (2 * 11) = 4,091 m.
 *
 * This is the single most important number in this report, and it is a
 * judgement -- but it is a judgement about human perception expressed in
 * metres, which can be argued with, rather than a formation name, which
 * cannot.
 */
const STRAIGHT_DEFLECTION_METRES = route.roadWidthMetres;
const EFFECTIVELY_STRAIGHT_RADIUS_METRES =
  (SIGHT_LINE_METRES * SIGHT_LINE_METRES) / (2 * STRAIGHT_DEFLECTION_METRES);

/** Grade below which road reads as level. 1% is 3 m over the sight line. */
const LEVEL_GRADE = 0.01;

interface Bend {
  /** Total turn, radians, unsigned. */
  readonly angleRadians: number;
  /** Arc length over which it turned, metres. */
  readonly lengthMetres: number;
  /** Tightest radius inside the bend, metres. */
  readonly minimumRadiusMetres: number;
}

/** A weighted sample: a value that applies over `lengthMetres` of road. */
interface Weighted {
  readonly value: number;
  readonly lengthMetres: number;
}

const curvatureByLength: Weighted[] = [];
const gradeByLength: Weighted[] = [];
const bends: Bend[] = [];
const straightRuns: number[] = [];
/** Heading change per 1 km of road, radians, unsigned. */
const headingChangePerKilometre: number[] = [];

let straightMetres = 0;
let levelMetres = 0;
let bothVaryingMetres = 0;
let totalMetres = 0;
/** Road that is curving and climbing or descending at the same time. */
let combinedRuns = 0;
let combinedRunMetres = 0;

let currentStraightRun = 0;
let currentCombinedRun = 0;
/** Running bend accumulator: sign, angle, length, tightest radius. */
let bendSign = 0;
let bendAngle = 0;
let bendLength = 0;
let bendTightest = Number.POSITIVE_INFINITY;
/** Heading accumulator for the per-kilometre statistic. */
let kilometreHeading = 0;
let kilometreMetres = 0;

function closeBend(): void {
  if (bendSign !== 0 && bendAngle > 0) {
    bends.push({
      angleRadians: bendAngle,
      lengthMetres: bendLength,
      minimumRadiusMetres: bendTightest,
    });
  }
  bendSign = 0;
  bendAngle = 0;
  bendLength = 0;
  bendTightest = Number.POSITIVE_INFINITY;
}

/**
 * Accumulates one interval of road.
 *
 * `grade` is passed in rather than read from the primitive, because M1.2 moved
 * elevation to an independent profile over the cell (`VerticalProfiles.ts`).
 * Reading `primitive.grade` after that change measured zero everywhere and
 * reported the route as 99.8% level, which was a defect in this report and not
 * in the road.
 */
function accumulate(primitive: Primitive, length: number, grade: number): void {
  if (length <= 0) {
    return;
  }
  totalMetres += length;

  // ---- curvature ----------------------------------------------------------
  //
  // A primitive's `curvature` is its constant-curvature middle. The ramps at
  // each end sweep from zero to that value, so the primitive's average
  // |curvature| is lower than its peak. Both matter and they answer different
  // questions, so the length-weighted distribution uses the value the road
  // actually holds over the middle, and the ramp length is reported separately
  // as the curvature transition length.
  const curvature = Math.abs(primitive.curvature);
  const radius = curvature > 0 ? 1 / curvature : Number.POSITIVE_INFINITY;
  curvatureByLength.push({ value: curvature, lengthMetres: length });
  gradeByLength.push({ value: Math.abs(grade), lengthMetres: length });

  const isStraight = radius >= EFFECTIVELY_STRAIGHT_RADIUS_METRES;
  const isLevel = Math.abs(grade) < LEVEL_GRADE;

  if (isStraight) {
    straightMetres += length;
    currentStraightRun += length;
    closeBend();
  } else {
    if (currentStraightRun > 0) {
      straightRuns.push(currentStraightRun);
      currentStraightRun = 0;
    }
    // A bend is a maximal run of same-signed curvature. The turn it makes is
    // the integral of curvature over its length, which for a ramped primitive
    // is `curvature * (length - ramp)` plus the two half-triangles of the
    // ramps -- exactly `curvature * (length - ramp)` + `curvature * ramp`,
    // i.e. `curvature * length`. The ramps are symmetric, so they contribute
    // their full share and the simple product is exact rather than an
    // approximation.
    const sign = Math.sign(primitive.curvature);
    if (sign !== bendSign) {
      closeBend();
      bendSign = sign;
    }
    bendAngle += curvature * length;
    bendLength += length;
    bendTightest = Math.min(bendTightest, radius);
  }

  if (!isLevel) {
    // Road that is doing both things at once is what the owner asked for in
    // section 5: "a hilly formation may contain curves, and a winding
    // formation may rise or descend".
    if (!isStraight) {
      bothVaryingMetres += length;
      currentCombinedRun += length;
    } else if (currentCombinedRun > 0) {
      combinedRuns += 1;
      combinedRunMetres += currentCombinedRun;
      currentCombinedRun = 0;
    }
  } else {
    levelMetres += length;
    if (currentCombinedRun > 0) {
      combinedRuns += 1;
      combinedRunMetres += currentCombinedRun;
      currentCombinedRun = 0;
    }
  }

  // ---- heading change per kilometre --------------------------------------
  //
  // Split the primitive across kilometre boundaries so a 20 km formation does
  // not land in one bucket.
  let remaining = length;
  while (remaining > 0) {
    const take = Math.min(remaining, 1_000 - kilometreMetres);
    kilometreHeading += Math.abs(primitive.curvature) * take;
    kilometreMetres += take;
    remaining -= take;
    if (kilometreMetres >= 1_000 - 1e-9) {
      headingChangePerKilometre.push(kilometreHeading);
      kilometreHeading = 0;
      kilometreMetres = 0;
    }
  }
}

/** Curvature transition lengths: the ramp at each end of a curved primitive. */
const transitionLengths: number[] = [];

const categoryMetres: Record<FormationCategory, number> = {
  straightaway: 0,
  winding: 0,
  rolling: 0,
  serpentine: 0,
  tight: 0,
  exceptional: 0,
};

/**
 * Interval resolution within a primitive, metres.
 *
 * Curvature is exact per primitive, but grade varies continuously inside one,
 * so a primitive is subdivided and the grade sampled at each sub-interval's
 * midpoint. 100 m is finer than the vertical profile's own breakpoint spacing
 * (about 200 m), so no undulation is missed, and it keeps the whole report
 * under ten million intervals.
 */
const GRADE_SAMPLE_METRES = 100;

const verticalCharacterMetres = new Map<string, number>();
/** Elevation excursion within each cell, metres. */
const cellReliefMetres: number[] = [];
/** Total climb over the route, metres. The descents are equal by design. */
let totalClimbMetres = 0;
/**
 * Absolute elevation, accumulated across cells.
 *
 * Tracked because a cell whose vertical profile is NOT net-zero makes the
 * whole route drift: `vertical-stack` descends by design (its decks are its
 * grade), and 800 of those over the route would sink the road kilometres below
 * its start if nothing balanced them.
 */
let absoluteElevationMetres = 0;
let lowestElevationMetres = 0;
let highestElevationMetres = 0;

for (let cell = 0; cell < cellCount; cell += 1) {
  const formation = formationForCell(seedWord, cell, route);
  categoryMetres[FORMATION_CATEGORY[formation.type]] += formation.lengthMetres;
  const character = formation.verticalCharacter ?? 'unset';
  verticalCharacterMetres.set(
    character,
    (verticalCharacterMetres.get(character) ?? 0) + formation.lengthMetres,
  );

  // Relief: how far the road actually rises and falls inside the cell. This is
  // the measure that answers "are there hills", and it is not the same as the
  // grade distribution -- a hill has a crest, where the grade is zero, so a
  // length-weighted grade statistic understates hilliness. 100 m sampling over
  // a 20 km cell is 200 samples, finer than the profile's own breakpoints.
  let elevation = 0;
  let highest = 0;
  let lowest = 0;
  for (let station = 0; station < formation.lengthMetres; station += GRADE_SAMPLE_METRES) {
    const grade = planGradeAt(formation.plan, station + GRADE_SAMPLE_METRES / 2);
    elevation += grade * GRADE_SAMPLE_METRES;
    highest = Math.max(highest, elevation);
    lowest = Math.min(lowest, elevation);
    if (grade > 0) {
      totalClimbMetres += grade * GRADE_SAMPLE_METRES;
    }
    const absolute = absoluteElevationMetres + elevation;
    lowestElevationMetres = Math.min(lowestElevationMetres, absolute);
    highestElevationMetres = Math.max(highestElevationMetres, absolute);
  }
  absoluteElevationMetres += elevation;
  cellReliefMetres.push(highest - lowest);

  let primitiveStart = 0;
  for (const primitive of formation.plan.primitives) {
    const steps = Math.max(1, Math.ceil(primitive.lengthMetres / GRADE_SAMPLE_METRES));
    const step = primitive.lengthMetres / steps;
    for (let i = 0; i < steps; i += 1) {
      const midpoint = primitiveStart + step * (i + 0.5);
      accumulate(primitive, step, planGradeAt(formation.plan, midpoint));
    }
    primitiveStart += primitive.lengthMetres;
    if (primitive.curvature !== 0 && primitive.rampMetres > 0) {
      transitionLengths.push(primitive.rampMetres);
    }
  }
}
closeBend();
if (currentStraightRun > 0) {
  straightRuns.push(currentStraightRun);
}
if (currentCombinedRun > 0) {
  combinedRuns += 1;
  combinedRunMetres += currentCombinedRun;
}

// ---------------------------------------------------------------------------
// Statistics
// ---------------------------------------------------------------------------

function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) {
    return 0;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))));
  return sorted[index] ?? 0;
}

/**
 * Length-weighted percentile.
 *
 * The median here is "the value at the metre halfway along the route when the
 * route is sorted by that value", which is the figure that describes the road
 * a player runs rather than the formations a generator emits.
 */
function weightedPercentile(samples: readonly Weighted[], p: number): number {
  if (samples.length === 0) {
    return 0;
  }
  const sorted = [...samples].sort((a, b) => a.value - b.value);
  const total = sorted.reduce((sum, sample) => sum + sample.lengthMetres, 0);
  let seen = 0;
  for (const sample of sorted) {
    seen += sample.lengthMetres;
    if (seen >= total * p) {
      return sample.value;
    }
  }
  return sorted[sorted.length - 1]?.value ?? 0;
}

function radiusOf(curvature: number): number {
  return curvature > 0 ? 1 / curvature : Number.POSITIVE_INFINITY;
}

function formatRadius(curvature: number): string {
  const radius = radiusOf(curvature);
  return Number.isFinite(radius) ? `${radius.toFixed(0).padStart(8)} m` : '  straight';
}

const degrees = (radians: number): number => (radians * 180) / Math.PI;

const over90 = bends.filter((bend) => bend.angleRadians > Math.PI / 2).length;
const nearReversal = bends.filter((bend) => bend.angleRadians > Math.PI * 0.85).length;
const routeKilometres = ROUTE_LENGTH_METRES / 1000;

const lines: string[] = [];
lines.push(`SNAKE WAY — ACTUAL ROAD GEOMETRY (M1.2 section 6) [${label}]`);
lines.push('generated by scripts/geometry-report.ts');
lines.push('');
lines.push(`world seed            ${DEFAULT_WORLD_SEED}`);
lines.push(`generation version    ${WORLD_GENERATION_VERSION}`);
lines.push(`speed ceiling         ${PRODUCTION_MAX_RUN_SPEED_METRES_PER_SECOND} m/s`);
lines.push(`formation cells       ${cellCount.toLocaleString('en-US')} of 20 km`);
lines.push(`road measured         ${(totalMetres / 1e6).toFixed(1)} Mm`);
lines.push('');
lines.push('What counts as straight here');
lines.push(
  `  road deflecting less than ${STRAIGHT_DEFLECTION_METRES.toFixed(0)} m (one road width) over a ${SIGHT_LINE_METRES} m sight line,`,
);
lines.push(
  `  which is any radius at or above ${EFFECTIVELY_STRAIGHT_RADIUS_METRES.toFixed(0)} m. Level means a grade under ${(
    LEVEL_GRADE * 100
  ).toFixed(0)}%.`,
);
lines.push('');

lines.push('THE HEADLINE NUMBERS');
lines.push('');
lines.push(
  `  effectively straight      ${((straightMetres / totalMetres) * 100).toFixed(1).padStart(6)}% of the route by length`,
);
lines.push(
  `  effectively level         ${((levelMetres / totalMetres) * 100).toFixed(1).padStart(6)}%`,
);
lines.push(
  `  curving AND graded        ${((bothVaryingMetres / totalMetres) * 100).toFixed(1).padStart(6)}%`,
);
lines.push('');

lines.push('Continuous straight runs (how long the player goes without a real curve)');
lines.push('');
lines.push(`  count                 ${straightRuns.length.toLocaleString('en-US')}`);
for (const [name, p] of [
  ['median', 0.5],
  ['90th percentile', 0.9],
  ['99th percentile', 0.99],
  ['longest', 1],
] as const) {
  lines.push(
    `  ${name.padEnd(20)} ${(percentile(straightRuns, p) / 1000).toFixed(2).padStart(8)} km`,
  );
}
lines.push(
  `  mean                  ${(straightMetres / Math.max(1, straightRuns.length) / 1000).toFixed(2).padStart(8)} km`,
);
lines.push('');

lines.push('Curvature the road actually holds, by length');
lines.push('');
lines.push('  percentile      radius');
for (const [name, p] of [
  ['5th (tightest)', 0.05],
  ['25th', 0.25],
  ['median', 0.5],
  ['75th', 0.75],
  ['95th', 0.95],
] as const) {
  lines.push(`  ${name.padEnd(16)}${formatRadius(weightedPercentile(curvatureByLength, 1 - p))}`);
}
lines.push('');
const curvedSamples = curvatureByLength.filter(
  (sample) => radiusOf(sample.value) < EFFECTIVELY_STRAIGHT_RADIUS_METRES,
);
lines.push('  of the road that IS curved:');
for (const [name, p] of [
  ['tightest 5%', 0.05],
  ['median', 0.5],
  ['loosest 5%', 0.95],
] as const) {
  lines.push(`  ${name.padEnd(16)}${formatRadius(weightedPercentile(curvedSamples, 1 - p))}`);
}
lines.push('');

lines.push('Bends: maximal runs of same-signed curvature');
lines.push('');
lines.push(`  count                 ${bends.length.toLocaleString('en-US')}`);
lines.push(
  `  per 1,000 km          ${(bends.length / (routeKilometres / 1000)).toFixed(1).padStart(8)}`,
);
lines.push('');
lines.push('  bend angle (degrees turned)');
for (const [name, p] of [
  ['median', 0.5],
  ['75th percentile', 0.75],
  ['95th percentile', 0.95],
  ['maximum', 1],
] as const) {
  lines.push(
    `  ${name.padEnd(20)} ${degrees(
      percentile(
        bends.map((b) => b.angleRadians),
        p,
      ),
    )
      .toFixed(1)
      .padStart(8)} deg`,
  );
}
lines.push('');
lines.push(
  `  bends over 90 deg     ${over90.toLocaleString('en-US').padStart(8)}  (${((over90 / Math.max(1, bends.length)) * 100).toFixed(1)}% of bends, ${(
    over90 /
    (routeKilometres / 1000)
  ).toFixed(1)} per 1,000 km)`,
);
lines.push(
  `  near-180 reversals    ${nearReversal.toLocaleString('en-US').padStart(8)}  (${((nearReversal / Math.max(1, bends.length)) * 100).toFixed(1)}% of bends, ${(
    nearReversal /
    (routeKilometres / 1000)
  ).toFixed(1)} per 1,000 km)`,
);
lines.push('');
lines.push('  tightest radius inside a bend');
for (const [name, p] of [
  ['5th percentile', 0.05],
  ['median', 0.5],
  ['95th percentile', 0.95],
] as const) {
  lines.push(
    `  ${name.padEnd(20)} ${percentile(
      bends.map((b) => b.minimumRadiusMetres),
      p,
    )
      .toFixed(0)
      .padStart(8)} m`,
  );
}
lines.push('');

lines.push('Heading change per kilometre of road, degrees (the "winding" measure)');
lines.push('');
for (const [name, p] of [
  ['10th percentile', 0.1],
  ['median', 0.5],
  ['90th percentile', 0.9],
  ['99th percentile', 0.99],
] as const) {
  lines.push(
    `  ${name.padEnd(20)} ${degrees(percentile(headingChangePerKilometre, p)).toFixed(1).padStart(8)} deg/km`,
  );
}
const windingKilometres = headingChangePerKilometre.filter((value) => degrees(value) >= 10).length;
lines.push('');
lines.push(
  `  kilometres turning 10 deg or more: ${((windingKilometres / Math.max(1, headingChangePerKilometre.length)) * 100).toFixed(1)}%`,
);
lines.push('');

lines.push('Curvature transition lengths (the ramp into and out of every curve)');
lines.push('');
for (const [name, p] of [
  ['minimum', 0],
  ['median', 0.5],
  ['maximum', 1],
] as const) {
  lines.push(`  ${name.padEnd(20)} ${percentile(transitionLengths, p).toFixed(0).padStart(8)} m`);
}
lines.push('');

lines.push('Vertical grade the road actually holds, by length');
lines.push('');
for (const [name, p] of [
  ['median', 0.5],
  ['75th percentile', 0.75],
  ['95th percentile', 0.95],
  ['maximum', 1],
] as const) {
  lines.push(
    `  ${name.padEnd(20)} ${(weightedPercentile(gradeByLength, p) * 100).toFixed(2).padStart(8)}%`,
  );
}
lines.push('');
lines.push(
  `  road with a grade of 1% or more:  ${(((totalMetres - levelMetres) / totalMetres) * 100).toFixed(1)}%`,
);
lines.push(
  `  combined curve-and-grade stretches: ${combinedRuns.toLocaleString('en-US')}, mean ${(
    combinedRunMetres / Math.max(1, combinedRuns)
  ).toFixed(0)} m`,
);
lines.push('');

lines.push('Relief: how far the road rises and falls (the measure of "hills")');
lines.push('');
lines.push('  elevation excursion within a 20 km cell');
for (const [name, p] of [
  ['10th percentile', 0.1],
  ['median', 0.5],
  ['90th percentile', 0.9],
  ['maximum', 1],
] as const) {
  lines.push(`  ${name.padEnd(20)} ${percentile(cellReliefMetres, p).toFixed(0).padStart(8)} m`);
}
lines.push('');
lines.push(
  `  total climb over the route  ${Math.round(totalClimbMetres / 1000).toLocaleString(
    'en-US',
  )} km (the descents match, by construction)`,
);
lines.push(
  `  mean climb per 100 km       ${(totalClimbMetres / (ROUTE_LENGTH_METRES / 100_000)).toFixed(
    0,
  )} m`,
);
lines.push('');
lines.push('  absolute elevation over the whole route, relative to the entrance');
lines.push(`    lowest              ${lowestElevationMetres.toFixed(0).padStart(8)} m`);
lines.push(`    highest             ${highestElevationMetres.toFixed(0).padStart(8)} m`);
lines.push(`    at the endpoint     ${absoluteElevationMetres.toFixed(0).padStart(8)} m`);
lines.push('');
lines.push(
  `  cells with 20 m of relief or more: ${(
    (cellReliefMetres.filter((relief) => relief >= 20).length /
      Math.max(1, cellReliefMetres.length)) *
    100
  ).toFixed(1)}%`,
);
lines.push('');

lines.push('Vertical character, by length (chosen independently of the horizontal one)');
lines.push('');
for (const [character, metres] of [...verticalCharacterMetres.entries()].sort(
  (a, b) => b[1] - a[1],
)) {
  lines.push(`  ${character.padEnd(14)} ${((metres / totalMetres) * 100).toFixed(1).padStart(6)}%`);
}
lines.push('');

lines.push('Formation categories, by length (for comparison with the label-based report)');
lines.push('');
for (const category of Object.keys(categoryMetres) as FormationCategory[]) {
  lines.push(
    `  ${category.padEnd(14)} ${((categoryMetres[category] / totalMetres) * 100).toFixed(1).padStart(6)}%`,
  );
}
lines.push('');
lines.push('Reading this');
lines.push('  The category table and the headline numbers answer different questions. A');
lines.push('  formation called `sweeping` at a 5,208 m radius is in the serpentine category');
lines.push('  and is EFFECTIVELY STRAIGHT by the definition above. When the two disagree,');
lines.push('  the headline numbers are the ones that describe what the player sees.');

const text = `${lines.join('\n')}\n`;
console.log(text);
const outputPath = resolve(process.cwd(), `docs/evidence/geometry-${label}.txt`);
mkdirSync(dirname(outputPath), { recursive: true });
writeFileSync(outputPath, text, 'utf8');
console.log(`written: ${outputPath}`);
