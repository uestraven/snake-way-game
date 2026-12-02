/**
 * Central configuration for the Snake Way prototype.
 *
 * Every value in this file is a PROTOTYPE parameter chosen to make M0 testable.
 * None of these are approved balance values. Nothing outside this file should
 * hardcode a tunable number.
 *
 * Unit conventions used throughout the codebase:
 *   - distances are METRES unless the identifier says otherwise
 *   - speeds are METRES PER SECOND
 *   - times are SECONDS (`deltaSeconds`), never milliseconds
 *   - angles are RADIANS
 *   - "station" / `s` always means arc length along the route centreline, in metres
 */

/** Approved requirement R03: Snake Way is exactly 1,000,000 km long. */
export const ROUTE_LENGTH_KILOMETRES = 1_000_000;

/** R03 expressed in simulation units. 1e9 metres. */
export const ROUTE_LENGTH_METRES = ROUTE_LENGTH_KILOMETRES * 1000;

/**
 * Bumped whenever a change to the generator alters the geometry produced by a
 * given seed. Saves recorded under an older version cannot be trusted to line
 * up with newly generated geometry.
 */
export const WORLD_GENERATION_VERSION = 4;

/**
 * Maximum running speed for normal gameplay.
 *
 * **EXPERIMENTAL at 300 m/s (M1.2 section 9), not an approved final cap.**
 *
 * The history matters, because this number turned out to control the shape of
 * the world and not just the player:
 *
 *  - M1 set it to 100 m/s, on the owner's report that movement became
 *    unpredictable above it.
 *  - M1.1 raised it to 500 m/s after the owner reached that speed with
 *    developer tools and identified the real problem as steering authority
 *    that did not fall off with speed (see `steeringSensitivityAt`).
 *  - M1.2 lowers it to 300 m/s, which the owner asked for directly after
 *    playing: "a maximum running speed of 300 m/s is preferable".
 *
 * ### Why this number decides how curved the road can be
 *
 * The generator derives its minimum radius for road meant to be run at the cap
 * from the steering authority available there. M1.1's adaptive steering holds
 * lateral acceleration constant, so the yaw rate at the cap is `budget / cap`
 * -- and the followable radius is therefore proportional to the SQUARE of the
 * cap:
 *
 *     R_min = v / (yawRate / 3) = 3 * v^2 / budget
 *
 * At 500 m/s that is 5,208 m. At 300 m/s it is 1,875 m. The measured threshold
 * at which road stops reading as curved at all is about 4,091 m (a deflection
 * of one road width over a 300 m sight line), so:
 *
 *     at 500 m/s, road runnable at the cap is NECESSARILY straight-looking;
 *     at 300 m/s, it can be visibly curved and still runnable.
 *
 * `npm run report:geometry` measured the consequence on the M1.1 world: 86.1%
 * of the route effectively straight, and every single bend turning more than
 * 90 degrees. That is exactly what the owner described -- "long straightaways
 * interrupted by random sections of extreme turns" -- and it is a direct
 * consequence of this constant. The two playtest requests, "more naturally
 * serpentine" and "300 m/s", are the same request.
 *
 * It is enforced in `maxRunSpeedForExperience`, not merely declared here, so a
 * progression configuration cannot raise the ceiling by setting a larger
 * number. Exceeding it requires the explicit `developerExperimentAboveCap`
 * flag, which only developer-only code sets and which the production build
 * check greps for.
 *
 * This caps RUNNING. It does not cap vertical fall velocity, inherited
 * airborne momentum, or powered flight, each of which has its own bound --
 * see `FLIGHT_MAX_SPEED_METRES_PER_SECOND` and section 9 of the M1.2 report.
 */
export const PRODUCTION_MAX_RUN_SPEED_METRES_PER_SECOND = 300;

/**
 * Default universal world seed.
 *
 * Chosen by `scripts/find-seed.ts`, which searches for a seed whose opening
 * contains every geometry feature the demonstration needs (a long straight, a
 * left sweep, a right sweep, a tight curve, and an elevation change). The
 * search is itself deterministic.
 *
 * Re-derived for M1, and again for M1.1. The search window starts after the
 * 20 km entrance reservation, which is deliberately calm, so a seed can no
 * longer be selected for what happens there.
 *
 * M1.1 changed the formation mix (section 5's terrain targets) and the
 * high-speed radius (5,208 m, from the 500 m/s steering derivation), so the
 * M1 seed's opening no longer contained a tight curve within the search
 * window. `snake-way-0006` does: 19.1 km of straight, 8 curve alternations, a
 * 31.3 m hairpin and a 2.1% grade. Earlier seeds carry no meaning under this
 * generator.
 */
export const DEFAULT_WORLD_SEED = 'snake-way-0006';

export interface SimulationConfig {
  /** Authoritative simulation frequency. */
  readonly fixedStepHz: number;
  /** Maximum number of fixed steps consumed in a single rendered frame. */
  readonly maxStepsPerFrame: number;
  /**
   * Accumulated frame time above this is discarded rather than simulated. This
   * is what prevents a suspended tab from "catching up" through thousands of
   * steps on resume.
   */
  readonly maxAccumulatedSeconds: number;
}

/**
 * How target-speed transitions are computed.
 *
 * `fixedRate` is the M0 model: a constant acceleration and a constant
 * deceleration in m/s². It is kept so that M0 behaviour is reproducible.
 *
 * `constantTime` derives the rates from the run speed, so that reaching full
 * speed and stopping always take the same WALL-CLOCK time regardless of how
 * fast full speed is. This is a deliberate physical abstraction, not
 * biomechanics: at 27,778 m/s a fixed 22 m/s² deceleration needs a 17,500 km
 * braking distance, which is not a control scheme. Under `constantTime` the
 * braking distance is `speed * brakingTime / 2`, which is still long but is
 * at least a number the player can learn.
 */
export type SpeedTransitionModel = 'fixedRate' | 'constantTime';

/**
 * How the maximum yaw rate is computed.
 *
 * `fixedAuthority` is the M0 model: a constant rate scaled down toward
 * `steeringAuthorityAtRunSpeed` as speed rises.
 *
 * `lateralAcceleration` caps the yaw rate so that the implied lateral
 * acceleration `speed * yawRate` never exceeds a limit. This is the model that
 * makes sense at extreme speed, and it has a useful property: the lateral
 * acceleration needed to correct a half-road-width of error inside one
 * reaction time is `roadWidth / reactionTime²`, which is INDEPENDENT of speed.
 * So the limit can be derived from the road rather than guessed.
 */
export type SteeringModel =
  /** M0: authority is a fraction of the configured RUN speed. */
  | 'fixedAuthority'
  /** M0.1 experiment: a hard lateral-acceleration ceiling only. */
  | 'lateralAcceleration'
  /**
   * M1.1 default: full authority to 30 m/s, a linear taper to 60% at
   * 100 m/s, then constant lateral acceleration above it.
   */
  | 'adaptive';

export interface MovementConfig {
  readonly walkSpeedMetresPerSecond: number;
  readonly runSpeedMetresPerSecond: number;
  readonly backwardSpeedMetresPerSecond: number;
  /** Intentional acceleration toward target speed. */
  readonly accelerationMetresPerSecondSquared: number;
  /** Passive deceleration once forward input is released (residual momentum). */
  readonly decelerationMetresPerSecondSquared: number;
  /**
   * Deceleration while the active brake is held, m/s^2 (M1.2 section 11).
   *
   * The owner asked for deceleration to be "easier". Coasting decelerates at
   * `decelerationMetresPerSecondSquared`, which from the 300 m/s ceiling takes
   * 13.6 s and 2.05 km -- long enough that a curve seen at the camera's 4 km
   * draw distance arrives before the character has slowed for it.
   *
   * The brake is a FIXED RATE rather than a constant time, deliberately. A
   * constant-time model (stop in 0.7 s whatever the speed) means the
   * deceleration itself scales with speed, which is 429 m/s^2 at the ceiling --
   * 44 g, and a stop so abrupt it reads as a teleport. A fixed rate means the
   * brake always feels the same and the stopping distance grows with the square
   * of the speed, which is both physical and predictable. Section 11 asks for
   * both models to be evaluated; `npm run report:braking` measures this one and
   * prints what the other would have given.
   *
   * 70 m/s^2 is 3.2 g and stops the character from 300 m/s in 4.3 s and 643 m.
   * That is firmly superhuman, which is the point -- this is Goku -- and it is
   * still a brake the player has to plan with rather than a handbrake.
   */
  readonly activeBrakeMetresPerSecondSquared: number;
  /** Yaw rate applied by A/D at low speed. */
  readonly steeringRadiansPerSecond: number;
  /**
   * Lateral acceleration the steering is allowed to demand, m/s^2.
   *
   * This is the whole of the M1.1 adaptive steering model, and it is derived
   * rather than tabulated. The brief offers an illustrative sensitivity curve
   * (100% to 30 m/s, 60% at 100, 30% at 200, 20% at 300, 15% at 400, 12% at
   * 500) and says not to adopt it blindly. Working out what it means: above
   * 100 m/s the product of sensitivity and speed is CONSTANT at 60 relative
   * units, which with a 2.4 rad/s full authority is exactly
   * `omega * v = 144 m/s^2` -- 14.7 g of lateral acceleration, held constant.
   *
   * So the curve is "constant maximum lateral acceleration", which is the
   * right invariant to hold: it means a given stick deflection swerves the
   * character equally hard at any speed, which is what makes high speed
   * predictable rather than twitchy.
   */
  readonly lateralAccelerationBudgetMetresPerSecondSquared: number;
  /** Below this speed, steering has full authority. */
  readonly steeringFullAuthoritySpeedMetresPerSecond: number;
  /** Speed at which the constant-lateral-acceleration regime takes over. */
  readonly steeringTaperEndSpeedMetresPerSecond: number;
  /** Sensitivity fraction at the taper's end. */
  readonly steeringTaperEndFraction: number;
  /**
   * Player-facing steering sensitivity multiplier.
   *
   * An ordinary settings value (M1.1 section 8), not a developer tool. 1 is
   * the derived curve; lower is calmer.
   */
  readonly playerSteeringSensitivity: number;
  /**
   * Increment applied to the running-speed target by one control press, m/s.
   *
   * M1.1 section 9: a player whose maximum is 500 m/s must not be forced to
   * run at 500 whenever Shift is held.
   */
  readonly runTargetStepMetresPerSecond: number;
  /**
   * Fraction of `steeringRadiansPerSecond` still available at run speed.
   * Models the fact that turning hard at speed should be harder.
   */
  readonly steeringAuthorityAtRunSpeed: number;
  readonly gravityMetresPerSecondSquared: number;
  /** Fraction of steering authority retained while airborne. */
  readonly airSteeringFactor: number;
  /** Upward speed imparted by the jump at takeoff. */
  readonly jumpImpulseMetresPerSecond: number;

  // ---- M0.2 jumping and airborne control ----------------------------------

  /**
   * Absolute cap on yaw rate while airborne, radians per second.
   *
   * Replaces the M0 model (a fraction of the grounded yaw rate), because the
   * grounded rate is itself speed-dependent and at 300 m/s that gave
   * essentially no air control at all.
   */
  readonly airborneSteeringRadiansPerSecond: number;
  /** Forward/backward acceleration available while airborne, m/s². */
  readonly airborneAccelerationMetresPerSecondSquared: number;
  /**
   * How long holding Space after takeoff keeps adding lift, seconds.
   *
   * A variable-height jump. Zero reproduces a fixed-impulse jump. This is
   * NOT a double jump and NOT free flight: lift is only available during this
   * window, only while rising, and only once per takeoff.
   */
  readonly jumpHoldSeconds: number;
  /** Upward acceleration applied during the hold window, m/s². */
  readonly jumpHoldAccelerationMetresPerSecondSquared: number;
  /**
   * How far below a road surface the character's feet may be and still count
   * as a landing rather than a miss, metres.
   */
  readonly landingToleranceMetres: number;
  /**
   * Horizontal radius within which airborne landing queries look for road
   * surfaces, metres. Larger costs more per substep.
   */
  readonly landingSearchRadiusMetres: number;

  // ---- M0.1 high-speed movement -------------------------------------------

  readonly speedTransitionModel: SpeedTransitionModel;
  /** `constantTime`: seconds from rest to full run speed. */
  readonly accelerationTimeSeconds: number;
  /** `constantTime`: seconds from full run speed to rest. */
  readonly brakingTimeSeconds: number;

  readonly steeringModel: SteeringModel;
  /**
   * `lateralAcceleration`: cap on `speed * yawRate`, in m/s². Also caps the
   * yaw rate at `steeringRadiansPerSecond` so that low speeds do not become
   * absurdly twitchy.
   */
  readonly lateralAccelerationLimitMetresPerSecondSquared: number;

