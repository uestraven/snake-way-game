/**
 * Reproduction harness for the reported fall-through-road defect (M1.1 §11).
 *
 * The owner reports that "at high speeds, the character occasionally falls
 * completely through the road". §11 requires that this be reproduced before
 * anything is changed, and that legitimate missed landings be distinguished
 * from incorrect penetration of a valid surface. Those are different events
 * and only one of them is a defect:
 *
 *   MISSED LANDING   the character's trajectory never crosses a road surface.
 *                    It falls. Correct, and the player's fault.
 *   PENETRATION      the trajectory DOES cross a valid road surface -- the
 *                    character was above it before a step and below it after
 *                    -- and no landing was registered. A defect.
 *
 * The detector below is the second definition, applied literally. Before each
 * simulation step it records the signed height above the nearest road surface;
 * after the step it records it again. A sign change from positive to negative
 * without `grounded` becoming true is a penetration event, and the probe keeps
 * the full state at both ends so the cause can be established rather than
 * guessed.
 *
 * Developer-only. This is diagnostic infrastructure, never gameplay.
 */

import { cloneConfig, DEFAULT_CONFIG, type GameConfig } from '../config/GameConfig.js';
import { EMPTY_INPUT, type InputSnapshot } from '../core/InputManager.js';
import { Simulation } from '../core/Simulation.js';
import type { SurfaceHit, World } from '../world/World.js';
import { driveAlongRoad } from './TestController.js';

const FIXED_STEP_SECONDS = 1 / 60;

/**
 * Vertical range for the probe's own surface queries, metres.
 *
 * Deliberately far larger than the physics uses (220 m): the probe has to be
 * able to see a surface the character has already passed through, which is
 * exactly the case the physics is failing to see. A narrow range here would
 * hide the defect being hunted.
 */
const PROBE_VERTICAL_RANGE_METRES = 5_000;
const PROBE_RADIUS_METRES = 400;

export interface ProbeSample {
  readonly step: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly velocityY: number;
  readonly horizontalSpeed: number;
  readonly grounded: boolean;
  readonly stationMetres: number;
  /** Signed height above the nearest road surface, or null if none is near. */
  readonly heightAboveSurface: number | null;
  readonly surfaceStation: number | null;
  readonly surfaceLateral: number | null;
  /**
   * Which section the nearest surface belongs to.
   *
   * Needed to tell a penetration from a DECK CHANGE: in a vertical-stack
   * formation the nearest surface switches from the deck being left to the
   * deck below, and a height that goes sharply negative against the old deck
   * is then correct rather than a defect.
   */
  readonly surfaceSectionIndex: number | null;
  readonly substeps: number;
}

export type ProbeOutcome =
  | 'landed'
  | 'missed-and-fell'
  | 'PENETRATED'
  | 'still-airborne'
  /** Dipped below a valid surface but recovered and landed. */
  | 'landed-after-dipping-below'
  /**
   * The attempt was reset as a fall while the character was still ABOVE a
   * valid road surface. From the player's seat this is indistinguishable from
   * falling through the road.
   */
  | 'RESET-WHILE-ABOVE-ROAD'
  /** The character left the road while accelerating, before it could jump. */
  | 'fell-while-accelerating'
  /** Space was pressed from a grounded state and no flight began. */
  | 'never-left-ground';

export interface ProbeResult {
  readonly label: string;
  readonly targetSpeedMetresPerSecond: number;
  readonly takeoffSpeedMetresPerSecond: number;
  readonly takeoffStationMetres: number;
  readonly outcome: ProbeOutcome;
  /**
   * Path length travelled during the flight, metres.
   *
   * Taken from `actualMovementMetres`, which the physics accumulates per
   * substep and which no rebase disturbs. Two earlier attempts were wrong:
   * subtracting two anchor-frame positions is meaningless across a rebase
   * (it reported 1,917 m for a 66 m jump), and `flightHorizontalMetres` is
   * reset by `land()`, so it read zero for every successful landing.
   */
  readonly flightPathMetres: number;
  /** Route distance gained between takeoff and the outcome, metres. */
  readonly stationDeltaMetres: number;
  readonly apexMetres: number;
  readonly flightSeconds: number;
  readonly landingStationMetres: number | null;
  /** The two samples that bracket a penetration, when one occurred. */
  readonly penetration: {
    readonly before: ProbeSample;
    readonly after: ProbeSample;
    readonly surfaceCrossedStation: number;
    readonly penetrationDepthMetres: number;
    readonly verticalStepMetres: number;
    readonly horizontalStepMetres: number;
    /** Whether the character came back and landed. */
    readonly recovered: boolean;
    /** Deepest the character got below the surface, metres. */
    readonly maximumDepthMetres: number;
  } | null;
  readonly samples: readonly ProbeSample[];
}

