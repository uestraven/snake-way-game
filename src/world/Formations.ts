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

import type { RouteConfig } from '../config/GameConfig.js';
import { hashUnitScalar } from '../core/Rng.js';
import {
  regionForStation,
  reservationForStation,
  reservationMinimumCurveRadiusMetres,
  type RegionDensity,
} from './MacroRoute.js';
import {
  arc,
  arcOverLength,
  arcTotalLength,
  fitPlanToLength,
  planCurvatureAt,
  planGradeAt,
  straight,
  type FormationPlan,
  type Primitive,
} from './FormationPlan.js';
import { MAXIMUM_REACHABLE_GAP_METRES, SHORTCUT_TIERS } from './ShortcutTiers.js';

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
  | 'sweeping'
  | 'serpentine'
  | 'coil'
  | 'coil-gate'
  | 'vertical-stack'
  | 'hairpins'
  | 'reserved';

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
 *  - `coil`, `serpentine` and `vertical-stack` are TIGHT. They make the road
 *    look and feel like Snake Way and they demand real steering, and their
 *    geometry is deliberately kept with every non-adjacent approach wider
 *    than any jump can cross.
 *  - `coil-gate` and `hairpins` are SHORTCUT-BEARING. They place a small,
 *    bounded number of tier-sized gaps.
 *
 * A player therefore meets tight, demanding road often and a genuine shortcut
 * occasionally, rather than a continuous ladder.
 */
export const SHORTCUT_BEARING_TYPES: readonly FormationType[] = ['coil-gate', 'hairpins'];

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
 * Duplicating the formula rather than importing `maxYawRateRadiansPerSecond`
 * keeps the generator free of a dependency on the player module (the
 * dependency arrow in CLAUDE.md section 10 points rendering -> world, and
 * world must not depend on player). The two are asserted equal in
 * `tests/unit/formations.test.ts`.
 */
export const YAW_RATE_AT_CAP_RADIANS_PER_SECOND = 2.4 * 0.45;

/**
 * Minimum radius for road intended to be run at the 100 m/s cap.
 *
 * `fraction = 0.12` means a sweeping curve demands an eighth of the available
 * steering, so the road is comfortable at the cap and leaves room to correct a
 * drift. 100 / (1.08 * 0.12) = 772 m.
 */
