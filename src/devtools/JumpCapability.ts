/**
 * Measures what the implemented jump can actually do (M1 section 9).
 *
 * The brief is explicit: "Use measured results, not theoretical projectile
 * equations alone." It is right to insist. The closed-form range
 * `v * 2 * v0 / g` ignores three things the implementation actually does --
 * the 0.28 s hold window, the 6 m/s^2 airborne thrust available while forward
 * is held, and the fixed-step Euler integration of gravity, which systematically
 * undershoots the continuous apex. At 30 m/s the closed form says 49.1 m and
 * the implementation delivers 46.5 m coasting or about 54 m with forward held.
 * Choosing road gaps from the closed form would have produced gaps that are
 * reliably slightly wrong in both directions.
 *
 * This module is developer-only. It exists so that the generator's gap sizes
 * are derived from the same code the player runs, and so that a regression in
 * jump physics shows up as a change in the generator's calibration input
 * rather than as a silently unreachable shortcut.
 */

import { DEFAULT_CONFIG, type GameConfig } from '../config/GameConfig.js';
import { createGameState, type GameState } from '../core/GameState.js';
import { EMPTY_INPUT, type InputSnapshot } from '../core/InputManager.js';
import { intentFromInput } from '../player/PlayerController.js';
import { stepPlayer, type PhysicsWorld } from '../player/PlayerPhysics.js';
import { lateralDirection, type Vector3Like } from '../world/Frames.js';
import type { FindSurfaceOptions, SurfaceHit } from '../world/World.js';

const FIXED_STEP_SECONDS = 1 / 60;

/**
 * A straight, flat, effectively unbounded test surface.
 *
 * Deliberately not the real route: the question "how far can this jump go" has
 * to be answered without curvature or width interfering, otherwise the answer
 * describes a particular piece of road rather than the physics. A second pass
 * (`measureElevatedLanding`) adds a target at a chosen height difference.
 */
function flatTestWorld(options: {
  readonly halfWidthMetres: number;
  readonly landingSurfaceHeightMetres?: number;
  /** Station beyond which the landing surface exists at all. */
  readonly landingSurfaceFromStationMetres?: number;
}): PhysicsWorld {
  const halfWidth = options.halfWidthMetres;
  const targetHeight = options.landingSurfaceHeightMetres ?? 0;
  const targetFrom = options.landingSurfaceFromStationMetres ?? Number.NEGATIVE_INFINITY;

  const heightAt = (station: number): number => (station >= targetFrom ? targetHeight : 0);

  return {
    sectionCount: 1,
    clampStationMetres: (_section, station) => station,
    halfWidthAtStation: () => halfWidth,
    curvatureAtStation: () => 0,
    routeStationOffsetMetres: () => 0,
    surfacePointAt: (_section, station) => ({
      position: { x: station, y: heightAt(station), z: 0 },
      yawRadians: 0,
    }),
    findSurface: (point: Vector3Like, findOptions: FindSurfaceOptions): SurfaceHit | null => {
      const station = point.x;
      const normal = lateralDirection(0);
      const lateral = point.z * normal.z + point.x * normal.x - station * normal.x;
      const surfaceY = heightAt(station);
      const height = point.y - surfaceY;
      if (Math.abs(lateral) > halfWidth) {
        return null;
      }
      if (Math.abs(height) > findOptions.verticalRangeMetres) {
        return null;
      }
      return {
        sectionIndex: 0,
        stationMetres: station,
        lateralMetres: lateral,
        heightMetres: height,
        halfWidthMetres: halfWidth,
        yawRadians: 0,
        centrelinePoint: { x: station, y: surfaceY, z: 0 },
      };
    },
  };
}

function held(overrides: Partial<InputSnapshot>): InputSnapshot {
  return { ...EMPTY_INPUT, ...overrides };
}

export interface JumpMeasurement {
  readonly label: string;
  /** Speed actually achieved at the instant of takeoff. */
  readonly takeoffSpeedMetresPerSecond: number;
  /** Horizontal distance from takeoff to landing, metres. */
  readonly horizontalRangeMetres: number;
  /** Highest point above the takeoff surface, metres. */
  readonly apexMetres: number;
  readonly flightSeconds: number;
  /** Whether forward input was held during flight (airborne thrust). */
  readonly forwardHeldInFlight: boolean;
  readonly landed: boolean;
}

