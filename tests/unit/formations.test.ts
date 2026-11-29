/**
 * M1 generation: the macro trunk, the formation templates, and the properties
 * the shortcut design rests on.
 *
 * The emphasis is deliberate. Most of what went wrong while building this was
 * not a coding error but a GEOMETRIC claim that turned out to be false --
 * "a half-circle of radius R offsets the road by 2R", "offsetting a circle by
 * less than its diameter gives parallel passes", "turning the same way each
 * time steps the road monotonically sideways". Each of those is tested here
 * against a measurement rather than against the formula that produced it.
 */

import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CONFIG,
  DEFAULT_WORLD_SEED,
  PRODUCTION_MAX_RUN_SPEED_METRES_PER_SECOND,
} from '../../src/config/GameConfig.js';
import { hashSeedString } from '../../src/core/Rng.js';
import { maxYawRateRadiansPerSecond } from '../../src/player/PlayerPhysics.js';
import {
  ABSOLUTE_MINIMUM_RADIUS_METRES,
  cellIndexForStation,
  FORMATION_CATEGORY,
  STRETCH_CELLS,
  type FormationCategory,
  curvatureAtStation,
  formationForCell,
  FORMATION_CELL_LENGTH_METRES,
  HIGH_SPEED_MINIMUM_RADIUS_METRES,
  MAX_CELL_BYPASS_FRACTION,
  peakCurvatureBetween,
  pitchAtStation,
  SHORTCUT_BEARING_TYPES,
  YAW_RATE_AT_CAP_RADIANS_PER_SECOND,
} from '../../src/world/Formations.js';
import {
  arc,
  fitPlanToLength,
  fixedStraight,
  planCurvatureAt,
  planNetYawRadians,
  primitiveLateralOffsetMetres,
  straight,
} from '../../src/world/FormationPlan.js';
import {
  REGION_COUNT,
  reservationForStation,
  TRUNK_MAX_HEADING_RADIANS,
  trunkHeadingRadians,
  trunkTurnForCell,
} from '../../src/world/MacroRoute.js';
import { shortcutTierForGap } from '../../src/world/ShortcutTiers.js';

const route = DEFAULT_CONFIG.route;
const seedWord = hashSeedString(DEFAULT_WORLD_SEED);

/** Integrates a plan's curvature into a 2D path. */
function integrate(
  plan: ReturnType<typeof fitPlanToLength>,
  stepMetres = 1,
): { x: number; z: number; yaw: number; s: number }[] {
  const points: { x: number; z: number; yaw: number; s: number }[] = [];
  let x = 0;
  let z = 0;
  let yaw = 0;
  for (let s = 0; s < plan.totalLengthMetres; s += stepMetres) {
    points.push({ x, z, yaw, s });
    x += Math.cos(yaw) * stepMetres;
    z += -Math.sin(yaw) * stepMetres;
    yaw += planCurvatureAt(plan, s + stepMetres / 2) * stepMetres;
  }
  return points;
}

/** Closest approach between points at least `minSeparation` apart in station. */
function closestApproach(
  points: readonly { x: number; z: number; s: number }[],
  minSeparationMetres: number,
): number {
  let best = Number.POSITIVE_INFINITY;
  for (let i = 0; i < points.length; i += 1) {
    for (let j = i + 1; j < points.length; j += 1) {
      const a = points[i];
      const b = points[j];
      if (a === undefined || b === undefined || b.s - a.s < minSeparationMetres) {
        continue;
      }
      best = Math.min(best, Math.hypot(a.x - b.x, a.z - b.z));
    }
  }
  return best;
}

