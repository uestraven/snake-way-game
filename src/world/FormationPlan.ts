/**
 * A formation expressed as a sequence of geometric primitives.
 *
 * Why primitives rather than an analytic curvature expression
 * -----------------------------------------------------------
 * The first M1 attempt defined each formation as a closed-form curvature
 * function of the cell-local station -- a sine for a serpentine, a fraction of
 * the cell for a hairpin's turn. Two bugs fell straight out of it, and both
 * were the same mistake:
 *
 *  - a hairpin's turn was given a third of each repeat's *length*, but a
 *    half-circle of radius R is exactly `pi * R` metres long. At R = 22 m the
 *    template handed the turn 2,267 m and it turned 103 radians instead of pi;
 *  - a serpentine's curvature amplitude `1/R` was paired with an unrelated
 *    wavelength, and the yaw amplitude of a sinusoidal curvature is
 *    `(1/R) * (lambda / pi)`, so three lobes over 20 km turned 11 radians per
 *    half-lobe rather than the intended one or two.
 *
 * The mistake was specifying curvature and hoping the resulting *shape* came
 * out right. Road geometry is specified the other way around, and has been
 * since railways: tangents, circular arcs, and transition spirals between
 * them. A primitive says "turn pi radians at radius R", which is 'pi * R'
 * metres long whatever R is, so a hairpin cannot silently become a coil.
 *
 * This also makes proximity provable rather than hoped for. A full circle
 * returns to its own start; inserting a straight of length `g` before the next
 * circle displaces it by exactly `g`. So a coil's passes are `g` apart by
 * construction, and the number is an input to the generator rather than a
 * measurement taken afterwards.
 *
 * Continuity
 * ----------
 * Curvature must be continuous (CLAUDE.md: the road has no kinks, and a
 * curvature step makes the Frenet frame jump). Each arc therefore carries a
 * transition ramp at both ends over which curvature rises linearly from zero
 * -- a clothoid. The constant-curvature middle is shortened so the total turn
 * is still exactly the requested angle: each ramp of length `L` at curvature
 * `k` contributes `k * L / 2`, so the middle holds `R * theta - L`.
 */

export type PrimitiveKind = 'straight' | 'arc';

export interface Primitive {
  readonly kind: PrimitiveKind;
  /** Arc length of this primitive, metres. */
  readonly lengthMetres: number;
  /**
   * Signed curvature of the constant-curvature middle, 1/metres.
   * Zero for a straight.
   */
  readonly curvature: number;
  /** Length of the curvature ramp at each end, metres. */
  readonly rampMetres: number;
  /** Signed grade (dy/ds) held across this primitive. */
  readonly grade: number;
}

export interface FormationPlan {
  readonly primitives: readonly Primitive[];
  /** Cumulative end station of each primitive, metres from the plan's start. */
  readonly ends: readonly number[];
  readonly totalLengthMetres: number;
}

export function straight(lengthMetres: number, grade = 0): Primitive {
  return {
    kind: 'straight',
    lengthMetres: Math.max(0, lengthMetres),
    curvature: 0,
    rampMetres: 0,
    grade,
  };
}

/**
 * Longest curvature transition, metres.
 *
 * A transition only has to be long enough that the curvature change is not
 * visible as a kink and the Frenet frame does not jump; 150 m at 100 m/s is a
 * second and a half of road. Capping it by a FRACTION OF THE RADIUS instead,
 * as the first version did, scaled the transition with the radius and made a
 * gentle drift arc enormous: a 0.78 rad turn at R = 31 km got an 8,050 m ramp
 * at each end and came out 32,197 m long -- inside a 20,000 m cell.
 */
const MAX_RAMP_METRES = 150;

/**
 * An arc that turns exactly `angleRadians` at radius `radiusMetres`.
 *
 * The ramp is capped at a third of the arc so that a very tight arc still has
 * a constant-curvature middle rather than being all transition, and at
 * `MAX_RAMP_METRES` so that a very gentle one does not become mostly ramp.
 */
/**
 * Arc length an `arc()` primitive will actually occupy, metres.
 *
 * NOT `R * theta`. The ramps keep the turn angle exact, which costs length:
 * the constant-curvature middle holds `R*theta - ramp` and there are two
 * ramps, so the total is `R*theta + ramp`. Formation builders must size their
 * repeat counts with this, not with `R * theta` -- sizing with `R * theta` is
 * what made a serpentine plan 25,142 m long inside a 20,000 m cell.
 */
export function arcTotalLength(radiusMetres: number, angleRadians: number): number {
  return arc(radiusMetres, angleRadians).lengthMetres;
}

export function arc(radiusMetres: number, angleRadians: number, grade = 0): Primitive {
  const radius = Math.max(1, radiusMetres);
  const angle = angleRadians;
  const length = radius * Math.abs(angle);
  const ramp = Math.min(length / 3, MAX_RAMP_METRES);
  // Each ramp contributes k*ramp/2 of turn; the middle must supply the rest.
  // Solving `k*(middle + ramp) = angle` for the middle keeps the turn exact.
  const curvature = Math.sign(angle) / radius;
  const middle = Math.abs(angle) * radius - ramp;
  return {
    kind: 'arc',
    lengthMetres: middle + 2 * ramp,
    curvature,
    rampMetres: ramp,
    grade,
  };
}