export interface JumpCapabilityOptions {
  readonly config?: GameConfig;
  /** Wide enough that a lateral drift cannot end the measurement. */
  readonly halfWidthMetres?: number;
  readonly landingSurfaceHeightMetres?: number;
}

/**
 * Accelerates to a target speed, jumps once, and measures the arc.
 *
 * `holdSpace` and `holdForward` are separate because they are separate
 * capabilities: the hold window raises the apex, airborne thrust extends the
 * range, and a player who does neither gets the bare ballistic arc. All three
 * matter when choosing a gap, because the generator should not require a
 * technique the player has not been told about.
 */
export function measureJump(options: {
  readonly label: string;
  readonly targetSpeedMetresPerSecond: number;
  readonly holdSpace: boolean;
  readonly holdForward: boolean;
  readonly config?: GameConfig;
  readonly halfWidthMetres?: number;
  readonly landingSurfaceHeightMetres?: number;
}): JumpMeasurement {
  const baseConfig = options.config ?? DEFAULT_CONFIG;
  // The measurement sets the run speed directly and disables progression, so
  // the target speed is the speed, not whatever the curve currently allows.
  const config: GameConfig = {
    ...baseConfig,
    movement: {
      ...baseConfig.movement,
      runSpeedMetresPerSecond: Math.max(
        baseConfig.movement.walkSpeedMetresPerSecond,
        options.targetSpeedMetresPerSecond,
      ),
    },
    progression: { ...baseConfig.progression, enabled: false },
  };
  const walking = options.targetSpeedMetresPerSecond <= config.movement.walkSpeedMetresPerSecond;
  const standing = options.targetSpeedMetresPerSecond <= 0;

  const world = flatTestWorld({
    halfWidthMetres: options.halfWidthMetres ?? 5_000,
    landingSurfaceHeightMetres: options.landingSurfaceHeightMetres ?? 0,
    landingSurfaceFromStationMetres: 0,
  });

  const state: GameState = createGameState();
  state.progression.maxRunSpeedMetresPerSecond = 0;

  const groundInput = standing ? held({}) : held({ forward: true, run: !walking && !standing });

  // Accelerate until the speed stops changing, so the takeoff speed is the
  // steady-state speed rather than wherever a fixed step count landed.
  let previousSpeed = -1;
  for (let i = 0; i < 2_000; i += 1) {
    stepPlayer(state, world, intentFromInput(groundInput), config, FIXED_STEP_SECONDS);
    const speed = state.player.speedMetresPerSecond;
    if (Math.abs(speed - previousSpeed) < 1e-9) {
      break;
    }
    previousSpeed = speed;
  }

  const takeoffSpeed = state.player.speedMetresPerSecond;
  const takeoffStation = state.player.stationMetres;
  const takeoffLateral = state.player.lateralMetres;

  // One step with Space held to leave the ground.
  stepPlayer(
    state,
    world,
    intentFromInput({ ...groundInput, jump: true }),
    config,
    FIXED_STEP_SECONDS,
  );
  if (state.player.grounded) {
    return {
      label: options.label,
      takeoffSpeedMetresPerSecond: takeoffSpeed,
      horizontalRangeMetres: 0,
      apexMetres: 0,
      flightSeconds: 0,
      forwardHeldInFlight: options.holdForward,
      landed: false,
    };
  }

  const flightInput = held({
    forward: options.holdForward,
    run: options.holdForward && !walking && !standing,
    jump: options.holdSpace,
  });

  let apex = state.player.heightMetres;
  let steps = 1;
  while (!state.player.grounded && steps < 10_000) {
    stepPlayer(state, world, intentFromInput(flightInput), config, FIXED_STEP_SECONDS);
    apex = Math.max(apex, state.player.heightMetres);
    steps += 1;
  }

  const dStation = state.player.stationMetres - takeoffStation;
  const dLateral = state.player.lateralMetres - takeoffLateral;

  return {
    label: options.label,
    takeoffSpeedMetresPerSecond: takeoffSpeed,
    horizontalRangeMetres: Math.hypot(dStation, dLateral),
    apexMetres: apex,
    flightSeconds: steps * FIXED_STEP_SECONDS,
    forwardHeldInFlight: options.holdForward,
    landed: state.player.grounded,
  };
}

/**
 * Yaw actually achievable during one flight, radians.
 *
 * Air steering is an absolute rate (M0.2), so this is a measurement of the
 * rate times the achievable airtime -- which is what decides whether a jump
 * can be aimed at a section that is off to one side.
 */