  /**
   * Largest horizontal displacement allowed within one integration substep.
   *
   * The surface test `|lateral| <= halfWidth` is only evaluated at substep
   * endpoints, and the Frenet factor `1 - lateral * curvature` is only valid
   * while `|lateral * curvature|` is well below 1. Both break down if a single
   * step moves the character further than the road is wide. Substepping bounds
   * the per-substep displacement so that neither can happen. See
   * docs/architecture/HIGH_SPEED_MOVEMENT.md.
   */
  readonly maxSubstepDisplacementMetres: number;
  /**
   * Hard ceiling on substeps per fixed step, so a pathological speed degrades
   * accuracy rather than hanging the frame.
   */
  readonly maxSubstepsPerStep: number;
}

/**
 * Experimental running-progression model (M0.2 §4).
 *
 * Maximum running speed grows continuously with accumulated running
 * experience:
 *
 *     maxRunSpeed(xp) = min(cap, base * (1 + xp / scale) ^ exponent)
 *
 * Experience is earned ONLY from eligible grounded running movement. See
 * docs/design/RUNNING_PROGRESSION_PROTOTYPE.md for the eligibility rules and
 * the reasoning behind the constants.
 *
 * This is a temporary prototype. The production curve, the cap and the
 * journey duration are all explicitly not being decided here.
 */
/** One point on the progression curve. */
export interface ProgressionAnchor {
  readonly distanceMetres: number;
  readonly speedMetresPerSecond: number;
}

/**
 * The experimental progression curve, supplied by the brief (M1.2 section 10).
 *
 * M1's power curve reached its cap after about 2,200 km, which the owner
 * rightly calls "too early for a game containing one million kilometres of
 * road": 99.8% of the journey had nothing further to earn. These anchors
 * spread the same improvement across the whole route, and the brief supplies
 * them directly.
 *
 * M1.2 revised them for the 300 m/s ceiling. The shape is the same -- a
 * strictly increasing curve meeting the cap only at the end of the route --
 * and the table is the owner's, not derived here.
 *
 * Interpolation is PIECEWISE LINEAR IN DISTANCE. An earlier version
 * interpolated in `log1p(distance)` to match the anchors' own spacing, and
 * that is pathological near zero: `log1p` rises steeply from 0, so 120 m of
 * running granted 38.1 m/s against a 30 m/s base. A jump-momentum test caught
 * it. Linear in distance is monotonic, continuous and has no surprises at
 * either end; the anchors are dense enough that the piecewise slope changes
 * are imperceptible.
 *
 * `M11_` is retained as the identifier because the constant is referenced
 * across tests and documents; the values are M1.2's.
 */
export const M11_PROGRESSION_ANCHORS: readonly ProgressionAnchor[] = [
  { distanceMetres: 0, speedMetresPerSecond: 30 },
  { distanceMetres: 100_000, speedMetresPerSecond: 50 },
  { distanceMetres: 1_000_000, speedMetresPerSecond: 75 },
  { distanceMetres: 5_000_000, speedMetresPerSecond: 100 },
  { distanceMetres: 25_000_000, speedMetresPerSecond: 125 },
  { distanceMetres: 50_000_000, speedMetresPerSecond: 150 },
  { distanceMetres: 100_000_000, speedMetresPerSecond: 180 },
  { distanceMetres: 250_000_000, speedMetresPerSecond: 220 },
  { distanceMetres: 500_000_000, speedMetresPerSecond: 260 },
  { distanceMetres: 750_000_000, speedMetresPerSecond: 285 },
  { distanceMetres: 1_000_000_000, speedMetresPerSecond: 300 },
];

/**
 * Stamina and flight (M1.2 sections 13 and 14).
 *
 * Every number here is EXPERIMENTAL and supplied by the brief. They are not
 * balance decisions and must not be treated as such: section 13 says "do not
 * finalize them without playtesting", and the measured consequences are in
 * `docs/evidence/flight-balance.txt` so the owner can see what each one buys.
 */
export interface StaminaConfig {
  readonly maximum: number;
  /** Units per second recovered standing still or walking at zero throttle. */
  readonly restingRecoveryPerSecond: number;
  /** Units per second recovered while walking. */
  readonly walkingRecoveryPerSecond: number;
  /** Units per second consumed while running. */
  readonly runningCostPerSecond: number;
  /** One-off cost of a jump. */
  readonly jumpCost: number;
  /** One-off cost of entering powered flight. */
  readonly flightActivationCost: number;
  /** Units per second consumed while flying. */
  readonly flightCostPerSecond: number;
  /** Units per second consumed while flying with Shift held. */
  readonly acceleratedFlightCostPerSecond: number;
  /**
   * DEVELOPER ONLY: hold stamina at maximum and charge nothing for anything.
   *
   * False in production and unreachable from it -- the only writer is the
   * developer bridge, which a production build does not contain. The
   * ENFORCEMENT ships, as a branch that is never taken, which is the same
   * arrangement the production speed cap uses: the behaviour has to exist in
   * the shipped simulation so that the shipped simulation is the one under
   * test.
   *
   * Exists so the cloud evaluation can fly around the Other World for as long
   * as it takes without the run ending every few seconds. Turning it on
   * suspends saving for the session, like every other developer write --
   * infinite stamina would otherwise let a session accumulate journey
   * progress that play could not have produced (R08).
   */
  readonly infiniteStamina: boolean;
}

export interface FlightConfig {
  /** Whether powered flight is available at all. */
  readonly enabled: boolean;
  /** Horizontal speed ceiling in powered flight, m/s. */
  readonly maxSpeedMetresPerSecond: number;
  /**
   * Horizontal ceiling while Shift is held in powered flight, m/s.
   *
   * 277.78 m/s, which is 1,000 km/h exactly -- the figure the project owner
   * asked for. Shift already raised the flight ceiling from 72 to 120 m/s;
   * this replaces the upper value rather than adding a third tier.
   *
   * AUTHORISED EXCEPTION to a scope freeze. M1.4-C3 §9, M1.4-D1 §28 and
   * M1.4-D2 §31 all deferred accelerated flight to M2. The owner asked for it
   * explicitly during M1.4-D2, which overrides those freezes; it is recorded
   * here so the deviation is visible rather than inferred from a diff.
   *
   * Note what this does NOT change: stamina. Accelerated flight costs the
   * same per second as ordinary flight, so at present it is strictly better.
   * The original request mentioned increased consumption and the owner's
   * instruction here did not, so no drain figure has been invented.
   */
  readonly acceleratedMaxSpeedMetresPerSecond: number;
  /** Vertical speed while ascending or descending under power, m/s. */
  readonly verticalSpeedMetresPerSecond: number;
  /** Horizontal acceleration under power, m/s^2. */
  readonly accelerationMetresPerSecondSquared: number;
  /** Yaw rate while flying, rad/s. */
  readonly steeringRadiansPerSecond: number;
  /**
   * Highest the character may fly above the road it left, metres.
   *
   * Section 14 forbids unlimited altitude. The bound is generous enough to
   * clear any terrain -- the route's whole elevation range is under 500 m --
   * and small enough that flight cannot be used to leave the world.
   */
  readonly maxAltitudeAboveRoadMetres: number;
}

export interface ProgressionConfig {
  readonly enabled: boolean;
  readonly label: string;
  /** Speed at zero experience. */
  readonly baseRunSpeedMetresPerSecond: number;
  /**
   * The curve, as anchors. When present it replaces the power curve entirely.
   */
  readonly anchors?: readonly ProgressionAnchor[];
  /**
   * Multiplier on the experience distance before the curve is evaluated.
   *
   * How the accelerated testing configuration works now: 200 means a kilometre
   * of running counts as 200 km, so a human can feel the curve's shape in a
   * short session. It is NOT balance, and it is labelled everywhere it appears.
   */
  readonly distanceMultiplier?: number;
  /**
   * Ceiling on achievable speed for this configuration.
   *
   * Clamped to `PRODUCTION_MAX_RUN_SPEED_METRES_PER_SECOND` unless
   * `developerExperimentAboveCap` is set, so a larger number here cannot
   * raise the production ceiling on its own.
   */
  readonly maximumRunSpeedMetresPerSecond: number;
  /** Experience, in metres, at which the multiplier reaches 2^exponent. */
  readonly experienceScaleMetres: number;
  readonly growthExponent: number;
  /**
   * Multiplier on eligible metres before they become experience.
   *
   * The accelerated testing configuration raises this so that a human can
   * feel the curve inside a short playtest. It is NOT balance.
   */
  readonly experienceGainMultiplier: number;
  /**
   * Opt out of the production speed cap. Developer-only.
   *
   * The M0.1 high-speed research fixtures (up to 27,778 m/s) still exist and
   * still need to reach their target speeds. This flag is how they say so out
   * loud. Normal gameplay never sets it, `DEFAULT_PROGRESSION` does not set
   * it, and `scripts/check-production-build.mjs` asserts the string does not
   * appear in a production bundle.
   */
  readonly developerExperimentAboveCap?: boolean;
}

/** Hypothesised normal pacing. Not approved balance. */
export const DEFAULT_PROGRESSION: ProgressionConfig = {
  enabled: true,
  label: 'M1.1 experimental (anchored)',
  baseRunSpeedMetresPerSecond: 30,
  maximumRunSpeedMetresPerSecond: PRODUCTION_MAX_RUN_SPEED_METRES_PER_SECOND,
  anchors: M11_PROGRESSION_ANCHORS,
  distanceMultiplier: 1,
  // Retained for the power-curve fallback the research fixtures still use.
  experienceScaleMetres: 200_000,
  growthExponent: 0.5,
  experienceGainMultiplier: 1,
};

/**
 * Accelerated configuration for human playtesting.
 *
 * TESTING ONLY. Doubles the maximum speed after about 100 seconds of running,
 * so the owner can feel the shape of the curve without a multi-hour session.
 */
export const ACCELERATED_PROGRESSION: ProgressionConfig = {
  ...DEFAULT_PROGRESSION,
  label: 'ACCELERATED (testing only)',
  // 200x the distance, so 5 km of running feels like 1,000 km of the curve.
  distanceMultiplier: 200,
  experienceScaleMetres: 1_000,
};

export const PROGRESSION_DISABLED: ProgressionConfig = {
  ...DEFAULT_PROGRESSION,
  enabled: false,
  label: 'disabled (fixed run speed)',
};

/**
 * Developer-only progression that may exceed the production cap.
 *
 * This exists so that the M0.1 high-speed research fixtures keep working
 * without weakening the cap for normal play, and so that the opt-out is a
 * named, greppable thing rather than a large number in a config. M1 section 5:
 * "Developer experiments above the cap remain isolated from normal gameplay."
 */
export const DEVELOPER_UNCAPPED_PROGRESSION: ProgressionConfig = {
  ...DEFAULT_PROGRESSION,
  label: 'DEVELOPER (uncapped, above the 100 m/s production cap)',
  maximumRunSpeedMetresPerSecond: 27_778,
  developerExperimentAboveCap: true,
};

export interface CharacterConfig {
  readonly heightMetres: number;
  readonly radiusMetres: number;
}

export interface RouteConfig {
  /**
   * Arc length of one chunk, in metres. Fixed by construction so that
   * `chunkIndex = floor(station / chunkLengthMetres)` is an O(1) seek to any
   * station without reconstructing preceding chunks.
   */
  readonly chunkLengthMetres: number;
  /** Spacing of the per-chunk centreline sample table used for collision. */
  readonly sampleSpacingMetres: number;
  readonly roadWidthMetres: number;
  /** Visual/physical thickness of the road slab. */
  readonly roadThicknessMetres: number;
  /** Smallest curve radius the generator may emit. */
  readonly minimumCurveRadiusMetres: number;
  /** Largest absolute longitudinal grade (dy/ds) the generator may emit. */
  readonly maximumGrade: number;
  /** Number of chunks retained in the geometry cache. */
  readonly chunkCacheSize: number;
}