function held(overrides: Partial<InputSnapshot>): InputSnapshot {
  return { ...EMPTY_INPUT, ...overrides };
}

/** The character's position in anchor-frame coordinates. */
function poseOf(simulation: Simulation): { x: number; y: number; z: number } {
  const pose = simulation.currentPose;
  return { x: pose.x, y: pose.y, z: pose.z };
}

/** The nearest road surface to the character's current position. */
function probeSurface(simulation: Simulation): SurfaceHit | null {
  const player = simulation.state.player;
  const point = player.airborneCartesian
    ? { x: player.airPositionX, y: player.airPositionY, z: player.airPositionZ }
    : poseOf(simulation);
  return simulation.world.findSurface(point, simulation.anchor, {
    radiusMetres: PROBE_RADIUS_METRES,
    verticalRangeMetres: PROBE_VERTICAL_RANGE_METRES,
    anchorChunkWindow: 4,
    maxChunksPerSection: 64,
  });
}

function sampleOf(simulation: Simulation, step: number): ProbeSample {
  const player = simulation.state.player;
  const hit = probeSurface(simulation);
  const point = player.airborneCartesian
    ? { x: player.airPositionX, y: player.airPositionY, z: player.airPositionZ }
    : poseOf(simulation);
  return {
    step,
    x: point.x,
    y: point.y,
    z: point.z,
    velocityY: player.airborneCartesian ? player.airVelocityY : player.verticalSpeedMetresPerSecond,
    horizontalSpeed: player.airborneCartesian
      ? Math.hypot(player.airVelocityX, player.airVelocityZ)
      : player.speedMetresPerSecond,
    grounded: player.grounded,
    stationMetres: player.stationMetres,
    heightAboveSurface: hit === null ? null : hit.heightMetres,
    surfaceStation: hit === null ? null : hit.stationMetres,
    surfaceLateral: hit === null ? null : hit.lateralMetres,
    surfaceSectionIndex: hit === null ? null : hit.sectionIndex,
    substeps: simulation.lastSubstepCount,
  };
}

export interface ProbeOptions {
  readonly label: string;
  readonly stationMetres: number;
  readonly targetSpeedMetresPerSecond: number;
  readonly config?: GameConfig;
  /** Hold forward during flight (airborne thrust). */
  readonly holdForward?: boolean;
  /** Hold Space during flight (the variable-height window). */
  readonly holdJump?: boolean;
  /** Steer during flight: -1 left, +1 right, 0 none. */
  readonly steer?: number;
  readonly maxFlightSteps?: number;
  readonly worldSeed?: string;
  /**
   * An authored world to run in, instead of the generated route.
   *
   * Used for cases the generated route cannot reach -- its uphill sections
   * cannot be run above about 260 m/s, so the rising-road landing case is
   * unreachable there (see SlopeTestWorld).
   */
  readonly world?: World;
  /**
   * Jump as soon as this station is passed, rather than after settling.
   *
   * The slope cases need the jump to happen ON the slope, not before it.
   */
  readonly jumpAfterStationMetres?: number;
}

/**
 * Runs one jump and classifies the outcome.
 *
 * The character is accelerated to the target speed on the road first, so the
 * takeoff speed is a real achieved speed rather than an assigned one -- a
 * teleported velocity would not exercise the acceleration path or the
 * substepping that goes with it.
 */
