/**
 * Handcrafted cross-section jump fixture (M0.2 §7) and endpoint fixture (§9).
 *
 * DEVELOPER ONLY. Neither of these is part of Snake Way, and both are excluded
 * from production builds along with the rest of `src/devtools/`.
 *
 * The jump fixture is a deliberately artificial arrangement of separate road
 * sections, laid out so a human can test one thing at a time and so each test
 * has a knowable right answer. Every section has genuine physical edges; there
 * are no invisible walls, no magnetic landing, and no targeting assistance.
 * The player chooses when and where to jump, and missing means falling.
 *
 * Sections are given `routeStationOffsetMetres` values chosen to match the
 * layout rather than arbitrary spacing, so the shortcut arithmetic in §8
 * produces meaningful numbers: a lateral hop onto a parallel section advances
 * the route by about nothing, cutting the hairpin bypasses about the length of
 * the bend, and dropping back onto the upper deck regresses the route.
 */

import {
  ACCELERATED_PROGRESSION,
  DEFAULT_CONFIG,
  type GameConfig,
  type RouteConfig,
} from '../config/GameConfig.js';
import {
  authoredProfileProvider,
  profileFromSegments,
  type AuthoredSegment,
} from '../world/AuthoredProfile.js';
import { IDENTITY_FRAME, type Frame } from '../world/Frames.js';
import { Route } from '../world/Route.js';
import { World, type RouteSection } from '../world/World.js';

export type TestWorldId = 'jump-lab' | 'endpoint';

/** Chunk size for the fixtures. Small, because the sections are short. */
const FIXTURE_CHUNK_LENGTH_METRES = 500;
const FIXTURE_SAMPLE_SPACING_METRES = 1;

interface SectionSpec {
  readonly id: string;
  readonly label: string;
  readonly segments: readonly AuthoredSegment[];
  readonly baseFrame: Frame;
  readonly roadWidthMetres: number;
  readonly routeStationOffsetMetres: number;
}

function buildSection(spec: SectionSpec, index: number): RouteSection {
  const profile = profileFromSegments(spec.segments);
  const lengthMetres =
    Math.ceil(profile.totalLengthMetres / FIXTURE_CHUNK_LENGTH_METRES) *
    FIXTURE_CHUNK_LENGTH_METRES;
  const config: RouteConfig = {
    ...DEFAULT_CONFIG.route,
    chunkLengthMetres: FIXTURE_CHUNK_LENGTH_METRES,
    sampleSpacingMetres: FIXTURE_SAMPLE_SPACING_METRES,
    roadWidthMetres: spec.roadWidthMetres,
    chunkCacheSize: 24,
  };
  const route = new Route(`fixture-${spec.id}`, config, {
    lengthMetres,
    profileProvider: authoredProfileProvider(profile, FIXTURE_CHUNK_LENGTH_METRES),
    label: spec.label,
  });
  return {
    id: spec.id,
    label: `${index}: ${spec.label}`,
    route,
    baseFrame: spec.baseFrame,
    landable: true,
    routeStationOffsetMetres: spec.routeStationOffsetMetres,
  };
}

function straight(lengthMetres: number): AuthoredSegment {
  return { kind: 'straight', lengthMetres };
}

/**
 * The jump laboratory.
 *
 * Layout, in shared world coordinates. Section 0 runs along +X from the
 * origin; the rest are placed relative to it. +Z is the player's right at
 * yaw 0, and +Y is up.
 *
 *   S0  main run      0 -> 900 m along +X. Flat. Walking jumps in the first
 *                     half, running jumps in the second.
 *   S1  parallel near 24 m to the right of S0, overlapping its second half.
 *                     A sideways hop at speed should reach it.
 *   S2  parallel far  70 m to the right. Beyond a standing jump; reachable
 *                     only at speed, and only deliberately.
 *   S3  lower deck    18 m below and 22 m to the LEFT, running back along
 *                     -X. Tests a drop onto a vertically separated section.
 *                     Deliberately on the opposite side from S1/S2, so a drop
 *                     test cannot accidentally land on a same-level section.
 *   S4  upper deck    26 m above and 78 m to the left. Not reachable by
 *                     jumping up from S0 — it is there to be jumped DOWN from.
 *   S5  hairpin       a 180 degree turn attached to the end of S0, so the
 *                     outbound and return legs lie 46 m apart. The shortcut
 *                     is to jump the gap instead of running the bend.
 *   S6  far ledge     300 m to the right of S0. Deliberately beyond any jump
 *                     the prototype can make: the fixture needs a gap that
 *                     cannot be crossed, so a failure is unambiguous.
 *
 * Station offsets are spaced 10 km apart so that landing on a "later" section
 * is clearly forward progress and landing on an "earlier" one is clearly a
 * regression.
 */
