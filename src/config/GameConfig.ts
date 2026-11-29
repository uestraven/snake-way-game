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
export const WORLD_GENERATION_VERSION = 3;

/**
 * Maximum running speed for normal gameplay.
 *
 * **EXPERIMENTAL at 500 m/s (M1.1 section 7), not an approved final cap.**
 *
 * M1 set this to 100 m/s on the owner's report that movement became
 * unpredictable above it. The owner then reached ~500 m/s with developer tools,
 * found it "reasonably controllable on straightaways", and identified why:
 * "reducing steering sensitivity substantially improved high-speed control".
 * So the ceiling was never really about speed -- it was about steering
 * authority that did not fall off with it (see `steeringSensitivityAt`).
 *
 * This 500 m/s ceiling is for evaluation and requires the owner's validation
 * of the revised controls before it can be treated as approved. It is NOT
 * evidence that all terrain is navigable at that speed: the brief is explicit
 * on that point, and the measured answer is that it is not.
 *
 * It is enforced in `maxRunSpeedForExperience`, not merely declared here, so a
 * progression configuration cannot raise the ceiling by setting a larger
 * number. Exceeding it requires the explicit `developerExperimentAboveCap`
 * flag, which only developer-only code sets and which the production build
 * check greps for.
 *
 * At 100 m/s, 1,000,000 km of road is about 2,778 hours of active travel. That
 * duration is the intended design, not an oversight: see
 * `docs/architecture/WORLD_SCALE_FEASIBILITY.md`.
 */
export const PRODUCTION_MAX_RUN_SPEED_METRES_PER_SECOND = 500;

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
 * The experimental M1.1 progression curve (section 10).
 *
 * M1's power curve reached its cap after about 2,200 km, which the owner
 * rightly calls "too early for a game containing one million kilometres of
 * road": 99.8% of the journey had nothing further to earn. These anchors
 * spread the same improvement across the whole route, and the brief supplies
 * them directly.
 *
 * Interpolation is linear in log(distance), not in distance. Linear-in-distance
 * between anchors three orders of magnitude apart would make almost all the
 * gain happen inside the first anchor interval and then crawl; log spacing
 * matches how the anchors themselves are spaced and keeps the rate of
 * improvement perceptible at every scale. It is strictly monotonic and
 * continuous, so there are no sudden upgrades -- which section 10 requires.
 */
export const M11_PROGRESSION_ANCHORS: readonly ProgressionAnchor[] = [
  { distanceMetres: 0, speedMetresPerSecond: 30 },
  { distanceMetres: 100_000, speedMetresPerSecond: 50 },
  { distanceMetres: 1_000_000, speedMetresPerSecond: 75 },
  { distanceMetres: 5_000_000, speedMetresPerSecond: 100 },
  { distanceMetres: 25_000_000, speedMetresPerSecond: 150 },
  { distanceMetres: 50_000_000, speedMetresPerSecond: 200 },
  { distanceMetres: 100_000_000, speedMetresPerSecond: 250 },
  { distanceMetres: 250_000_000, speedMetresPerSecond: 350 },
  { distanceMetres: 500_000_000, speedMetresPerSecond: 425 },
  { distanceMetres: 750_000_000, speedMetresPerSecond: 475 },
  { distanceMetres: 1_000_000_000, speedMetresPerSecond: 500 },
];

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
  /** Exponential smoothing half-life for camera position, in seconds. */
  readonly positionSmoothingHalfLifeSeconds: number;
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
  /** Height of the golden cloud layer relative to the road, in metres. */
  readonly cloudLayerOffsetMetres: number;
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

export interface GameConfig {
  readonly simulation: SimulationConfig;
  readonly movement: MovementConfig;
  readonly progression: ProgressionConfig;
  readonly character: CharacterConfig;
  readonly route: RouteConfig;
  readonly camera: CameraConfig;
  readonly presentation: WorldPresentationConfig;
  readonly render: RenderConfig;
}

export const DEFAULT_CONFIG: GameConfig = {
  progression: DEFAULT_PROGRESSION,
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
    decelerationMetresPerSecondSquared: 22,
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
    fieldOfViewDegrees: 55,
    followDistanceMetres: 8,
    followHeightMetres: 6.5,
    lookAheadMetres: 30,
    lookAheadBlend: 0.3,
    lookTargetHeightMetres: 1.2,
    lookTargetMaxRiseMetres: 3,
    lookTargetMinRiseMetres: -4,
    airborneLookTargetHeightMetres: 1,
    positionSmoothingHalfLifeSeconds: 0.12,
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
    fallResetHeightMetres: -140,
    cloudPlaneHalfExtentMetres: 6000,
    skyColour: 0xd7aee0,
    cloudColour: 0xf0c25a,
    roadColour: 0xc96a4a,
    roadEdgeColour: 0x6d2d21,
    roadRimColour: 0xe8a877,
    roadRimWidthMetres: 0.9,
    roadBandLengthMetres: 8,
    roadBandContrast: 0.8,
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
};

/** Mutable copy helper for the developer panel. */
export function cloneConfig(config: GameConfig): GameConfig {
  return {
    simulation: { ...config.simulation },
    movement: { ...config.movement },
    progression: { ...config.progression },
    character: { ...config.character },
    route: { ...config.route },
    camera: { ...config.camera },
    presentation: { ...config.presentation },
    render: { ...config.render },
  };
}