export const HIGH_SPEED_MINIMUM_RADIUS_METRES = Math.round(
  followableRadiusMetres(100, YAW_RATE_AT_CAP_RADIANS_PER_SECOND, 0.12),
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
 * Hairpins live here. A 20 m radius needs 5 rad/s at 100 m/s and 1.5 rad/s at
 * 30 m/s, so it is **not followable at the cap at all** -- it must be walked
 * or run slowly, or jumped across. That is the intent, and it is safe because
 * every tight formation has a curvature lead-in ramp (see `rampEnvelope`) and
 * because braking from the cap takes 0.7 s, about 35 m, against 4 km of
 * visibility.
 */
export const ABSOLUTE_MINIMUM_RADIUS_METRES = 20;

// ---------------------------------------------------------------------------
// Formation selection
// ---------------------------------------------------------------------------

/** Formation weights per region density. Sums to 1 within each row. */
const DENSITY_WEIGHTS: Record<RegionDensity, ReadonlyArray<readonly [FormationType, number]>> = {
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

function pickWeighted(
  unit: number,
  weights: ReadonlyArray<readonly [FormationType, number]>,
): FormationType {
  let cumulative = 0;
  for (const [type, weight] of weights) {
    cumulative += weight;
    if (unit < cumulative) {
      return type;
    }
  }
  const last = weights[weights.length - 1];
  return last === undefined ? 'sweeping' : last[0];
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
    return { ...reserved, label: `reserved (${reservation.id})` };
  }

  const typeUnit = hashUnitScalar(worldSeedWord, cellIndex, PURPOSE_FORMATION_TYPE);
  const paramUnit = hashUnitScalar(worldSeedWord, cellIndex, PURPOSE_FORMATION_PARAMS);
  const signUnit = hashUnitScalar(worldSeedWord, cellIndex, PURPOSE_FORMATION_SIGN);
  const variantUnit = hashUnitScalar(worldSeedWord, cellIndex, PURPOSE_FORMATION_VARIANT);
  const type = pickWeighted(typeUnit, DENSITY_WEIGHTS[region.density]);
  const sign = signUnit < 0.5 ? -1 : 1;

  // Elevation drifts toward the macro region's band. The grade is small and
  // signed by which side of its band the formation starts on, so the road
  // trends back toward the band rather than wandering without bound.
  const pitchUnit = hashUnitScalar(worldSeedWord, cellIndex, PURPOSE_FORMATION_PITCH);
  const elevationGrade = (pitchUnit * 2 - 1) * route.maximumGrade * 0.5;

  return buildFormation({
    cellIndex,
    type,
    sign,
    paramUnit,
    variantUnit,
    startStation,
    route,
    elevationGrade,
  });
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
      const plan = fitPlanToLength(
        [level(length * 0.35), arcOverLength(radius, length * 0.3, sign), level(length * 0.35)],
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
    case 'straightaway': {
      // A very long radius, so the road leans rather than running ruler
      // straight. Specified by LENGTH, not angle: at R = 31 km an angle of
      // 0.78 rad is a 24 km arc, which does not fit in a 20 km cell.
      const radius = 8_000 + paramUnit * 24_000;
      const driftLength = length * 0.45;
      const plan = fitPlanToLength(
        [
          level(length * 0.2),
          arcOverLength(radius, driftLength, sign, elevationGrade),
          level(length * 0.2),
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
      // Two opposed sweeps sized by length, so a large radius cannot produce
      // an arc longer than the cell.
      const firstLength = length * 0.3;
      const secondLength = length * 0.2;
      const plan = fitPlanToLength(
        [
          level(400),
          arcOverLength(radius, firstLength, sign, elevationGrade),
          level(600),
          arcOverLength(radius * 1.3, secondLength, -sign),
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
      const repeats = Math.max(
        2,
        Math.floor((length - 2 * TIGHT_FORMATION_LEAD_METRES) / (lobeLength + linkLength)),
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
      // TIGHT, NOT JUMPABLE. Visually this is the formation that makes the
      // road read as Snake Way -- a stack of near-closed turns -- and it is
      // demanding to run at speed. Passes are deliberately separated by more
      // than any measured jump can cross, so the coil must be run, not
      // laddered.
      const radius = TIGHT_MINIMUM_RADIUS_METRES + paramUnit * 150;
      const separation = MAXIMUM_REACHABLE_GAP_METRES + 20 + paramUnit * 180;
      const turnLength = arcTotalLength(radius, 2 * Math.PI);
      const turns = Math.max(
        2,
        Math.floor((length - 2 * TIGHT_FORMATION_LEAD_METRES) / (turnLength + separation)),
      );
      const primitives = [level(lead)];
      for (let i = 0; i < turns; i += 1) {
        primitives.push(arc(radius, sign * 2 * Math.PI, elevationGrade));
        primitives.push(level(separation));
      }
      primitives.push(level(lead));
      const plan = fitPlanToLength(primitives, length);
      return {
        ...base,
        type,
        radiusMetres: radius,
        repeats: turns,
        proximity: null,
        plan,
        label: `coil (${turns} turns, R=${Math.round(radius)} m, passes ${Math.round(
          separation,
        )} m apart -- not jumpable)`,
      };
    }
    case 'coil-gate': {
      // SHORTCUT-BEARING, and bounded. The gap is the INPUT: a full circle
      // returns to its own start, so a straight of length `gap + roadWidth`
      // inserted before the next circle offsets that pass by exactly that
      // much. Nothing is measured after the fact and nothing can drift.
      //
      // Turn count is capped at three, so at most two gaps exist and the
      // bypassable distance stays inside MAX_CELL_BYPASS_FRACTION.
      const tier = SHORTCUT_TIERS[Math.min(SHORTCUT_TIERS.length - 1, Math.floor(paramUnit * 5))];
      // Anywhere in the tier's band, not its midpoint, and kept clear of the
      // band edges so a gap is never ambiguous between two tiers.
      const gap =
        tier === undefined
          ? 40
          : tier.minimumGapMetres +
            (0.15 + variantUnit * 0.7) * (tier.maximumGapMetres - tier.minimumGapMetres);
      const centreSeparation = gap + route.roadWidthMetres;
      const radius = TIGHT_MINIMUM_RADIUS_METRES + paramUnit * 120;
      const turnLength = arcTotalLength(radius, 2 * Math.PI);
      const turns = 2 + (variantUnit > 0.5 ? 1 : 0);
      const primitives = [level(lead)];
      for (let i = 0; i < turns; i += 1) {
        primitives.push(arc(radius, sign * 2 * Math.PI, elevationGrade));
        primitives.push(level(centreSeparation));
      }
      primitives.push(level(lead));
      const plan = fitPlanToLength(primitives, length);
      return {
        ...base,
        type,
        radiusMetres: radius,
        repeats: turns,
        proximity: {
          gapMetres: gap,
          axis: 'horizontal',
          routeSeparationMetres: turnLength + centreSeparation,
          opportunities: turns - 1,
        },
        plan,
        label: `coil gate (${turns} turns, R=${Math.round(radius)} m, ${Math.round(
          gap,
        )} m between passes, ${tier?.id ?? 'unknown'} tier)`,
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
      // A half-circle of radius R puts its two legs exactly 2R apart.
      const tier = SHORTCUT_TIERS[Math.min(2, Math.floor(paramUnit * 3))];
      const gap =
        tier === undefined
          ? 30
          : tier.minimumGapMetres +
            (0.15 + variantUnit * 0.7) * (tier.maximumGapMetres - tier.minimumGapMetres);
      const radius = Math.max(ABSOLUTE_MINIMUM_RADIUS_METRES, (gap + route.roadWidthMetres) / 2);
      const repeats = 2 + Math.floor(variantUnit * 3);
      const primitives = [level(lead)];
      for (let i = 0; i < repeats; i += 1) {
        const direction = i % 2 === 0 ? sign : -sign;
        primitives.push(arc(radius, direction * Math.PI, elevationGrade));
        primitives.push(level(lead));
      }
      const plan = fitPlanToLength(primitives, length);
      // A half-circle is pi*R metres, so even four of them at R = 45 m is
      // under 600 m of the 20 km cell: hairpin shortcuts are frequent but
      // individually tiny, which is the opposite trade-off from a coil gate.
      return {
        ...base,
        type,
        radiusMetres: radius,
        repeats,
        proximity: {
          gapMetres: 2 * radius - route.roadWidthMetres,
          axis: 'horizontal',
          // Jumping across skips the half-circle only.
          routeSeparationMetres: Math.PI * radius,
          opportunities: repeats,
        },
        plan,
        label: `hairpins (${repeats} turns, R=${Math.round(radius)} m, ${Math.round(
          2 * radius - route.roadWidthMetres,
        )} m across)`,
      };
    }
  }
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

/** The formation covering a station. Convenience wrapper. */
export function formationForStation(
  worldSeedWord: number,
  stationMetres: number,
  route: RouteConfig,
): Formation {
  return cachedFormation(worldSeedWord, cellIndexForStation(stationMetres), route);
}
