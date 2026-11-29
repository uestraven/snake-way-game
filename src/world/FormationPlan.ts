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

export type PrimitiveKind = 'straight' | 'arc' | 'spiral';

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
  /** Spiral only: radius at the primitive's start, metres. */
  readonly startRadiusMetres?: number;
  /** Spiral only: radius growth per radian of turn, metres. */
  readonly growthPerRadian?: number;
  /** Spiral only: total turn, radians (signed). */
  readonly totalAngleRadians?: number;
  /**
   * Straight only: whether `fitPlanToLength` may change this length.
   *
   * Defaults to true, because the whole point of a straight is that its length
   * is free. A formation pins a straight when its length is load-bearing --
   * a coil's approach stub is 100 m because a longer one gets swept over by
   * the coil's outer passes, and leaving it flexible silently scaled it back
   * to 1,990 m and reinstated the intersection it was added to fix.
   */
  readonly flexible?: boolean;
}

/** A straight whose length `fitPlanToLength` must not change. */
export function fixedStraight(lengthMetres: number, grade = 0): Primitive {
  return { ...straight(lengthMetres, grade), flexible: false };
}

/**
 * A zero-length flexible straight that absorbs a cell's spare length.
 *
 * Placed where the slack is geometrically safe. For a coil that is AFTER the
 * spiral: a line leaving the outermost pass tangentially stays outside every
 * inner pass, so it cannot cross the coil however long it is.
 */
export function filler(grade = 0): Primitive {
  return straight(0, grade);
}

/**
 * An Archimedean spiral: `r = r0 + b * theta`.
 *
 * This primitive exists because a coil built from constant-radius quarter arcs
 * of increasing radius is NOT a spiral. Each quarter has its own centre of
 * curvature, and the centre jumps at every step, so the curve drifts instead
 * of expanding concentrically: consecutive passes end up nearly touching on
 * one side and twice the intended distance apart on the other. The manifest
 * build found exactly that -- coil-on-coil overlaps of -9 m inside a formation
 * whose passes were supposed to be 276 m apart.
 *
 * The real thing has a closed form, which is what makes it usable here. Arc
 * length satisfies `s = r0*theta + b*theta^2/2`, so inverting gives
 * `theta(s) = (-r0 + sqrt(r0^2 + 2*b*s)) / b` and therefore
 * `curvature(s) = 1 / sqrt(r0^2 + 2*b*s)`. No integration, no discretisation,
 * and the radial separation between consecutive turns is exactly `2*pi*b`
 * everywhere -- which is the property the whole shortcut design rests on.
 */
export function spiral(options: {
  readonly startRadiusMetres: number;
  readonly separationPerTurnMetres: number;
  readonly turns: number;
  readonly sign: number;
  readonly grade?: number;
}): Primitive {
  const r0 = Math.max(1, options.startRadiusMetres);
  const b = options.separationPerTurnMetres / (2 * Math.PI);
  const wantedTurn = 2 * Math.PI * Math.max(0, options.turns);
  const sign = Math.sign(options.sign || 1);

  // Turn slightly MORE than the whole turns wanted, so that after the ramps
  // give back `kappa * ramp / 2` at each end the NET turn is exactly whole
  // turns -- which is zero as a heading, which is what the macro trunk needs.
  // `arc()` does the same thing by shortening its constant-curvature middle.
  // Three fixed-point iterations: the loss depends on the end radius, which
  // depends on the length, which depends on the angle.
  let theta = wantedTurn;
  let length = r0 * theta + (b * theta * theta) / 2;
  for (let iteration = 0; iteration < 3; iteration += 1) {
    const ramp = Math.min(length / 3, MAX_RAMP_METRES);
    const endRadius = Math.sqrt(r0 * r0 + 2 * b * length);
    const loss = (ramp / 2) * (1 / r0 + 1 / endRadius);
    theta = wantedTurn + loss;
    length = r0 * theta + (b * theta * theta) / 2;
  }
  return {
    kind: 'spiral',
    lengthMetres: length,
    curvature: sign / r0,
    // Ramp in and out so the curvature is continuous with the straights at
    // either end, same as an arc.
    rampMetres: Math.min(length / 3, MAX_RAMP_METRES),
    grade: options.grade ?? 0,
    startRadiusMetres: r0,
    growthPerRadian: b,
    totalAngleRadians: sign * theta,
  };
}

