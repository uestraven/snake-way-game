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
  planNetElevationMetres,
  planNetYawRadians,
  planPeakCurvatureBetween,
  primitiveLateralOffsetMetres,
  arcOfLength,
  straight,
  withVerticalProfile,
  type FormationPlan,
  type Primitive,
} from './FormationPlan.js';
import {
  MAXIMUM_REACHABLE_GAP_METRES,
  shortcutTierForGap,
  SHORTCUT_TIERS,
} from './ShortcutTiers.js';
import { verticalProfileFor, type VerticalCharacter } from './VerticalProfiles.js';

/**
 * Gravity the crest-safety bound is derived against, m/s^2.
 *
 * Duplicated from the movement configuration rather than imported, for the
 * same reason `YAW_RATE_AT_CAP_RADIANS_PER_SECOND` duplicates the steering
 * formula: the dependency arrow runs rendering -> world, and `world` must not
 * reach into `player` or depend on a mutable runtime config. The two are
 * asserted equal in `tests/unit/verticalProfiles.test.ts`, so a change to
 * gravity fails a test rather than silently flattening or sharpening every
 * crest on the route.
 */
export const GRAVITY_FOR_CREST_SAFETY_METRES_PER_SECOND_SQUARED = 22;

const PURPOSE_FORMATION_TYPE = 0x401;
const PURPOSE_FORMATION_PARAMS = 0x402;
const PURPOSE_FORMATION_SIGN = 0x403;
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
/** Per-S-pair variation inside a winding formation (M1.2 section 5). */
const PURPOSE_WINDING_PAIR = 0x407;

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
  | 'winding'
  | 'rolling'
  | 'sweeping'
  | 'serpentine'
  | 'coil'
  | 'coil-gate'
  | 'vertical-stack'
  | 'hairpins'
  | 'reserved';

/**
 * The terrain characters M1.2 section 5 asks to be balanced.
 *
 * A formation must not be called a straightaway "merely because its net
 * heading change is zero" -- every formation here is net-zero by construction
 * (ADR-0010), so that would classify the whole route as straight. A category
 * is assigned by what the road DOES: the radius it holds and whether it folds
 * back on itself.
 *
 * `winding` is new in M1.2 and is the category the owner was missing. M1.1 had
 * only two horizontal registers -- effectively straight (any radius above
 * about 4,100 m) and tight (radii of a few hundred metres, turning more than
 * 90 degrees) -- so the road read as "long straightaways interrupted by random
 * sections of extreme turns". `npm run report:geometry` measured 86.1% of the
 * M1.1 route as effectively straight with 100% of its bends over 90 degrees.
 * `winding` is the missing middle: continuous alternating curvature at radii
 * that are both followable at the speed ceiling and visibly curved.
 *
 * Note that CATEGORY here is purely horizontal. Elevation is an independent
 * layer (`VerticalProfiles.ts`), which is what section 5 means by requiring
 * horizontal curvature and elevation to vary independently.
 */
export type FormationCategory =
  'straightaway' | 'winding' | 'rolling' | 'serpentine' | 'tight' | 'exceptional';

