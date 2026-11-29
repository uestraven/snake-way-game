/**
 * Meso scale of the hierarchical generator (M1 section 7).
 *
 * This is where Snake Way gets its shape, and where the owner's central M1
 * complaint is answered: *"the generated pathway is too spread apart for
 * jumping between sections to matter."*
 *
 * The fix is not to make the road wander more tightly and hope. Proximity here
 * is a **property of the formation's own closed-form geometry**, computed
 * analytically before any road is built, because that is the only way to
 * guarantee it without global absolute positions. A coil whose radius grows by
 * `gap / 2pi` per radian has consecutive passes exactly `gap` apart; a hairpin
 * of radius R has its two legs exactly `2R` apart centre-to-centre. Neither
 * fact depends on where the formation sits in the world, so neither is lost to
 * dead reckoning (ADR-0001) and neither can drift.
 *
 * The consequence worth stating plainly: **M1 does not create proximity by
 * accident and then discover it.** It states the gap it intends, builds
 * geometry that realises it, and then the offline validator measures the
 * finished road and confirms the gap it actually got. Those are three separate
 * numbers and the validation report prints all three.
 *
 * Addressing
 * ----------
 * The route is divided into fixed-length formation cells. A cell's formation
 * is a pure hash of (world seed, cell index), weighted by the macro region's
 * density, so `formationForStation` is O(1). Curvature and pitch are
 * continuous functions of global station, which means chunk boundary
 * continuity is **structural** rather than an agreement between two hashes:
 * chunk i's end curvature and chunk i+1's start curvature are the same
 * function evaluated at the same station. M0's shared-boundary hashing
 * (`boundaryCurvature`) is no longer needed and is gone.
 */

import {
  PRODUCTION_MAX_RUN_SPEED_METRES_PER_SECOND,
  type RouteConfig,
} from '../config/GameConfig.js';
import { hashUnitScalar } from '../core/Rng.js';
import {
  regionForStation,
  reservationForStation,
  reservationMinimumCurveRadiusMetres,
  trunkTurnForCell,
  type RegionDensity,
} from './MacroRoute.js';
import {
  arc,
  arcOverLength,
  arcTotalLength,
  fitPlanToLength,
  planCurvatureAt,
  filler,
  fixedStraight,
  planBreakpointsBetween,
  planGradeAt,
  planNetYawRadians,
  planPeakCurvatureBetween,
  primitiveLateralOffsetMetres,
  straight,
  type FormationPlan,
  type Primitive,
} from './FormationPlan.js';
import {
  MAXIMUM_REACHABLE_GAP_METRES,
  shortcutTierForGap,
  SHORTCUT_TIERS,
} from './ShortcutTiers.js';

const PURPOSE_FORMATION_TYPE = 0x401;
const PURPOSE_FORMATION_PARAMS = 0x402;
const PURPOSE_FORMATION_SIGN = 0x403;
const PURPOSE_FORMATION_PITCH = 0x404;
/**
 * A second independent parameter per cell.
 *
 * With one parameter everything inside a formation co-varied, and quantised
 * choices collapsed: a hairpin's gap came from a tier MIDPOINT and its turn
 * count from the same unit, so there were nine distinct hairpin formations in
 * the entire route and two adjacent cells could be byte-identical. Section 7
 * asks to "avoid obvious repetition of a small number of road templates", so
 * gap, radius and lead length now vary continuously and independently inside
 * their permitted bands.
 */
const PURPOSE_FORMATION_VARIANT = 0x405;
const PURPOSE_STRETCH_CATEGORY = 0x406;

/**
 * 20 km per formation cell, so 50,000 cells over the route.
 *
 * Chosen so that a cell is long enough to contain a complete formation --
 * a coil with 8 or 9 turns, or a run of four hairpins with lead-ins -- and
 * short enough that the route's character changes while a player is still
 * paying attention. At 100 m/s a cell is 200 seconds; at 30 m/s it is 11
 * minutes. It is also an exact multiple of the 2 km chunk length, so a cell
 * boundary is always a chunk boundary.
 */
export const FORMATION_CELL_LENGTH_METRES = 20_000;

export type FormationType =
  | 'straightaway'
  | 'rolling'
  | 'sweeping'
  | 'serpentine'
  | 'coil'
  | 'coil-gate'
  | 'vertical-stack'
  | 'hairpins'
  | 'reserved';

/**
 * The five terrain characters M1.1 section 5 asks to be balanced.
 *
 * Section 5 is explicit that a formation must not be called a straightaway
 * "merely because its net heading change is zero" -- every formation here is
 * net-zero by construction (ADR-0010), so that would classify the whole route
 * as straight. A category is assigned by what the road DOES: the radius it
 * holds, the grade it carries, and whether it folds back on itself.
 */
export type FormationCategory = 'straightaway' | 'rolling' | 'serpentine' | 'tight' | 'exceptional';

export const FORMATION_CATEGORY: Readonly<Record<FormationType, FormationCategory>> = {
  straightaway: 'straightaway',
  rolling: 'rolling',
  sweeping: 'serpentine',
  serpentine: 'serpentine',
  coil: 'tight',
  hairpins: 'tight',
  'coil-gate': 'tight',
  'vertical-stack': 'exceptional',
  reserved: 'straightaway',
};

/**
 * Cells per coherent stretch (M1.1 section 5, "formation rhythm").
 *
 * Section 5 asks for "coherent stretches with natural transitions" and says
 * not to alternate terrain types every few seconds. A stretch fixes the
 * CATEGORY for four consecutive cells -- 80 km, which is 13 minutes at
 * 100 m/s and under 3 minutes at 500 -- while the formation type still varies
 * within it. So the road's character persists long enough to settle into,
 * and the detail still changes.
 *
 * Four cells rather than a hashed variable length, for the same reason cells
 * are a fixed length (ADR-0010): a variable partition would have to be walked
 * from zero to find which stretch a station is in. Coherence longer than one
 * stretch comes free, because two adjacent stretches often roll the same
 * category.
 */
