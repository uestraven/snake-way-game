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
export const WORLD_GENERATION_VERSION = 1;

/**
 * Default universal world seed.
 *
 * Chosen by `scripts/find-seed.ts`, which searches for a seed whose opening
 * kilometres contain every geometry feature M0-E must demonstrate (a long
 * straight, a left sweep, a right sweep, a tight curve, and an elevation
 * change). The search is itself deterministic; see docs/milestones/M0.md.
 */
export const DEFAULT_WORLD_SEED = 'snake-way-0003';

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
export type SteeringModel = 'fixedAuthority' | 'lateralAcceleration';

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
   * Fraction of `steeringRadiansPerSecond` still available at run speed.
   * Models the fact that turning hard at speed should be harder.
   */
  readonly steeringAuthorityAtRunSpeed: number;
  readonly gravityMetresPerSecondSquared: number;
  /** Fraction of steering authority retained while airborne. */
  readonly airSteeringFactor: number;
  /** Upward speed imparted by the (experimental) jump. */
  readonly jumpImpulseMetresPerSecond: number;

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
  readonly character: CharacterConfig;
  readonly route: RouteConfig;
  readonly camera: CameraConfig;
  readonly presentation: WorldPresentationConfig;
  readonly render: RenderConfig;
}

export const DEFAULT_CONFIG: GameConfig = {
  simulation: {
    fixedStepHz: 60,
    maxStepsPerFrame: 5,
    maxAccumulatedSeconds: 0.25,
  },
  movement: {
    walkSpeedMetresPerSecond: 4.2,
    runSpeedMetresPerSecond: 11,
    backwardSpeedMetresPerSecond: 2.4,
    accelerationMetresPerSecondSquared: 16,
    decelerationMetresPerSecondSquared: 22,
    steeringRadiansPerSecond: 2.4,
    steeringAuthorityAtRunSpeed: 0.45,
    gravityMetresPerSecondSquared: 26,
    airSteeringFactor: 0.25,
    jumpImpulseMetresPerSecond: 8.5,
    // Defaults reproduce M0 behaviour exactly: `fixedRate` + `fixedAuthority`,
    // and at walking or prototype running speed the substep budget is never
    // reached (4.2 m/s at 60 Hz is 0.07 m per step).
    speedTransitionModel: 'fixedRate',
    accelerationTimeSeconds: 0.9,
    brakingTimeSeconds: 0.7,
    steeringModel: 'fixedAuthority',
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
    character: { ...config.character },
    route: { ...config.route },
    camera: { ...config.camera },
    presentation: { ...config.presentation },
    render: { ...config.render },
  };
}
