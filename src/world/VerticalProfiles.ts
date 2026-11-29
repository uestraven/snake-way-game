/**
 * The route's vertical layer (M1.2 section 7).
 *
 * ## Why this is a separate module
 *
 * Until M1.2 the road's elevation was a property of each horizontal primitive:
 * a formation picked one grade and `planGradeAt` applied it to each primitive
 * in turn, ramping it to zero at both ends of every primitive. Two
 * consequences, both of which the owner noticed as "more hills and elevation
 * changes are needed":
 *
 *  1. **Elevation could only change where the horizontal template had a
 *     boundary.** A long sweeping arc is one primitive, so it was either
 *     entirely graded or entirely level.
 *  2. **Every primitive boundary was forced level.** A hill built from two
 *     consecutive graded primitives had a flat spot in the middle, and the
 *     measured grade distribution was dominated by the ramps rather than by
 *     the grades themselves.
 *
 * Section 5 requires the two to "vary independently", so grade is now its own
 * profile over the cell: a list of breakpoints with linear interpolation. The
 * horizontal templates no longer mention elevation at all.
 *
 * ## The constraint that shapes everything here
 *
 * A crest throws the character off the road when the road falls away faster
 * than gravity can hold it down. The road's surface accelerates downward at
 * `v^2 * kappa_v` where `kappa_v = d(grade)/ds`, so contact needs
 *
 *     v^2 * kappa_v <= g
 *
 * At the 300 m/s ceiling with g = 22 m/s^2 that is `kappa_v <= 2.44e-4`, a
 * vertical radius of 4,091 m. Every grade transition here is spread over at
 * least twice the span that bound requires, so a crest at the ceiling uses at
 * most half of the available margin. `crestSafeSpanMetres` is the derivation,
 * and `peakVerticalCurvature` lets the generator and the validator both check
 * the finished profile rather than trust this comment.
 *
 * This is also why the 500 m/s experiment produced such flat road: the bound
 * scales with `v^2`, so 500 m/s needed a 11,364 m vertical radius and grade
 * changes had to be stretched over 1.1 km. At 300 m/s the same grade change
 * fits in 410 m, which is what makes rolling terrain possible at all.
 */

import { hashUnitScalar } from '../core/Rng.js';
import type { VerticalBreakpoint } from './FormationPlan.js';

/**
 * The vertical character of a cell.
 *
 * Chosen from a hash that is INDEPENDENT of the horizontal category, so a
 * winding formation may climb and a straight one may roll. The one deliberate
 * exception is the `rolling` horizontal category, which pins this to `hilly`
 * -- that category exists precisely to deliver section 5's "rolling, hilly
 * sections: 30%", and leaving it to an independent roll would make the share
 * of hilly road a matter of luck.
 */
export type VerticalCharacter = 'level' | 'gentle' | 'hilly' | 'ridge' | 'dip';

export const VERTICAL_CHARACTERS: readonly VerticalCharacter[] = [
  'level',
  'gentle',
  'hilly',
  'ridge',
  'dip',
];

/** Peak grade each character is allowed to reach. */
const CHARACTER_PEAK_GRADE: Readonly<Record<VerticalCharacter, number>> = {
  // Not exactly zero: "level" road still drifts a little, or the route would
  // contain long stretches of mathematically flat ground, which reads as
  // artificial. 0.8% is 2.4 m over a 300 m sight line.
  level: 0.008,
  gentle: 0.025,
  hilly: 0.055,
  ridge: 0.07,
  dip: 0.05,
};

/**
 * How many rises and falls each character puts in a 20 km cell.
 *
 * `ridge` and `dip` are deliberately few and long: a ridge is one broad climb
 * to a summit and down again, and a dip is one broad descent and recovery.
 * `hilly` is the one that rolls repeatedly.
 */
const CHARACTER_UNDULATIONS: Readonly<Record<VerticalCharacter, number>> = {
  level: 2,
  gentle: 4,
  hilly: 6,
  ridge: 1,
  dip: 1,
};

/** Weights for the independent vertical roll. Sums to 1. */
const CHARACTER_WEIGHTS: ReadonlyArray<readonly [VerticalCharacter, number]> = [
  // Deliberately a small share. The owner asked for MORE elevation variation,
  // so flat road is the exception rather than the default it used to be.
  ['level', 0.1],
  ['gentle', 0.3],
  ['hilly', 0.3],
  ['ridge', 0.18],
  // Section 7 asks for Snake Way to "occasionally dip slightly beneath the
  // visible cloud surface". Occasionally is the operative word: one cell in
  // ten is one 20 km stretch every 200 km.
  ['dip', 0.12],
];

/**
 * Smallest station span over which a grade may change by `deltaGrade`.
 *
 * `v^2 * (deltaGrade / span) <= g / safetyFactor`, solved for span. The safety
 * factor is 2, so a crest taken at the full speed ceiling uses half of the
 * available grip margin and the other half absorbs the fixed-step integration
 * and any downhill speed above the ceiling.
 */