export function probeJump(options: ProbeOptions): ProbeResult {
  const base = options.config ?? DEFAULT_CONFIG;
  // Progression is DISABLED and the run speed set directly. Assigning
  // `progression.maxRunSpeedMetresPerSecond` does not work: `Simulation.step`
  // recomputes it from experience at the top of every step, so the assignment
  // was silently overwritten and every probe ran at the 30 m/s base -- which
  // is why the first run of this harness reported an identical 1,917 m range
  // at every speed from 30 to 500.
  const config: GameConfig = {
    ...cloneConfig(base),
    movement: {
      ...cloneConfig(base).movement,
      runSpeedMetresPerSecond: Math.max(
        base.movement.walkSpeedMetresPerSecond,
        options.targetSpeedMetresPerSecond,
      ),
    },
    progression: { ...cloneConfig(base).progression, enabled: false },
  };
  const simulation = new Simulation(options.worldSeed ?? 'probe', config);
  if (options.world !== undefined) {
    simulation.loadWorld(options.world, config, options.stationMetres, 0);
  } else {
    simulation.devJumpToStation(options.stationMetres);
  }

  // Accelerate with the test controller holding the line. A script that only
  // holds W leaves the road before 300 m/s, which left 58 of the first probe
  // matrix's 112 runs with no jump to measure.
  let previousSpeed = -1;
  for (let i = 0; i < 6_000; i += 1) {
    simulation.setInput(driveAlongRoad(simulation.state, { run: true }));
    simulation.step(FIXED_STEP_SECONDS);
    const speed = simulation.state.player.speedMetresPerSecond;
    if (!simulation.state.player.grounded || simulation.state.fallCount > 0) {
      // Fell off while accelerating: this station cannot reach this speed.
      return {
        label: options.label,
        targetSpeedMetresPerSecond: options.targetSpeedMetresPerSecond,
        takeoffSpeedMetresPerSecond: speed,
        takeoffStationMetres: simulation.state.player.stationMetres,
        outcome: 'fell-while-accelerating',
        flightPathMetres: 0,
        stationDeltaMetres: 0,
        apexMetres: 0,
        flightSeconds: 0,
        landingStationMetres: null,
        penetration: null,
        samples: [],
      };
    }
    const atSpeed = Math.abs(speed - previousSpeed) < 1e-6 && speed > 0;
    previousSpeed = speed;
    if (options.jumpAfterStationMetres !== undefined) {
      // Wait for the station as well as the speed, so the jump happens where
      // the interesting geometry is.
      if (atSpeed && simulation.state.player.stationMetres >= options.jumpAfterStationMetres) {
        break;
      }
      continue;
    }
    if (atSpeed) {
      break;
    }
  }

  const takeoffSpeed = simulation.state.player.speedMetresPerSecond;
  const takeoffStation = simulation.state.player.stationMetres;
  // Horizontal range is taken from the physics' own accumulator, not from the
  // difference of two anchor-frame positions: the floating origin rebases
  // during flight, so a subtraction across a rebase is meaningless. The first
  // run of this harness reported 1,917 m ranges for 66 m jumps for exactly
  // that reason.
  const movementBefore = simulation.state.distances.actualMovementMetres;

  // Leave the ground, still holding the line on the takeoff step.
  simulation.setInput({
    ...driveAlongRoad(simulation.state, { run: true }),
    jump: true,
  });
  simulation.step(FIXED_STEP_SECONDS);
  if (simulation.state.player.grounded) {
    return {
      label: options.label,
      targetSpeedMetresPerSecond: options.targetSpeedMetresPerSecond,
      takeoffSpeedMetresPerSecond: takeoffSpeed,
      takeoffStationMetres: takeoffStation,
      outcome: 'never-left-ground',
      flightPathMetres: 0,
      stationDeltaMetres: 0,
      apexMetres: 0,
      flightSeconds: 0,
      landingStationMetres: null,
      penetration: null,
      samples: [],
    };
  }

  const flightInput = held({
    forward: options.holdForward ?? false,
    run: options.holdForward ?? false,
    jump: options.holdJump ?? false,
    steerLeft: (options.steer ?? 0) < 0,
    steerRight: (options.steer ?? 0) > 0,
  });

  const samples: ProbeSample[] = [sampleOf(simulation, 0)];
  let apex = simulation.state.player.heightMetres;
  const maxSteps = options.maxFlightSteps ?? 3_000;
  let outcome: ProbeOutcome = 'still-airborne';
  let penetration: ProbeResult['penetration'] = null;
  let steps = 0;

  const fallsBelow = config.presentation.fallResetHeightMetres;

  while (steps < maxSteps) {
    const before = samples[samples.length - 1];
    if (before === undefined) {
      break;
    }
    simulation.setInput(flightInput);
    simulation.step(FIXED_STEP_SECONDS);
    steps += 1;
    const after = sampleOf(simulation, steps);
    samples.push(after);
    apex = Math.max(apex, simulation.state.player.heightMetres);

    // A CROSSING is recorded but does not end the run. The first version of
    // this detector stopped at the first sign change and reported a 5 cm dip
    // as a fall-through, which is not what the owner described. What matters
    // is whether the character RECOVERS: a road rising into a climbing
    // character dips it below the surface for a step or two and then lands it,
    // which is a defect of degree; never landing and falling while below a
    // valid surface is the defect of kind.
    // Both heights have to be measured against the SAME stretch of road.
    // Without this the detector reported a 14.3 m dip on a vertical-stack
    // formation that was nothing of the kind: the nearest-surface query had
    // moved 1,350 m along the route between the two samples -- a different
    // pass of the road, one deck down -- so the two heights were measured
    // against two different surfaces. The threshold is the landing search
    // radius, which is the distance over which the physics itself treats two
    // surface hits as the same place.
    const beforeStation = before.surfaceStation;
    const afterStation = after.surfaceStation;
    const sameSurface =
      beforeStation !== null &&
      afterStation !== null &&
      before.surfaceSectionIndex === after.surfaceSectionIndex &&
      Math.abs(afterStation - beforeStation) <= config.movement.landingSearchRadiusMetres;

    if (
      !after.grounded &&
      simulation.state.fallCount === 0 &&
      sameSurface &&
      before.heightAboveSurface !== null &&
      after.heightAboveSurface !== null &&
      before.heightAboveSurface > 0 &&
      after.heightAboveSurface < 0 &&
      penetration === null
    ) {
      penetration = {
        before,
        after,
        surfaceCrossedStation: after.surfaceStation ?? 0,
        penetrationDepthMetres: -after.heightAboveSurface,
        verticalStepMetres: Math.abs(after.y - before.y),
        horizontalStepMetres: Math.hypot(after.x - before.x, after.z - before.z),
        recovered: false,
        maximumDepthMetres: -after.heightAboveSurface,
      };
    }
    if (penetration !== null && after.heightAboveSurface !== null) {
      penetration = {
        ...penetration,
        maximumDepthMetres: Math.max(penetration.maximumDepthMetres, -after.heightAboveSurface),
      };
    }

    // ORDER MATTERS. A reset spawns the character grounded at kilometre zero,
    // so checking `grounded` first classifies every reset as a successful
    // landing -- which is how this harness came to report a 4.88 s flight that
    // ended at station 0 as "landed".
    const wasReset = simulation.state.fallCount > 0;
    if (wasReset || simulation.state.player.heightMetres < fallsBelow) {
      // Three different events end a flight downward, and they are not the
      // same defect:
      //
      //   missed-and-fell          never crossed a surface. Correct.
      //   PENETRATED               crossed a surface and never came back.
      //   RESET-WHILE-ABOVE-ROAD   reset as a fall while a valid surface was
      //                            still BELOW the character. Nothing was
      //                            penetrated; the fall test fired anyway.
      if (penetration !== null) {
        outcome = 'PENETRATED';
      } else if (before.heightAboveSurface !== null && before.heightAboveSurface > 0) {
        outcome = 'RESET-WHILE-ABOVE-ROAD';
      } else {
        outcome = 'missed-and-fell';
      }
      break;
    }

    if (after.grounded) {
      if (penetration !== null) {
        penetration = { ...penetration, recovered: true };
        outcome = 'landed-after-dipping-below';
      } else {
        outcome = 'landed';
      }
      break;
    }
  }

  const flightPathMetres = Math.max(
    0,
    simulation.state.distances.actualMovementMetres - movementBefore,
  );

  return {
    label: options.label,
    targetSpeedMetresPerSecond: options.targetSpeedMetresPerSecond,
    takeoffSpeedMetresPerSecond: takeoffSpeed,
    takeoffStationMetres: takeoffStation,
    outcome,
    flightPathMetres,
    stationDeltaMetres: simulation.state.player.stationMetres - takeoffStation,
    apexMetres: apex,
    flightSeconds: steps * FIXED_STEP_SECONDS,
    landingStationMetres: outcome === 'landed' ? simulation.state.player.stationMetres : null,
    penetration,
    samples,
  };
}