export interface CameraConfig {
  /**
   * VERTICAL field of view, in degrees — this is what Three.js's
   * PerspectiveCamera takes. At 16:9 the horizontal field of view is about
   * 1.45x this, so 55 vertical is roughly 78 horizontal.
   */
  readonly fieldOfViewDegrees: number;
  readonly followDistanceMetres: number;
  readonly followHeightMetres: number;
  /**
   * How far ahead along the route the camera samples the centreline. Larger
   * values make the camera turn into a curve sooner.
   */
  readonly lookAheadMetres: number;
  /**
   * How far the look target is pulled from the player toward the look-ahead
   * point, 0..1. Aiming all the way at the look-ahead point flattens the
   * camera's depression angle until the road becomes an unreadable wall, so
   * the target is blended instead.
   */
  readonly lookAheadBlend: number;
  /** Height of the look target above the road surface, metres. */
  readonly lookTargetHeightMetres: number;
  /**
   * Bounds on how far above or below the CHARACTER the look target may sit.
   *
   * Without the upper bound, a falling character drops out of frame: the
   * look-ahead point stays on the road far above, so the camera pitches up to
   * look at the road and the character leaves the bottom of the screen. The
   * bound keeps the camera looking at the character while still letting it
   * tilt with the road's grade.
   */
  readonly lookTargetMaxRiseMetres: number;
  readonly lookTargetMinRiseMetres: number;
  /**
   * Height of the look target above the CHARACTER while airborne. The
   * look-ahead blend is dropped to zero while falling, because the look-ahead
   * point stays on the road: aiming anywhere near it swings the camera away
   * from the character it is supposed to be following.
   */
  readonly airborneLookTargetHeightMetres: number;
  /**
   * Half-life, in seconds, for easing the look target between its grounded
   * and airborne forms.
   *
   * Fixes a measured defect. Both the look-ahead blend and the look-target
   * rise used to switch INSTANTLY on `grounded`, and the look target is
   * deliberately not smoothed — so the moment the player pressed jump, the
   * camera's aim snapped. MEASURED in-engine: **17.03° of pitch in a single
   * frame** from a standing jump, 8.74° from a 60 m/s run, and 7.83° back the
   * other way on landing. A 17° step is about 31% of the vertical field of
   * view, applied in one 16 ms frame — far too fast to see as motion, which
   * is exactly why it was reported as the camera "bouncing".
   *
   * 0.08 s. Short enough that a real fall is aiming at the character within
   * about a third of a second — well inside the 1.15 s measured rise, so the
   * airborne behaviour this blend exists to protect is unaffected — and long
   * enough that the change spreads over five or six frames and reads as a
   * quick pan rather than a cut.
   */
  readonly lookTargetTransitionHalfLifeSeconds: number;
  /**
   * Duration of the grounded/airborne look transition, seconds.
   *
   * Replaces the exponential half-life above as the thing that actually drives
   * the transition: progress moves linearly over this duration and is shaped
   * by a smootherstep, so there is no large first-frame increment. See the
   * derivation in `CameraController.update`.
   */
  readonly lookTargetTransitionSeconds: number;
  /** Exponential smoothing half-life for camera position, in seconds. */
  readonly positionSmoothingHalfLifeSeconds: number;
  /**
   * How much of the smoothing lag to cancel by velocity feed-forward, 0..1.
   *
   * Fixes a defect the owner reported as "Goku shrinking at high speeds".
   * Exponential smoothing toward a MOVING target settles at a steady-state lag
   * of `speed * halfLife / ln 2`, which at the shipped 0.12 s half-life is
   * `speed * 0.173 s` of extra distance behind the character. MEASURED, before
   * the fix, with the camera nominally 8.4 m away:
   *
   * |  speed | camera distance | Goku's height vs standing |
   * | ------ | --------------- | ------------------------- |
   * |      0 |          8.4 m  |                      100% |
   * |     30 |         13.2 m  |                       64% |
   * |    100 |         24.6 m  |                       34% |
   * |    300 |         57.5 m  |                       15% |
   *
   * At 1 the desired position is offset forward by exactly that lag, so the
   * smoothed camera settles at the true follow distance at any constant speed
   * and the character keeps a constant apparent size. The smoothing itself is
   * untouched, so the softness it provides on turns and grade changes remains.
   *
   * 0 restores the old behaviour for comparison.
   */
  readonly velocityFeedForwardFraction: number;
  readonly nearPlaneMetres: number;
  readonly farPlaneMetres: number;

  // ---- M0.1 speed-aware camera --------------------------------------------

  /**
   * When true, follow distance, height, field of view, look-ahead and
   * smoothing are all derived from the current speed. When false the camera
   * behaves exactly as it did in M0.
   */
  readonly speedAware: boolean;
  /**
   * Speed at which the speed-aware camera reaches its fully "fast" settings.
   * Interpolation is in log space, because the speed range spans four orders
   * of magnitude.
   */
  readonly speedAwareReferenceSpeedMetresPerSecond: number;
  /** Speed below which the speed-aware camera uses its slow settings. */
  readonly speedAwareBaseSpeedMetresPerSecond: number;
  /** Follow distance multiplier at the reference speed. */
  readonly fastFollowDistanceMultiplier: number;
  /** Follow height multiplier at the reference speed. */
  readonly fastFollowHeightMultiplier: number;
  /**
   * Vertical field of view at the reference speed.
   *
   * Narrower, not wider: at 27,778 m/s the road is under a degree wide at the
   * distance the player must react to, so pixels-per-degree is the scarce
   * resource. The cost is a weaker sense of speed, which is a real trade and
   * is why this is a preset rather than a constant.
   */
  readonly fastFieldOfViewDegrees: number;
  /**
   * Look-ahead is `speed * reactionTime * lookAheadReactionMultiple`, clamped.
   * The player has to see the road they will reach while they are still able
   * to do something about it.
   */
  readonly reactionTimeSeconds: number;
  readonly lookAheadReactionMultiple: number;
  readonly minLookAheadMetres: number;
  readonly maxLookAheadMetres: number;
  /** Far plane is `max(farPlaneMetres, lookAhead * farPlaneLookAheadMultiple)`. */
  readonly farPlaneLookAheadMultiple: number;
  /** Smoothing half-life at the reference speed. */
  readonly fastPositionSmoothingHalfLifeSeconds: number;
}

export interface WorldPresentationConfig {
  /**
   * Height of the golden cloud layer relative to the road, in metres.
   *
   * Used only by the authored test worlds, which have no absolute elevation of
   * their own. The generated route uses `cloudSurfaceElevationMetres`.
   */
  readonly cloudLayerOffsetMetres: number;
  /**
   * Absolute elevation of the visible cloud surface, metres above the entrance
   * (M1.2 section 8).
   *
   * The cloud surface used to be placed at a FIXED OFFSET BELOW THE ROAD, so
   * it followed the road everywhere and the road could never dip beneath it --
   * which is why the owner's request for Snake Way to "occasionally dip
   * slightly beneath the visible cloud layer" was not merely unimplemented but
   * unrepresentable.
   *
   * An absolute elevation only became possible once every formation was made
   * net-zero in elevation (D-19): before that the road drifted 68.9 km below
   * its start over the route, and any fixed cloud elevation would have left
   * most of the journey either far above the clouds or buried in them. The
   * measured range is now -213 m to +280 m, so a cloud top 60 m below the
   * entrance is beneath the road most of the time and above it in the deeper
   * dips and valleys.
   *
   * This is a VISUAL surface. It is not the failure boundary, it is not solid,
   * and entering it has no effect on the simulation beyond fog. The failure
   * boundary is `fallResetHeightMetres`, measured from the surface the
   * character left.
   */
  readonly cloudSurfaceElevationMetres: number;
  /**
   * Depth below the cloud surface at which fog reaches full density, metres.
   *
   * Section 8 requires visibility transitions to be gradual and road edges to
   * stay readable. The fog thickens over this depth rather than switching on.
   */
  readonly cloudFogDepthMetres: number;
  /**
   * Fall depth below the road surface at which the prototype reset fires.
   * Negative.
   */
  readonly fallResetHeightMetres: number;
  /** Half-extent of the cloud plane, metres. */
  readonly cloudPlaneHalfExtentMetres: number;
  readonly skyColour: number;
  readonly cloudColour: number;
  readonly roadColour: number;
  /** Side walls of the road slab. */
  readonly roadEdgeColour: number;
  /** Bright strip along each physical edge, so the drop is legible. */
  readonly roadRimColour: number;
  /** Width of that strip, metres. */
  readonly roadRimWidthMetres: number;
  /**
   * Length of the alternating tonal bands along the road, metres. Must divide
   * the chunk length so that the banding stays in phase across chunks.
   *
   * This is a technical material, not artwork: a flat-coloured road seen at a
   * shallow angle gives the player no sense of speed and no cue for how far
   * off-centre they are. Bands supply both without any asset.
   */
  readonly roadBandLengthMetres: number;
  /** Brightness multiplier applied to alternate bands. */
  readonly roadBandContrast: number;
  /**
   * Dashed centre stripe (M0.2 §11).
   *
   * A technical material, not artwork. It gives the player a fixed reference
   * for where the middle of the road is and, because it is dashed in phase
   * with the tonal bands, a strong read on speed and on how far a jump
   * travelled. Both of those were things the owner could only judge from the
   * HUD before.
   */
  /**
   * Achromatic shade applied to the side wall at the road lip, and the extra
   * factor at the base of the slab (M1.4-D1 §11).
   *
   * ACHROMATIC on purpose. These used to be a hue-carrying ratio derived from
   * the warm road palette, which recoloured the blue-gray E02 artwork to warm
   * grey -- see the long note in `buildRoadGeometry`. Keeping them as scalars
   * makes it structurally impossible for the road's palette to tint a side
   * texture again, whatever colour a future delivery is.
   *
   * 1.0 and 0.68: the lip is unshaded so the painted artwork reads at its own
   * value, and the base is 32% darker, which is a plausible ambient occlusion
   * where the wall meets the underside and is gentle enough not to crush the
   * scale detail into black.
   */
  readonly sideWallTopShade: number;
  readonly sideWallBaseShade: number;
  readonly roadStripeColour: number;
  readonly roadStripeHalfWidthMetres: number;
  readonly fogNearMetres: number;
  readonly fogFarMetres: number;
}

export interface RenderConfig {
  /** Chunks drawn behind the player's chunk. */
  readonly chunksBehind: number;
  /** Chunks drawn ahead of the player's chunk. */
  readonly chunksAhead: number;
  /** Centreline sample stride used when building the road mesh. */
  readonly meshSampleStride: number;
}

// ---------------------------------------------------------------------------
// M1.4-A: visual configuration
//
// Everything below is READ ONLY BY `src/rendering/` AND `src/ui/`. Nothing in
// `core`, `world` or `player` may import it, which is what makes section 14's
// requirement -- "graphics settings must not change authoritative geometry or
// physics" -- a structural property rather than a promise. A test asserts the
// consequence: identical inputs produce identical simulation outcomes at every
// graphics preset.
// ---------------------------------------------------------------------------

/**
 * The M1.4-A working palette (section 5).
 *
 * These are the owner's proposed colours, held in one place so the art agent's
 * eventual approved palette is a single edit. They are subject to visual
 * approval and are NOT yet an approved art decision.
 */
/**
 * The three lighting configurations M1.4-D1 §2 asks to be evaluated.
 *
 * `production` is what ships and stays the default until the owner approves a
 * change. `neutral` is white light, for inspecting an artwork's own colour.
 * `balanced` is §2's configuration C: cool enough to keep E02's blue-gray
 * identity, warm enough to keep the celestial character.
 *
 * The problem being solved, measured: the production hemisphere light takes
 * its GROUND colour from the warm cloud shadow (#d5a35d), and a side wall's
 * normals point horizontally, so they receive roughly the midpoint of sky and
 * ground. The delivered E02 has a red-minus-blue of -24; under production
 * lighting it renders +3, which is to say the blue the owner explicitly chose
 * is gone. §1 of the continuation requires that be fixed in the LIGHTING, not
 * in the artwork.
 *
 * The ground colour is the single change that matters. §2's "do not require
 * all environmental materials to inherit the cloud shadow colour" is exactly
 * the point: the cloud palette stays golden, and the lights stop imposing it
 * on everything with a horizontal normal.
 */
export const LIGHTING_CONFIGURATIONS = {
  production: {
    hemisphereSky: null,
    hemisphereGround: null,
    sun: 0xfff3d6,
    hemisphereIntensity: 1.7,
    sunIntensity: 1.5,
    ambientIntensity: 0.3,
  },
  neutral: {
    hemisphereSky: 0xffffff,
    hemisphereGround: 0xffffff,
    sun: 0xffffff,
    hemisphereIntensity: 1.7,
    sunIntensity: 1.5,
    ambientIntensity: 0.3,
  },
  balanced: {
    hemisphereSky: 0xe0d9f0,
    hemisphereGround: 0xd9d3c6,
    sun: 0xfff3dc,
    hemisphereIntensity: 1.7,
    sunIntensity: 1.5,
    ambientIntensity: 0.3,
  },
} as const;

export type LightingConfigurationName = keyof typeof LIGHTING_CONFIGURATIONS;