describe('the macro trunk', () => {
  it('stays inside its heading bound everywhere', () => {
    // This is what makes global self-intersection unrepresentable rather than
    // merely unlikely: if the heading never leaves +/-0.33 rad of the trunk
    // axis, every cell advances along that axis, so two cells far apart in
    // route distance are far apart in space.
    for (let cell = 0; cell < 200_000; cell += 37) {
      expect(Math.abs(trunkHeadingRadians(cell))).toBeLessThanOrEqual(
        TRUNK_MAX_HEADING_RADIANS + 1e-12,
      );
    }
  });

  it('asks each cell for a turn small enough to be free', () => {
    // The trunk's turn per cell has to be absorbable by a gentle arc, or the
    // correction would itself become a feature of the road.
    let worst = 0;
    for (let cell = 0; cell < 50_000; cell += 1) {
      worst = Math.max(worst, Math.abs(trunkTurnForCell(cell)));
    }
    // The bound is the sum of the two meanders' derivatives at their steepest:
    // 0.22 * 2*pi / 137 + 0.11 * 2*pi / 331 = 0.01009 + 0.00209 = 0.01218 rad.
    // 0.0122 is that figure, not a round number chosen to pass; at an 8 km
    // correction radius it is a 98 m arc, 0.5% of a cell.
    const analyticBound = (0.22 * 2 * Math.PI) / 137 + (0.11 * 2 * Math.PI) / 331;
    expect(worst).toBeLessThanOrEqual(analyticBound + 1e-9);
    expect(analyticBound).toBeLessThan(0.0122);
  });

  it('never repeats its meander over the route', () => {
    // Two coprime periods, so the trunk does not return to the same heading
    // and slope at the same point and produce visibly repeating geography.
    const first = trunkHeadingRadians(0);
    let repeats = 0;
    for (let cell = 1; cell < 50_000; cell += 1) {
      if (Math.abs(trunkHeadingRadians(cell) - first) < 1e-12) {
        repeats += 1;
      }
    }
    // A handful of coincidental equalities is expected from two sines; a
    // periodic trunk would produce hundreds.
    expect(repeats).toBeLessThan(20);
  });

  it('covers the route with regions', () => {
    expect(REGION_COUNT).toBe(100);
  });
});

describe('formation templates', () => {
  it('every template turns a net zero, before the trunk correction', () => {
    // Asserted through the public builder: a template that does not cancel
    // forces a large trunk correction, and `withTrunkTurn` throws rather than
    // emitting a kilometres-long corrective arc.
    for (let cell = 0; cell < 4_000; cell += 1) {
      const formation = formationForCell(seedWord, cell, route);
      expect(Math.abs(formation.trunkCorrectionRadians ?? 0)).toBeLessThan(0.08);
    }
  });

  it('every formation is exactly one cell long', () => {
    for (let cell = 0; cell < 4_000; cell += 1) {
      const formation = formationForCell(seedWord, cell, route);
      expect(
        Math.abs(formation.plan.totalLengthMetres - FORMATION_CELL_LENGTH_METRES),
      ).toBeLessThan(1);
    }
  });

  it('never emits a radius below the absolute floor', () => {
    for (let cell = 0; cell < 4_000; cell += 1) {
      const formation = formationForCell(seedWord, cell, route);
      expect(formation.radiusMetres).toBeGreaterThanOrEqual(ABSOLUTE_MINIMUM_RADIUS_METRES - 1e-9);
    }
  });

  it('keeps every curvature inside the absolute floor', () => {
    const limit = 1 / ABSOLUTE_MINIMUM_RADIUS_METRES;
    for (let station = 0; station < 40_000_000; station += 9_973) {
      expect(Math.abs(curvatureAtStation(seedWord, station, route))).toBeLessThanOrEqual(
        limit + 1e-9,
      );
    }
  });

  it('keeps every grade inside the configured maximum', () => {
    for (let station = 0; station < 40_000_000; station += 9_973) {
      expect(Math.abs(Math.tan(pitchAtStation(seedWord, station, route)))).toBeLessThanOrEqual(
        route.maximumGrade + 1e-9,
      );
    }
  });

  it('reports the peak curvature in a span exactly, not by sampling', () => {
    // The sampling-based version missed turns shorter than its probe spacing
    // and silently flattened them. Checked against a dense sweep of the same
    // span, which must never find anything higher.
    for (const cell of [4, 9, 17, 23, 41]) {
      const from = cell * FORMATION_CELL_LENGTH_METRES;
      const to = from + 2_000;
      const claimed = peakCurvatureBetween(seedWord, from, to, route);
      let swept = 0;
      for (let station = from; station <= to; station += 0.5) {
        swept = Math.max(swept, Math.abs(curvatureAtStation(seedWord, station, route)));
      }
      expect(claimed).toBeGreaterThanOrEqual(swept - 1e-12);
    }
  });
});