/**
 * An arc that occupies approximately `lengthMetres` of arc at `radiusMetres`.
 *
 * For gentle drift the natural specification is "lean this way for two
 * kilometres", not "turn 0.78 radians" -- the angle is then whatever the
 * radius implies. Specifying such an arc by angle is how the straightaway
 * template produced a 32 km primitive.
 */
export function arcOverLength(
  radiusMetres: number,
  lengthMetres: number,
  sign: number,
  grade = 0,
): Primitive {
  const radius = Math.max(1, radiusMetres);
  const angle = (Math.max(0, lengthMetres) / radius) * Math.sign(sign || 1);
  return arc(radius, angle, grade);
}

export function planOf(primitives: readonly Primitive[]): FormationPlan {
  const ends: number[] = [];
  let total = 0;
  for (const primitive of primitives) {
    total += primitive.lengthMetres;
    ends.push(total);
  }
  return { primitives, ends, totalLengthMetres: total };
}

/**
 * Scales a plan to exactly `targetLengthMetres` by adjusting straights only.
 *
 * Arcs must keep their length, because their length *is* their turn angle.
 * Straights are free, so the plan is padded or trimmed there.
 *
 * Throws if the arcs alone already exceed the target. An earlier version
 * returned the oversized plan unchanged, which silently broke the cell
 * addressing: a formation longer than its cell gets evaluated past its end,
 * the next cell starts regardless, and the curvature jumps from mid-arc to
 * zero at the boundary -- a kink, in the one place the architecture promises
 * there are none. A formation that does not fit is a bug in the builder's
 * repeat count, so it fails loudly.
 */
export function fitPlanToLength(
  primitives: readonly Primitive[],
  targetLengthMetres: number,
): FormationPlan {
  const arcLength = primitives
    .filter((primitive) => primitive.kind === 'arc')
    .reduce((sum, primitive) => sum + primitive.lengthMetres, 0);
  const straights = primitives.filter((primitive) => primitive.kind === 'straight');
  const straightLength = straights.reduce((sum, primitive) => sum + primitive.lengthMetres, 0);
  const available = targetLengthMetres - arcLength;

  if (available < 0) {
    throw new Error(
      `formation does not fit its cell: arcs total ${arcLength.toFixed(
        1,
      )} m, cell is ${targetLengthMetres} m. Reduce the repeat count (size it with arcTotalLength, not R*theta).`,
    );
  }
  if (straights.length === 0) {
    return planOf(primitives);
  }

  const scale = straightLength > 0 ? available / straightLength : 0;
  const fitted = primitives.map((primitive) =>
    primitive.kind === 'straight'
      ? {
          ...primitive,
          lengthMetres:
            straightLength > 0
              ? primitive.lengthMetres * scale
              : available / Math.max(1, straights.length),
        }
      : primitive,
  );
  return planOf(fitted);
}

function primitiveIndexAt(plan: FormationPlan, localStationMetres: number): number {
  const { ends } = plan;
  let low = 0;
  let high = ends.length - 1;
  while (low < high) {
    const mid = (low + high) >> 1;
    const end = ends[mid];
    if (end === undefined || localStationMetres < end) {
      high = mid;
    } else {
      low = mid + 1;
    }
  }
  return low;
}

/** Signed curvature at a station within the plan, with ramps applied. */
export function planCurvatureAt(plan: FormationPlan, localStationMetres: number): number {
  if (plan.primitives.length === 0) {
    return 0;
  }
  const index = primitiveIndexAt(plan, localStationMetres);
  const primitive = plan.primitives[index];
  if (primitive === undefined) {
    return 0;
  }
  if (primitive.kind === 'straight' || primitive.curvature === 0) {
    return 0;
  }
  const start = index === 0 ? 0 : (plan.ends[index - 1] ?? 0);
  const within = localStationMetres - start;
  const ramp = primitive.rampMetres;
  if (ramp <= 0) {
    return primitive.curvature;
  }
  if (within < ramp) {
    return primitive.curvature * (within / ramp);
  }
  const fromEnd = primitive.lengthMetres - within;
  if (fromEnd < ramp) {
    return primitive.curvature * Math.max(0, fromEnd / ramp);
  }
  return primitive.curvature;
}

/** Grade at a station within the plan, ramped the same way. */
export function planGradeAt(plan: FormationPlan, localStationMetres: number): number {
  if (plan.primitives.length === 0) {
    return 0;
  }
  const index = primitiveIndexAt(plan, localStationMetres);
  const primitive = plan.primitives[index];
  if (primitive === undefined || primitive.grade === 0) {
    return 0;
  }
  const start = index === 0 ? 0 : (plan.ends[index - 1] ?? 0);
  const within = localStationMetres - start;
  // Grade transitions over a fixed 60 m so elevation changes are never a step.
  const ramp = Math.min(60, primitive.lengthMetres / 2);
  if (ramp <= 0) {
    return primitive.grade;
  }
  if (within < ramp) {
    return primitive.grade * (within / ramp);
  }
  const fromEnd = primitive.lengthMetres - within;
  if (fromEnd < ramp) {
    return primitive.grade * Math.max(0, fromEnd / ramp);
  }
  return primitive.grade;
}

/** Total absolute yaw the plan turns, radians. Exact. */
export function planAbsoluteYawRadians(plan: FormationPlan): number {
  let total = 0;
  for (const primitive of plan.primitives) {
    if (primitive.kind !== 'arc') {
      continue;
    }
    const middle = primitive.lengthMetres - 2 * primitive.rampMetres;
    total += Math.abs(primitive.curvature) * (middle + primitive.rampMetres);
  }
  return total;
}