export const STRETCH_CELLS = 4;

export function stretchIndexForCell(cellIndex: number): number {
  return Math.floor(cellIndex / STRETCH_CELLS);
}

/**
 * Which formations are allowed to place a reachable gap.
 *
 * This split is the single most important constraint in the generator, and it
 * exists because the first version did not have it. Every formation that folds
 * the road back on itself was given a tier-sized gap, and the arithmetic is
 * brutal: a 20 km coil of 13 turns with a jumpable gap between every pass is
 * not a shortcut, it is a 12-rung ladder that skips 86% of the formation. A
 * route made of those is a sequence of trivial jumps, which is exactly what
 * M1 section 10 forbids: "The game must not become a sequence of trivial
 * shortcuts that undermine the pilgrimage."
 *
 * So tightness and jumpability are now separate properties:
 *
 *  - `coil` and `serpentine` are TIGHT. They make the road look and feel like
 *    Snake Way and they demand real steering, and their geometry is
 *    deliberately kept with every approach wider than any jump can cross.
 *  - `coil-gate`, `hairpins` and `vertical-stack` are SHORTCUT-BEARING. They
 *    place a small, bounded number of tier-sized gaps.
 *
 * A player therefore meets tight, demanding road often and a genuine shortcut
 * occasionally, rather than a continuous ladder.
 */
export const SHORTCUT_BEARING_TYPES: readonly FormationType[] = [
  'coil-gate',
  'hairpins',
  // Vertical stacks belong here: their decks are 18 to 40 m apart and a player
  // can drop from one to the next, so they place a reachable gap on purpose.
  // They are one-way -- the measured jump apex is 13.4 m, so a deck cannot be
  // reached from below -- and capped at three decks, which is what keeps them
  // inside the per-cell bypass bound.
  'vertical-stack',
];

/**
 * Largest fraction of a cell a formation's shortcuts may bypass.
 *
 * Asserted per formation in `tests/unit/formations.test.ts` and aggregated
 * over the whole route by the validator, which reports the total bypassable
 * fraction so the owner can see what the shortcut policy actually costs.
 */
export const MAX_CELL_BYPASS_FRACTION = 0.25;

export interface FormationProximity {
  /**
   * The proximity a formation intends to create, derived from its own
   * geometry. `null` on formations that create none.
   */ /** Gap between road EDGES of the two nearby passes, metres. */
  readonly gapMetres: number;
  /** Whether the two passes are separated horizontally or vertically. */
  readonly axis: 'horizontal' | 'vertical';
  /** Route distance between the two nearby passes, metres. */
  readonly routeSeparationMetres: number;
  /**
   * How many such opportunities the formation contains.
   *
   * A coil with 9 turns offers 8 adjacent pairs; a run of 4 hairpins offers 4.
   */
  readonly opportunities: number;
}

export interface Formation {
  readonly cellIndex: number;
  readonly type: FormationType;
  readonly startStationMetres: number;
  readonly lengthMetres: number;
  /** Primary curve radius the formation is built around, metres. */
  readonly radiusMetres: number;
  /** +1 for a left-hand formation, -1 for right-hand. */
  readonly sign: number;
  /** Lobe count, turn count or hairpin count depending on type. */
  readonly repeats: number;
  /** Intended proximity, computed from the formation's own geometry. */
  readonly proximity: FormationProximity | null;
  /** The formation's geometry as a sequence of primitives. */
  readonly plan: FormationPlan;
  /**
   * Yaw added at the end of the cell to meet the trunk heading, radians.
   *
   * Should be tiny. A large value means a template is not net-zero and the
   * correction arc is absorbing its error.
   */
  readonly trunkCorrectionRadians?: number;
  readonly label: string;
}

// ---------------------------------------------------------------------------
// Geometry calibration (M1 section 8)
// ---------------------------------------------------------------------------

/**
 * Radius a player can hold at a given speed, from MEASURED steering authority.
 *
 * To follow curvature `k` at speed `v` the character must sustain a yaw rate
 * of `v * k`. The available rate is
 * `steeringRadiansPerSecond * (1 + (authorityAtRunSpeed - 1) * v / runSpeed)`,
 * which at the 100 m/s cap is `2.4 * 0.45 = 1.08 rad/s`. So the tightest
 * radius followable at the cap is `100 / 1.08 = 93 m` -- with the steering
 * input held fully over, leaving nothing for correction.
 *
 * `fraction` is how much of that authority the geometry is allowed to demand.
 * A high-speed stretch uses a small fraction so the road can be run with
 * margin; a formation meant to force a slowdown uses more.
 */
export function followableRadiusMetres(
  speedMetresPerSecond: number,
  maxYawRateRadiansPerSecond: number,
  fraction: number,
): number {
  return speedMetresPerSecond / (maxYawRateRadiansPerSecond * fraction);
}

/**
 * Yaw rate available at the production cap, radians per second.
 *
 * M1.1's adaptive steering holds lateral acceleration constant above 100 m/s,
 * so the rate at the cap is `budget / cap` -- 144 / 500 = 0.288 rad/s, down
 * from M1's 1.08 at a 100 m/s cap. Six times less authority at five times the
 * speed, which is what makes 500 m/s controllable and what forces the road to
 * be gentler where it is meant to be run fast.
 *
 * Duplicating the formula rather than importing `maxYawRateRadiansPerSecond`
 * keeps the generator free of a dependency on the player module (the
 * dependency arrow in CLAUDE.md section 10 points rendering -> world, and
 * world must not depend on player). The two are asserted equal in
 * `tests/unit/formations.test.ts`.
 */
export const YAW_RATE_AT_CAP_RADIANS_PER_SECOND = 144 / PRODUCTION_MAX_RUN_SPEED_METRES_PER_SECOND;