describe('a half-circle turn offsets the road by a MEASURED amount', () => {
  it('is not 2R once the clothoid ramps are applied', () => {
    // The bug this prevents: assuming 2R gave a "13 m gap" whose legs actually
    // overlapped by 5 m, because at R = 12 m the ramps dominate the turn.
    const radius = 12;
    const measured = primitiveLateralOffsetMetres(arc(radius, Math.PI));
    expect(measured).toBeGreaterThan(0);
    // The point is that it DIFFERS from 2R, so the generator must measure.
    expect(Math.abs(measured - 2 * radius)).toBeGreaterThan(0.5);
  });

  it('is monotonic in the radius, which is what lets it be solved', () => {
    let previous = 0;
    for (const radius of [12, 15, 20, 30, 50, 80, 120, 200]) {
      const offset = primitiveLateralOffsetMetres(arc(radius, Math.PI));
      expect(offset).toBeGreaterThan(previous);
      previous = offset;
    }
  });

  it('delivers the gap a shortcut-bearing formation promises', () => {
    // The whole shortcut design rests on this: a formation says "40 m" and the
    // geometry has to be 40 m, not 2R-minus-something.
    let checked = 0;
    for (let cell = 0; cell < 3_000 && checked < 40; cell += 1) {
      const formation = formationForCell(seedWord, cell, route);
      if (
        formation.proximity === null ||
        formation.proximity.axis !== 'horizontal' ||
        !SHORTCUT_BEARING_TYPES.includes(formation.type)
      ) {
        continue;
      }
      checked += 1;
      const offset = primitiveLateralOffsetMetres(arc(formation.radiusMetres, Math.PI));
      const impliedGap = offset - route.roadWidthMetres;
      // Within a tenth of a metre of the claim.
      expect(Math.abs(impliedGap - formation.proximity.gapMetres)).toBeLessThan(0.1);
    }
    expect(checked).toBeGreaterThan(10);
  });
});

describe('switchback geometry', () => {
  it('steps the road monotonically sideways only when the turns ALTERNATE', () => {
    // Measured, because the reasoning is easy to get backwards: the travel
    // direction reverses between legs, so turning the same way each time
    // steps back rather than onward, and legs one and three coincide.
    const build = (alternate: boolean): ReturnType<typeof fitPlanToLength> => {
      const radius = 145;
      const legMetres = 812;
      const primitives = [fixedStraight(legMetres)];
      for (let i = 0; i < 4; i += 1) {
        const direction = alternate ? (i % 2 === 0 ? 1 : -1) : 1;
        primitives.push(arc(radius, direction * Math.PI));
        primitives.push(fixedStraight(legMetres));
      }
      const total = primitives.reduce((sum, p) => sum + p.lengthMetres, 0);
      return fitPlanToLength(primitives, total + 1);
    };

    const alternating = closestApproach(integrate(build(true), 4), 300);
    const sameDirection = closestApproach(integrate(build(false), 4), 300);

    // Alternating keeps the legs roughly 2R apart (measured 249 m at R = 145 m
    // -- a little under 2R because the clothoid ramps change the turn's
    // offset, which is exactly why the generator measures it rather than
    // assuming 2R). Same-direction retraces onto itself.
    expect(alternating).toBeGreaterThan(200);
    expect(sameDirection).toBeLessThan(10);
    // And the two are not merely different, they are different in kind.
    expect(alternating / sameDirection).toBeGreaterThan(20);
  });

  /**
   * 20 seconds, not the default 5. This scans generated cells until it finds 8
   * shortcut-bearing formations and then integrates each at 4 m resolution --
   * 5,000 points per 20 km cell -- and runs a windowed closest-approach over
   * them. It completes in well under a second on an idle machine; the raised
   * budget is headroom for a loaded one, not an expectation. (It timed out at
   * 5 s while a browser suite was running on the same host.)
   */
  it('does not let a generated shortcut formation approach itself closer than its gap', () => {
    let checked = 0;
    for (let cell = 0; cell < 2_000 && checked < 8; cell += 1) {
      const formation = formationForCell(seedWord, cell, route);
      if (formation.type !== 'hairpins' && formation.type !== 'coil-gate') {
        continue;
      }
      checked += 1;
      const points = integrate(formation.plan, 4);
      const approach = closestApproach(points, 300);
      // The closest approach is the intended gap between legs, centre to
      // centre, so it must be at least the promised gap (edge to edge).
      expect(approach).toBeGreaterThan(formation.proximity?.gapMetres ?? 0);
    }
    expect(checked).toBeGreaterThan(3);
  }, 20_000);

  // Same cost profile as the test above, and the same reason for the budget.
  it('keeps a tight formation out of jump range when it is not meant to be jumpable', () => {
    let checked = 0;
    for (let cell = 0; cell < 2_000 && checked < 8; cell += 1) {
      const formation = formationForCell(seedWord, cell, route);
      if (formation.type !== 'coil' && formation.type !== 'serpentine') {
        continue;
      }
      checked += 1;
      expect(formation.proximity).toBeNull();
      const approach = closestApproach(integrate(formation.plan, 8), 300);
      const gap = approach - route.roadWidthMetres;
      // Wider than any tier claims is reachable.
      expect(shortcutTierForGap(gap)).toBeNull();
    }
    expect(checked).toBeGreaterThan(3);
  }, 20_000);
});