/**
 * A breakpoint in a plan's independent vertical profile (M1.2 section 7).
 *
 * Grade is interpolated linearly between breakpoints, so elevation is C1 and
 * vertical curvature is piecewise constant at `dGrade / dStation`. That
 * quantity is what decides whether a crest throws the player off the road, so
 * making it explicit and bounded is the point of the whole structure.
 */
export interface VerticalBreakpoint {
  /** Station within the plan, metres from its start. */
  readonly stationMetres: number;
  /** Grade (dy/ds) at that station. */
  readonly grade: number;
}

export interface FormationPlan {
  readonly primitives: readonly Primitive[];
  /** Cumulative end station of each primitive, metres from the plan's start. */
  readonly ends: readonly number[];
  readonly totalLengthMetres: number;
  /**
   * The formation's vertical profile, independent of its primitives.
   *
   * M1.2 section 5 requires horizontal curvature and elevation to "vary
   * independently": a hilly formation may contain curves, and a winding
   * formation may rise or descend. Grade used to be a property of each
   * primitive, which coupled the two -- the road could only change height
   * where the horizontal template happened to put a boundary, and
   * `planGradeAt` ramped every primitive's grade back to zero at both ends, so
   * a hill built from two consecutive graded primitives had a flat spot in the
   * middle of it.
   *
   * When this is present it REPLACES the per-primitive grades entirely.
   */
  readonly verticalProfile?: readonly VerticalBreakpoint[];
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

/**
 * Largest turn a single arc primitive may make, radians.
 *
 * One full circle. Beyond that an arc crosses itself, and a formation built
 * from it is self-intersecting by construction rather than by accident. Two
 * separate templates hit this -- a straightaway drift arc of 0.78 rad at
 * R = 31 km (32 km long, inside a 20 km cell) and a "sweeping curve" given
 * 6 km of arc at R = 840 m, which is 7.1 radians, a loop and a bit. Both were
 * specified by LENGTH with the angle left implicit. The guard makes the third
 * instance a thrown error instead of a line in an intersection report.
 */
export const MAX_ARC_ANGLE_RADIANS = Math.PI * 2;

export function arc(radiusMetres: number, angleRadians: number, grade = 0): Primitive {
  const radius = Math.max(1, radiusMetres);
  const angle = angleRadians;
  if (Math.abs(angle) > MAX_ARC_ANGLE_RADIANS + 1e-9) {
    throw new Error(
      `arc of ${angle.toFixed(2)} rad at R=${radius.toFixed(
        0,
      )} m turns more than a full circle and so crosses itself. Specify the angle, or bound the length by R * angle.`,
    );
  }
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

/**
 * An arc of an EXACT total length, at a given radius.
 *
 * `arcOverLength` sets the angle to `length / radius`, which ignores the
 * clothoid ramps and so produces a primitive longer than asked for. That is
 * harmless when a flexible straight is left to absorb the difference, and not
 * harmless when a template is trying to fill its cell with arcs so that NO
 * straight is needed -- which is what M1.2's winding terrain does.
 *
 * `arc` gives `length = R*|theta| + ramp` with `ramp = min(R*|theta|/3, 150)`.
 * Inverting, with `m = R*|theta|`:
 *
 *     if m >= 450:  length = m + 150        ->  m = length - 150
 *     if m <  450:  length = m + m/3        ->  m = 3*length/4
 *
 * The two regimes meet at length = 600, so the branch is taken on that.
 */
export function arcOfLength(radiusMetres: number, lengthMetres: number, sign: number): Primitive {
  const radius = Math.max(1, radiusMetres);
  const length = Math.max(0, lengthMetres);
  const middleAndArc = length >= 600 ? length - MAX_RAMP_METRES : (3 * length) / 4;
  const angle = (middleAndArc / radius) * Math.sign(sign || 1);
  return arc(radius, angle);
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
    .filter((primitive) => primitive.kind !== 'straight')
    .reduce((sum, primitive) => sum + primitive.lengthMetres, 0);
  const straights = primitives.filter(
    (primitive) => primitive.kind === 'straight' && primitive.flexible !== false,
  );
  const fixedLength = primitives
    .filter((primitive) => primitive.kind === 'straight' && primitive.flexible === false)
    .reduce((sum, primitive) => sum + primitive.lengthMetres, 0);
  const straightLength = straights.reduce((sum, primitive) => sum + primitive.lengthMetres, 0);
  const available = targetLengthMetres - arcLength - fixedLength;

  if (available < 0) {
    throw new Error(
      `formation does not fit its cell: curved primitives total ${arcLength.toFixed(
        1,
      )} m plus ${fixedLength.toFixed(
        1,
      )} m of fixed straights, cell is ${targetLengthMetres} m. Reduce the repeat count (size it with arcTotalLength, not R*theta).`,
    );
  }
  if (straights.length === 0) {
    return planOf(primitives);
  }

  const scale = straightLength > 0 ? available / straightLength : 0;
  const fitted = primitives.map((primitive) =>
    primitive.kind === 'straight' && primitive.flexible !== false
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

/**
 * Net elevation change a plan produces, metres.
 *
 * Integrates the grade the plan ACTUALLY delivers rather than the grade its
 * primitives declare, which are not the same: `planGradeAt` ramps each
 * primitive's grade to zero at both of its ends, so a graded primitive of
 * length L at grade g climbs about `g * (L - ramp)` and not `g * L`.
 *
 * It exists because a formation whose net elevation change is non-zero makes
 * the WHOLE ROUTE drift. Measured on the M1.1 world and on M1.2's first draft:
 * the road ended 68.9 km below its starting elevation, because every
 * `vertical-stack` formation descends by design and nothing balanced them.
 */
export function planNetElevationMetres(plan: FormationPlan, stepMetres = 20): number {
  let elevation = 0;
  for (let station = 0; station < plan.totalLengthMetres; station += stepMetres) {
    const step = Math.min(stepMetres, plan.totalLengthMetres - station);
    elevation += planGradeAt(plan, station + step / 2) * step;
  }
  return elevation;
}

/** Attaches an independent vertical profile to a plan (M1.2 section 7). */
export function withVerticalProfile(
  plan: FormationPlan,
  profile: readonly VerticalBreakpoint[],
): FormationPlan {
  return { ...plan, verticalProfile: profile };
}

/**
 * Largest |d(grade)/ds| in a profile, 1/metres.
 *
 * This IS the vertical curvature, and it is what decides whether a crest
 * throws the player off the road: contact needs `v^2 * kappa <= g`. Exposed so
 * the generator can assert its own profiles are crest-safe and the validator
 * can check the finished route rather than trusting the generator.
 */
export function peakVerticalCurvature(profile: readonly VerticalBreakpoint[]): number {
  let peak = 0;
  for (let i = 1; i < profile.length; i += 1) {
    const a = profile[i - 1];
    const b = profile[i];
    if (a === undefined || b === undefined) {
      continue;
    }
    const span = b.stationMetres - a.stationMetres;
    if (span <= 0) {
      continue;
    }
    peak = Math.max(peak, Math.abs(b.grade - a.grade) / span);
  }
  return peak;
}

/** Elevation change a profile produces over its length, metres. */
export function profileElevationChangeMetres(profile: readonly VerticalBreakpoint[]): number {
  let total = 0;
  for (let i = 1; i < profile.length; i += 1) {
    const a = profile[i - 1];
    const b = profile[i];
    if (a === undefined || b === undefined) {
      continue;
    }
    // Trapezoid: grade is linear between breakpoints, so the height gained is
    // the mean grade times the span.
    total += ((a.grade + b.grade) / 2) * (b.stationMetres - a.stationMetres);
  }
  return total;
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

  // A spiral's curvature varies along it: 1 / sqrt(r0^2 + 2*b*s).
  const base =
    primitive.kind === 'spiral'
      ? Math.sign(primitive.curvature) /
        Math.sqrt(
          (primitive.startRadiusMetres ?? 1) ** 2 +
            2 * (primitive.growthPerRadian ?? 0) * Math.max(0, within),
        )
      : primitive.curvature;

  const ramp = primitive.rampMetres;
  if (ramp <= 0) {
    return base;
  }
  if (within < ramp) {
    return base * (within / ramp);
  }
  const fromEnd = primitive.lengthMetres - within;
  if (fromEnd < ramp) {
    return base * Math.max(0, fromEnd / ramp);
  }
  return base;
}

/**
 * Stations where the plan's curvature profile changes slope.
 *
 * These are the only places the profile is not linear, so a keyframe at each
 * of them makes the piecewise-linear interpolant EXACTLY equal to the profile
 * rather than approximately equal. That matters more than it sounds.
 *
 * With uniform 5 m keyframes that do not align with a 4.7 m clothoid ramp, the
 * interpolant cuts the ramp's corner outward and integrates to slightly more
 * than the true profile: a half-circle turned 3.177 rad instead of pi, an
 * overshoot of 1.1%. Two of those per switchback left the formation's net turn
 * 0.07 rad from zero, which (a) defeated the macro trunk, whose whole premise
 * is that formations are net-zero, and (b) left the switchback's legs 4 degrees
 * off parallel, so instead of running 25 m apart they converged and crossed
 * about 700 m along. That accounted for all 20 of the full route's remaining
 * intersections.
 *
 * Breakpoints are cheap -- four per arc -- and they make the built road's
 * curvature profile identical to the plan's by construction.
 */
export function planBreakpointsBetween(
  plan: FormationPlan,
  fromStationMetres: number,
  toStationMetres: number,
): number[] {
  const breakpoints: number[] = [];
  let start = 0;
  for (const primitive of plan.primitives) {
    const end = start + primitive.lengthMetres;
    if (end >= fromStationMetres && start <= toStationMetres) {
      const ramp = primitive.rampMetres;
      for (const station of [start, start + ramp, end - ramp, end]) {
        if (station >= fromStationMetres && station <= toStationMetres) {
          breakpoints.push(station);
        }
      }
    }
    start = end;
  }
  return breakpoints;
}

/**
 * Largest |curvature| the plan reaches between two stations, exactly.
 *
 * Replaces probing the curvature at a fixed number of points per chunk, which
 * is how tight turns came to be silently erased. A 2 km chunk probed at 17
 * points samples every 125 m, and a half-circle at R = 23 m is 95 m long -- so
 * the probe missed it entirely, reported a peak of zero, and the chunk was
 * then sampled at the 100 m spacing used for straight road. The 95 m turn was
 * smeared across one segment and the road barely turned: a switchback whose
 * legs should have been 36 m apart came out 4 m apart, which the validator
 * reported as a self-intersection.
 *
 * Reading the primitives is exact and costs a loop over a handful of entries,
 * so there is no reason to sample at all.
 */
export function planPeakCurvatureBetween(
  plan: FormationPlan,
  fromStationMetres: number,
  toStationMetres: number,
): number {
  let peak = 0;
  let start = 0;
  for (const primitive of plan.primitives) {
    const end = start + primitive.lengthMetres;
    if (end >= fromStationMetres && start <= toStationMetres) {
      peak = Math.max(peak, Math.abs(primitive.curvature));
    }
    start = end;
  }
  return peak;
}

/**
 * Grade from a vertical profile, linear between breakpoints.
 *
 * Clamped at both ends rather than extrapolated: a station past the last
 * breakpoint holds the last grade, which keeps a plan's final metres
 * continuous with whatever the next cell's profile starts at (every profile
 * starts and ends at zero grade, so cells join level).
 */
function gradeFromProfile(
  profile: readonly VerticalBreakpoint[],
  localStationMetres: number,
): number {
  const first = profile[0];
  const last = profile[profile.length - 1];
  if (first === undefined || last === undefined) {
    return 0;
  }
  if (localStationMetres <= first.stationMetres) {
    return first.grade;
  }
  if (localStationMetres >= last.stationMetres) {
    return last.grade;
  }
  // Binary search: profiles have a few dozen breakpoints and this is called
  // once per geometry sample, which is millions of times during a manifest
  // build.
  let low = 0;
  let high = profile.length - 1;
  while (high - low > 1) {
    const mid = (low + high) >> 1;
    const point = profile[mid];
    if (point === undefined) {
      break;
    }
    if (point.stationMetres <= localStationMetres) {
      low = mid;
    } else {
      high = mid;
    }
  }
  const a = profile[low];
  const b = profile[high];
  if (a === undefined || b === undefined) {
    return 0;
  }
  const span = b.stationMetres - a.stationMetres;
  if (span <= 0) {
    return b.grade;
  }
  const t = (localStationMetres - a.stationMetres) / span;
  return a.grade + (b.grade - a.grade) * t;
}

/**
 * Grade at a station within the plan.
 *
 * Two mechanisms, and the profile wins when it exists:
 *
 *  - **vertical profile** (M1.2): linear interpolation between breakpoints.
 *    Continuous, independent of the horizontal template, and with a vertical
 *    curvature that is bounded by construction.
 *  - **per-primitive grade** (M0-E through M1.1): each primitive's grade,
 *    ramped to zero at both of its ends. Retained because the authored test
 *    worlds and the M0.1 speed fixtures are built this way.
 */
export function planGradeAt(plan: FormationPlan, localStationMetres: number): number {
  const profile = plan.verticalProfile;
  if (profile !== undefined && profile.length > 0) {
    return gradeFromProfile(profile, localStationMetres);
  }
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

/**
 * Yaw a spiral actually turns, radians, with its ramps accounted for.
 *
 * The ideal spiral turns `totalAngleRadians`, but the clothoid ramps at each
 * end scale curvature from zero, so each ramp gives up about half of what it
 * would otherwise have contributed: `kappa * ramp / 2`. For a 3-turn coil from
 * R = 284 m to R = 1,403 m with 150 m ramps that is 0.26 + 0.05 = 0.31 rad,
 * which matched the measured shortfall (18.55 integrated against 18.86 ideal)
 * to two decimals.
 *
 * It matters because the trunk correction is computed from the net yaw. Using
 * the ideal figure left every coil cell about 0.3 rad off the trunk heading --
 * small per cell, and exactly the sort of per-cell bias that accumulates into
 * a route that wanders where it is not supposed to.
 */
function spiralNetYaw(primitive: Primitive): number {
  const ideal = primitive.totalAngleRadians ?? 0;
  const ramp = primitive.rampMetres;
  if (ramp <= 0) {
    return ideal;
  }
  const r0 = primitive.startRadiusMetres ?? 1;
  const b = primitive.growthPerRadian ?? 0;
  const endRadius = Math.sqrt(r0 * r0 + 2 * b * primitive.lengthMetres);
  const loss = (ramp / 2) * (1 / r0 + 1 / endRadius);
  return ideal - Math.sign(ideal) * loss;
}

/** Signed net yaw the plan turns, radians. */
export function planNetYawRadians(plan: FormationPlan): number {
  let total = 0;
  for (const primitive of plan.primitives) {
    if (primitive.kind === 'spiral') {
      total += spiralNetYaw(primitive);
      continue;
    }
    if (primitive.kind !== 'arc') {
      continue;
    }
    const middle = primitive.lengthMetres - 2 * primitive.rampMetres;
    total += primitive.curvature * (middle + primitive.rampMetres);
  }
  return total;
}

/**
 * Perpendicular offset a single primitive displaces the road by, metres.
 *
 * Measured by integrating the primitive's own curvature, because the obvious
 * closed form is wrong. A 180-degree turn of radius R displaces the road by
 * 2R only if it is a pure circular arc; with clothoid ramps at both ends the
 * shape differs and so does the offset. At R = 12 m with the ramp capped at a
 * third of the arc, a turn that should have offset 24 m offset 5.8 m -- so a
 * "switchback with a 13 m gap" actually had its legs overlapping by 5 m, which
 * the validator duly reported as an intersection.
 *
 * Anything that promises a gap has to measure it. This is the measurement.
 */
export function primitiveLateralOffsetMetres(primitive: Primitive): number {
  const plan = planOf([primitive]);
  const steps = 240;
  const step = primitive.lengthMetres / steps;
  let lateral = 0;
  let yaw = 0;
  for (let i = 0; i < steps; i += 1) {
    lateral += Math.sin(yaw) * step;
    yaw += planCurvatureAt(plan, i * step + step / 2) * step;
  }
  return Math.abs(lateral);
}

/** Total absolute yaw the plan turns, radians. Exact. */
export function planAbsoluteYawRadians(plan: FormationPlan): number {
  let total = 0;
  for (const primitive of plan.primitives) {
    if (primitive.kind === 'spiral') {
      total += Math.abs(spiralNetYaw(primitive));
      continue;
    }
    if (primitive.kind !== 'arc') {
      continue;
    }
    const middle = primitive.lengthMetres - 2 * primitive.rampMetres;
    total += Math.abs(primitive.curvature) * (middle + primitive.rampMetres);
  }
  return total;
}