export function crestSafeSpanMetres(
  deltaGrade: number,
  speedMetresPerSecond: number,
  gravityMetresPerSecondSquared: number,
  safetyFactor = 2,
): number {
  const limit = gravityMetresPerSecondSquared / safetyFactor;
  return (Math.abs(deltaGrade) * speedMetresPerSecond * speedMetresPerSecond) / limit;
}

export interface VerticalProfileOptions {
  readonly worldSeedWord: number;
  readonly cellIndex: number;
  readonly lengthMetres: number;
  /** Forced character, or undefined to roll one independently. */
  readonly character?: VerticalCharacter;
  /** Speed the crest bound is derived for. */
  readonly speedCeilingMetresPerSecond: number;
  readonly gravityMetresPerSecondSquared: number;
  /** Absolute cap from the route config, as a backstop. */
  readonly maximumGrade: number;
}

export interface VerticalProfileResult {
  readonly character: VerticalCharacter;
  readonly breakpoints: readonly VerticalBreakpoint[];
  /** Peak |grade| actually used. */
  readonly peakGrade: number;
  /** Net elevation change over the cell, metres. Always small by design. */
  readonly netElevationMetres: number;
  /** Largest elevation excursion from the cell's start, metres. */
  readonly reliefMetres: number;
}

const PURPOSE_VERTICAL_CHARACTER = 0x5631;
const PURPOSE_VERTICAL_PHASE = 0x5632;
const PURPOSE_VERTICAL_AMPLITUDE = 0x5633;

function pickCharacter(unit: number): VerticalCharacter {
  let cumulative = 0;
  for (const [character, weight] of CHARACTER_WEIGHTS) {
    cumulative += weight;
    if (unit < cumulative) {
      return character;
    }
  }
  return 'gentle';
}

/**
 * Builds a cell's vertical profile.
 *
 * The shape is a sum of two sinusoids in station, sampled into breakpoints and
 * then rate-limited. Sinusoids because grade must return to zero at both ends
 * of the cell -- cells are generated independently and must join without a
 * kink in elevation, exactly as they must in heading -- and two of them with
 * incommensurate periods because one alone gives the "excessively repetitive
 * sinusoidal pattern" section 5 forbids.
 *
 * Net elevation change over a cell is zero by construction, for the same
 * reason every formation's net heading change is zero (ADR-0010): it keeps the
 * road inside its macro elevation band without any cell needing to know what
 * its neighbours did. The road's long-range elevation comes from the macro
 * region's band, not from accumulated cell drift.
 */