describe('geometry calibrated to the speed cap', () => {
  it('derives the high-speed radius from the same steering model the player uses', () => {
    // `Formations` duplicates the yaw-rate formula to avoid depending on the
    // player module (the dependency arrow points rendering -> world, and world
    // must not reach into player). Asserting the two agree is what makes the
    // duplication safe.
    const fromPlayer = maxYawRateRadiansPerSecond(
      PRODUCTION_MAX_RUN_SPEED_METRES_PER_SECOND,
      DEFAULT_CONFIG.movement,
      PRODUCTION_MAX_RUN_SPEED_METRES_PER_SECOND,
    );
    expect(YAW_RATE_AT_CAP_RADIANS_PER_SECOND).toBeCloseTo(fromPlayer, 9);
  });

  it('makes high-speed road followable with authority to spare', () => {
    // A third of the available authority at the cap, leaving two thirds to
    // correct a drift. That fraction is the derivation of
    // HIGH_SPEED_MINIMUM_RADIUS_METRES, so this asserts the two agree.
    const requiredYawRate =
      PRODUCTION_MAX_RUN_SPEED_METRES_PER_SECOND / HIGH_SPEED_MINIMUM_RADIUS_METRES;
    expect(requiredYawRate).toBeLessThanOrEqual(YAW_RATE_AT_CAP_RADIANS_PER_SECOND / 3 + 1e-6);
  });

  it('makes the tightest hairpin unfollowable at running speed, on purpose', () => {
    // Section 8 asks that players "occasionally need to release Shift and slow
    // down". At the 12 m floor the road cannot be followed at 30 m/s at all.
    const requiredAt30 = 30 / ABSOLUTE_MINIMUM_RADIUS_METRES;
    const availableAt30 = maxYawRateRadiansPerSecond(30, DEFAULT_CONFIG.movement, 30);
    expect(requiredAt30).toBeGreaterThan(availableAt30);

    // And walkable, so a beginner shortcut can be reached on foot.
    const requiredAt8 = 8 / ABSOLUTE_MINIMUM_RADIUS_METRES;
    const availableAt8 = maxYawRateRadiansPerSecond(8, DEFAULT_CONFIG.movement, 30);
    expect(requiredAt8).toBeLessThan(availableAt8);
  });
});