/**
 * Minimum radius for road intended to be run at the speed cap.
 *
 * Re-derived for M1.1's 500 m/s experiment and its adaptive steering. At the
 * cap the available yaw rate is 0.288 rad/s, so the tightest radius followable
 * with the stick fully over is 1,736 m. Demanding a third of that authority --
 * leaving two thirds to correct a drift -- gives
 * `500 / (0.288 / 3) = 5,208 m`.
 *
 * Rounded UP, not to nearest: rounding down by half a metre makes the road
 * fractionally tighter than the derivation allows, which is the wrong
 * direction for a safety margin and failed the assertion that checks it.
 *
 * That is 6.7x M1's 772 m, and it is the price of the speed: road meant to be
 * run at 500 m/s has to be nearly straight. Which is exactly why section 5
 * asks for 30% long straightaways, and why the two requirements are the same
 * requirement seen from different ends.
 */
export const HIGH_SPEED_MINIMUM_RADIUS_METRES = Math.ceil(
  followableRadiusMetres(
    PRODUCTION_MAX_RUN_SPEED_METRES_PER_SECOND,
    YAW_RATE_AT_CAP_RADIANS_PER_SECOND,
    1 / 3,
  ),
);

/**
 * Minimum radius inside a formation that deliberately demands a slowdown.
 *
 * At 100 m/s this radius needs 0.67 rad/s, which is 62% of the available
 * authority -- technically followable, genuinely demanding. At 60 m/s it needs
 * 0.4 rad/s of the ~1.4 rad/s then available, and at 30 m/s it is easy. This
 * is the band the brief asks for in section 8: "Players should occasionally
 * need to release Shift and slow down."
 */
export const TIGHT_MINIMUM_RADIUS_METRES = 150;

/**
 * Smallest radius the generator will emit anywhere, metres.
 *
 * Hairpins live here, and the floor is set by the beginner shortcut tier
 * rather than by taste: two parallel legs a beginner-tier 15 m apart are 26 m
 * apart centre to centre, which is a half-circle of radius 13 m. A 12 m floor
 * admits that.
 *
 * A 12 m radius needs 0.67 rad/s at walking speed, against the ~2.3 rad/s
 * available, so it is comfortably walkable. At 30 m/s it needs 2.5 rad/s
 * against about 1.9 available, and at the 100 m/s cap it needs 8.3 -- so it is
 * **not followable at running speed at all**. It must be walked, or jumped
 * across. That is the intent, and it is safe because every tight formation has
 * a curvature ramp and a lead-in straight, and because braking from the cap
 * takes 0.7 s (about 35 m) against 4 km of visibility.
 */
export const ABSOLUTE_MINIMUM_RADIUS_METRES = 12;

// ---------------------------------------------------------------------------
// Formation selection
// ---------------------------------------------------------------------------

/**
 * Category weights per region density.
 *
 * Tuned so the whole-route distribution lands on section 5's experimental
 * target: 30% long straightaways, 25% rolling, 30% sweeping serpentine, 10%
 * tight, 5% exceptional. The weights differ by region density so that an
 * `open` region really is open and a `coiled` region really is tight, with the
 * target met in aggregate rather than uniformly -- a route that was 30%
 * straight *everywhere* would have no geography at all.
 *
 * `npm run report:terrain` measures the result; these numbers are the input to
 * that measurement, not a claim about it.
 */
const CATEGORY_WEIGHTS: Record<
  RegionDensity,
  ReadonlyArray<readonly [FormationCategory, number]>
> = {
  open: [
    ['straightaway', 0.46],
    ['rolling', 0.3],
    ['serpentine', 0.2],
    ['tight', 0.02],
    ['exceptional', 0.02],
  ],
  mixed: [
    ['straightaway', 0.27],
    ['rolling', 0.26],
    ['serpentine', 0.33],
    ['tight', 0.09],
    ['exceptional', 0.05],
  ],
  coiled: [
    ['straightaway', 0.12],
    ['rolling', 0.17],
    ['serpentine', 0.4],
    ['tight', 0.23],
    ['exceptional', 0.08],
  ],
};

/** Type weights within a category. */
const TYPE_WEIGHTS: Record<FormationCategory, ReadonlyArray<readonly [FormationType, number]>> = {
  straightaway: [['straightaway', 1]],
  rolling: [['rolling', 1]],
  serpentine: [
    ['sweeping', 0.55],
    ['serpentine', 0.45],
  ],
  tight: [
    ['coil', 0.5],
    ['hairpins', 0.33],
    ['coil-gate', 0.17],
  ],
  exceptional: [['vertical-stack', 1]],
};

/**
 * The M1 formation weights, retained so the before/after distribution in
 * `docs/milestones/M11.md` can be regenerated rather than quoted from memory.
 */
export const M1_DENSITY_WEIGHTS: Record<
  RegionDensity,
  ReadonlyArray<readonly [FormationType, number]>