/**
 * The lighting configuration the game starts in.
 *
 * `balanced` -- configuration C -- as of M1.4-D2. The revised M1.4-D1 brief
 * §13 instructed "adopt Configuration C as the provisional production
 * lighting configuration" and I implemented the three configurations but left
 * the default on `production`, so every screenshot taken without explicitly
 * selecting C was lit the old way. That is why the ivory roadway kept reading
 * brown.
 *
 * MEASURED, at a matched camera: E01 renders #BFA088 under configuration A
 * and #D4BA9A under C, against a delivered #EDDAB4. C is not a perfect match
 * -- the road is lit and shaded and §2 does not ask for one -- but A is a
 * muddy brown and C is ivory.
 *
 * Provisional, and still subject to the owner's visual approval: A and B
 * remain reachable as developer comparisons.
 */
export const DEFAULT_LIGHTING_CONFIGURATION: LightingConfigurationName = 'balanced';

export const WORKING_PALETTE = {
  celestialLavender: 0xa88bc0,
  distantSky: 0xd9a7bf,
  goldenCloudHighlight: 0xffe4a0,
  cloudShadow: 0xd5a35d,
  snakeWaySurface: 0xe9d9b9,
  roadDetailing: 0xb3a080,
  gokuOrange: 0xec782e,
  gokuBlue: 0x304b88,
  atmosphericShadow: 0x40334f,
} as const;

/** Road surface, side and underside material parameters (section 6). */
export interface RoadMaterialConfig {
  /**
   * Longitudinal length of one repeat of the surface texture, metres.
   *
   * MUST divide the chunk length, or the texture seams at every chunk
   * boundary. `RoadUv.validateRoadUvConfig` enforces it at construction
   * rather than leaving it to be noticed in a screenshot.
   */
  readonly surfaceTileLengthMetres: number;
  readonly surfaceWidthRepeats: number;
  readonly sideTileLengthMetres: number;
  /**
   * Side texture repeats up the wall, or null to derive square texels.
   *
   * Null is the M1.4-D1 §3 approved provisional default; see the long note in
   * `RoadUv.ts`. A number forces the old fixed mapping, for comparison.
   */
  readonly sideHeightRepeats: number | null;
  /**
   * Flip the side texture vertically (M1.4-D1 §9).
   *
   * Developer-only comparison. The delivered E02 has its scale tips toward
   * the raster bottom, and the engine's decode path (`imageOrientation:
   * 'flipY'`, so raster row 0 lands at V = 0) combined with the wall's V
   * convention (0 at the lip, 1 at the base) should put the tips pointing
   * DOWN the wall. That chain is three conventions deep and the last time a
   * flipY assumption was reasoned about rather than looked at, Goku shipped
   * upside down with his directional rows mirrored (M1.4-C2 D-34).
   *
   * So the alternative is reachable and the choice is evidenced by a
   * screenshot. §9 forbids modifying the source texture to compensate for a
   * UV error, and this does not: it changes the V the mesh asks for.
   */
  readonly sideTextureFlipped: boolean;
  /**
   * Visual cross-section of the road body (M1.4-D1 revised §5).
   *
   * `rounded` sweeps a flattened semi-ellipse below the navigable surface so
   * Snake Way reads as the back of an enormous serpent. `rectangular` is the
   * previous vertical-wall slab, retained as a developer comparison.
   *
   * VISUAL ONLY. The navigable surface, its edges, the centreline and the
   * collision geometry are untouched: the body hangs below an unchanged road.
   */
  readonly bodyProfile: 'rectangular' | 'rounded';
  /**
   * Maximum body depth as a fraction of the navigable road WIDTH.
   *
   * §6's three comparison profiles are 0.25 shallow, 0.5 rounded and 0.85
   * deep. 0.5 on an 11 m road is 5.5 m of belly below the surface.
   */
  readonly bodyDepthFraction: number;
  /**
   * Absolute cap on body depth, metres.
   *
   * §6 asks whether proportional scaling produces unreasonable depths on
   * unusually wide road sections, and to propose a bounded relationship
   * rather than applying the ratio blindly. It does: depth is a fraction of
   * WIDTH, so a wide section gets a deep body, and depth is what costs
   * clearance against road below it. So the ratio is capped.
   */
  readonly bodyMaximumDepthMetres: number;
  /**
   * Fraction of the cross-section arc reserved for the ventral belly plates.
   *
   * Centred on the lowest point of the body. §9 suggests the lower 25-40% of
   * the curved underside arc; 0.3 is the middle of that range. This region
   * gets its own material group so E03 can be dropped in without touching
   * the flanks.
   */
  readonly ventralArcFraction: number;
  /** Draw the surface texture at all. Developer-only (§18). */
  readonly surfaceTextureEnabled: boolean;
  /** Draw the side texture at all. Developer-only (§18). */
  readonly sideTextureEnabled: boolean;
  readonly undersideTileLengthMetres: number;
  readonly undersideWidthRepeats: number;
  /** Multiplies the road's own thickness for the underside's visual depth. */
  readonly thicknessScale: number;
  /** Minimum rendered slab thickness, metres, so a thin road still reads as solid. */
  readonly minimumThicknessMetres: number;
  readonly surfaceColour: number;
  readonly sideColour: number;
  readonly undersideColour: number;
  /** Tint multiplied into the serpent-scale side detail. */
  readonly scaleDetailColour: number;
  /** Surface roughness, 0..1. Anime cel surfaces are matte. */
  readonly roughness: number;
}

/** Layered cloud-ocean rendering (section 7). */
export interface CloudRenderConfig {
  /** Number of stacked cloud sheets. Dominates the cloud's draw cost. */
  readonly layerCount: number;
  /** Vertical spacing between sheets, metres. */
  readonly layerSpacingMetres: number;
  /** Half-extent of each sheet, metres. */
  readonly halfExtentMetres: number;
  /** Longitudinal/lateral size of one repeat of the cloud texture, metres. */
  readonly tileMetres: number;
  /** How much larger each successive layer's tiling is, so layers do not beat. */
  readonly tileGrowth: number;
  /** Drift speed of the topmost sheet, metres per second. */
  readonly driftMetresPerSecond: number;
  /** Opacity of the topmost sheet; deeper sheets are progressively fainter. */
  readonly topOpacity: number;
  /**
   * Draw E04 rather than the procedural placeholder (M1.4-D2 §24).
   *
   * True in production. False is the developer comparison the brief asks for:
   * "previous procedural cloud comparison". Switching this also switches the
   * blending mode back to the additive stacking the placeholder was tuned
   * for, so the comparison is honest about what the placeholder looked like.
   */
  readonly useProductionTexture: boolean;
  readonly highlightColour: number;
  readonly shadowColour: number;
  /** Resolution of the procedural cloud texture, pixels. */
  readonly texturePixels: number;
}

/**
 * The procedural golden cloud ocean (M1.4-D2-P).
 *
 * Production configuration for the cloud renderer that replaced the E04
 * horizontal sheets. The research knobs that are NOT here -- the
 * coverage-visualisation pass, the palette switch, the population comparison
 * multipliers -- are developer-only and live on the renderer's own settings
 * type, defaulted off.
 */
export interface ProceduralCloudConfig {
  readonly archetypeCount: number;
  readonly nearResolution: number;
  readonly farResolution: number;
  readonly lodDistanceMetres: number;
  readonly cellSizeMetres: number;
  readonly cellRadius: number;
  readonly formationsPerCell: number;
  readonly minScaleMetres: number;
  readonly maxScaleMetres: number;
  readonly verticalSpreadMetres: number;
  readonly verticalOffsetMetres: number;
  /** Multiplies the upper-layer population. */
  readonly populationMultiplier: number;
  /** Valley-filling lower layer, formations per cell. */
  readonly lowerFormationsPerCell: number;
  readonly lowerVerticalOffsetMetres: number;
  readonly lowerMinScaleMetres: number;
  readonly lowerMaxScaleMetres: number;
  /** Multiplies every formation's footprint without changing the count. */
  readonly footprintScale: number;
  /** Skip formations whose bounds lie outside the view frustum. */
  readonly cullingEnabled: boolean;
  readonly rimStrength: number;
  readonly occlusionStrength: number;
  readonly variationStrength: number;
  readonly bandSoftness: number;
  readonly atmosphereFadeMetres: number;
  readonly atmosphereColour: number;
}

/**
 * Glancing Edge Deflection (M1.5 §7–§9).
 *
 * The gameplay half of the serpent edge spikes: a grounded player crossing an
 * outer edge at a shallow angle glances off instead of falling.
 *
 * Deliberately weak. R06 and R07 are the game -- the road has edges you fall
 * from, and falling costs the journey -- so this forgives a twitch of the
 * steering key and nothing more. Every value except the threshold is
 * provisional and awaits playtesting (§8.1).
 */
export interface EdgeDeflectionConfig {
  readonly enabled: boolean;
  /**
   * Impact angle below which the edge protects, degrees.
   *
   * Measured against the edge TANGENT, not its normal: 0 is parallel to the
   * edge and 90 is straight at it. That is the owner's definition in §7.1.
   * STRICTLY less than this value is protected, so 15.0 itself falls.
   */
  readonly impactAngleThresholdDegrees: number;
  /** Fraction of along-road speed kept through a deflection. */
  readonly tangentialRetention: number;
  /** Fraction of the outward speed returned as inward speed. */
  readonly inwardDeflectionRatio: number;
  /** Clearance inside the edge, beyond the collision radius, metres. */
  readonly safeClearanceMetres: number;
  /**
   * How long an impulse is suppressed after one, seconds.
   *
   * Prevents a single contact episode being charged a speed penalty every
   * simulation tick. It suppresses the IMPULSE only -- the protection itself
   * continues, because §12 forbids the timer opening a hole in it.
   */
  readonly suppressionSeconds: number;
  /**
   * Longest continuous edge contact the lip will protect, seconds.
   *
   * THE TARGETED CORRECTION §12 ASKS FOR, and it exists because the mechanic
   * failed that section's test on its first implementation.
   *
   * Without it, holding forward on a curve with no steering is a SHALLOW
   * departure -- the tangent rotates away under the player, so the drift angle
   * stays small -- and the lip therefore caught it indefinitely. Four existing
   * tests detected that: `manualSteering` asserts the road does not steer the
   * character, and `highSpeed` asserts departures are detected at fixture
   * speeds. The lip had become automatic steering, which §12 forbids by name
   * and which CLAUDE.md's architectural defaults forbid outright.
   *
   * So protection is budgeted, not unlimited -- and the budget counts
   * DEFLECTIONS, not contact time. A time budget was tried first and does not
   * work: contact is intermittent, because a deflected player is pushed 0.4 m
   * inside and takes a few tenths of a second to drift back out, so the clear
   * steps refunded the allowance faster than the contact steps spent it and
   * the lip stayed unlimited.
   *
   * This is a different mechanism from `suppressionSeconds`, which prevents
   * one contact episode being charged a speed penalty every tick and is
   * forbidden from ever causing a fall. The budget is what ends the episode.
   */
  readonly maxConsecutiveDeflections: number;
  /**
   * Time clear of the edge needed to restore the full budget, seconds.
   *
   * POSITIONAL, not temporal, as a fraction of the road half-width.
   *
   * The player must actually return toward the middle of the road before the
   * allowance comes back. Two time-based resets were tried and both failed
   * against the `manualSteering` tests: a per-step refund is banked between
   * intermittent bounces, and a continuous-clear-time requirement is satisfied
   * by the few tenths of a second a drifting player spends travelling back out
   * to the edge.
   *
   * Position discriminates the two cases cleanly, and without reading input --
   * which §7.1 forbids. A player who twitched and corrected comes back onto
   * the road. A player using the lip as automatic steering stays pinned
   * against it, because that is what using it as steering means.
   *
   * Without any reset the budget would be a lifetime allowance, and a player
   * who scraped the edge early would be unprotected for the rest of a
   * million-kilometre journey.
   */
  readonly contactResetLateralFraction: number;
}

/**
 * The serpent's edge spikes (M1.5 §3).
 *
 * Small triangular spikes along both outer edges of the roadway, as in the
 * anime. They are an anatomical feature of the serpent, not a guardrail: §2
 * forbids rails, barriers, fences, walls and oversized defensive spikes.
 *
 * All dimensions are experimental starting values (§3.1), referenced to the
 * nominal 11 m roadway, and await the owner's eye.
 */