export const FORMATION_CATEGORY: Readonly<Record<FormationType, FormationCategory>> = {
  straightaway: 'straightaway',
  winding: 'winding',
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
  /** The independent vertical character applied to this cell (M1.2 §7). */
  readonly verticalCharacter?: VerticalCharacter;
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
 * Bend angles a gently winding stretch turns, radians.
 *
 * Section 5: "curves do not need to turn 180 degrees" and "gentle directional
 * changes". 20 to 55 degrees is a bend a player reads as a curve and steers
 * through without slowing: at a 2,500 m radius a 35-degree bend is 1.5 km of
 * arc, five seconds at the 300 m/s ceiling, and it needs
 * `300 / 2500 = 0.12 rad/s` of yaw against the 0.48 rad/s available there.
 *
 * The upper bound is deliberately well under 90 degrees. M1.1's measured bend
 * distribution had a MEDIAN of 111 degrees and nothing at all below 90, which
 * is the "extreme turns" half of the owner's complaint.
 */
export const WINDING_MINIMUM_ANGLE_RADIANS = 0.35;
export const WINDING_MAXIMUM_ANGLE_RADIANS = 0.96;

/**
 * Largest angle one half of a broad S may turn, radians.
 *
 * 70 degrees. Pronounced, and still well short of the 90 degrees that M1.1's
 * median bend exceeded. The two halves cancel, so the formation's net turn is
 * zero and the pair reads as an S rather than as a change of direction.
 */
export const SWEEP_MAXIMUM_ANGLE_RADIANS = 1.22;

/**
 * Lobe angles a pronounced serpentine turns, radians. 55 to 80 degrees.
 *
 * Section 5: "a serpentine formation does not need to reverse the player's
 * heading by 180 degrees". M1.1's lobes were a fixed 92 degrees, which with
 * alternating signs meant the road really did reverse every lobe.
 *
 * The lower bound is not a free choice. The radius needed to keep a lobe pair
 * out of jump range is `(200 + roadWidth) / (2 (1 - cos(theta/2)))`, which
 * grows without bound as theta falls: at 55 degrees it is 940 m, at 40 degrees
 * it is 1,760 m, and at 20 degrees it is 7,000 m -- which would be effectively
 * straight again. 55 degrees is where a lobe is still visibly a lobe at a
 * radius that is still visibly curved.
 */
export const SERPENTINE_MINIMUM_LOBE_RADIANS = 0.96;
export const SERPENTINE_MAXIMUM_LOBE_RADIANS = 1.4;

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
 * Tuned so the whole-route distribution lands on M1.2 section 5's experimental
 * target: 15% long straightaways, 30% gently winding, 30% rolling and hilly,
 * 20% pronounced serpentine, 5% tight and exceptional combined.
 *
 * The weights differ by region density so that an `open` region really is open
 * and a `coiled` region really is tight, with the target met in aggregate
 * rather than uniformly -- a route that was 15% straight *everywhere* would
 * have no geography at all. Note that `open` is no longer mostly straight: an
 * open region is now predominantly gently winding, because the owner's
 * complaint was precisely that openness had been implemented as straightness.
 *
 * `npm run report:terrain` measures the resulting distribution and
 * `npm run report:geometry` measures what the road actually does, which is the
 * measurement that matters. These numbers are the input to both, not a claim
 * about either.
 */
const CATEGORY_WEIGHTS: Record<
  RegionDensity,
  ReadonlyArray<readonly [FormationCategory, number]>
> = {
  open: [
    ['straightaway', 0.37],
    ['winding', 0.29],
    ['rolling', 0.2865],
    ['serpentine', 0.04],
    ['tight', 0.006],
    ['exceptional', 0.0075],
  ],
  mixed: [
    ['straightaway', 0.15],
    ['winding', 0.295],
    ['rolling', 0.294],
    ['serpentine', 0.21],
    ['tight', 0.036],
    ['exceptional', 0.015],
  ],
  coiled: [
    ['straightaway', 0.025],
    ['winding', 0.235],
    ['rolling', 0.238],
    ['serpentine', 0.4],
    ['tight', 0.072],
    ['exceptional', 0.03],
  ],
};

/** Type weights within a category. */
const TYPE_WEIGHTS: Record<FormationCategory, ReadonlyArray<readonly [FormationType, number]>> = {
  straightaway: [['straightaway', 1]],
  winding: [['winding', 1]],
  rolling: [['rolling', 1]],
  // Both are pronounced curves; `sweeping` is a broad S and `serpentine` is a
  // run of lobes. Section 5 asks for "broad S-shaped formations" and
  // "pronounced serpentine sections" as distinct things, so both exist and the
  // broader one is commoner.
  serpentine: [
    ['sweeping', 0.6],
    ['serpentine', 0.4],
  ],
  // Section 5: "occasional tighter coils" and "rare hairpins". With the tight
  // category at about 3% of cells, hairpins at a quarter of that is roughly
  // one formation every 2,600 km.
  tight: [
    ['coil', 0.55],
    ['hairpins', 0.25],
    ['coil-gate', 0.2],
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

/**
 * The same weights with one option removed and the rest rescaled to sum to 1.
 *
 * Used to forbid a category that the previous stretch already used. Rescaling
 * rather than merely skipping matters: skipping would make the removed
 * option's share fall through to whichever option happens to follow it in the
 * list, which would quietly bias the distribution toward that one.
 */
function renormalisedWithout<T>(
  weights: ReadonlyArray<readonly [T, number]>,
  excluded: T,
): ReadonlyArray<readonly [T, number]> {
  const kept = weights.filter(([value]) => value !== excluded);
  const total = kept.reduce((sum, [, weight]) => sum + weight, 0);
  if (total <= 0) {
    return weights;
  }
  return kept.map(([value, weight]) => [value, weight / total] as const);
}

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
      worldSeedWord,
      cellIndex,
      type: 'reserved',
      sign: 1,
      paramUnit: 0.5,
      variantUnit: 0.5,
      startStation,
      route,
      elevationGrade: 0,
    });
    // A reservation is where handcrafted content attaches, so it is level as
    // well as near-straight: a landmark should not have to be built on a hill
    // whose shape the generator chose.
    const reservedVertical = verticalProfileFor({
      worldSeedWord,
      cellIndex,
      lengthMetres: FORMATION_CELL_LENGTH_METRES,
      character: 'level',
      speedCeilingMetresPerSecond: PRODUCTION_MAX_RUN_SPEED_METRES_PER_SECOND,
      gravityMetresPerSecondSquared: GRAVITY_FOR_CREST_SAFETY_METRES_PER_SECOND_SQUARED,
      maximumGrade: route.maximumGrade,
    });
    const withProfile = withTrunkTurn(reserved);
    return {
      ...withProfile,
      plan: withVerticalProfile(withProfile.plan, reservedVertical.breakpoints),
      verticalCharacter: 'level',
      label: `reserved (${reservation.id})`,
    };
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
  // No two consecutive stretches may both be straightaways.
  //
  // A stretch fixes the category for four cells (80 km), and nothing stopped
  // several adjacent stretches rolling `straightaway`: the measured result on
  // the M1.1 world was a continuous straight run of 2,090 km, and on the first
  // M1.2 draft it was still 481 km. The owner's complaint was precisely about
  // long straights, and 481 km of them is 27 minutes at the speed ceiling.
  //
  // The lookback is exactly one stretch and costs one extra hash, so cell
  // generation stays O(1) with no neighbour walk -- the property ADR-0010
  // depends on. The bound this gives is 80 km of straightaway plus the
  // lead-ins of the cells on either side.
  const previousStretch = stretchIndexForCell(cellIndex) - 1;
  const previousCategory =
    previousStretch < 0
      ? null
      : pickWeighted(
          hashUnitScalar(worldSeedWord, previousStretch, PURPOSE_STRETCH_CATEGORY),
          CATEGORY_WEIGHTS[
            regionForStation(
              worldSeedWord,
              previousStretch * STRETCH_CELLS * FORMATION_CELL_LENGTH_METRES,
            ).density
          ],
        );
  const weights =
    previousCategory === 'straightaway'
      ? renormalisedWithout(CATEGORY_WEIGHTS[region.density], 'straightaway')
      : CATEGORY_WEIGHTS[region.density];
  const category = pickWeighted(stretchUnit, weights);
  const type = pickWeighted(typeUnit, TYPE_WEIGHTS[category]);
  const sign = signUnit < 0.5 ? -1 : 1;

  // ---- the vertical layer (M1.2 section 7) --------------------------------
  //
  // Elevation is chosen INDEPENDENTLY of the horizontal category, from its own
  // stretch hash, so a winding formation may climb and a straight one may
  // roll. The one deliberate exception is the `rolling` category, which pins
  // the vertical character to `hilly`: that category exists to deliver
  // section 5's "rolling, hilly sections: 30%", and leaving its hilliness to
  // an independent roll would make that share a matter of luck.
  //
  // The vertical stretch is offset from the horizontal one by a prime number
  // of cells so the two layers' boundaries do not coincide. If they did, the
  // road's character would change in both axes at the same station every time,
  // which is the regular, authored rhythm section 5 asks to avoid.
  const verticalStretch = stretchIndexForCell(cellIndex + 7);
  const vertical = verticalProfileFor({
    worldSeedWord: worldSeedWord ^ (verticalStretch * 0x9e37),
    cellIndex,
    lengthMetres: FORMATION_CELL_LENGTH_METRES,
    // `rolling` pins the character; everything else rolls its own.
    ...(type === 'rolling' ? { character: 'hilly' } : {}),
    speedCeilingMetresPerSecond: PRODUCTION_MAX_RUN_SPEED_METRES_PER_SECOND,
    gravityMetresPerSecondSquared: GRAVITY_FOR_CREST_SAFETY_METRES_PER_SECOND_SQUARED,
    maximumGrade: route.maximumGrade,
  });

  const formation = withTrunkTurn(
    buildFormation({
      worldSeedWord,
      cellIndex,
      type,
      sign,
      paramUnit,
      variantUnit,
      startStation,
      route,
      // The horizontal templates no longer carry elevation. The parameter
      // remains because `vertical-stack` is a genuinely three-dimensional
      // formation: its decks ARE its grade, so it sets its own and opts out of
      // the vertical profile below.
      elevationGrade: 0,
    }),
  );

  return {
    ...formation,
    plan:
      type === 'vertical-stack'
        ? formation.plan
        : withVerticalProfile(formation.plan, vertical.breakpoints),
    verticalCharacter: type === 'vertical-stack' ? 'ridge' : vertical.character,
    label: `${formation.label}, ${vertical.character} (${vertical.reliefMetres.toFixed(0)} m relief)`,
  };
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

/**
 * Cell length a template must leave free for the trunk correction, metres.
 *
 * `withTrunkTurn` appends a correction arc AFTER the template is fitted, so a
 * template that fills its cell exactly overflows it. That is not hypothetical:
 * the first version of M1.2's winding template packed arcs into every metre of
 * the cell and `fitPlanToLength` threw on the first cell it reached, which is
 * what that guard is for.
 *
 * The reserve is the worst-case correction arc: `MAX_TRUNK_CORRECTION_RADIANS`
 * at the 8 km radius `withTrunkTurn` uses, plus its ramp. In practice the
 * correction is about 0.012 rad -- the trunk's own turn per cell -- so a
 * 130 m arc, and the difference is absorbed by a single flexible filler.
 *
 * A template that reserves this must contain exactly one flexible primitive to
 * take up the slack, or the plan ends up SHORT of its cell, which breaks cell
 * addressing just as badly as overflowing it.
 */
/**
 * Length a vertical stack climbs back over, metres (D-19).
 *
 * Long and therefore gentle: cancelling a 120 m descent over 9 km is a 1.3%
 * grade, which is well inside the crest-safe bound at any speed and reads as a
 * long gradual climb out of the stack rather than as a ramp.
 */
export const VERTICAL_STACK_RECOVERY_METRES = 9_000;

/** How much net elevation a stack may leave behind, metres. */
export const VERTICAL_STACK_RESIDUAL_TOLERANCE_METRES = 1;

export const TRUNK_CORRECTION_RESERVE_METRES = Math.ceil(
  8_000 * MAX_TRUNK_CORRECTION_RADIANS + 150,
);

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

function buildFormation(options: {
  readonly worldSeedWord: number;
  readonly cellIndex: number;
  readonly type: FormationType;
  readonly sign: number;
  readonly paramUnit: number;
  readonly variantUnit: number;
  readonly startStation: number;
  readonly route: RouteConfig;
  readonly elevationGrade: number;
}): Formation {
  const {
    worldSeedWord,
    cellIndex,
    type,
    sign,
    paramUnit,
    variantUnit,
    startStation,
    route,
    elevationGrade,
  } = options;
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
      // ROLLING AND HILLY. In M1.2 the hills come from the INDEPENDENT
      // vertical profile (`VerticalProfiles.ts`), which this category pins to
      // `hilly` -- so what remains here is the horizontal shape a hilly
      // stretch should have.
      //
      // M1.1 built this as `straight, graded straight, straight, long arc,
      // graded straight, ...` with bends at 6,250 to 16,700 m. Every one of
      // those radii is above the 4,091 m threshold at which road stops reading
      // as curved, so a rolling formation was measured as 100% effectively
      // straight: the owner saw a straight road that went up and down.
      //
      // Now it winds gently as well, at a slightly broader radius than the
      // `winding` category so the two are distinguishable: a hilly stretch
      // reads as open and rolling, a winding one as a road that is going
      // somewhere. The arcs carry no grade -- the vertical layer does that,
      // and it does it continuously rather than at primitive boundaries.
      const bendRadius = HIGH_SPEED_MINIMUM_RADIUS_METRES * (1.25 + paramUnit * 0.55);
      const leadMetres = 200 + variantUnit * 150;
      // A breather between the bends, which is what makes this read as open
      // country rather than as a winding road. FIXED, so it cannot absorb the
      // cell's slack and grow into the straightaway this category replaced.
      const breatherMetres = 260;
      const available = length - leadMetres * 2 - TRUNK_CORRECTION_RESERVE_METRES;

      // Same construction as `winding`, with broader, shallower bends and a
      // breather between them. Pair count from the angle band, arcs sized to
      // fill what the breathers leave.
      const minimumAngle = 0.21;
      const maximumAngle = 0.52;
      const perPairOverhead = breatherMetres * 2;
      const minimumPairs = Math.ceil(available / (2 * bendRadius * maximumAngle + perPairOverhead));
      const maximumPairs = Math.floor(
        available / (2 * bendRadius * minimumAngle + perPairOverhead),
      );
      if (maximumPairs < minimumPairs) {
        throw new Error(
          `rolling: no bend pair count fits in ${available} m at R=${bendRadius.toFixed(0)} m.`,
        );
      }
      const pairs =
        minimumPairs + Math.floor(variantUnit * (maximumPairs - minimumPairs + 1 - 1e-9));
      const arcLength = (available - pairs * perPairOverhead) / (2 * pairs);

      const primitives: Primitive[] = [fixedStraight(leadMetres), filler()];
      let direction = sign;
      for (let index = 0; index < pairs; index += 1) {
        const pairUnit = hashUnitScalar(
          worldSeedWord,
          cellIndex * 64 + index,
          PURPOSE_WINDING_PAIR,
        );
        const radius = bendRadius * (0.88 + pairUnit * 0.3);
        primitives.push(arcOfLength(radius, arcLength, direction));
        primitives.push(fixedStraight(breatherMetres));
        primitives.push(arcOfLength(radius, arcLength, -direction));
        primitives.push(fixedStraight(breatherMetres));
        direction = -direction;
      }
      primitives.push(fixedStraight(leadMetres));
      const plan = fitPlanToLength(primitives, length);
      return {
        ...base,
        type,
        radiusMetres: bendRadius,
        repeats: pairs,
        proximity: null,
        plan,
        label: `rolling (${pairs} broad bends, R=${Math.round(bendRadius)} m, ${(
          ((arcLength / bendRadius) * 180) /
          Math.PI
        ).toFixed(0)} deg each)`,
      };
    }
    case 'winding': {
      // GENTLY WINDING: the register M1.1 did not have, and the reason the
      // road read as "long straightaways interrupted by random sections of
      // extreme turns".
      //
      // The construction is a chain of alternating arcs with no straights
      // between them, so curvature is never zero for long and the road is
      // continuously turning. Three properties are load-bearing:
      //
      //  1. **Radius between `HIGH_SPEED_MINIMUM_RADIUS_METRES` and about
      //     twice it.** The lower bound is what makes the stretch followable
      //     at the speed ceiling with two thirds of the steering authority
      //     spare; the upper bound is what keeps it VISIBLY curved. At the
      //     300 m/s ceiling those two bounds finally overlap -- 1,875 m to
      //     4,091 m -- which they did not at 500 m/s, where the followable
      //     minimum was already above the straight-looking threshold.
      //  2. **Bend angles of 20 to 55 degrees.** Section 5: "curves do not
      //     need to turn 180 degrees". A 35-degree bend at a 2,500 m radius is
      //     1.5 km of arc, which is five seconds at the ceiling.
      //  3. **Alternating, in pairs.** Each pair cancels exactly, so the
      //     formation is net-zero however many pairs fit (ADR-0010).
      //
      // The angles within a pair are equal but the pairs differ from each
      // other, and each pair's radius differs too, so the result is not the
      // "excessively repetitive sinusoidal pattern" section 5 forbids.
      const baseRadius = HIGH_SPEED_MINIMUM_RADIUS_METRES * (1 + paramUnit * 0.6);
      // FIXED leads. A flexible straight absorbs the cell's spare length, and
      // with the arcs sized below to fill the cell exactly there is no spare
      // length to absorb -- but leaving them flexible meant any rounding went
      // into them, and the first version of this template put 1.8 km straights
      // at both ends of a formation whose entire purpose is to be winding.
      const leadMetres = 150 + variantUnit * 120;
      const available = length - leadMetres * 2 - TRUNK_CORRECTION_RESERVE_METRES;

      // How many S-pairs fit, chosen so the ANGLE lands inside the band the
      // owner asked for. Each pair is two arcs of equal and opposite angle, so
      // `available = 2 * pairs * arcLength` and `angle = arcLength / R`:
      //
      //     pairs = available / (2 * R * angle)
      //
      // which inverts to a range of pair counts for the angle band. Picking
      // the count from that range and then deriving the angle keeps the cell
      // exactly filled with arcs and the angle inside the band, instead of
      // leaving a remainder for a straight.
      const minimumPairs = Math.ceil(available / (2 * baseRadius * WINDING_MAXIMUM_ANGLE_RADIANS));
      const maximumPairs = Math.floor(available / (2 * baseRadius * WINDING_MINIMUM_ANGLE_RADIANS));
      if (maximumPairs < minimumPairs) {
        throw new Error(
          `winding: no pair count gives a bend angle in [${WINDING_MINIMUM_ANGLE_RADIANS}, ` +
            `${WINDING_MAXIMUM_ANGLE_RADIANS}] rad at R=${baseRadius.toFixed(0)} m in ${available} m.`,
        );
      }
      const pairs =
        minimumPairs + Math.floor(variantUnit * (maximumPairs - minimumPairs + 1 - 1e-9));
      const arcLength = available / (2 * pairs);

      // The filler is the ONLY flexible primitive, and it sits immediately
      // after the lead so the slack is at the formation's start rather than
      // between two arcs of an S.
      const primitives: Primitive[] = [fixedStraight(leadMetres), filler()];
      let direction = sign;
      for (let index = 0; index < pairs; index += 1) {
        // Each pair's radius varies, and the arc LENGTHS stay equal, so the
        // angles differ between pairs while every pair still cancels exactly.
        // Varying the radius rather than the angle is what keeps the cell
        // exactly filled.
        const pairUnit = hashUnitScalar(
          worldSeedWord,
          cellIndex * 64 + index,
          PURPOSE_WINDING_PAIR,
        );
        const radius = baseRadius * (0.82 + pairUnit * 0.36);
        primitives.push(arcOfLength(radius, arcLength, direction));
        primitives.push(arcOfLength(radius, arcLength, -direction));
        // Alternate which way each pair leads, so the road does not lean the
        // same way into every S.
        direction = -direction;
      }
      primitives.push(fixedStraight(leadMetres));
      const plan = fitPlanToLength(primitives, length);
      return {
        ...base,
        type,
        radiusMetres: baseRadius,
        repeats: pairs,
        proximity: null,
        plan,
        label: `winding (${pairs} S-pairs, R=${Math.round(baseRadius)} m, ${(
          ((arcLength / baseRadius) * 180) /
          Math.PI
        ).toFixed(0)} deg bends)`,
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
      // A PRONOUNCED BROAD S -- section 5's "broad S-shaped formations".
      //
      // Two opposed sweeps that cancel EXACTLY, specified by ANGLE. Specifying
      // these by length is how the sweeping template once came to turn 7.1
      // radians: 30% of a 20 km cell is 6 km of arc, which at R = 840 m is a
      // loop and a bit, and the curve crossed itself. A sweep is a sweep
      // because of the angle it turns; the length follows from the radius.
      //
      // M1.2 recalibrated the radius DOWNWARD. M1.1 used
      // `HIGH_SPEED_MINIMUM_RADIUS_METRES + up to 2,500`, which at the 500 m/s
      // ceiling meant 5,208 to 7,708 m -- every one of them above the 4,091 m
      // threshold at which road stops reading as curved. So the whole
      // "serpentine" category was measured as effectively straight. At the
      // 300 m/s ceiling the followable minimum is 1,875 m, and a sweep at
      // 1,875 to 3,400 m is both runnable at the cap and unmistakably a curve.
      const radius = HIGH_SPEED_MINIMUM_RADIUS_METRES * (1 + paramUnit * 0.8);
      // The second sweep is slightly broader, so the S is not symmetric.
      const secondRadius = radius * 1.25;
      // Bounded well under a half-turn. Section 5: "a serpentine formation
      // does not need to reverse the player's heading by 180 degrees." A
      // 50-degree sweep at 2,500 m is 2.2 km of arc.
      const maximumAngle = Math.min(SWEEP_MAXIMUM_ANGLE_RADIANS, (length - 2_000) / (radius * 2.3));
      const angle = Math.max(WINDING_MAXIMUM_ANGLE_RADIANS, maximumAngle * (0.6 + paramUnit * 0.4));
      const plan = fitPlanToLength(
        [
          straight(400),
          arc(radius, sign * angle),
          straight(600),
          arc(secondRadius, -sign * angle),
          straight(400),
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
        label: `broad S (R=${Math.round(radius)} m, ${((angle * 180) / Math.PI).toFixed(
          0,
        )} deg each way)`,
      };
    }
    case 'serpentine': {
      // PRONOUNCED SERPENTINE: a run of alternating lobes. Tight enough to
      // demand real steering, and deliberately NOT jumpable across.
      //
      // Two consecutive lobes bend opposite ways, so the entry and exit
      // tangents of a lobe pair come within `2R(1 - cos(theta/2))` of each
      // other. Keeping that above the reachable limit sets a MINIMUM radius
      // for a given lobe angle -- and note which way round that works: a
      // GENTLER lobe needs a LARGER radius to stay out of jump range, because
      // a gentle lobe doubles back less and therefore passes closer to itself.
      //
      // M1.1 used a fixed 1.6 rad (92 degree) lobe. M1.2 turns the lobe angle
      // down to 55-80 degrees, because the owner asked for curves that do not
      // reverse the heading, and derives the radius from whatever angle is
      // chosen rather than from a constant.
      const lobeAngle =
        SERPENTINE_MINIMUM_LOBE_RADIANS +
        paramUnit * (SERPENTINE_MAXIMUM_LOBE_RADIANS - SERPENTINE_MINIMUM_LOBE_RADIANS);
      const approachFactor = 2 * (1 - Math.cos(lobeAngle / 2));
      const minimumRadius = (MAXIMUM_REACHABLE_GAP_METRES + route.roadWidthMetres) / approachFactor;
      const radius = minimumRadius * (1.05 + variantUnit * 0.35);
      const lobeLength = arcTotalLength(radius, lobeAngle);
      const linkLength = 80;
      // EVEN, so the alternating lobes cancel to a net zero turn.
      const repeats = Math.max(
        2,
        2 * Math.floor((length - 2 * lead) / (2 * (lobeLength + linkLength))),
      );
      const primitives: Primitive[] = [straight(lead)];
      for (let i = 0; i < repeats; i += 1) {
        const direction = i % 2 === 0 ? sign : -sign;
        primitives.push(arc(radius, direction * lobeAngle));
        primitives.push(straight(linkLength));
      }
      primitives.push(straight(lead));
      const plan = fitPlanToLength(primitives, length);
      return {
        ...base,
        type,
        radiusMetres: radius,
        repeats,
        proximity: null,
        plan,
        label: `serpentine (${repeats} lobes of ${((lobeAngle * 180) / Math.PI).toFixed(
          0,
        )} deg, R=${Math.round(radius)} m, closest approach ${Math.round(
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
      // D-19: a stack descends by design, and until M1.2 nothing climbed back.
      //
      // Measured over the whole route, the road ended 68.9 km BELOW its
      // starting elevation: about 800 stacks, each dropping two or three deck
      // heights, with no compensation. Every other formation is net-zero in
      // elevation for exactly this reason (and net-zero in heading, for the
      // same reason, which is ADR-0010).
      //
      // The fix is a recovery climb after the stack, sized from the elevation
      // the finished plan actually delivers rather than from the grade its
      // primitives declare -- `planGradeAt` ramps each primitive's grade to
      // zero at both ends, so the two differ by about a ramp's worth per
      // primitive. Building the plan, measuring it, and then setting the
      // recovery grade to cancel what was measured is self-correcting: it
      // stays right if the ramping ever changes.
      const stackPrimitives = (recoveryGrade: number): readonly Primitive[] => {
        const list: Primitive[] = [level(lead)];
        for (let i = 0; i < turns; i += 1) {
          list.push(arc(radius, sign * 2 * Math.PI, -grade));
        }
        list.push(fixedStraight(VERTICAL_STACK_RECOVERY_METRES, recoveryGrade));
        list.push(level(lead));
        return list;
      };
      const descended = planNetElevationMetres(fitPlanToLength(stackPrimitives(0), length));
      // The recovery straight loses a ramp's worth of its own, so solve for the
      // grade that delivers `-descended` over the length it effectively holds.
      const effectiveRecoveryMetres = VERTICAL_STACK_RECOVERY_METRES - 60;
      const recoveryGrade = Math.max(
        -route.maximumGrade,
        Math.min(route.maximumGrade, -descended / effectiveRecoveryMetres),
      );
      const plan = fitPlanToLength(stackPrimitives(recoveryGrade), length);
      const residual = planNetElevationMetres(plan);
      if (Math.abs(residual) > VERTICAL_STACK_RESIDUAL_TOLERANCE_METRES) {
        throw new Error(
          `vertical-stack in cell ${cellIndex} leaves ${residual.toFixed(1)} m of net elevation ` +
            `after its recovery climb (tolerance ${VERTICAL_STACK_RESIDUAL_TOLERANCE_METRES} m). ` +
            'A non-zero net makes the whole route drift; see D-19.',
        );
      }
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
        )} m apart, R=${Math.round(radius)} m, downward only, ${Math.abs(descended).toFixed(
          0,
        )} m recovered)`,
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

/**
 * The road's elevation at a global station, metres above the entrance (M1.2 §8).
 *
 * This is computable in O(1) only because every formation is net-zero in
 * elevation: a cell's profile returns to the grade and the height it started
 * at, so the road's absolute elevation at any CELL BOUNDARY is the entrance's,
 * and the elevation at a station inside a cell is just that cell's profile
 * integrated from its start. Nothing has to be walked from kilometre zero.
 *
 * That property is not free -- it is what D-19 was about. Until M1.2 the
 * `vertical-stack` formation descended without climbing back and the route's
 * elevation drifted 68.9 km below its start, which would have made this
 * function meaningless and an absolute cloud surface impossible.
 *
 * The residual is the integration error of the profile's own net-zero
 * correction, measured at under 300 m over the whole million kilometres and
 * not accumulated here at all (each call integrates one cell from scratch).
 */
export function roadElevationAtStation(
  worldSeedWord: number,
  stationMetres: number,
  route: RouteConfig,
  stepMetres = 20,
): number {
  const cellIndex = cellIndexForStation(stationMetres);
  const formation = cachedFormation(worldSeedWord, cellIndex, route);
  const local = stationMetres - formation.startStationMetres;
  let elevation = 0;
  for (let station = 0; station < local; station += stepMetres) {
    const step = Math.min(stepMetres, local - station);
    elevation += planGradeAt(formation.plan, station + step / 2) * step;
  }
  return elevation;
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
