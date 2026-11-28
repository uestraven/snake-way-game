/**
 * M0.1 developer speed fixtures (F01–F10).
 *
 * Ten authored stretches of road, one per movement regime from 40 km/h to
 * 100,000 km/h, each available in three geometry presets. They exist so a
 * human can experience representative movement at each speed and tell us
 * which regimes are actually playable.
 *
 * These are EXPERIMENTAL FIXTURES, not canonical portions of Snake Way. They
 * are reachable only from the developer panel and are excluded from production
 * builds. Selecting one is not gameplay travel: it replaces the route.
 *
 * ---------------------------------------------------------------------------
 * How the geometry is derived
 * ---------------------------------------------------------------------------
 *
 * Nothing is scaled by a single global factor, because the quantities involved
 * do not scale together. Each is derived from the one thing that does not
 * change with speed — a human reaction time — and the consequences are
 * different for each:
 *
 *   reactionDistance   = speed * reactionTime                   (linear)
 *   roadWidth          = max(floorWidth, reactionDistance * minimumAngle)
 *                        so the road subtends a usable visual angle at the
 *                        distance the player must react to            (linear
 *                        above the floor, constant below it)
 *   minimumCurveRadius = reactionDistance^2 / roadWidth        (QUADRATIC —
 *                        this is why extreme speed demands enormous radii)
 *   lateralAccelLimit  = 2 * roadWidth / reactionTime^2        (INDEPENDENT of
 *                        speed: the acceleration needed to correct half a road
 *                        width inside one reaction time does not depend on how
 *                        fast you are going)
 *   stoppingDistance   = speed * brakingTime / 2                    (linear,
 *                        under the constant-time braking model)
 *
 * The floor widths and minimum visual angles are the three presets. Narrow is
 * demanding, balanced is the default, broad is forgiving.
 */

import {
  DEFAULT_CONFIG,
  PROGRESSION_DISABLED,
  type CameraConfig,
  type GameConfig,
  type MovementConfig,
  type RouteConfig,
} from '../config/GameConfig.js';
import {
  authoredProfileProvider,
  profileFromSegments,
  type AuthoredSegment,
} from '../world/AuthoredProfile.js';
import { Route } from '../world/Route.js';

/** Reaction time used for every derivation. A textbook visual-choice figure. */
export const REACTION_TIME_SECONDS = 0.25;

export type FixtureId =
  'F01' | 'F02' | 'F03' | 'F04' | 'F05' | 'F06' | 'F07' | 'F08' | 'F09' | 'F10';

export type GeometryPresetId = 'narrow' | 'balanced' | 'broad';

export interface GeometryPreset {
  readonly id: GeometryPresetId;
  readonly label: string;
  /** Smallest road width this preset will ever use, metres. */
  readonly floorWidthMetres: number;
  /** Visual angle the road must subtend at the reaction distance, degrees. */
  readonly minimumVisualAngleDegrees: number;
  /** Multiplier on the derived minimum curve radius. <1 is tighter. */
  readonly curveRadiusMultiplier: number;
}

export const GEOMETRY_PRESETS: Readonly<Record<GeometryPresetId, GeometryPreset>> = {
  narrow: {
    id: 'narrow',
    label: 'Narrow and demanding',
    floorWidthMetres: 7,
    minimumVisualAngleDegrees: 0.3,
    curveRadiusMultiplier: 0.8,
  },
  balanced: {
    id: 'balanced',
    label: 'Balanced',
    floorWidthMetres: 11,
    minimumVisualAngleDegrees: 0.8,
    curveRadiusMultiplier: 1,
  },
  broad: {
    id: 'broad',
    label: 'Broad and forgiving',
    floorWidthMetres: 20,
    minimumVisualAngleDegrees: 2,
    curveRadiusMultiplier: 1.6,
  },
};

export interface SpeedFixtureSpec {
  readonly id: FixtureId;
  readonly label: string;
  readonly targetSpeedKilometresPerHour: number;
  readonly targetSpeedMetresPerSecond: number;
  /** True for the regime the brief labels a stress experiment. */
  readonly stressExperiment: boolean;
}

function spec(
  id: FixtureId,
  kmh: number,
  label: string,
  stressExperiment = false,
): SpeedFixtureSpec {
  return {
    id,
    label,
    targetSpeedKilometresPerHour: kmh,
    targetSpeedMetresPerSecond: kmh / 3.6,
    stressExperiment,
  };
}