export function verticalProfileFor(options: VerticalProfileOptions): VerticalProfileResult {
  const {
    worldSeedWord,
    cellIndex,
    lengthMetres,
    speedCeilingMetresPerSecond,
    gravityMetresPerSecondSquared,
    maximumGrade,
  } = options;

  const character =
    options.character ??
    pickCharacter(hashUnitScalar(worldSeedWord, cellIndex, PURPOSE_VERTICAL_CHARACTER));

  const peakGrade = Math.min(maximumGrade, CHARACTER_PEAK_GRADE[character]);
  const undulations = CHARACTER_UNDULATIONS[character];
  const phase = hashUnitScalar(worldSeedWord, cellIndex, PURPOSE_VERTICAL_PHASE) * Math.PI * 2;
  const amplitudeUnit = hashUnitScalar(worldSeedWord, cellIndex, PURPOSE_VERTICAL_AMPLITUDE);

  /**
   * Breakpoint spacing.
   *
   * Fine enough to represent the undulation -- at least 16 samples per rise
   * and fall -- and never finer than the crest bound allows for the grade step
   * between adjacent samples. 20 km at 6 undulations and 16 samples each is
   * 96 breakpoints, which is cheap to store and binary-search.
   */
  const samplesPerUndulation = 16;
  const spacing = lengthMetres / (undulations * samplesPerUndulation);

  // Grade as a function of station. `base` completes `undulations` cycles over
  // the cell and vanishes at both ends; `detail` is a faster, smaller
  // component with a period that is not a multiple of the base one, so the
  // result does not read as a sine wave. Both are multiplied by a window that
  // is zero at the cell's ends, which is what makes adjacent cells join level.
  const detailCycles = undulations * 2 + 1;
  const gradeAt = (station: number): number => {
    const t = station / lengthMetres;
    const window = Math.sin(Math.PI * t) ** 2;
    const base = Math.sin(2 * Math.PI * undulations * t + phase);
    const detail = Math.sin(2 * Math.PI * detailCycles * t + phase * 1.7) * 0.3;
    const amplitude = peakGrade * (0.55 + amplitudeUnit * 0.45);
    return amplitude * window * (base + detail);
  };

  const raw: VerticalBreakpoint[] = [];
  for (let station = 0; station <= lengthMetres + 1e-9; station += spacing) {
    raw.push({ stationMetres: Math.min(station, lengthMetres), grade: gradeAt(station) });
  }
  // Ensure the last breakpoint is exactly at the end with zero grade.
  raw[raw.length - 1] = { stationMetres: lengthMetres, grade: 0 };
  raw[0] = { stationMetres: 0, grade: 0 };

  // ---- rate limiting -----------------------------------------------------
  //
  // The analytic shape is already smooth, but the whole point of this module
  // is that the crest bound is enforced rather than assumed. Walking forward
  // and clamping each step to what the bound allows guarantees it for every
  // pair of adjacent breakpoints, which is exactly the quantity
  // `peakVerticalCurvature` measures.
  const maximumStepPerMetre =
    gravityMetresPerSecondSquared / 2 / (speedCeilingMetresPerSecond * speedCeilingMetresPerSecond);

  const limited: VerticalBreakpoint[] = [{ stationMetres: 0, grade: 0 }];
  for (let i = 1; i < raw.length; i += 1) {
    const point = raw[i];
    const previous = limited[limited.length - 1];
    if (point === undefined || previous === undefined) {
      continue;
    }
    const span = point.stationMetres - previous.stationMetres;
    const allowed = maximumStepPerMetre * span;
    const wanted = point.grade - previous.grade;
    const step = Math.max(-allowed, Math.min(allowed, wanted));
    limited.push({ stationMetres: point.stationMetres, grade: previous.grade + step });
  }

  // The rate limiter can leave a non-zero grade at the end if it clipped on
  // the way down. Walk backwards from zero doing the same clamp, and take the
  // smaller magnitude of the two passes at each station: that is feasible for
  // both constraints at once, and it keeps the cell joining level.
  const backward: number[] = new Array<number>(limited.length).fill(0);
  for (let i = limited.length - 2; i >= 0; i -= 1) {
    const here = limited[i];
    const next = limited[i + 1];
    const nextBackward = backward[i + 1];
    if (here === undefined || next === undefined || nextBackward === undefined) {
      continue;
    }
    const span = next.stationMetres - here.stationMetres;
    const allowed = maximumStepPerMetre * span;
    backward[i] = Math.abs(nextBackward) + allowed;
  }

  const breakpoints: VerticalBreakpoint[] = limited.map((point, index) => {
    const bound = backward[index] ?? 0;
    const grade = Math.sign(point.grade) * Math.min(Math.abs(point.grade), bound);
    return { stationMetres: point.stationMetres, grade };
  });

  // ---- exact net-zero correction -----------------------------------------
  //
  // The analytic shape is nearly net-zero but not exactly: the window breaks
  // the sinusoid's symmetry, and the rate limiter and backward clamp break it
  // further. A residual of a metre per cell does not sound like much and it
  // accumulates over 50,000 cells -- measured, the route's elevation drifted
  // to 2.1 km below its start with a low point 17.5 km down, which is the same
  // class of defect as D-19 and found by the same measurement.
  //
  // The correction is a bump shaped like the window, so it is zero at both
  // ends of the cell and cells still join level. Its integral is `k * L / 2`,
  // so `k = -2 * net / L` cancels the residual exactly. For a residual of a
  // metre over 20 km that is a grade of 1e-4 and a vertical curvature of
  // 3e-8 per metre, which is five thousand times inside the crest bound -- so
  // this cannot reintroduce a launch ramp.
  let net = 0;
  for (let i = 1; i < breakpoints.length; i += 1) {
    const a = breakpoints[i - 1];
    const b = breakpoints[i];
    if (a === undefined || b === undefined) {
      continue;
    }
    net += ((a.grade + b.grade) / 2) * (b.stationMetres - a.stationMetres);
  }
  const correctionScale = (-2 * net) / lengthMetres;
  const corrected: VerticalBreakpoint[] = breakpoints.map((point) => ({
    stationMetres: point.stationMetres,
    grade:
      point.grade + correctionScale * Math.sin((Math.PI * point.stationMetres) / lengthMetres) ** 2,
  }));

  // ---- statistics --------------------------------------------------------
  let peak = 0;
  let elevation = 0;
  let relief = 0;
  for (let i = 1; i < corrected.length; i += 1) {
    const a = corrected[i - 1];
    const b = corrected[i];
    if (a === undefined || b === undefined) {
      continue;
    }
    peak = Math.max(peak, Math.abs(b.grade));
    elevation += ((a.grade + b.grade) / 2) * (b.stationMetres - a.stationMetres);
    relief = Math.max(relief, Math.abs(elevation));
  }

  return {
    character,
    breakpoints: corrected,
    peakGrade: peak,
    netElevationMetres: elevation,
    reliefMetres: relief,
  };
}