export interface SerpentEdgeConfig {
  readonly enabled: boolean;
  /** Height above the roadway surface, metres. */
  readonly spikeHeightMetres: number;
  /** Longitudinal spacing along the route, metres. Derived from global station. */
  readonly spikeSpacingMetres: number;
  /** Extent along the road, metres. */
  readonly spikeBaseLengthMetres: number;
  /** Extent across the road, metres. */
  readonly spikeBaseWidthMetres: number;
  /**
   * How far each spike's base is sunk into the roadway surface, metres.
   *
   * REPLACES §3.1's "supporting lip height", which this originally implemented
   * as a vertical OFFSET -- and that was wrong in a way the owner spotted
   * immediately: it lifted every spike 8 cm clear of the road with nothing
   * underneath, so they floated instead of belonging to the path. §3.2 asks
   * for "consistent attachment to the serpent's outer edge" and that is the
   * opposite of a gap.
   *
   * A small negative offset instead, so the base sits just below the surface
   * and the spike grows out of the roadway rather than resting on it. Sinking
   * rather than exactly meeting it also avoids a hairline gap wherever the
   * surface tessellation and the spike base disagree by a fraction of a
   * millimetre.
   *
   * The continuous lip the same section asks for is now implemented
   * separately, as `lipEnabled` below. The two are complementary: the embed
   * seats each tooth in the surface, the lip carries the silhouette along the
   * whole edge between them.
   */
  readonly baseEmbedMetres: number;
  /**
   * The continuous supporting lip beneath the teeth (M1.5-corrections §3).
   *
   * A low wedge running the full length of both edges: a gentle inboard ramp
   * rising to a vertical outer face at the roadway boundary. Deliberately NOT
   * a guardrail -- there is no post, no top rail and no inward overhang, and
   * at 8 cm it is well below the point where it could read as a barrier.
   *
   * It does three things the teeth alone could not. It fills the valleys
   * between adjacent teeth so the rim reads as one piece of serpent rather
   * than a row of separate objects. It carries the edge silhouette at
   * distances where an individual tooth is subpixel. And it gives the teeth
   * something to stand on, which is what stops the join opening on a steep
   * grade.
   *
   * IT IS NOT A COLLIDER. Glancing Edge Deflection remains the sole edge
   * response (§9); the gameplay boundary is still `|lateral| > halfWidth` and
   * no geometry here is consulted by `src/player/`.
   */
  readonly lipEnabled: boolean;
  /** Height of the lip's outer face above the roadway surface, metres. */
  readonly lipHeightMetres: number;
  /**
   * How far inboard the lip's ramp begins, metres.
   *
   * Matched to `spikeBaseWidthMetres` so each tooth's footprint sits exactly
   * on the lip rather than straddling its inner edge. The ramp is therefore
   * 8 cm of rise over 25 cm of run -- about 18 degrees, a chamfer rather than
   * a step.
   *
   * The navigable width is unchanged regardless: the gameplay boundary is not
   * geometric.
   */
  readonly lipWidthMetres: number;
  /** Achromatic shade for the lip, modulating E02 exactly as the teeth do. */
  readonly lipShade: number;
  /**
   * Achromatic shade applied to the spike faces.
   *
   * The E02 scale texture is the sole colour authority (M1.4-D1 defect D-30),
   * so these modulate it rather than tinting it. Two values give the "subtle
   * colour variation between spike faces" §3.3 asks for without inventing a
   * second colour.
   */
  readonly spikeTipShade: number;
  readonly spikeBaseShade: number;
  /**
   * Beyond this sample stride a chunk is treated as distant and emits no
   * individual teeth -- only the continuous lip.
   *
   * The road mesh already coarsens distant chunks by raising the stride, so
   * this reuses that decision rather than inventing a second distance metric.
   *
   * RAISED FROM 2 TO 3 in the correction pass. At 2 it excluded the LOW
   * graphics preset entirely, because low's `nearMeshSampleStride` is 3 -- so
   * a low-preset player saw no serpent teeth anywhere on Snake Way. That was
   * never an intended visual result: the teeth are part of the road's
   * recognisable appearance and they are the visual explanation for why a
   * shallow scrape is survivable. 3 admits every preset.
   */
  readonly detailStrideLimit: number;
}

/** Sky rendering (section 8). */
/**
 * Named sky palettes (M1.4-E05-F §4, §8).
 *
 * Two, so the developer panel can A/B them and "restore previous baseline"
 * means something concrete rather than "whatever the defaults were before
 * someone edited them".
 */
export interface SkyPalette {
  readonly zenithColour: number;
  readonly midColour: number;
  readonly lowerColour: number;
  readonly horizonColour: number;
  readonly zenithElevationDegrees: number;
  readonly midElevationDegrees: number;
  readonly lowerElevationDegrees: number;
}

/** The palette in production before M1.4-E05-F. Kept as the comparison baseline. */
export const SKY_PALETTE_APPROVED: SkyPalette = {
  zenithColour: WORKING_PALETTE.celestialLavender,
  // The old gradient had no mid or lower stop; these reproduce its two-stop
  // look by sitting on the straight line between its ends, so switching to
  // this palette really does restore the previous appearance.
  midColour: 0xb995c5,
  lowerColour: 0xc99fc2,
  horizonColour: WORKING_PALETTE.distantSky,
  zenithElevationDegrees: 90,
  midElevationDegrees: 45,
  lowerElevationDegrees: 15,
};

/**
 * The anime-reference palette (M1.4-E05-F §4).
 *
 * Colours are the brief's provisional values. The ELEVATIONS are mine, and
 * they are the part that makes the palette visible: the third-person camera
 * reveals roughly the lowest 15 degrees of sky, so all four stops are placed
 * inside that band. Spread over 0-90 degrees -- where the previous palette
 * put them -- the player would see only the horizon pink and never the
 * violet.
 */
export const SKY_PALETTE_ANIME: SkyPalette = {
  zenithColour: 0xac61c5,
  midColour: 0xc47ad5,
  lowerColour: 0xe5aae5,
  horizonColour: 0xf8d1dc,
  // Inside the ~15 degrees of sky the running camera shows. 18 rather than 15
  // for the top stop so the violet is fully reached just above the top of the
  // frame instead of only being approached at it.
  zenithElevationDegrees: 18,
  midElevationDegrees: 8,
  lowerElevationDegrees: 3,
};

export interface SkyRenderConfig extends SkyPalette {
  /** Golden light reflected up off the cloud ocean. */
  readonly cloudGlowColour: number;
  /** Radius of the sky dome, metres. Follows the camera, so this is arbitrary but must sit inside the far plane. */
  readonly domeRadiusMetres: number;
  /** How sharply the horizon band falls off. Higher is tighter. */
  readonly horizonExponent: number;
  /** How far below the horizon the golden glow reaches, as a fraction of the dome. */
  readonly glowSpread: number;
  /**
   * E05 celestial horizon: the painted distant cloud band (M1.4-E05-D).
   *
   * Composited inside the sky shader rather than on geometry of its own, so
   * it adds no draw call, cannot be depth-ordered wrongly, and is immune to a
   * floating-origin rebase for the same two reasons the dome is: the dome
   * follows the camera and the shader colours by DIRECTION, which no
   * translation changes.
   */
  readonly horizon: CelestialHorizonConfig;
  /**
   * Encode the dome's output from linear to sRGB (M1.4-E05-R).
   *
   * See the long note in `SkyDome`'s fragment shader. Short version: this is a
   * raw ShaderMaterial, so three.js injects no output transfer function into
   * it, while the colours and textures feeding it ARE in linear space. Without
   * this the whole dome renders darker and more saturated than authored, and
   * E05's mid-tones -- the only rows of it the cloud ocean leaves visible --
   * are darkened about 2.3x, which is the muddy brown band.
   */
  readonly encodeOutputColourSpace: boolean;
}

/**
 * E05 celestial horizon band (M1.4-E05-D §6, §7, §10).
 *
 * Angles are ELEVATION in degrees, not fractions of the dome: the shader maps
 * the band by `asin(direction.y)` so a given extent subtends the same angle
 * wherever it is placed. Using `direction.y` directly would have been cheaper
 * and would have compressed the band toward the horizon, which is exactly
 * where §6 forbids distortion.
 */
export interface CelestialHorizonConfig {
  readonly enabled: boolean;
  /** Overall opacity multiplier applied on top of the texture's own alpha. */
  readonly opacity: number;
  /** Elevation of the band's vertical centre, degrees. Negative is below the horizon. */
  readonly centreElevationDegrees: number;
  /** Total angular height of the band, degrees. */
  readonly extentDegrees: number;
  /** Horizontal repetitions around the full 360 degrees of azimuth. */
  readonly azimuthRepeats: number;
  /** Rotates the band around the azimuth, in texture units (0..1 is one repeat). */
  readonly azimuthOffset: number;
  /**
   * Extra fade applied at the top and bottom of the band, 0..0.5 of its height.
   *
   * ZERO BY DEFAULT, deliberately. The delivered texture already carries its
   * own alpha ramps -- measured, it fades in over rows 11-192 and out over
   * rows 345-500 -- so the artwork is authoritative and these only exist
   * because §10 asks for the controls. Setting them non-zero narrows what the
   * art agent painted.
   */
  readonly upperFade: number;
  readonly lowerFade: number;
  /**
   * Flips the band vertically.
   *
   * Reachable rather than reasoned about, because the orientation chain here
   * is three conventions deep -- the raster, `imageOrientation: 'flipY'` in
   * the decoder, and the shader's own V mapping -- and the last time that
   * chain was reasoned about instead of looked at, the delivered Goku shipped
   * upside down with his directional rows mirrored (M1.4-C2 D-34). The
   * default is the value a rendered screenshot showed to be correct; see the
   * milestone notes.
   */
  readonly flipVertical: boolean;
}

/** Speed-dependent visual effects (section 12). Each is independently switchable. */
export interface VisualEffectsConfig {
  readonly windStreaksEnabled: boolean;
  /** Speed at which wind streaks begin to appear, m/s. */
  readonly windStreakOnsetMetresPerSecond: number;
  readonly windStreakCount: number;
  readonly windStreakColour: number;
  readonly flightTrailEnabled: boolean;
  readonly flightTrailColour: number;
  readonly brakeEffectEnabled: boolean;
  readonly brakeEffectColour: number;
  readonly contactShadowEnabled: boolean;
  readonly haloEnabled: boolean;
}

/** Character sprite pipeline (sections 10 and 12). */
/**
 * Animation cadence against movement speed (M1.4-C2 §6).
 *
 * FPS rather than cycles-per-second, because that is how the art agent
 * specified the delivery (80 ms per frame = 12.5 FPS) and how an animator
 * thinks. Cycles per second depends on the frame count, which changed from
 * eight to six mid-milestone — expressing the curve in FPS meant the curve did
 * not have to change with it.
 *
 * Anchored and interpolated rather than a formula. §6 forbids linear scaling
 * with speed ("visually chaotic limb movement" across a 10x speed range) and
 * supplies these points; a curve through given points is also something the
 * owner can read and amend, which a square root is not.
 *
 * The shape is deliberately flat: a 10x change in speed buys a 1.6x change in
 * cadence. Goku covers more ground per stride at speed rather than cycling his
 * legs ten times faster, which is both what the source material looks like and
 * the only option that stays watchable.
 */
export interface AnimationRateAnchor {
  readonly speedMetresPerSecond: number;
  readonly framesPerSecond: number;
}

export const RUN_ANIMATION_RATE_ANCHORS: readonly AnimationRateAnchor[] = [
  { speedMetresPerSecond: 30, framesPerSecond: 10 },
  { speedMetresPerSecond: 60, framesPerSecond: 12 },
  { speedMetresPerSecond: 100, framesPerSecond: 13 },
  { speedMetresPerSecond: 150, framesPerSecond: 14 },
  { speedMetresPerSecond: 200, framesPerSecond: 15 },
  { speedMetresPerSecond: 300, framesPerSecond: 16 },
];

/**
 * The animation states the character sprite can be asked for.
 *
 * M1.4-C3 split `airborne` into `ascend` and `descend`, because A04 and A05
 * are different poses chosen by the sign of the vertical velocity, and added
 * `flight-accelerated` for A07.
 *
 * `airborne` is retained as a state NAME an atlas may declare, so an atlas
 * supplying one undirected airborne pose still resolves. Nothing selects it
 * directly any more.
 *
 * Declared here rather than in `src/rendering/SpriteDirection.ts` because
 * `CharacterSpriteConfig.forcedState` is typed by it and config must not
 * import from rendering. `SpriteDirection` re-exports it, so every existing
 * import site is unchanged.
 */
export type CharacterAnimationState =
  | 'idle'
  | 'walk'
  | 'run'
  | 'brake'
  | 'ascend'
  | 'descend'
  | 'airborne'
  | 'flight'
  | 'flight-accelerated'
  | 'land';