export const SPEED_FIXTURES: readonly SpeedFixtureSpec[] = [
  spec('F01', 40, 'Brisk human sprint'),
  spec('F02', 100, 'Motorway'),
  spec('F03', 500, 'Propeller aircraft'),
  spec('F04', 1_000, 'Near the speed of sound'),
  spec('F05', 2_500, 'Mach 2'),
  spec('F06', 5_000, 'Mach 4'),
  spec('F07', 10_000, 'Mach 8'),
  spec('F08', 25_000, 'Mach 20 — orbital'),
  spec('F09', 50_000, 'Mach 40'),
  spec('F10', 100_000, 'Mach 80 — stress experiment', true),
];

export function fixtureById(id: FixtureId): SpeedFixtureSpec {
  const found = SPEED_FIXTURES.find((candidate) => candidate.id === id);
  if (found === undefined) {
    throw new Error(`Unknown fixture ${id}`);
  }
  return found;
}

/** The fixture layout, as durations at the target speed. */
const LAYOUT_SECONDS = {
  spawnPad: 1.5,
  accelerationStraight: 6,
  sweepingCurve: 5,
  recoveryStraight: 2.5,
  tightCurve: 3,
  elevationChange: 4,
  finalStraight: 4,
} as const;

export interface FixtureGeometry {
  readonly spec: SpeedFixtureSpec;
  readonly preset: GeometryPreset;

  readonly reactionDistanceMetres: number;
  readonly roadWidthMetres: number;
  readonly roadHalfWidthMetres: number;
  /** Visual angle the road actually subtends at the reaction distance. */
  readonly roadAngleAtReactionDistanceDegrees: number;
  /** Approximate pixels across the road at 1920 px over a 78 degree view. */
  readonly roadPixelsAtReactionDistance: number;

  readonly minimumCurveRadiusMetres: number;
  readonly maximumCurvaturePerMetre: number;
  readonly sweepingCurveRadiusMetres: number;
  readonly tightCurveRadiusMetres: number;
  /** Heading change through the tight curve, degrees. */
  readonly tightCurveTurnDegrees: number;
  readonly maximumGrade: number;

  readonly stoppingDistanceMetres: number;
  readonly lateralAccelerationLimitMetresPerSecondSquared: number;
  readonly maxYawRateRadiansPerSecond: number;
  /** Lateral acceleration implied by the tight curve at target speed. */
  readonly tightCurveLateralAccelerationMetresPerSecondSquared: number;

  readonly totalLengthMetres: number;
  readonly chunkLengthMetres: number;
  readonly sampleSpacingMetres: number;
  readonly chunkCount: number;
  readonly substepsPerFixedStepAtTargetSpeed: number;
  readonly metresPerFixedStepAtTargetSpeed: number;

  readonly lookAheadMetres: number;
  readonly farPlaneMetres: number;
}

/** Pixels per degree at 1920 px across the camera's ~78 degree horizontal view. */
const PIXELS_PER_DEGREE = 1920 / 78;

function roundToMultiple(value: number, multiple: number): number {
  return Math.max(multiple, Math.round(value / multiple) * multiple);
}