> = {
  // Long, legible, isolated road. This is what makes the pilgrimage feel like
  // a pilgrimage, and M1 section 9 explicitly asks for isolated stretches.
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
  // Where cross-section jumping lives. Even here the shortcut-bearing types
  // are a minority: the point of a coiled region is that the road is tight and
  // demanding, not that it is skippable.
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

function pickWeighted<T>(unit: number, weights: ReadonlyArray<readonly [T, number]>): T {
  let cumulative = 0;
  for (const [value, weight] of weights) {
    cumulative += weight;
    if (unit < cumulative) {
      return value;
    }
  }
  const last = weights[weights.length - 1];
  if (last === undefined) {
    throw new Error('pickWeighted: no weights');
  }
  return last[0];
}

export function cellIndexForStation(stationMetres: number): number {
  return Math.max(0, Math.floor(stationMetres / FORMATION_CELL_LENGTH_METRES));
}

/**
 * The formation occupying a cell. O(1), deterministic, no neighbour consulted.
 */
export function formationForCell(
  worldSeedWord: number,
  cellIndex: number,
  route: RouteConfig,
): Formation {
  const startStation = cellIndex * FORMATION_CELL_LENGTH_METRES;
  const reservation = reservationForStation(startStation);
  const region = regionForStation(worldSeedWord, startStation);

  if (reservation !== null) {
    const reserved = buildFormation({
      cellIndex,
      type: 'reserved',
      sign: 1,
      paramUnit: 0.5,
      variantUnit: 0.5,
      startStation,
      route,
      elevationGrade: 0,
    });
    return withTrunkTurn({ ...reserved, label: `reserved (${reservation.id})` });
  }

  const typeUnit = hashUnitScalar(worldSeedWord, cellIndex, PURPOSE_FORMATION_TYPE);
  const paramUnit = hashUnitScalar(worldSeedWord, cellIndex, PURPOSE_FORMATION_PARAMS);
  const signUnit = hashUnitScalar(worldSeedWord, cellIndex, PURPOSE_FORMATION_SIGN);
  const variantUnit = hashUnitScalar(worldSeedWord, cellIndex, PURPOSE_FORMATION_VARIANT);

  // The CATEGORY comes from the stretch, so four consecutive cells share a
  // character (section 5's "formation rhythm"); the TYPE varies within it, so
  // the detail still changes cell by cell.
  const stretchUnit = hashUnitScalar(
    worldSeedWord,
    stretchIndexForCell(cellIndex),
    PURPOSE_STRETCH_CATEGORY,
  );
  const category = pickWeighted(stretchUnit, CATEGORY_WEIGHTS[region.density]);
  const type = pickWeighted(typeUnit, TYPE_WEIGHTS[category]);
  const sign = signUnit < 0.5 ? -1 : 1;

  // Elevation drifts toward the macro region's band. The grade is small and
  // signed by which side of its band the formation starts on, so the road
  // trends back toward the band rather than wandering without bound.
  const pitchUnit = hashUnitScalar(worldSeedWord, cellIndex, PURPOSE_FORMATION_PITCH);
  const elevationGrade = (pitchUnit * 2 - 1) * route.maximumGrade * 0.5;

  return withTrunkTurn(
    buildFormation({
      cellIndex,
      type,
      sign,
      paramUnit,
      variantUnit,
      startStation,
      route,
      elevationGrade,
    }),
  );
}

/**
 * Lead-in and lead-out straight around a tight formation, metres.
 *
 * Section 8 forbids "abrupt curvature changes that create unavoidable falls".
 * Braking from the 100 m/s cap takes 0.7 s, about 35 m, and the camera draws
 * 4 km ahead, so 300 m of straight before a hairpin is ample warning -- the
 * road visibly stops being straight long before it turns hard. It also gives
 * the jump across a hairpin somewhere to take off from.
 */
const TIGHT_FORMATION_LEAD_METRES = 300;

/**
 * Radius whose 180-degree turn offsets the road by `wantedOffsetMetres`.
 *
 * Bisected against the measured offset rather than solved as `offset / 2`,
 * because the ramped turn's offset is not exactly 2R. Twenty iterations on a
 * monotonic function is plenty and costs about a thousand arithmetic
 * operations per formation, paid once per cell and cached.
 */
function halfCircleRadiusForOffset(wantedOffsetMetres: number, grade: number): number {
  let low = ABSOLUTE_MINIMUM_RADIUS_METRES;
  let high = Math.max(low * 2, wantedOffsetMetres);
  const offsetAt = (radius: number): number =>
    primitiveLateralOffsetMetres(arc(radius, Math.PI, grade));
  // Grow the bracket until it contains the target.
  for (let i = 0; i < 20 && offsetAt(high) < wantedOffsetMetres; i += 1) {
    high *= 1.6;
  }
  for (let i = 0; i < 24; i += 1) {
    const mid = (low + high) / 2;
    if (offsetAt(mid) < wantedOffsetMetres) {
      low = mid;
    } else {
      high = mid;
    }
  }
  return Math.max(ABSOLUTE_MINIMUM_RADIUS_METRES, (low + high) / 2);
}

/**
 * Largest trunk correction a formation may need, radians.
 *
 * The trunk's own turn per cell is at most about 0.011 rad, so anything beyond
 * a few hundredths means a template is not net-zero. Failing loudly here is
 * the difference between finding that in a unit test and finding it as a 163 km
 * arc in a 20 km cell.
 */
const MAX_TRUNK_CORRECTION_RADIANS = 0.08;

/** Wraps an angle to (-pi, pi]. */
function wrapToPi(radians: number): number {
  const twoPi = Math.PI * 2;
  let wrapped = radians % twoPi;
  if (wrapped > Math.PI) {
    wrapped -= twoPi;
  }
  if (wrapped <= -Math.PI) {
    wrapped += twoPi;
  }
  return wrapped;
}

/** Yaw turned by one lobe of a serpentine. About 92 degrees. */
const SERPENTINE_LOBE_RADIANS = 1.6;

function buildFormation(options: {
  readonly cellIndex: number;
  readonly type: FormationType;
  readonly sign: number;
  readonly paramUnit: number;
  readonly variantUnit: number;
  readonly startStation: number;
  readonly route: RouteConfig;
  readonly elevationGrade: number;
}): Formation {
  const { cellIndex, type, sign, paramUnit, variantUnit, startStation, route, elevationGrade } =
    options;
  const length = FORMATION_CELL_LENGTH_METRES;
  const base = { cellIndex, startStationMetres: startStation, lengthMetres: length, sign };
  // Lead-in length varies so that two formations of the same type and radius
  // still do not line up primitive for primitive.
  const lead = TIGHT_FORMATION_LEAD_METRES * (0.7 + variantUnit * 0.8);
  // The formation's elevation trend applies to its STRAIGHTS as well as its
  // curves. Confining the grade to arcs meant the road only ever changed
  // height while turning, which both looks wrong and left long formations
  // perfectly level -- the M0-E elevation feature stopped appearing at all.
  const level = (lengthMetres: number): Primitive => straight(lengthMetres, elevationGrade);

  switch (type) {
    case 'reserved': {
      // Deliberately almost straight. A reserved span is where handcrafted
      // content attaches, and 20 km of constant 1/2000 curvature would turn
      // ten radians -- more than a full circle -- which is the opposite of the
      // calm, legible road the reservation exists to guarantee.
      const radius = reservationMinimumCurveRadiusMetres(route) * 10;
      // Net zero, like every template: a gentle lean one way and back.
      const plan = fitPlanToLength(
        [
          level(length * 0.3),
          arcOverLength(radius, length * 0.2, sign),
          level(length * 0.1),
          arcOverLength(radius, length * 0.2, -sign),
          level(length * 0.3),
        ],
        length,
      );
      return {
        ...base,
        type,
        radiusMetres: radius,
        repeats: 1,
        proximity: null,
        plan,
        label: `reserved (near-straight, R=${Math.round(radius)} m)`,
      };
    }
    case 'rolling': {
      // Gently rolling terrain (M1.1 section 5): broad hills, shallow valleys
      // and mild horizontal bends, all long and all gentle.
      //
      // Section 5 forbids "abrupt launch ramps, invisible collision
      // discontinuities or unintended airborne states", and the constraint
      // that matters is the rate of change of grade, not the grade itself. A
      // crest throws the character off the road when the road's downward
      // curvature exceeds what gravity can hold it to: the road falls away at
      // `v^2 * d2y/ds2` and gravity pulls down at `g`, so staying in contact
      // needs `v^2 * kappa_vertical <= g`. At the 500 m/s cap with
      // g = 22 m/s^2 that is a vertical radius of at least
      // `v^2 / g = 11,364 m`.
      //
      // `planGradeAt` ramps each primitive's grade over 60 m, so a grade
      // change of `dg` has a vertical curvature of about `dg / 60`. Keeping
      // that under `g / v^2` caps the grade change per primitive at
      // `60 * 22 / 250,000 = 0.0053`. That is far too small to build a hill
      // from, so rolling terrain instead uses LONG grade primitives whose
      // transitions are stretched: the crest radius is what matters, and a
      // 2 km grade segment changing by 4% has a vertical radius of 50 km.
      const crestSafeGradeStep = 0.04;
      const grade = crestSafeGradeStep * (0.4 + paramUnit * 0.6);
      const bendRadius = HIGH_SPEED_MINIMUM_RADIUS_METRES * (1.2 + variantUnit * 2);
      const hillMetres = 2_600 + variantUnit * 1_400;

      // Up, over, down, and a mild bend in the middle: a hill with a view.
      // The graded segments are FIXED. Their length is load-bearing: it sets
      // the crest radius, and leaving them flexible let `fitPlanToLength`
      // shrink a 2,600 m hill to 948 m to make the cell fit -- which sharpens
      // exactly the crest this formation exists to keep gentle.
      const plan = fitPlanToLength(
        [
          level(600),
          fixedStraight(hillMetres, grade),
          level(900),
          arcOverLength(bendRadius, hillMetres * 0.8, sign, 0),
          fixedStraight(hillMetres, -grade),
          level(900),
          arcOverLength(bendRadius, hillMetres * 0.8, -sign, 0),
          level(600),
        ],
        length,
      );
      return {
        ...base,
        type,
        radiusMetres: bendRadius,
        repeats: 2,
        proximity: null,
        plan,
        label: `rolling (hills of ${(grade * 100).toFixed(1)}% over ${Math.round(
          hillMetres,
        )} m, bends R=${Math.round(bendRadius)} m)`,
      };
    }
    case 'straightaway': {
      // A very long radius, so the road leans rather than running ruler
      // straight. Specified by LENGTH, not angle: at R = 31 km an angle of
      // 0.78 rad is a 24 km arc, which does not fit in a 20 km cell.
      const radius = 8_000 + paramUnit * 24_000;
      const driftLength = length * 0.3;
      const plan = fitPlanToLength(
        [
          level(length * 0.1),
          arcOverLength(radius, driftLength, sign, elevationGrade),
          level(length * 0.15),
          arcOverLength(radius, driftLength, -sign),
          level(length * 0.1),
        ],
        length,
      );
      return {
        ...base,
        type,
        radiusMetres: radius,
        repeats: 1,
        proximity: null,
        plan,
        label: `straightaway (drift R=${Math.round(radius)} m)`,
      };
    }
    case 'sweeping': {
      const radius = HIGH_SPEED_MINIMUM_RADIUS_METRES + paramUnit * 2_500;
      // Two opposed sweeps, so the cell does not read as one long bend.
      // Two opposed sweeps that cancel EXACTLY, specified by ANGLE.
      //
      // Specifying these by length is how the sweeping template came to turn
      // 7.1 radians: 30% of a 20 km cell is 6 km of arc, which at R = 840 m is
      // a loop and a bit, and the curve crossed itself. A sweep is a sweep
      // because of the angle it turns; the length follows from the radius.
      // The angle is DERIVED from the radius, not hashed independently. With
      // M1.1's 5,208 m minimum radius a 1.5 rad sweep is 7.8 km of arc, and
      // two of them plus the opposed sweep's 1.3x radius came to 26.6 km
      // inside a 20 km cell -- `fitPlanToLength` threw, which is what it is
      // for. The two sweeps together occupy `R * theta * 2.3`, so the angle
      // that fits is bounded by the cell.
      const secondRadius = radius * 1.3;
      const availableForArcs = length - 1_400;
      const maximumAngle = availableForArcs / (radius * 2.3);
      const angle = maximumAngle * (0.45 + paramUnit * 0.5);
      const plan = fitPlanToLength(
        [
          level(400),
          arc(radius, sign * angle, elevationGrade),
          level(600),
          arc(secondRadius, -sign * angle),
          level(400),
        ],
        length,
      );
      return {
        ...base,
        type,
        radiusMetres: radius,
        repeats: 2,
        proximity: null,
        plan,
        label: `sweeping curve (R=${Math.round(radius)} m, runnable at the cap)`,
      };
    }
    case 'serpentine': {
      // TIGHT, NOT JUMPABLE. Two consecutive lobes bend opposite ways, so the
      // road doubles back and the entry and exit tangents of a lobe pair come
      // within `2R(1 - cos(theta/2))` of each other. At theta = 1.6 rad that
      // is 0.606R, so keeping the closest approach above the 200 m reachable
      // limit requires R > (200 + roadWidth) / 0.606 = 348 m. The radius floor
      // below is that bound, not a taste judgement: a tighter serpentine would
      // be a shortcut ladder rather than a demanding stretch of road.
      const approachFactor = 2 * (1 - Math.cos(SERPENTINE_LOBE_RADIANS / 2));
      const minimumRadius = (MAXIMUM_REACHABLE_GAP_METRES + route.roadWidthMetres) / approachFactor;
      const radius = minimumRadius + paramUnit * 250;
      const lobeLength = arcTotalLength(radius, SERPENTINE_LOBE_RADIANS);
      const linkLength = 60;
      // EVEN, so the alternating lobes cancel to a net zero turn.
      const repeats = Math.max(
        2,
        2 * Math.floor((length - 2 * lead) / (2 * (lobeLength + linkLength))),
      );
      const primitives = [level(lead)];
      for (let i = 0; i < repeats; i += 1) {
        const direction = i % 2 === 0 ? sign : -sign;
        primitives.push(arc(radius, direction * SERPENTINE_LOBE_RADIANS, elevationGrade));
        primitives.push(level(linkLength));
      }
      primitives.push(level(lead));
      const plan = fitPlanToLength(primitives, length);
      return {
        ...base,
        type,
        radiusMetres: radius,
        repeats,
        proximity: null,
        plan,
        label: `serpentine (${repeats} lobes, R=${Math.round(radius)} m, closest approach ${Math.round(
          approachFactor * radius - route.roadWidthMetres,
        )} m)`,
      };
    }
    case 'coil': {
      // TIGHT, NOT JUMPABLE: a wide switchback -- many parallel legs folded
      // back and forth, spaced further apart than any jump can cross.
      //
      // This was an expanding Archimedean spiral, and the spiral had to go.
      // Not because the spiral was wrong -- its passes really are `separation`
      // apart everywhere -- but because of what it does to its own approach. A
      // 3-turn coil reaches a 1.4 km radius, so its outer pass sweeps across
      // everything within 2.8 km of its start, including the straight the road
      // arrived on. Shortening that straight to 100 m did not help: the cell's
      // spare length has to go somewhere, and wherever a leading straight sits,
      // the outer pass crosses it. Measured: a 3.6 m approach between the
      // leading straight and the spiral's third turn.
      //
      // Entering such a spiral safely means entering from OUTSIDE, winding in
      // and back out -- a double spiral. That is real road engineering and it
      // would work, but a folded switchback gives the same visual density with
      // geometry that cannot self-intersect.
      //
      // The half-circles must ALTERNATE direction. Measured, because the
      // reasoning is easy to get backwards and this codebase has a history of
      // exactly that (M0.1 defect D-08): with 5 legs of 812 m at R = 145 m,
      // alternating puts the leg centres at lateral 0, -303, -606, -908 and
      // -1211 m with a 303 m closest approach, while same-direction puts them
      // at 0, -303, 0, -303, 0 and approaches to 0.1 m. Turning the same way
      // each time looks monotone and is not: the travel direction reverses
      // between legs, so a left turn steps one way and the next left turn
      // steps back.
      const separation = MAXIMUM_REACHABLE_GAP_METRES + 30 + paramUnit * 170;
      const radius = halfCircleRadiusForOffset(separation + route.roadWidthMetres, elevationGrade);
      const legMetres = 600 + variantUnit * 700;
      // ODD leg count, so the half-circle count (legs - 1) is EVEN and the
      // fold's net turn is a multiple of 2*pi -- zero as a heading, which the
      // macro trunk requires.
      const legs = 5 + 2 * Math.floor(paramUnit * 3);
      const primitives = [filler(elevationGrade), fixedStraight(legMetres, elevationGrade)];
      for (let i = 0; i < legs - 1; i += 1) {
        const direction = i % 2 === 0 ? sign : -sign;
        primitives.push(arc(radius, direction * Math.PI, elevationGrade));
        primitives.push(fixedStraight(legMetres, elevationGrade));
      }
      primitives.push(filler(elevationGrade));
      const plan = fitPlanToLength(primitives, length);
      return {
        ...base,
        type,
        radiusMetres: radius,
        repeats: legs,
        proximity: null,
        plan,
        label: `fold (${legs} legs of ${Math.round(legMetres)} m, R=${Math.round(
          radius,
        )} m, ${Math.round(separation)} m apart -- not jumpable)`,
      };
    }
    case 'coil-gate': {
      // SHORTCUT-BEARING, and built from half-circles rather than a spiral.
      //
      // A spiral cannot deliver a small gap reliably: its pass separation is
      // perturbed by the clothoid ramps at its ends by more than the gap
      // itself, and a beginner-tier 10 m gap came out as a 9 m OVERLAP. The
      // half-circle construction has no such sensitivity -- two legs joined by
      // a half-circle of radius R are exactly 2R apart, and R is chosen from
      // the gap.
      //
      // Two ALTERNATING half-circles give THREE parallel legs and two jumpable
      // gaps: consecutive legs are 2R apart and legs one and three are 4R
      // apart, which is out of range. Alternating is what makes the lateral
      // steps add rather than cancel (see the `fold` case for the measurement).
      // Two is even, so the turns cancel to a net zero, which the macro trunk
      // requires.
      const tier = SHORTCUT_TIERS[Math.min(SHORTCUT_TIERS.length - 1, Math.floor(paramUnit * 5))];
      const gap =
        tier === undefined
          ? 40
          : tier.minimumGapMetres +
            (0.15 + variantUnit * 0.7) * (tier.maximumGapMetres - tier.minimumGapMetres);
      const radius = halfCircleRadiusForOffset(gap + route.roadWidthMetres, elevationGrade);
      const actualGap =
        primitiveLateralOffsetMetres(arc(radius, Math.PI, elevationGrade)) - route.roadWidthMetres;
      // Centred in its cell by fillers, with fixed 600 m legs, for the same
      // reason the switchback is: a flexible leg absorbs the cell's spare
      // length and grows until the formation overlaps its neighbours.
      const legMetres = 600;
      const plan = fitPlanToLength(
        [
          filler(elevationGrade),
          fixedStraight(legMetres, elevationGrade),
          arc(radius, sign * Math.PI, elevationGrade),
          fixedStraight(legMetres, elevationGrade),
          arc(radius, -sign * Math.PI, elevationGrade),
          fixedStraight(legMetres, elevationGrade),
          filler(elevationGrade),
        ],
        length,
      );
      return {
        ...base,
        type,
        radiusMetres: radius,
        repeats: 2,
        proximity: {
          gapMetres: actualGap,
          axis: 'horizontal',
          // Crossing to the next leg skips the half-circle and nothing else.
          routeSeparationMetres: Math.PI * radius,
          opportunities: 2,
        },
        plan,
        label: `parallel legs (3 legs, R=${Math.round(radius)} m, ${Math.round(
          actualGap,
        )} m across, ${shortcutTierForGap(actualGap)?.id ?? 'unreachable'} tier)`,
      };
    }
    case 'vertical-stack': {
      // Horizontally coincident turns separated in elevation, so the road
      // genuinely passes over itself. This is M1 section 11's category 2 --
      // "safe overlapping horizontal projections at different elevations" --
      // and the validator must not report it as an intersection.
      //
      // Jumping DOWN a deck works; jumping UP does not, because the measured
      // apex is 13.4 m and the decks are at least 18 m apart. The asymmetry is
      // deliberate: a one-way shortcut cannot be used to climb back and repeat.
      //
      // Capped at three decks for the same reason `coil-gate` is capped at
      // three turns: thirteen jumpable decks would skip the whole formation.
      const radius = TIGHT_MINIMUM_RADIUS_METRES + paramUnit * 120;
      const turnLength = arcTotalLength(radius, 2 * Math.PI);
      const verticalGap = 18 + paramUnit * 22;
      const grade = Math.min(route.maximumGrade, verticalGap / turnLength);
      const turns = Math.min(
        3,
        Math.max(2, Math.floor((length - 2 * TIGHT_FORMATION_LEAD_METRES) / turnLength)),
      );
      const primitives = [level(lead)];
      for (let i = 0; i < turns; i += 1) {
        primitives.push(arc(radius, sign * 2 * Math.PI, -grade));
      }
      primitives.push(level(lead));
      const plan = fitPlanToLength(primitives, length);
      return {
        ...base,
        type,
        radiusMetres: radius,
        repeats: turns,
        proximity: {
          gapMetres: grade * turnLength,
          axis: 'vertical',
          routeSeparationMetres: turnLength,
          opportunities: turns - 1,
        },
        plan,
        label: `vertical stack (${turns} decks, ${(grade * turnLength).toFixed(
          0,
        )} m apart, R=${Math.round(radius)} m, downward only)`,
      };
    }
    case 'hairpins': {
      // A switchback: alternating half-circles, so successive legs step
      // sideways by 2R each time. Consecutive legs are 2R apart centre to
      // centre and antiparallel -- "hairpins with nearby opposing sections",
      // which is what section 9 asks for. See the `fold` case for the measured
      // reason the turns alternate.
      //
      // Legs are a FIXED 400 m and the formation is centred in its cell by
      // fillers at both ends. Leaving the legs flexible let them absorb the
      // cell's spare length and grow to 4 km, at which point the switchback
      // reached back across the cell boundary and collided with its
      // neighbour's road.
      const tier = SHORTCUT_TIERS[Math.min(2, Math.floor(paramUnit * 3))];
      const gap =
        tier === undefined
          ? 30
          : tier.minimumGapMetres +
            (0.15 + variantUnit * 0.7) * (tier.maximumGapMetres - tier.minimumGapMetres);
      const radius = halfCircleRadiusForOffset(gap + route.roadWidthMetres, elevationGrade);
      const actualGap =
        primitiveLateralOffsetMetres(arc(radius, Math.PI, elevationGrade)) - route.roadWidthMetres;
      const turns = 2 * (1 + (variantUnit > 0.5 ? 1 : 0));
      const legMetres = 400;
      const primitives = [filler(elevationGrade), fixedStraight(legMetres, elevationGrade)];
      for (let i = 0; i < turns; i += 1) {
        const direction = i % 2 === 0 ? sign : -sign;
        primitives.push(arc(radius, direction * Math.PI, elevationGrade));
        primitives.push(fixedStraight(legMetres, elevationGrade));
      }
      primitives.push(filler(elevationGrade));
      const plan = fitPlanToLength(primitives, length);
      return {
        ...base,
        type,
        radiusMetres: radius,
        repeats: turns,
        proximity: {
          gapMetres: actualGap,
          axis: 'horizontal',
          // Crossing to the adjacent leg skips the half-circle and the leg.
          routeSeparationMetres: Math.PI * radius + legMetres,
          opportunities: turns,
        },
        plan,
        label: `switchback (${turns + 1} legs, R=${Math.round(radius)} m, ${Math.round(
          actualGap,
        )} m across, ${shortcutTierForGap(actualGap)?.id ?? 'unreachable'} tier)`,
      };
    }
  }
}

/**
 * Replaces a formation's plan with one that ends on the trunk heading.
 *
 * Every template turns a net zero by construction (see MacroRoute's trunk
 * commentary), so the only heading change a cell should make is the trunk's
 * own slow meander. That is applied here, once, in one place -- rather than in
 * each template, where it would be eight opportunities to forget.
 *
 * The correction is asserted to be small: if a template's net yaw is not
 * actually zero, the correction arc absorbs it, and a large correction means a
 * template is wrong rather than the trunk being demanding. The validator
 * reports the largest correction applied over the route.
 */
function withTrunkTurn(formation: Formation): Formation {
  // Reduced modulo 2*pi, because a heading of theta + 2*pi*N IS theta. A coil
  // of three whole turns nets 18.85 radians and leaves the road pointing
  // exactly where it started; cancelling the raw sum would add 150 km of
  // corrective arc to undo a turn that never happened.
  const netYaw = wrapToPi(planNetYawRadians(formation.plan));
  const wanted = trunkTurnForCell(formation.cellIndex);
  const correction = wrapToPi(wanted - netYaw);
  if (Math.abs(correction) < 1e-9) {
    return formation;
  }
  if (Math.abs(correction) > MAX_TRUNK_CORRECTION_RADIANS) {
    throw new Error(
      `formation ${formation.type} in cell ${formation.cellIndex} nets ${netYaw.toFixed(
        3,
      )} rad, needing a ${correction.toFixed(
        3,
      )} rad trunk correction. Templates must be net-zero; fix the template rather than widening this bound.`,
    );
  }

  // A gentle radius, so the correction is invisible and short. 8 km of radius
  // turns 0.011 rad in 88 m.
  const radius = 8_000;
  const primitives = [...formation.plan.primitives, arc(radius, correction)];
  return {
    ...formation,
    plan: fitPlanToLength(primitives, formation.lengthMetres),
    trunkCorrectionRadians: correction,
  };
}

// ---------------------------------------------------------------------------
// Continuous curvature and pitch
// ---------------------------------------------------------------------------

/**
 * Formation cache.
 *
 * `generateChunkProfile` evaluates curvature at up to 400 stations inside one
 * chunk, and every evaluation would otherwise rebuild the whole cell plan --
 * which for a coil is forty-odd primitives. The cache is keyed by cell and
 * holds a handful of entries, because access is overwhelmingly local: a chunk
 * touches one cell, or two at a cell boundary.
 */
const PLAN_CACHE_LIMIT = 8;
const planCache = new Map<string, Formation>();

function cachedFormation(worldSeedWord: number, cellIndex: number, route: RouteConfig): Formation {
  const key = `${worldSeedWord}:${cellIndex}:${route.chunkLengthMetres}:${route.roadWidthMetres}`;
  const hit = planCache.get(key);
  if (hit !== undefined) {
    return hit;
  }
  const formation = formationForCell(worldSeedWord, cellIndex, route);
  if (planCache.size >= PLAN_CACHE_LIMIT) {
    const oldest = planCache.keys().next().value;
    if (oldest !== undefined) {
      planCache.delete(oldest);
    }
  }
  planCache.set(key, formation);
  return formation;
}

/**
 * Curvature at a global station, radians of yaw per metre.
 *
 * Continuous everywhere, including across formation cell boundaries, because
 * every plan begins and ends with a straight. That is why chunk boundary
 * continuity needs no shared hash any more: two chunks meeting at a station
 * both evaluate this function at that station.
 */
export function curvatureAtStation(
  worldSeedWord: number,
  stationMetres: number,
  route: RouteConfig,
): number {
  const cellIndex = cellIndexForStation(stationMetres);
  const formation = cachedFormation(worldSeedWord, cellIndex, route);
  return planCurvatureAt(formation.plan, stationMetres - formation.startStationMetres);
}

/** Pitch at a global station, radians. */
export function pitchAtStation(
  worldSeedWord: number,
  stationMetres: number,
  route: RouteConfig,
): number {
  const cellIndex = cellIndexForStation(stationMetres);
  const formation = cachedFormation(worldSeedWord, cellIndex, route);
  const grade = planGradeAt(formation.plan, stationMetres - formation.startStationMetres);
  return Math.atan(grade);
}

/**
 * Largest |curvature| present between two global stations.
 *
 * Exact, from the formation plans rather than by sampling. Spans two cells
 * when the range crosses a cell boundary.
 */
export function peakCurvatureBetween(
  worldSeedWord: number,
  fromStationMetres: number,
  toStationMetres: number,
  route: RouteConfig,
): number {
  const firstCell = cellIndexForStation(fromStationMetres);
  const lastCell = cellIndexForStation(toStationMetres);
  let peak = 0;
  for (let cell = firstCell; cell <= lastCell; cell += 1) {
    const formation = cachedFormation(worldSeedWord, cell, route);
    peak = Math.max(
      peak,
      planPeakCurvatureBetween(
        formation.plan,
        fromStationMetres - formation.startStationMetres,
        toStationMetres - formation.startStationMetres,
      ),
    );
  }
  return peak;
}

/**
 * Global stations in a span where the curvature profile changes slope.
 *
 * Sorted and de-duplicated. Spans two cells when the range crosses a boundary.
 */
export function breakpointsBetween(
  worldSeedWord: number,
  fromStationMetres: number,
  toStationMetres: number,
  route: RouteConfig,
): number[] {
  const firstCell = cellIndexForStation(fromStationMetres);
  const lastCell = cellIndexForStation(toStationMetres);
  const stations: number[] = [];
  for (let cell = firstCell; cell <= lastCell; cell += 1) {
    const formation = cachedFormation(worldSeedWord, cell, route);
    for (const local of planBreakpointsBetween(
      formation.plan,
      fromStationMetres - formation.startStationMetres,
      toStationMetres - formation.startStationMetres,
    )) {
      stations.push(formation.startStationMetres + local);
    }
  }
  stations.sort((a, b) => a - b);
  return stations.filter((station, index) => index === 0 || station !== stations[index - 1]);
}

/** The formation covering a station. Convenience wrapper. */
export function formationForStation(
  worldSeedWord: number,
  stationMetres: number,
  route: RouteConfig,
): Formation {
  return cachedFormation(worldSeedWord, cellIndexForStation(stationMetres), route);
}