export interface CharacterSpriteConfig {
  /**
   * Drawn body height as a multiple of the character's PHYSICAL height.
   *
   * 1.0 means the artwork's body is rendered exactly 1.75 m tall — the same
   * height the collision capsule uses. M1.4-A shipped 1.25, which drew a
   * 2.19 m character over a 1.75 m body for no stated reason; with real
   * artwork to look at there is no reason to keep the discrepancy.
   *
   * This multiplies the drawn body only. It cannot affect collision, which
   * reads `character.heightMetres` and never sees this value (M1.4-C1 §6:
   * "these controls must not affect gameplay physics").
   */
  readonly quadHeightScale: number;
  /**
   * Vertical offset applied to the sprite, metres. Positive lifts it.
   *
   * Zero by default and exposed for inspection (§6). A billboard standing on
   * a sloped road can have its feet clipped by the surface it is standing on,
   * and a centimetre or two of lift is the usual remedy. It moves the DRAWING
   * only; the contact shadow stays on the surface.
   */
  readonly verticalOffsetMetres: number;
  readonly landingHoldSeconds: number;
  readonly idleSpeedMetresPerSecond: number;
  readonly walkCyclesPerSecond: number;
  readonly runCyclesPerSecond: number;
  readonly maximumCyclesPerSecond: number;
  readonly idleCyclesPerSecond: number;
  /**
   * The §6 cadence curve. Null falls back to the pre-A03 cycles-per-second
   * scaling, which is kept only so the developer placeholder atlas still
   * animates the way M1.4-A described.
   */
  readonly runRateAnchors: readonly AnimationRateAnchor[] | null;
  /**
   * Developer override, frames per second. Null uses the curve.
   *
   * §5 asks for playback comparisons at 6, 9, 12.5, 15 and 18 FPS, which is
   * what this is for.
   */
  readonly runFramesPerSecondOverride: number | null;
  /** Freezes the animation on whatever frame it is showing (§5). */
  readonly animationPaused: boolean;
  /**
   * Forces a specific frame index, or null for normal playback (§5).
   *
   * Paired with `animationPaused` this is the step-one-frame control: pause,
   * then set the index.
   */
  readonly animationFrameOverride: number | null;
  /**
   * Speed at or above which the character is RUNNING, m/s, and the width of
   * the hysteresis band below it.
   *
   * §7 requires that transitions near the threshold are stable and that
   * braking does not flicker between idle and running. A single threshold
   * flickers whenever speed dithers across it, which braking does by
   * definition — it crosses every speed on the way down. The band means the
   * state only falls back to idle once the speed has dropped clearly below
   * where it started running.
   */
  readonly runThresholdMetresPerSecond: number;
  readonly runThresholdHysteresisMetresPerSecond: number;
  /**
   * Dead band around zero vertical velocity, m/s (M1.4-C3 §10).
   *
   * Rendering-only. Inside the band the previous ascend/descend answer is
   * held, which both stops the apex flickering and produces §5's required
   * behaviour of holding the ascent's final tucked frame through the apex.
   *
   * 0.5 m/s. At the jump's peak the vertical velocity passes through zero at
   * roughly the gravity rate, so this band is crossed in about 0.05 s — long
   * enough to absorb the integrator's dithering, short enough that the switch
   * to the descent pose still reads as happening at the top of the arc.
   */
  readonly apexToleranceMetresPerSecond: number;
  /**
   * Developer-only: force one animation state regardless of movement.
   *
   * §14 asks for a control that selects any approved animation for
   * inspection, which matters most for A07 — it has no authoritative
   * gameplay state at all (§9) and is otherwise unreachable.
   */
  readonly forcedState: CharacterAnimationState | null;
  /**
   * Draw the composited A07 atlas instead of A06 plus the independent aura.
   *
   * §8 asks for both approaches to be implemented and compared, and prefers
   * the independent one — so this defaults to false. The composite remains as
   * the fallback the brief asks to retain.
   */
  readonly compositedAura: boolean;
  /** Developer override for the aura's own frame rate. Null uses its metadata. */
  readonly auraFramesPerSecondOverride: number | null;
  /**
   * Altitude over which the contact shadow fades out, metres (M1.4-C3 §13).
   *
   * A contact shadow is a proximity cue: at the top of a jump it should be
   * faint, and in high flight it should be gone, or it reads as a decal
   * painted on the road rather than a shadow cast by a character above it.
   *
   * 40 m, derived from the jump the game actually has rather than guessed.
   * MEASURED in-engine: a jump peaks at 8.5 m from a 100 m/s run and 12.7 m
   * from standing. A first attempt at 12 m was wrong — it erased the shadow
   * at the apex of a standing jump, which is precisely when the player needs
   * it, because the contact shadow is the only cue for where they will land.
   *
   * At 40 m a 12.7 m apex still draws the shadow at 0.68 of full strength, so
   * the landing cue survives the whole arc, and only sustained powered flight
   * climbs far enough to lose it — which is the distinction worth drawing.
   *
   * Rendering-only, and the shadow's POSITION is still the surface sample the
   * simulation supplies, so this cannot affect landing or collision.
   */
  readonly contactShadowAltitudeFadeMetres: number;
  /** Opacity floor as a fraction of the base, so the cue never vanishes mid-jump. */
  readonly contactShadowMinimumOpacityFraction: number;
  /**
   * Nearest-neighbour magnification instead of linear.
   *
   * False for the A02 artwork. MEASURED, because the first estimate was wrong:
   * at the gameplay camera Goku's body is 133 px tall on a 900 px viewport, so
   * the 256-pixel frame maps to about 156 px — the sprite is MINIFIED to
   * roughly 0.6x, not drawn near 1:1 as first assumed. (A vertical billboard
   * is also foreshortened 18% by a camera looking down at 35°, which is part
   * of why.)
   *
   * Minification is exactly where nearest-neighbour aliases worst: it picks
   * one source texel per screen pixel and drops the rest, so a moving sprite
   * shimmers. Linear averages them. For a game whose camera is almost always
   * moving and whose sprite is almost always minified, linear is the right
   * default; nearest is available for close inspection.
   */
  readonly pixelated: boolean;
  /**
   * Alpha below which a fragment is discarded rather than blended.
   *
   * Deliberately TINY. A high alpha test (M1.4-A used 0.5) throws away the
   * anti-aliased edge the art agent preserved, leaving hard jaggies on every
   * silhouette — which §8 asks to be evaluated. 0.02 discards only fragments
   * that are effectively invisible, so the soft edge survives.
   */
  readonly alphaTest: number;
  /**
   * Draw order for the character, relative to the transparent cloud sheets
   * (which use 10 and up).
   *
   * Above them, deliberately. The sprite does not write depth, so a cloud
   * sheet drawn after it would paint over it even when the sheet is further
   * away. Drawing the character last is wrong only if the character is
   * genuinely behind a sheet, which does not happen in ordinary play — the
   * sheets are at and below the cloud surface and the character is on the
   * road. The limitation is recorded rather than hidden.
   */
  readonly renderOrder: number;
  /**
   * Multiplies the contact shadow's radius, which is `radiusMetres * 1.6`.
   *
   * 0.625 makes the shadow radius exactly the character's COLLISION radius
   * (0.35 m), which is the only principled size available: it is the
   * character's actual footprint. M1.4-A's 1.0 drew a 1.12 m disc under a
   * 1.75 m character — as wide as he is tall — which was unnoticeable under a
   * primitive placeholder and obvious under artwork.
   */
  readonly contactShadowScale: number;
  /**
   * Contact shadow opacity.
   *
   * Lower than M1.4-A's 0.4: a hard-edged flat disc at 0.4 reads as a painted
   * hole in a pale ivory road. This is a provisional value for the owner to
   * judge, and a soft-edged shadow is an art request rather than a tuning
   * change.
   */
  readonly contactShadowOpacity: number;
  /**
   * Contact shadow edge softness, 0..1 (M1.4-C1-V §3).
   *
   * 0 is the hard-edged disc M1.4-C1 shipped; 1 fades to nothing from the
   * centre. Implemented as a procedurally generated radial-gradient alpha
   * texture, which is a technical material rather than artwork — a genuinely
   * painted shadow is still an art request.
   */
  readonly contactShadowSoftness: number;
  /**
   * Direction error, degrees, above which the HUD reports the sprite set as
   * too coarse. With the four-view A02 package the worst case is 67.5°, and
   * saying so is more useful than hiding it.
   */
  readonly directionErrorWarningDegrees: number;
}

export interface VisualConfig {
  readonly road: RoadMaterialConfig;
  readonly clouds: CloudRenderConfig;
  /** The procedural golden cloud ocean, production (M1.4-D2-P). */
  readonly proceduralClouds: ProceduralCloudConfig;
  /** M1.5: the serpent's edge spikes. */
  readonly serpentEdge: SerpentEdgeConfig;
  readonly sky: SkyRenderConfig;
  readonly effects: VisualEffectsConfig;
  readonly characterSprite: CharacterSpriteConfig;
  /** Draw the procedural UV test pattern instead of the plain surface. */
  readonly roadTestPattern: boolean;
}

export type GraphicsPresetName = 'low' | 'medium' | 'high';

/**
 * Settings a player may change (section 14).
 *
 * Provisional: the three presets exist so performance can be measured across a
 * range, not because the range has been validated on a range of machines. Only
 * one machine has run them.
 */
export interface GraphicsConfig {
  readonly preset: GraphicsPresetName;
  readonly cloudLayerCount: number;
  readonly cloudTexturePixels: number;
  /** Chunks drawn ahead; the dominant cost of distant road. */
  readonly chunksAhead: number;
  readonly chunksBehind: number;
  /** Mesh sample stride for chunks near the player. */
  readonly nearMeshSampleStride: number;
  /** Mesh sample stride for chunks beyond `lodDistanceChunks`. */
  readonly farMeshSampleStride: number;
  /** Chunk distance at which the far stride takes over. */
  readonly lodDistanceChunks: number;
  readonly maximumPixelRatio: number;
  readonly antialias: boolean;
  readonly skyDomeEnabled: boolean;
  readonly effectsEnabled: boolean;
  /**
   * Requested anisotropic filtering for the tiling road textures (M1.4-D1
   * §11, §12).
   *
   * Clamped to what the hardware reports, so this is a request and not a
   * promise -- `Renderer` reports the figure actually applied.
   *
   * It matters more here than in most games. Snake Way is seen at a shallow
   * depression and run along at up to 300 m/s, which is the exact case
   * isotropic filtering handles worst: a texel footprint that is long in one
   * axis and narrow in the other gets a square filter, so the surface either
   * aliases or blurs. §12 asks for crawling and shimmer to be evaluated
   * rather than hidden, and this is the one setting that genuinely reduces
   * both without removing detail.
   *
   * A texture quality setting is exactly what §16 permits to differ between
   * presets, so it does: 1 (off), 4, 8.
   */
  readonly textureAnisotropy: number;
  /**
   * Radial segments across the rounded body's cross-section (§8).
   *
   * Half the arc, counted from one road edge to the belly, so the full
   * cross-section is twice this. §8 suggests 8 / 16 / 24 for low / medium /
   * high and 4-6 for the distant LOD; these are provisional and profiled.
   */
  readonly bodySegments: number;
  /** Radial segments for chunks beyond `lodDistanceChunks`. */
  readonly farBodySegments: number;
}

export const GRAPHICS_PRESETS: Readonly<Record<GraphicsPresetName, GraphicsConfig>> = {
  low: {
    preset: 'low',
    cloudLayerCount: 1,
    cloudTexturePixels: 256,
    chunksAhead: 2,
    chunksBehind: 1,
    nearMeshSampleStride: 3,
    farMeshSampleStride: 8,
    lodDistanceChunks: 1,
    maximumPixelRatio: 1,
    antialias: false,
    // TRUE at every preset since M1.4-D2-R.
    //
    // This was false, and it meant the purple void ADR-0030 removed was still
    // present at the low preset: with no dome there is nothing to draw but the
    // flat lavender `scene.background`, in every direction including downward.
    // Caught by the cross-preset sky check the Golden Sea brief asked for.
    //
    // The saving it was making is not real. The dome is a 24x16 sphere -- 736
    // triangles -- with an unlit gradient shader, no texture and no lighting,
    // drawn once per frame at a fixed cost that does not scale with anything.
    // It was almost certainly disabled here on the assumption that a 9000 m
    // dome was expensive, during the period when it was in fact being clipped
    // away entirely and costing nothing because it was never drawn.
    skyDomeEnabled: true,
    effectsEnabled: false,
    textureAnisotropy: 1,
    bodySegments: 8,
    farBodySegments: 4,
  },
  medium: {
    preset: 'medium',
    cloudLayerCount: 3,
    cloudTexturePixels: 512,
    chunksAhead: 3,
    chunksBehind: 1,
    nearMeshSampleStride: 2,
    farMeshSampleStride: 6,
    lodDistanceChunks: 2,
    maximumPixelRatio: 1.5,
    antialias: true,
    skyDomeEnabled: true,
    effectsEnabled: true,
    textureAnisotropy: 4,
    bodySegments: 16,
    farBodySegments: 6,
  },
  high: {
    preset: 'high',
    cloudLayerCount: 4,
    cloudTexturePixels: 1024,
    chunksAhead: 4,
    chunksBehind: 2,
    nearMeshSampleStride: 1,
    farMeshSampleStride: 4,
    lodDistanceChunks: 3,
    maximumPixelRatio: 2,
    antialias: true,
    skyDomeEnabled: true,
    effectsEnabled: true,
    textureAnisotropy: 8,
    bodySegments: 24,
    farBodySegments: 8,
  },
};