describe('shortcut budget', () => {
  it('keeps every cell inside the bypass bound', () => {
    for (let cell = 0; cell < 20_000; cell += 7) {
      const formation = formationForCell(seedWord, cell, route);
      if (formation.proximity === null) {
        continue;
      }
      const bypassable =
        formation.proximity.opportunities * formation.proximity.routeSeparationMetres;
      expect(bypassable / FORMATION_CELL_LENGTH_METRES).toBeLessThanOrEqual(
        MAX_CELL_BYPASS_FRACTION,
      );
    }
  });

  it('leaves the overwhelming majority of the route unbypassable', () => {
    let bypassable = 0;
    const cells = 20_000;
    for (let cell = 0; cell < cells; cell += 1) {
      const formation = formationForCell(seedWord, cell, route);
      if (formation.proximity !== null) {
        bypassable += formation.proximity.opportunities * formation.proximity.routeSeparationMetres;
      }
    }
    const fraction = bypassable / (cells * FORMATION_CELL_LENGTH_METRES);
    // The pilgrimage has to survive the shortcuts. Measured at about 1%; the
    // bound is set well above that so a parameter change shows up as a failure
    // rather than as a quietly skippable route.
    expect(fraction).toBeLessThan(0.05);
    // And shortcuts must actually exist -- a route with none would also pass a
    // one-sided bound.
    expect(fraction).toBeGreaterThan(0.001);
  });
});

describe('landmark reservations', () => {
  it('reserves the entrance, the palace site and the endpoint', () => {
    expect(reservationForStation(0)?.id).toBe('entrance');
    expect(reservationForStation(400_000_000)?.id).toBe('princess-snake');
    expect(reservationForStation(999_999_000)?.id).toBe('endpoint');
    expect(reservationForStation(200_000_000)).toBeNull();
  });

  it('generates reserved spans as reserved formations', () => {
    for (const station of [0, 10_000, 400_000_000, 400_020_000, 999_990_000]) {
      const formation = formationForCell(seedWord, cellIndexForStation(station), route);
      expect(formation.type).toBe('reserved');
    }
  });

  it('keeps a reserved span gentle enough to attach handcrafted content to', () => {
    const formation = formationForCell(seedWord, 0, route);
    // Followable at the cap with 2% of the available steering authority.
    const requiredYawRate = 100 / formation.radiusMetres;
    expect(requiredYawRate).toBeLessThan(YAW_RATE_AT_CAP_RADIANS_PER_SECOND * 0.05);
  });
});

describe('fitPlanToLength', () => {
  it('refuses to emit a formation longer than its cell', () => {
    // Returning an oversized plan silently broke the cell addressing and put a
    // curvature kink at the boundary, in the one place the architecture
    // promises there are none.
    expect(() => fitPlanToLength([arc(5_000, Math.PI), straight(100)], 1_000)).toThrow(
      /does not fit its cell/,
    );
  });

  it('leaves fixed straights alone and puts the slack in flexible ones', () => {
    const plan = fitPlanToLength([fixedStraight(100), straight(0), fixedStraight(100)], 5_000);
    const lengths = plan.primitives.map((primitive) => primitive.lengthMetres);
    expect(lengths[0]).toBe(100);
    expect(lengths[2]).toBe(100);
    expect(lengths[1]).toBeCloseTo(4_800, 6);
  });

  it('refuses an arc that turns more than a full circle', () => {
    expect(() => arc(840, 7.1)).toThrow(/crosses itself/);
  });

  it('turns exactly the angle asked for, ramps included', () => {
    for (const [radius, angle] of [
      [12, Math.PI],
      [145, Math.PI],
      [800, 1.4],
      [20_000, 0.2],
    ] as const) {
      const plan = fitPlanToLength([arc(radius, angle)], Math.PI * radius * 2 + 400);
      expect(planNetYawRadians(plan)).toBeCloseTo(angle, 9);
    }
  });
});