function jumpLabSections(): RouteSection[] {
  const specs: SectionSpec[] = [
    {
      id: 'main-run',
      label: 'S0 main run (walk and run jumps)',
      segments: [straight(900)],
      baseFrame: IDENTITY_FRAME,
      roadWidthMetres: 11,
      routeStationOffsetMetres: 0,
    },
    {
      id: 'parallel-near',
      label: 'S1 parallel, 24 m right',
      segments: [straight(500)],
      baseFrame: { x: 320, y: 0, z: 24, yawRadians: 0 },
      roadWidthMetres: 11,
      // Lies alongside S0's second half, so the same global station: a lateral
      // hop is movement, not progress.
      routeStationOffsetMetres: 320,
    },
    {
      id: 'parallel-far',
      label: 'S2 parallel, 70 m right',
      segments: [straight(500)],
      baseFrame: { x: 320, y: 0, z: 70, yawRadians: 0 },
      roadWidthMetres: 14,
      routeStationOffsetMetres: 320,
    },
    {
      id: 'lower-deck',
      label: 'S3 lower deck, 18 m down',
      segments: [straight(600)],
      // On the LEFT, where nothing else sits at road level. Placing it on the
      // right put it underneath S1, so a step off the right edge landed on S1
      // first and the vertical test was never actually testing a drop.
      baseFrame: { x: 700, y: -18, z: -22, yawRadians: Math.PI },
      roadWidthMetres: 16,
      // A later stretch that doubles back on itself, as the real route does.
      routeStationOffsetMetres: 1_500,
    },
    {
      id: 'upper-deck',
      label: 'S4 upper deck, 26 m up',
      segments: [straight(400)],
      baseFrame: { x: 300, y: 26, z: -78, yawRadians: 0 },
      roadWidthMetres: 14,
      // EARLIER than most of S0: dropping onto it is a route regression.
      routeStationOffsetMetres: 300,
    },
    {
      id: 'hairpin',
      label: 'S5 hairpin (shortcut available)',
      // A 180 degree bend of radius 23 m, then a return leg. The two legs end
      // up about 46 m apart, which is a reachable gap at running speed.
      segments: [
        straight(40),
        { kind: 'curve', lengthMetres: Math.PI * 23, radiusMetres: 23, direction: -1 },
        straight(420),
      ],
      baseFrame: { x: 900, y: 0, z: 0, yawRadians: 0 },
      roadWidthMetres: 11,
      // Continues directly from the end of S0, so jumping the bend bypasses
      // the bend's own arc length and nothing else.
      routeStationOffsetMetres: 900,
    },
    {
      id: 'far-ledge',
      label: 'S6 far ledge, 300 m right (unreachable)',
      segments: [straight(300)],
      baseFrame: { x: 300, y: 0, z: 300, yawRadians: 0 },
      roadWidthMetres: 20,
      routeStationOffsetMetres: 400,
    },
  ];
  return specs.map(buildSection);
}

/**
 * The endpoint fixture.
 *
 * A single short section that TERMINATES, with a placeholder sphere standing
 * in for King Kai's planet beyond the end. The road does not continue past the
 * authoritative endpoint, which is the thing the owner reported missing.
 *
 * The planet is not a section: it is not landable road, and modelling it as
 * one would make the surface query treat it as a road. It is described here
 * and drawn by the renderer.
 */
export interface PlanetPlaceholder {
  /** Centre in shared world coordinates, relative to the section's chunk 0. */
  readonly centre: { readonly x: number; readonly y: number; readonly z: number };
  readonly radiusMetres: number;
  /** Station at which the road ends, metres. */
  readonly roadEndStationMetres: number;
}