export const DEFAULT_VISUAL_CONFIG: VisualConfig = {
  road: {
    // 8 m divides the 2,000 m chunk 250 times, and matches the tonal band
    // length the technical material already used -- so the test pattern and
    // the bands agree about where a repeat starts.
    surfaceTileLengthMetres: 8,
    surfaceWidthRepeats: 1,
    // 4 m of scale detail per repeat: at the road's 11 m width that makes
    // individual scales roughly a metre, which reads as scales rather than as
    // noise at the camera's distance.
    sideTileLengthMetres: 4,
    // Null: derived per chunk so the scale texels are square (§3). The old
    // value of 1 stretched them 3.33x horizontally.
    sideHeightRepeats: null,
    sideTextureFlipped: false,
    bodyProfile: 'rounded',
    bodyDepthFraction: 0.5,
    // 12 m. The deep 0.85 profile on the widest road the route contains would
    // otherwise go deeper than any clearance evidence covers.
    bodyMaximumDepthMetres: 12,
    ventralArcFraction: 0.3,
    surfaceTextureEnabled: true,
    sideTextureEnabled: true,
    undersideTileLengthMetres: 16,
    undersideWidthRepeats: 1,
    thicknessScale: 1,
    minimumThicknessMetres: 1.2,
    surfaceColour: WORKING_PALETTE.snakeWaySurface,
    sideColour: WORKING_PALETTE.roadDetailing,
    undersideColour: WORKING_PALETTE.atmosphericShadow,
    scaleDetailColour: WORKING_PALETTE.roadDetailing,
    roughness: 0.95,
  },
  serpentEdge: {
    enabled: true,
    // OWNER-SELECTED after reviewing the §16 height comparison (screenshots
    // 300-309): "the spikes on the left look perfect. spikeHeightMetres: 0.5,
    // spikeBaseLengthMetres: 1".
    //
    // Note what the pair implies, because it is deliberate rather than an
    // oversight: a 1.0 m base against the 0.9 m spacing means adjacent teeth
    // OVERLAP by 0.1 m instead of merely touching. The valleys between them
    // therefore never reach the roadway, which is what makes the rim read as
    // one continuous sawtooth rather than a row of separate spikes -- and a
    // continuous sawtooth is what the anime reference shows.
    //
    // 0.5 m height on a 1.0 m base gives h/base 0.5: broader and flatter teeth
    // than the equilateral proportion I had recommended. The owner saw both.
    spikeHeightMetres: 0.5,
    spikeSpacingMetres: 0.9,
    spikeBaseLengthMetres: 1,
    spikeBaseWidthMetres: 0.25,
    // The continuous supporting lip. 0.08 m is the owner's stated initial
    // experimental height; the width is matched to the tooth base so the two
    // line up rather than one straddling the other.
    lipEnabled: true,
    lipHeightMetres: 0.08,
    lipWidthMetres: 0.25,
    // Between the tooth base and tip shades, so the lip reads as the same
    // material the teeth grow out of rather than as a separate strip. Blue-grey
    // comes from E02 itself, which these modulate -- the texture stays the sole
    // colour authority (M1.4-D1 D-30), so the lip is automatically consistent
    // with the teeth and with the flank beside it.
    lipShade: 0.9,
    baseEmbedMetres: 0.02,
    spikeTipShade: 1.05,
    spikeBaseShade: 0.82,
    detailStrideLimit: 3,
  },
  proceduralClouds: {
    // THE OWNER-SELECTED PRODUCTION CONFIGURATION (M1.4-D2-P §2).
    //
    // Stated by the owner after playtesting: procedural 3D cloud geometry,
    // population multiplier 2.0x, lower valley-filling layer enabled,
    // footprint scale 1.30, frustum culling enabled, the existing two-tier
    // LOD, the existing validated archetypes and the existing playtested
    // shading -- then lower layer 3 per cell at -200 m.
    //
    // The owner's preference ranking on footprint scale was explicit:
    // 1.30 > 1.15 > 1.00. I recommended 1.15 and flagged that 1.30 inflates
    // formations toward 390 m; the owner chose 1.30 having seen all three,
    // which settles it.
    archetypeCount: 8,
    nearResolution: 36,
    farResolution: 16,
    lodDistanceMetres: 1400,
    cellSizeMetres: 360,
    cellRadius: 6,
    formationsPerCell: 3,
    minScaleMetres: 70,
    maxScaleMetres: 300,
    verticalSpreadMetres: 32,
    verticalOffsetMetres: -80,
    populationMultiplier: 2,
    lowerFormationsPerCell: 3,
    lowerVerticalOffsetMetres: -200,
    lowerMinScaleMetres: 140,
    lowerMaxScaleMetres: 420,
    footprintScale: 1.3,
    cullingEnabled: true,
    rimStrength: 0.4,
    occlusionStrength: 0.3,
    variationStrength: 0.1,
    bandSoftness: 0.07,
    atmosphereFadeMetres: 2600,
    // The same value the sky dome mixes toward below the horizon, so a
    // formation at the limit of visibility and the atmosphere behind it are
    // the same colour and there is no seam.
    atmosphereColour: 0xffe4a0,
  },
  clouds: {
    layerCount: 3,
    layerSpacingMetres: 55,
    halfExtentMetres: 6000,
    // 500 m, MEASURED rather than chosen (M1.4-D2 §9).
    //
    // The owner's inspection reported "large lavender and beige gaps". They
    // are a calibration problem, not an architecture problem: at a matched
    // cloud-level camera the share of the upper frame showing a purple gap
    // is 13.5% at 250 m, 4.5% at 500 m, 23.7% at the previous 900 m and
    // 18.1% at 2,000 m, with golden coverage 72.5 / 84.2 / 65.2 / 70.6%.
    //
    // Why 500 m wins: E04 is 38.07% fully transparent, so a single tile
    // cannot cover the sky. Coverage comes from tiles OVERLAPPING, and with
    // three layers at 500 / 800 / 1,280 m more tiles fall inside the view
    // frustum and their gaps stop coinciding. At 900 m the visible tiles are
    // few and large, so their holes line up and stay holes.
    tileMetres: 500,
    tileGrowth: 1.6,
    driftMetresPerSecond: 3.5,
    topOpacity: 0.92,
    useProductionTexture: true,
    highlightColour: WORKING_PALETTE.goldenCloudHighlight,
    shadowColour: WORKING_PALETTE.cloudShadow,
    texturePixels: 512,
  },
  sky: {
    // M1.4-E05-F: the anime-reference palette is the recommendation. The
    // previous one is `SKY_PALETTE_APPROVED`, one click away in the panel.
    ...SKY_PALETTE_ANIME,
    cloudGlowColour: WORKING_PALETTE.goldenCloudHighlight,
    // Inside the smallest far plane the speed-aware camera uses, so the dome
    // is never clipped, and large enough that its curvature is invisible.
    // MUST stay below `camera.farPlaneMetres` (4000 m), which is the SMALLEST
    // value the speed-aware far plane ever takes. This was 9000 m from M1.4-A
    // until M1.4-D2-R, and at 9000 m every triangle of the dome sat beyond the
    // far plane and was clipped -- `depthTest: false` does not exempt geometry
    // from frustum clipping. The entire sky was therefore the flat lavender
    // `scene.background`, which is what the "exposed purple void" below the
    // cloud deck actually was. MEASURED: the upper sky was byte-identical
    // #A88BC0 across 160 rows, and the downward view was 97.5% purple; at
    // 3000 m the sky is a gradient and the downward view is 0.0% purple.
    // 25% clear of the minimum far plane, so no rounding or field-of-view
    // change can clip it again.
    domeRadiusMetres: 3000,
    horizonExponent: 2.6,
    glowSpread: 0.35,
    encodeOutputColourSpace: true,
    horizon: {
      // FALSE, on measured evidence (M1.4-E05-F §5).
      //
      // E05 was brought in to supply a luminous horizon. The revised
      // four-stop sky palette now does that itself, computed rather than
      // painted -- so it cannot be occluded by the cloud ocean, has no
      // resolution limit, and cannot disagree with the sky it sits in.
      //
      // Against the revised palette E05 actively hurts at full opacity:
      // screenshot 370-C shows its lavender-to-tan rows dulling the new
      // luminous pink to a grey-olive cast. Restrained to 45% opacity over a
      // 16 degree band (370-D) it stops hurting but contributes nothing
      // visible -- indistinguishable from 370-B, which is the sky alone.
      //
      // So the brief's own instruction applies: "If the revised sky without
      // E05 produces the strongest anime fidelity, recommend that
      // configuration instead." The artwork is retained, loaded and one click
      // away in the developer panel; it is simply not in the recommended
      // composition.
      enabled: false,
      opacity: 1,
      // Sat just BELOW the horizon, not on it. The painting's opaque core is
      // its golden cloud bank, and a bank centred on the eye line would read
      // as a wall across the middle of the view -- which §7 forbids by name.
      // Centring it 6 degrees down puts the golden core at and below the eye
      // line, where the procedural cloud ocean already is, and leaves the
      // lavender fade reaching up into the sky rather than across it.
      centreElevationDegrees: -6,
      // 26 degrees total. Measured against the procedural field rather than
      // chosen: at the production cloud configuration the far cloud tops
      // subtend about 7 degrees above the horizon from the running camera, so
      // a band reaching ~7 degrees up meets them, and the rest hangs below
      // into the golden glow. Larger extents started to read as the elevated
      // wall §7 warns about.
      extentDegrees: 26,
      // ONE repetition around the full azimuth, per §6's instruction to begin
      // there. 2048 px over 360 degrees is 5.7 px per degree, which is soft
      // but acceptable for distant atmosphere, and one repeat cannot produce
      // a recognisable recurring motif.
      azimuthRepeats: 1,
      azimuthOffset: 0,
      upperFade: 0,
      lowerFade: 0,
      // TRUE, determined from a rendered screenshot and not from the decode
      // chain -- and the precaution earned its keep immediately: I derived
      // the answer as FALSE from the raster/flipY/V reasoning and the render
      // showed the opposite. False put the golden core high in the sky as a
      // muddy brown band; true puts it low at the horizon, continuous with
      // the procedural cloud ocean, with the lavender reaching up above it.
      // Evidence: 350-e05-flip-off.png against 350-e05-flip-on.png.
      flipVertical: true,
    },
  },
  effects: {
    windStreaksEnabled: true,
    // Half the walk speed above the default run speed: streaks appear when the
    // player is genuinely moving fast, not while jogging.
    windStreakOnsetMetresPerSecond: 60,
    windStreakCount: 24,
    windStreakColour: 0xffffff,
    flightTrailEnabled: true,
    flightTrailColour: WORKING_PALETTE.goldenCloudHighlight,
    brakeEffectEnabled: true,
    brakeEffectColour: WORKING_PALETTE.cloudShadow,
    contactShadowEnabled: true,
    haloEnabled: false,
  },
  characterSprite: {
    // 1.0: the drawn body is the physical body. See the interface comment.
    quadHeightScale: 1,
    verticalOffsetMetres: 0,
    landingHoldSeconds: 0.18,
    idleSpeedMetresPerSecond: 0.1,
    walkCyclesPerSecond: 1.8,
    runCyclesPerSecond: 2.6,
    // Section 12's bound. Four cycles per second is a fast but readable run;
    // beyond it the legs stop reading as legs.
    maximumCyclesPerSecond: 4,
    idleCyclesPerSecond: 0.5,
    runRateAnchors: RUN_ANIMATION_RATE_ANCHORS,
    runFramesPerSecondOverride: null,
    animationPaused: false,
    animationFrameOverride: null,
    // The walk speed, so "running" in the animation sense matches "running" in
    // the movement sense. 2 m/s of hysteresis is a quarter of the walk speed:
    // wide enough that braking cannot dither across it, narrow enough that the
    // character does not keep running after visibly stopping.
    runThresholdMetresPerSecond: 8,
    runThresholdHysteresisMetresPerSecond: 2,
    apexToleranceMetresPerSecond: 0.5,
    forcedState: null,
    compositedAura: false,
    auraFramesPerSecondOverride: null,
    contactShadowAltitudeFadeMetres: 40,
    contactShadowMinimumOpacityFraction: 0.15,
    pixelated: false,
    alphaTest: 0.02,
    renderOrder: 20,
    contactShadowScale: 0.625,
    contactShadowOpacity: 0.3,
    // Provisional. A soft edge reads better than a hard disc on a pale ivory
    // road, and the owner is being asked to judge it.
    contactShadowSoftness: 0.55,
    directionErrorWarningDegrees: 24,
  },
  roadTestPattern: false,
};