export function fixtureGeometry(
  spec: SpeedFixtureSpec,
  preset: GeometryPreset,
  baseConfig: GameConfig = DEFAULT_CONFIG,
): FixtureGeometry {
  const speed = spec.targetSpeedMetresPerSecond;
  const reactionDistance = speed * REACTION_TIME_SECONDS;

  const minimumAngleRadians = (preset.minimumVisualAngleDegrees * Math.PI) / 180;
  const roadWidth = Math.max(preset.floorWidthMetres, reactionDistance * minimumAngleRadians);
  const halfWidth = roadWidth / 2;

  const angleAtReaction =
    (2 * Math.atan(halfWidth / Math.max(1, reactionDistance)) * 180) / Math.PI;

  const derivedRadius = (reactionDistance * reactionDistance) / roadWidth;
  // A floor so that low-speed fixtures still contain a recognisable curve
  // rather than a geometrically straight road.
  const minimumCurveRadius = Math.max(60, derivedRadius * preset.curveRadiusMultiplier);
  const sweepingRadius = minimumCurveRadius * 4;
  const tightRadius = minimumCurveRadius;

  const brakingTime = baseConfig.movement.brakingTimeSeconds;
  const stoppingDistance = (speed * brakingTime) / 2;

  const lateralLimit = (2 * roadWidth) / (REACTION_TIME_SECONDS * REACTION_TIME_SECONDS);
  const yawRate = Math.min(
    baseConfig.movement.steeringRadiansPerSecond,
    lateralLimit / Math.max(0.5, speed),
  );

  const totalSeconds = Object.values(LAYOUT_SECONDS).reduce((a, b) => a + b, 0);
  const rawLength = speed * totalSeconds;

  // Chunk and sample sizes scale with the fixture, so that a 300 m fixture and
  // a 700 km fixture both have a sane number of chunks and samples per chunk.
  const sampleSpacing = Math.min(50, Math.max(0.5, roundToMultiple(rawLength / 8 / 500, 0.5)));
  const chunkLength = roundToMultiple(
    Math.min(20_000, Math.max(250, rawLength / 8)),
    sampleSpacing,
  );
  const totalLength = Math.ceil(rawLength / chunkLength) * chunkLength;

  const fixedStepSeconds = 1 / baseConfig.simulation.fixedStepHz;
  const metresPerFixedStep = speed * fixedStepSeconds;
  const substepBudget = Math.min(
    Math.max(0.5, halfWidth / 8),
    baseConfig.movement.maxSubstepDisplacementMetres * 8,
  );
  const substeps = Math.min(256, Math.max(1, Math.ceil(metresPerFixedStep / substepBudget)));

  const lookAhead = Math.min(
    baseConfig.camera.maxLookAheadMetres,
    Math.max(
      baseConfig.camera.minLookAheadMetres,
      speed * REACTION_TIME_SECONDS * baseConfig.camera.lookAheadReactionMultiple,
    ),
  );

  return {
    spec,
    preset,
    reactionDistanceMetres: reactionDistance,
    roadWidthMetres: roadWidth,
    roadHalfWidthMetres: halfWidth,
    roadAngleAtReactionDistanceDegrees: angleAtReaction,
    roadPixelsAtReactionDistance: angleAtReaction * PIXELS_PER_DEGREE,
    minimumCurveRadiusMetres: minimumCurveRadius,
    maximumCurvaturePerMetre: 1 / minimumCurveRadius,
    sweepingCurveRadiusMetres: sweepingRadius,
    tightCurveRadiusMetres: tightRadius,
    tightCurveTurnDegrees: (((speed * LAYOUT_SECONDS.tightCurve) / tightRadius) * 180) / Math.PI,
    maximumGrade: 0.06,
    stoppingDistanceMetres: stoppingDistance,
    lateralAccelerationLimitMetresPerSecondSquared: lateralLimit,
    maxYawRateRadiansPerSecond: yawRate,
    tightCurveLateralAccelerationMetresPerSecondSquared: (speed * speed) / tightRadius,
    totalLengthMetres: totalLength,
    chunkLengthMetres: chunkLength,
    sampleSpacingMetres: sampleSpacing,
    chunkCount: Math.ceil(totalLength / chunkLength),
    substepsPerFixedStepAtTargetSpeed: substeps,
    metresPerFixedStepAtTargetSpeed: metresPerFixedStep,
    lookAheadMetres: lookAhead,
    farPlaneMetres: Math.max(
      baseConfig.camera.farPlaneMetres,
      lookAhead * baseConfig.camera.farPlaneLookAheadMultiple,
    ),
  };
}

export function fixtureSegments(geometry: FixtureGeometry): AuthoredSegment[] {
  const speed = geometry.spec.targetSpeedMetresPerSecond;
  const length = (seconds: number): number => speed * seconds;
  return [
    { kind: 'straight', lengthMetres: length(LAYOUT_SECONDS.spawnPad) },
    { kind: 'straight', lengthMetres: length(LAYOUT_SECONDS.accelerationStraight) },
    {
      kind: 'curve',
      lengthMetres: length(LAYOUT_SECONDS.sweepingCurve),
      radiusMetres: geometry.sweepingCurveRadiusMetres,
      direction: 1,
    },
    { kind: 'straight', lengthMetres: length(LAYOUT_SECONDS.recoveryStraight) },
    {
      kind: 'curve',
      lengthMetres: length(LAYOUT_SECONDS.tightCurve),
      radiusMetres: geometry.tightCurveRadiusMetres,
      direction: -1,
    },
    {
      kind: 'grade',
      lengthMetres: length(LAYOUT_SECONDS.elevationChange),
      grade: geometry.maximumGrade,
    },
    { kind: 'straight', lengthMetres: length(LAYOUT_SECONDS.finalStraight) },
  ];
}

/** Station at which the authored spawn pad ends. The safe spawn point. */
export function fixtureSpawnStationMetres(geometry: FixtureGeometry): number {
  return geometry.spec.targetSpeedMetresPerSecond * LAYOUT_SECONDS.spawnPad * 0.25;
}

export interface FixtureBundle {
  readonly geometry: FixtureGeometry;
  readonly route: Route;
  readonly config: GameConfig;
  readonly spawnStationMetres: number;
}