export function measureAirborneSteering(options: {
  readonly targetSpeedMetresPerSecond: number;
  readonly config?: GameConfig;
}): {
  readonly yawRadians: number;
  readonly lateralMetres: number;
  readonly flightSeconds: number;
} {
  const baseConfig = options.config ?? DEFAULT_CONFIG;
  const config: GameConfig = {
    ...baseConfig,
    movement: {
      ...baseConfig.movement,
      runSpeedMetresPerSecond: options.targetSpeedMetresPerSecond,
    },
    progression: { ...baseConfig.progression, enabled: false },
  };
  const world = flatTestWorld({ halfWidthMetres: 50_000 });
  const state = createGameState();
  state.progression.maxRunSpeedMetresPerSecond = 0;
  const ground = held({ forward: true, run: true });

  for (let i = 0; i < 2_000; i += 1) {
    const before = state.player.speedMetresPerSecond;
    stepPlayer(state, world, intentFromInput(ground), config, FIXED_STEP_SECONDS);
    if (Math.abs(state.player.speedMetresPerSecond - before) < 1e-9) {
      break;
    }
  }

  const headingBefore = state.player.headingOffsetRadians;
  const lateralBefore = state.player.lateralMetres;
  stepPlayer(state, world, intentFromInput({ ...ground, jump: true }), config, FIXED_STEP_SECONDS);

  // Steer hard right for the whole flight.
  const steering = held({ forward: true, run: true, steerRight: true });
  let steps = 1;
  while (!state.player.grounded && steps < 10_000) {
    stepPlayer(state, world, intentFromInput(steering), config, FIXED_STEP_SECONDS);
    steps += 1;
  }

  return {
    yawRadians: Math.abs(state.player.headingOffsetRadians - headingBefore),
    lateralMetres: Math.abs(state.player.lateralMetres - lateralBefore),
    flightSeconds: steps * FIXED_STEP_SECONDS,
  };
}

export interface JumpCapabilityTable {
  readonly measurements: readonly JumpMeasurement[];
  /** Range of a running jump at each speed with forward held, metres. */
  readonly rangeBySpeedMetresPerSecond: ReadonlyMap<number, number>;
  readonly maximumHorizontalRangeMetres: number;
  readonly steeringYawRadiansAt100: number;
  readonly steeringLateralMetresAt100: number;
}

/**
 * The speeds the generator calibrates against (M1 section 9).
 *
 * 150, 300 and 500 were added in M1.1 section 14, when the ceiling rose from
 * 100 m/s: a shortcut table that stops at 100 cannot say anything about what
 * the player can now clear.
 */
export const CALIBRATION_SPEEDS_METRES_PER_SECOND = [0, 8, 30, 60, 100, 150, 300, 500] as const;

/**
 * The full capability table, measured.
 *
 * `rangeBySpeed` uses the hold-Space, hold-forward case, because that is what
 * a player trying to make a jump actually does, and a gap the generator
 * intends to be reachable should be reachable by someone trying.
 */
export function measureJumpCapability(config: GameConfig = DEFAULT_CONFIG): JumpCapabilityTable {
  const measurements: JumpMeasurement[] = [];
  const rangeBySpeed = new Map<number, number>();

  for (const speed of CALIBRATION_SPEEDS_METRES_PER_SECOND) {
    const label =
      speed === 0
        ? 'standing'
        : speed === config.movement.walkSpeedMetresPerSecond
          ? 'walking'
          : `running ${speed} m/s`;
    const coasting = measureJump({
      label: `${label} (coasting)`,
      targetSpeedMetresPerSecond: speed,
      holdSpace: false,
      holdForward: false,
      config,
    });
    const committed = measureJump({
      label: `${label} (hold Space + forward)`,
      targetSpeedMetresPerSecond: speed,
      holdSpace: true,
      holdForward: true,
      config,
    });
    measurements.push(coasting, committed);
    rangeBySpeed.set(speed, committed.horizontalRangeMetres);
  }

  const steering = measureAirborneSteering({ targetSpeedMetresPerSecond: 100, config });

  return {
    measurements,
    rangeBySpeedMetresPerSecond: rangeBySpeed,
    maximumHorizontalRangeMetres: Math.max(
      ...measurements.map((measurement) => measurement.horizontalRangeMetres),
    ),
    steeringYawRadiansAt100: steering.yawRadians,
    steeringLateralMetresAt100: steering.lateralMetres,
  };
}