export interface GameConfig {
  readonly simulation: SimulationConfig;
  readonly movement: MovementConfig;
  readonly progression: ProgressionConfig;
  readonly stamina: StaminaConfig;
  readonly edgeDeflection: EdgeDeflectionConfig;
  readonly flight: FlightConfig;
  readonly character: CharacterConfig;
  readonly route: RouteConfig;
  readonly camera: CameraConfig;
  readonly presentation: WorldPresentationConfig;
  readonly render: RenderConfig;
  readonly visual: VisualConfig;
  readonly graphics: GraphicsConfig;
}

export const DEFAULT_CONFIG: GameConfig = {
  progression: DEFAULT_PROGRESSION,
  edgeDeflection: {
    enabled: true,
    // 15 degrees, requested by the owner (§7.2). The only non-provisional
    // value here.
    impactAngleThresholdDegrees: 15,
    tangentialRetention: 0.9,
    inwardDeflectionRatio: 0.1,
    safeClearanceMetres: 0.05,
    suppressionSeconds: 0.12,
    // ONE. MEASURED on a 1/300 m curve, holding forward with no steering,
    // against the closed-form departure station of 57.4 m:
    //
    //   0 deflections (off)  57.3 m   +0%
    //   1 deflection         81.0 m   +41%
    //   2 deflections        99.0 m   +72%
    //   3 deflections       116.9 m  +103%
    //
    // Each forgiveness buys about 20 m of extra ride. One is the most faithful
    // reading of "deliberately weak": a single glance is forgiven, and another
    // has to be earned by returning to the road.
    maxConsecutiveDeflections: 1,
    contactResetLateralFraction: 0.6,
  },
  stamina: {
    maximum: 100,
    restingRecoveryPerSecond: 5,
    walkingRecoveryPerSecond: 1,
    runningCostPerSecond: 0.1,
    jumpCost: 2,
    flightActivationCost: 10,
    flightCostPerSecond: 8,
    acceleratedFlightCostPerSecond: 15,
    infiniteStamina: false,
  },
  flight: {
    enabled: true,
    // Section 14: "use 300 m/s or lower as the initial experimental maximum".
    // Lower, and deliberately: flight that is as fast as running would make
    // running pointless whenever stamina allows, and section 16 asks for
    // flight NOT to be the optimal way to travel. Measured consequences are in
    // `docs/evidence/flight-balance.txt`.
    maxSpeedMetresPerSecond: 120,
    // 1,000 km/h, by owner request during M1.4-D2.
    acceleratedMaxSpeedMetresPerSecond: 1000 / 3.6,
    verticalSpeedMetresPerSecond: 40,
    accelerationMetresPerSecondSquared: 35,
    // Far more authority than grounded steering at the same speed, because
    // flight is for recovering from a missed jump and that needs real
    // manoeuvrability. It is still the player's input: nothing steers itself.
    steeringRadiansPerSecond: 1.2,
    maxAltitudeAboveRoadMetres: 600,
  },
  simulation: {
    fixedStepHz: 60,
    maxStepsPerFrame: 5,
    maxAccumulatedSeconds: 0.25,
  },
  movement: {
    // M0.2 §3: the owner found the initial speed too slow and 60 m/s fun.
    // These are the experimental defaults the brief asks for, not balance.
    walkSpeedMetresPerSecond: 8,
    runSpeedMetresPerSecond: 30,
    backwardSpeedMetresPerSecond: 4,
    accelerationMetresPerSecondSquared: 16,
    // 50 m/s^2, set by the project owner.
    //
    // AUTHORISED EXCEPTION to the M1.4-D2-P §10 scope freeze, which forbids
    // changing running physics. The owner instructed this value directly while
    // that freeze was in force, which overrides it; recorded here so the
    // deviation is visible rather than inferred from a diff.
    //
    // This is PASSIVE coasting deceleration, not the active brake. At 22 the
    // 300 m/s ceiling took 13.6 s and 2.05 km to coast down -- long enough
    // that a curve seen at the camera's draw distance arrived before the
    // character had slowed. At 50 the same coast takes 6.0 s and 900 m.
    decelerationMetresPerSecondSquared: 50,
    activeBrakeMetresPerSecondSquared: 70,
    steeringRadiansPerSecond: 2.4,
    steeringAuthorityAtRunSpeed: 0.45,
    lateralAccelerationBudgetMetresPerSecondSquared: 144,
    steeringFullAuthoritySpeedMetresPerSecond: 30,
    steeringTaperEndSpeedMetresPerSecond: 100,
    steeringTaperEndFraction: 0.6,
    playerSteeringSensitivity: 1,
    runTargetStepMetresPerSecond: 25,
    gravityMetresPerSecondSquared: 22,
    airSteeringFactor: 0.25,
    // M0.2: the owner reported the jump "does not feel correct". The M0 values
    // gave a 1.39 m apex and 0.65 s of airtime for a 1.75 m character — a
    // half-hearted hop rather than a Saiyan leap. See docs/architecture/
    // JUMPING_AND_AIRBORNE_PHYSICS.md for the audit.
    jumpImpulseMetresPerSecond: 18,
    airborneSteeringRadiansPerSecond: 0.9,
    airborneAccelerationMetresPerSecondSquared: 6,
    jumpHoldSeconds: 0.28,
    jumpHoldAccelerationMetresPerSecondSquared: 26,
    landingToleranceMetres: 1.2,
    landingSearchRadiusMetres: 220,
    // Defaults reproduce M0 behaviour exactly: `fixedRate` + `fixedAuthority`,
    // and at walking or prototype running speed the substep budget is never
    // reached (4.2 m/s at 60 Hz is 0.07 m per step).
    speedTransitionModel: 'fixedRate',
    accelerationTimeSeconds: 0.9,
    brakingTimeSeconds: 0.7,
    steeringModel: 'adaptive',
    lateralAccelerationLimitMetresPerSecondSquared: 400,
    maxSubstepDisplacementMetres: 1.5,
    maxSubstepsPerStep: 64,
  },
  character: {
    heightMetres: 1.75,
    radiusMetres: 0.35,
  },
  route: {
    chunkLengthMetres: 2000,
    sampleSpacingMetres: 2,
    roadWidthMetres: 11,
    roadThicknessMetres: 1.2,
    minimumCurveRadiusMetres: 95,
    maximumGrade: 0.1,
    chunkCacheSize: 16,
  },
  camera: {
    // 45 degrees and 3.5 m, both set by the project owner.
    //
    // A lower camera with a narrower field of view: the viewer sits closer to
    // the roadway and sees less of it to either side, which puts more of the
    // frame on Snake Way and the cloud ocean beyond it.
    //
    // Note for whoever next revisits the character artwork: A02-A07 were drawn
    // against the 55-degree, 6.5 m framing, and the drawn perspective already
    // disagreed with the camera by about 20 degrees (recorded in M1.4-C3 as the
    // strongest reason to settle the camera question). This change moves the
    // framing again, so that disagreement has changed too -- it is not made
    // worse or better by this edit in any measured way, but it is no longer the
    // same disagreement that was measured.
    fieldOfViewDegrees: 45,
    followDistanceMetres: 8,
    followHeightMetres: 3.5,
    lookAheadMetres: 30,
    lookAheadBlend: 0.3,
    lookTargetHeightMetres: 1.2,
    lookTargetMaxRiseMetres: 3,
    lookTargetMinRiseMetres: -4,
    airborneLookTargetHeightMetres: 1,
    lookTargetTransitionHalfLifeSeconds: 0.08,
    lookTargetTransitionSeconds: 0.3,
    positionSmoothingHalfLifeSeconds: 0.12,
    velocityFeedForwardFraction: 1,
    nearPlaneMetres: 0.2,
    farPlaneMetres: 4000,
    // Off by default, so the M0 camera is unchanged on the main route.
    speedAware: false,
    speedAwareReferenceSpeedMetresPerSecond: 27_778,
    speedAwareBaseSpeedMetresPerSecond: 12,
    fastFollowDistanceMultiplier: 3,
    fastFollowHeightMultiplier: 2.6,
    fastFieldOfViewDegrees: 34,
    reactionTimeSeconds: 0.25,
    lookAheadReactionMultiple: 8,
    minLookAheadMetres: 30,
    maxLookAheadMetres: 120_000,
    farPlaneLookAheadMultiple: 2.5,
    fastPositionSmoothingHalfLifeSeconds: 0.05,
  },
  presentation: {
    cloudLayerOffsetMetres: -260,
    cloudSurfaceElevationMetres: -60,
    cloudFogDepthMetres: 90,
    fallResetHeightMetres: -140,
    cloudPlaneHalfExtentMetres: 6000,
    // M1.4-A section 5: the working palette replaces M0's technical colours.
    // The road was a terracotta red chosen only to be unmistakable against the
    // sky; Snake Way is pale ivory.
    skyColour: WORKING_PALETTE.celestialLavender,
    cloudColour: WORKING_PALETTE.goldenCloudHighlight,
    roadColour: WORKING_PALETTE.snakeWaySurface,
    roadEdgeColour: WORKING_PALETTE.roadDetailing,
    // The rim is a CONTRASTING band, not a lighter one.
    //
    // On the terracotta road of M0-M1.3 a lighter rim was the obvious choice.
    // On pale ivory it is nearly invisible: the first M1.4-A palette used
    // 0xd8c59c, which has a luminance contrast of 1.10 against the surface --
    // a 10% difference marking the only hazard in the game. The road
    // detailing colour gives 1.35 and is already in the approved working
    // palette, and the lip then reads as the high-contrast line where ivory
    // meets the darker side wall. A regression test asserts the contrast
    // rather than the direction.
    roadRimColour: WORKING_PALETTE.roadDetailing,
    roadRimWidthMetres: 0.9,
    roadBandLengthMetres: 8,
    roadBandContrast: 0.8,
    sideWallTopShade: 1,
    sideWallBaseShade: 0.68,
    roadStripeColour: 0xf0d8b0,
    roadStripeHalfWidthMetres: 0.35,
    fogNearMetres: 400,
    fogFarMetres: 3600,
  },
  render: {
    chunksBehind: 1,
    chunksAhead: 2,
    meshSampleStride: 2,
  },
  visual: DEFAULT_VISUAL_CONFIG,
  // Medium by default: it is the preset that was profiled as comfortable, and
  // choosing automatically from the hardware would mean guessing from a
  // renderer string. The player can change it.
  graphics: GRAPHICS_PRESETS.medium,
};

/** Mutable copy helper for the developer panel. */
export function cloneConfig(config: GameConfig): GameConfig {
  return {
    simulation: { ...config.simulation },
    movement: { ...config.movement },
    progression: { ...config.progression },
    stamina: { ...config.stamina },
    edgeDeflection: { ...config.edgeDeflection },
    flight: { ...config.flight },
    character: { ...config.character },
    route: { ...config.route },
    camera: { ...config.camera },
    presentation: { ...config.presentation },
    render: { ...config.render },
    visual: {
      ...config.visual,
      road: { ...config.visual.road },
      clouds: { ...config.visual.clouds },
      proceduralClouds: { ...config.visual.proceduralClouds },
      serpentEdge: { ...config.visual.serpentEdge },
      sky: { ...config.visual.sky, horizon: { ...config.visual.sky.horizon } },
      effects: { ...config.visual.effects },
      characterSprite: { ...config.visual.characterSprite },
    },
    graphics: { ...config.graphics },
  };
}

/**
 * Applies a graphics preset, leaving every other part of the config alone.
 *
 * The signature is the enforcement: it returns a `GameConfig` whose
 * simulation, movement, route, player and world fields are the SAME objects it
 * was given. Section 14 requires graphics settings not to change authoritative
 * geometry or physics, and a function that cannot reach those fields cannot
 * change them.
 */
export function withGraphicsPreset(config: GameConfig, preset: GraphicsPresetName): GameConfig {
  const graphics = GRAPHICS_PRESETS[preset];
  return {
    ...config,
    graphics,
    // The renderer's chunk window is a graphics setting, so the preset owns it.
    // It affects what is DRAWN, never what exists: chunk geometry is a pure
    // function of (seed, chunkIndex) and the simulation samples the route, not
    // the meshes.
    render: {
      ...config.render,
      chunksAhead: graphics.chunksAhead,
      chunksBehind: graphics.chunksBehind,
      meshSampleStride: graphics.nearMeshSampleStride,
    },
  };
}