function endpointSections(): { sections: RouteSection[]; planet: PlanetPlaceholder } {
  // MUST be an exact multiple of FIXTURE_CHUNK_LENGTH_METRES. `buildSection`
  // rounds the route length up to a whole chunk, so an authored profile of
  // 900 m would produce 1000 m of road -- 100 m of it PAST the authoritative
  // endpoint, which is exactly what this fixture exists to rule out.
  const roadLength = 1000;
  const sections = [
    buildSection(
      {
        id: 'endpoint-road',
        label: 'Snake Way, final stretch',
        segments: [
          straight(400),
          { kind: 'curve', lengthMetres: 200, radiusMetres: 150, direction: 1 },
          straight(400),
        ],
        baseFrame: IDENTITY_FRAME,
        roadWidthMetres: 11,
        routeStationOffsetMetres: 1_000_000_000 - roadLength,
      },
      0,
    ),
  ];
  return {
    sections,
    planet: {
      // Ahead of and above the end of the road, so the final jump is a real
      // commitment: miss and there is nothing below.
      centre: { x: 880, y: 34, z: 170 },
      radiusMetres: 46,
      roadEndStationMetres: roadLength,
    },
  };
}

export interface TestWorldBundle {
  readonly id: TestWorldId;
  readonly label: string;
  readonly world: World;
  readonly config: GameConfig;
  readonly spawnStationMetres: number;
  readonly spawnSectionIndex: number;
  readonly planet: PlanetPlaceholder | null;
  /** One line per section, for the developer panel. */
  readonly description: readonly string[];
}

export function buildTestWorld(
  id: TestWorldId,
  baseConfig: GameConfig = DEFAULT_CONFIG,
  options: { readonly accelerateProgression?: boolean } = {},
): TestWorldBundle {
  const sections = id === 'jump-lab' ? jumpLabSections() : endpointSections().sections;
  const planet = id === 'endpoint' ? endpointSections().planet : null;
  const world = new World(sections);

  const config: GameConfig = {
    ...baseConfig,
    progression:
      options.accelerateProgression === true ? ACCELERATED_PROGRESSION : baseConfig.progression,
    movement: {
      ...baseConfig.movement,
      // Fixture roads are narrow, so the substep budget is tightened to keep
      // the landing search resolving at a fraction of the road width.
      maxSubstepDisplacementMetres: 0.75,
      maxSubstepsPerStep: 128,
    },
    render: {
      ...baseConfig.render,
      // Every section is short; draw all of each one.
      chunksBehind: 2,
      chunksAhead: 4,
    },
    presentation: {
      ...baseConfig.presentation,
      // A shallower drop, so a failed jump resets quickly during testing.
      fallResetHeightMetres: -70,
      cloudLayerOffsetMetres: -120,
    },
    camera: {
      ...baseConfig.camera,
      speedAware: true,
      // Pulled back and up relative to the main route, because judging a jump
      // needs to see the landing surface as well as the character.
      followDistanceMetres: 11,
      followHeightMetres: 8,
      lookAheadMetres: 40,
    },
  };

  const description =
    id === 'jump-lab'
      ? [
          'S0 main run      walk jumps first half, run jumps second half',
          'S1 24 m right    reachable with a sideways running jump',
          'S2 70 m right    needs real speed and commitment',
          'S3 18 m down     22 m LEFT: step off the left edge to drop onto it',
          'S4 26 m up       78 m left and above; jump DOWN from it, not up to it',
          'S5 hairpin       jump the 46 m gap to skip the bend (a shortcut)',
          'S6 300 m right   deliberately impossible; this is how you fail',
        ]
      : [
          'A terminating stretch of Snake Way. The road STOPS at its end.',
          'A placeholder sphere stands in for King Kai\\u2019s planet, ahead and above.',
          'Jumping for it from the end is a real commitment: nothing is below.',
        ];

  return {
    id,
    label: id === 'jump-lab' ? 'Jump laboratory (7 sections)' : 'Endpoint and planet placeholder',
    world,
    config,
    spawnStationMetres: id === 'jump-lab' ? 40 : 40,
    spawnSectionIndex: 0,
    planet,
    description,
  };
}