describe('M1.2 terrain distribution (section 5)', () => {
  it('lands within two points of every target category share', () => {
    // Section 5's experimental targets. Measured over all 50,000 cells, which
    // is exact -- no chunk is built. Two points of slack, because the targets
    // are reached by weighting hashed choices rather than by construction, and
    // a tighter bound would be asserting the hash rather than the design.
    const targets: ReadonlyArray<readonly [FormationCategory, number]> = [
      ['straightaway', 0.15],
      ['winding', 0.3],
      ['rolling', 0.3],
      ['serpentine', 0.2],
      // The brief gives tight and exceptional a combined 5%; they are separate
      // categories here, so each is asserted against its own share of it.
      ['tight', 0.035],
      ['exceptional', 0.015],
    ];
    const cellCount = 50_000;
    const counts = new Map<FormationCategory, number>();
    for (let cell = 0; cell < cellCount; cell += 1) {
      const category = FORMATION_CATEGORY[formationForCell(seedWord, cell, route).type];
      counts.set(category, (counts.get(category) ?? 0) + 1);
    }
    for (const [category, target] of targets) {
      const share = (counts.get(category) ?? 0) / cellCount;
      expect(Math.abs(share - target), `${category} share ${share.toFixed(3)}`).toBeLessThan(0.02);
    }
  });

  it('keeps a category for several cells at a time, not a few seconds', () => {
    // Section 5: "Avoid alternating terrain types every few seconds." The
    // stretch layer fixes a category for four cells (80 km), so the median run
    // must be at least that.
    let runs = 0;
    let current: FormationCategory | null = null;
    let runLength = 0;
    const lengths: number[] = [];
    for (let cell = 0; cell < 4_000; cell += 1) {
      const category = FORMATION_CATEGORY[formationForCell(seedWord, cell, route).type];
      if (category === current) {
        runLength += 1;
      } else {
        if (current !== null) {
          lengths.push(runLength);
          runs += 1;
        }
        current = category;
        runLength = 1;
      }
    }
    lengths.sort((a, b) => a - b);
    const median = lengths[Math.floor(lengths.length / 2)] ?? 0;
    expect(runs).toBeGreaterThan(50);
    expect(median).toBeGreaterThanOrEqual(STRETCH_CELLS);
  });

  it('gives rolling terrain gentle grades and no launch ramps', () => {
    // Section 5 forbids "abrupt launch ramps". The binding quantity is the
    // rate of change of grade: a crest throws the character off when the road
    // falls away faster than gravity holds it, which needs a vertical radius
    // below `v^2 / g`. At the cap that is 500^2 / 22 = 11,364 m, and the
    // transition ramp is 60 m, so the grade step must stay under
    // `60 * 22 / 500^2 = 0.0053`... which is unbuildable. Rolling terrain
    // therefore uses LONG grade primitives: the assertion is that each one is
    // long enough that its crest radius is safe.
    let checked = 0;
    for (let cell = 2; cell < 2_000 && checked < 20; cell += 1) {
      const formation = formationForCell(seedWord, cell, route);
      if (formation.type !== 'rolling') {
        continue;
      }
      checked += 1;
      for (const primitive of formation.plan.primitives) {
        if (primitive.grade === 0) {
          continue;
        }
        expect(Math.abs(primitive.grade)).toBeLessThanOrEqual(
          DEFAULT_CONFIG.route.maximumGrade + 1e-9,
        );
        // Long enough that the grade is reached gradually.
        expect(primitive.lengthMetres).toBeGreaterThan(1_000);
      }
    }
    expect(checked).toBeGreaterThan(5);
  });

  it('puts most of the route at a radius runnable at the speed cap', () => {
    let runnable = 0;
    const cells = 4_000;
    for (let cell = 0; cell < cells; cell += 1) {
      if (
        formationForCell(seedWord, cell, route).radiusMetres >= HIGH_SPEED_MINIMUM_RADIUS_METRES
      ) {
        runnable += 1;
      }
    }
    // Measured at 72%. The bound is loose because the exact share is a
    // consequence of the category weights, not a design target in itself --
    // what matters is that a majority of the road supports the cap and a
    // minority deliberately does not.
    const share = runnable / cells;
    expect(share).toBeGreaterThan(0.5);
    expect(share).toBeLessThan(0.95);
  });
});