/**
 * Builds the route and the configuration for one fixture.
 *
 * The returned config is a full `GameConfig`, so a fixture carries its own
 * movement model, steering limits, substep budget, road geometry and camera —
 * which is what makes the regimes comparable.
 */
export function buildFixture(
  id: FixtureId,
  presetId: GeometryPresetId,
  baseConfig: GameConfig = DEFAULT_CONFIG,
): FixtureBundle {
  const spec = fixtureById(id);
  const preset = GEOMETRY_PRESETS[presetId];
  const geometry = fixtureGeometry(spec, preset, baseConfig);
  const segments = fixtureSegments(geometry);
  const profile = profileFromSegments(segments);

  const routeConfig: RouteConfig = {
    ...baseConfig.route,
    chunkLengthMetres: geometry.chunkLengthMetres,
    sampleSpacingMetres: geometry.sampleSpacingMetres,
    roadWidthMetres: geometry.roadWidthMetres,
    minimumCurveRadiusMetres: geometry.minimumCurveRadiusMetres,
    maximumGrade: geometry.maximumGrade,
    roadThicknessMetres: Math.max(
      baseConfig.route.roadThicknessMetres,
      geometry.roadWidthMetres * 0.1,
    ),
  };

  const movement: MovementConfig = {
    ...baseConfig.movement,
    walkSpeedMetresPerSecond: Math.max(
      baseConfig.movement.walkSpeedMetresPerSecond,
      geometry.spec.targetSpeedMetresPerSecond * 0.25,
    ),
    runSpeedMetresPerSecond: geometry.spec.targetSpeedMetresPerSecond,
    backwardSpeedMetresPerSecond: Math.max(2.4, geometry.spec.targetSpeedMetresPerSecond * 0.1),
    speedTransitionModel: 'constantTime',
    steeringModel: 'lateralAcceleration',
    lateralAccelerationLimitMetresPerSecondSquared:
      geometry.lateralAccelerationLimitMetresPerSecondSquared,
    maxSubstepDisplacementMetres: Math.max(0.5, geometry.roadHalfWidthMetres / 8),
    maxSubstepsPerStep: 256,
    // Gravity is scaled with the road so that a fall from a wide, fast road
    // still reads as a fall rather than a slow float.
    gravityMetresPerSecondSquared: Math.max(
      baseConfig.movement.gravityMetresPerSecondSquared,
      geometry.roadWidthMetres * 2.4,
    ),
  };

  const camera: CameraConfig = {
    ...baseConfig.camera,
    speedAware: true,
    speedAwareReferenceSpeedMetresPerSecond: Math.max(50, geometry.spec.targetSpeedMetresPerSecond),
    farPlaneMetres: geometry.farPlaneMetres,
    nearPlaneMetres: Math.max(0.2, geometry.roadWidthMetres * 0.02),
  };

  const config: GameConfig = {
    ...baseConfig,
    // The speed fixtures pin the run speed to their target, so running
    // progression must not override it.
    progression: PROGRESSION_DISABLED,
    movement,
    camera,
    route: routeConfig,
    presentation: {
      ...baseConfig.presentation,
      // Keep the drop and the cloud layer proportional to the road, otherwise
      // a 97 m wide road looks like it is floating on the ground.
      cloudLayerOffsetMetres: Math.min(
        baseConfig.presentation.cloudLayerOffsetMetres,
        -geometry.roadWidthMetres * 24,
      ),
      fallResetHeightMetres: Math.min(
        baseConfig.presentation.fallResetHeightMetres,
        -geometry.roadWidthMetres * 13,
      ),
      cloudPlaneHalfExtentMetres: Math.max(
        baseConfig.presentation.cloudPlaneHalfExtentMetres,
        geometry.farPlaneMetres * 2,
      ),
      fogNearMetres: geometry.farPlaneMetres * 0.1,
      fogFarMetres: geometry.farPlaneMetres * 0.95,
    },
    render: {
      ...baseConfig.render,
      chunksBehind: 1,
      chunksAhead: Math.max(
        2,
        Math.ceil(geometry.lookAheadMetres / geometry.chunkLengthMetres) + 1,
      ),
    },
  };

  const route = new Route(`fixture-${id}-${presetId}`, routeConfig, {
    lengthMetres: geometry.totalLengthMetres,
    profileProvider: authoredProfileProvider(profile, geometry.chunkLengthMetres),
    label: `${id} ${spec.targetSpeedKilometresPerHour.toLocaleString('en-US')} km/h (${preset.label})`,
  });

  return {
    geometry,
    route,
    config,
    spawnStationMetres: fixtureSpawnStationMetres(geometry),
  };
}
