/**
 * Authored slope worlds, for the rising-road landing case (M1.1 §11, §12).
 *
 * Why an authored world when §11 says to test the real route
 * ----------------------------------------------------------
 * The real route was tested first, and the result is in
 * `docs/evidence/collision-probe.txt`: the generated road's uphill sections
 * cannot be run above about 260 m/s even by the test controller, so the
 * interesting case -- a road climbing INTO a character that is still rising
 * from a jump -- is unreachable there. That is a fact about the route, not
 * about the physics, and it would hide a physics defect rather than disprove
 * one.
 *
 * The hypothesis this world exists to test: the airborne landing test requires
 * `airVelocityY <= 0`, so while the character is still climbing it cannot
 * land. On a road climbing faster than the character, the surface overtakes it
 * during the ascent; by the time the vertical velocity turns negative the
 * character is metres BELOW the road, and the landing window
 * (`|dy| + landingTolerance`, about 1.5 m) is far too small to recover. The
 * character then falls through a road it is inside.
 *
 * Numbers for the default parameters: ascent lasts 18/22 = 0.82 s, during
 * which the character climbs 7.4 m. At 500 m/s on a 10% grade the road climbs
 * 0.10 x 500 x 0.82 = 41 m in the same time. The road wins by 34 m.
 *
 * Developer-only.
 */

import { DEFAULT_CONFIG, type RouteConfig } from '../config/GameConfig.js';
import { IDENTITY_FRAME } from '../world/Frames.js';
import { Route } from '../world/Route.js';
import {
  authoredProfileProvider,
  profileFromSegments,
  type AuthoredSegment,
} from '../world/AuthoredProfile.js';
import { World, type RouteSection } from '../world/World.js';

const CHUNK_LENGTH_METRES = 500;
const SAMPLE_SPACING_METRES = 1;

export interface SlopeWorldOptions {
  /** Signed grade of the sloped section, dy/ds. Positive climbs. */
  readonly grade: number;
  /** Length of the flat run-up before the slope, metres. */
  readonly runUpMetres?: number;
  /** Length of the sloped section, metres. */
  readonly slopeMetres?: number;
  readonly roadWidthMetres?: number;
}

export interface SlopeWorld {
  readonly world: World;
  readonly label: string;
  /** Station to spawn at: the start of the flat run-up. */
  readonly spawnStationMetres: number;
  /** Station where the slope begins. */
  readonly slopeStartMetres: number;
}

/**
 * A long flat run-up followed by a constant grade.
 *
 * The run-up is long because the character has to reach 500 m/s before the
 * slope, and acceleration at the configured rate needs room: 500 m/s over
 * 0.9 s of constant-time acceleration is 225 m, and the probe needs margin
 * beyond that to settle.
 */
export function buildSlopeWorld(options: SlopeWorldOptions): SlopeWorld {
  const runUp = options.runUpMetres ?? 4_000;
  const slope = options.slopeMetres ?? 12_000;
  const roadWidth = options.roadWidthMetres ?? DEFAULT_CONFIG.route.roadWidthMetres;

  const segments: readonly AuthoredSegment[] = [
    { kind: 'straight', lengthMetres: runUp },
    { kind: 'grade', lengthMetres: slope, grade: options.grade },
    { kind: 'straight', lengthMetres: 2_000 },
  ];

  const profile = profileFromSegments(segments);
  const lengthMetres =
    Math.ceil(profile.totalLengthMetres / CHUNK_LENGTH_METRES) * CHUNK_LENGTH_METRES;
  const config: RouteConfig = {
    ...DEFAULT_CONFIG.route,
    chunkLengthMetres: CHUNK_LENGTH_METRES,
    sampleSpacingMetres: SAMPLE_SPACING_METRES,
    roadWidthMetres: roadWidth,
    chunkCacheSize: 64,
  };

  const label = `authored slope ${(options.grade * 100).toFixed(0)}% over ${slope} m`;
  const route = new Route(`slope-${options.grade}`, config, {
    lengthMetres,
    profileProvider: authoredProfileProvider(profile, CHUNK_LENGTH_METRES),
    label,
  });

  const section: RouteSection = {
    id: 'slope',
    label,
    route,
    baseFrame: IDENTITY_FRAME,
    landable: true,
    routeStationOffsetMetres: 0,
  };

  return {
    world: new World([section]),
    label,
    // Spawn with enough room to accelerate and settle before the slope.
    spawnStationMetres: 10,
    slopeStartMetres: runUp,
  };
}
