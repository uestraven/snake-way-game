/**
 * Turning a live simulation into a save record, and back (M1.3 §§6, 7, 12).
 *
 * Pure functions over plain data. No storage, no IndexedDB, no timers, no
 * browser APIs — which is what makes the whole persistence system testable
 * without a browser, as section 5 requires.
 *
 * ## The snapshot boundary (section 7)
 *
 * `captureSave` reads the simulation ONCE and synchronously, producing a
 * frozen record. Nothing it returns aliases live state, so an asynchronous
 * write that takes 50 ms cannot store a position from one step and a velocity
 * from another. That is the entire mechanism section 7 asks for, and it is
 * cheap precisely because the record is small and flat.
 *
 * The caller is responsible for calling it at a step boundary. `SaveManager`
 * does that by capturing between `loop.advance` calls rather than inside the
 * fixed-step callback.
 */

import type { GameConfig } from '../config/GameConfig.js';
import { PRODUCTION_MAX_RUN_SPEED_METRES_PER_SECOND } from '../config/GameConfig.js';
import type { GameState, MovementState } from '../core/GameState.js';
import { maxRunSpeedForExperience } from '../core/Progression.js';
import {
  PERSISTED_MOVEMENT_STATES,
  PROGRESSION_MODEL_VERSION,
  SAVE_FORMAT_ID,
  SAVE_SCHEMA_VERSION,
  type AttemptStatus,
  type PersistedMovementState,
  type SaveAnchor,
  type SaveRecord,
  type SaveWorldIdentity,
} from './SaveSchema.js';
import { checksumOf } from './SaveChecksum.js';

/**
 * A frozen copy of the authoritative state, taken at a step boundary.
 *
 * The record a save becomes needs a REVISION, and the revision is only known
 * when the write actually starts -- two saves queued without awaiting must not
 * both claim the same one. So the capture is split: this is the part that must
 * happen synchronously at the boundary (section 7), and the revision,
 * timestamp and checksum are applied when the write begins.
 *
 * It is a deep copy of a few dozen numbers, so the cost is negligible against
 * the correctness it buys.
 */
export interface StateSnapshot {
  readonly tick: number;
  readonly attemptNumber: number;
  readonly fallCount: number;
  readonly player: GameState['player'];
  readonly distances: GameState['distances'];
  readonly progression: GameState['progression'];
}

/** Takes the frozen copy. Synchronous, and must be called at a step boundary. */
export function snapshotState(state: GameState): StateSnapshot {
  return Object.freeze({
    tick: state.tick,
    attemptNumber: state.attemptNumber,
    fallCount: state.fallCount,
    player: Object.freeze({ ...state.player }),
    distances: Object.freeze({ ...state.distances }),
    progression: Object.freeze({ ...state.progression }),
  });
}

export interface CaptureInput {
  readonly state: GameState | StateSnapshot;
  readonly anchor: SaveAnchor;
  readonly world: SaveWorldIdentity;
  readonly profileId: string;
  readonly attemptId: string;
  readonly attemptStartTick: number;
  readonly attemptStartedAtIso: string;
  readonly attemptStatus: AttemptStatus;
  readonly createdAtIso: string;
  readonly savedAtIso: string;
  readonly revision: number;
  readonly attemptEpoch: number;
  readonly gameVersion: string;
  readonly resetCount: number;
  readonly lifetimeFurthestRoutePositionMetres: number;
  readonly extensions?: Record<string, unknown>;
}

function persistedMovementState(state: MovementState): PersistedMovementState {
  // A narrowing rather than a cast: if a future milestone adds a movement
  // state and forgets to add it to the schema, this throws at save time
  // instead of writing a value the validator will later reject on load.
  const found = PERSISTED_MOVEMENT_STATES.find((candidate) => candidate === state);
  if (found === undefined) {
    throw new Error(
      `movement state "${state}" is not in the save schema. Add it to ` +
        'PERSISTED_MOVEMENT_STATES and bump SAVE_SCHEMA_VERSION.',
    );
  }
  return found;
}

/**
 * Captures a coherent, frozen save record from the live simulation.
 *
 * The checksum is computed over the record with its own `checksum` field
 * absent, so verification can recompute it the same way.
 */
export function captureSave(input: CaptureInput): SaveRecord {
  const { state } = input;
  const player = state.player;
  const distances = state.distances;
  const progression = state.progression;

  const body = {
    anchor: { sectionIndex: input.anchor.sectionIndex, chunkIndex: input.anchor.chunkIndex },
    attempt: {
      attemptId: input.attemptId,
      attemptNumber: state.attemptNumber,
      status: input.attemptStatus,
      startTick: input.attemptStartTick,
      startedAtIso: input.attemptStartedAtIso,
    },
    player: {
      stationMetres: player.stationMetres,
      stationCompensationMetres: player.stationCompensationMetres,
      lateralMetres: player.lateralMetres,
      heightMetres: player.heightMetres,
      headingOffsetRadians: player.headingOffsetRadians,
      speedMetresPerSecond: player.speedMetresPerSecond,
      verticalSpeedMetresPerSecond: player.verticalSpeedMetresPerSecond,
      grounded: player.grounded,
      movementState: persistedMovementState(player.movementState),
      stationFrozen: player.stationFrozen,
      sectionIndex: player.sectionIndex,
      airborneCartesian: player.airborneCartesian,
      airPositionX: player.airPositionX,
      airPositionY: player.airPositionY,
      airPositionZ: player.airPositionZ,
      airVelocityX: player.airVelocityX,
      airVelocityY: player.airVelocityY,
      airVelocityZ: player.airVelocityZ,
      airReferenceSurfaceY: player.airReferenceSurfaceY,
      takeoffSpeedMetresPerSecond: player.takeoffSpeedMetresPerSecond,
      takeoffStationMetres: player.takeoffStationMetres,
      takeoffSectionIndex: player.takeoffSectionIndex,
      flightHorizontalMetres: player.flightHorizontalMetres,
      jumpHoldRemainingSeconds: player.jumpHoldRemainingSeconds,
      // Always true. Held input is cleared on load (section 12), so the player
      // is not holding Space after a restore and a `false` here would swallow
      // their next press.
      jumpArmed: true,
      runTargetMetresPerSecond: player.runTargetMetresPerSecond,
      staminaUnits: player.staminaUnits,
      flying: player.flying,
    },
    distances: {
      routePositionMetres: distances.routePositionMetres,
      furthestRoutePositionMetres: distances.furthestRoutePositionMetres,
      actualMovementMetres: distances.actualMovementMetres,
      lifetimeRunningMetres: distances.lifetimeRunningMetres,
      bypassedForwardMetres: distances.bypassedForwardMetres,
      bypassedBackwardMetres: distances.bypassedBackwardMetres,
      crossSectionJumps: distances.crossSectionJumps,
      failedJumps: distances.failedJumps,
      successfulLandings: distances.successfulLandings,
      poweredFlightMetres: distances.poweredFlightMetres,
      unpoweredAirborneMetres: distances.unpoweredAirborneMetres,
      flightActivations: distances.flightActivations,
      flightRecoveries: distances.flightRecoveries,
    },
    progression: {
      experienceMetres: progression.experienceMetres,
      eligibleRunningMetres: progression.eligibleRunningMetres,
      attemptExperienceMetres: progression.attemptExperienceMetres,
      progressionModelVersion: PROGRESSION_MODEL_VERSION,
    },
    statistics: {
      totalTicks: state.tick,
      fallCount: state.fallCount,
      resetCount: input.resetCount,
      lifetimeFurthestRoutePositionMetres: input.lifetimeFurthestRoutePositionMetres,
    },
    extensions: { ...(input.extensions ?? {}) },
  };

  const metadataWithoutChecksum = {
    formatId: SAVE_FORMAT_ID,
    schemaVersion: SAVE_SCHEMA_VERSION,
    revision: input.revision,
    attemptEpoch: input.attemptEpoch,
    profileId: input.profileId,
    createdAtIso: input.createdAtIso,
    savedAtIso: input.savedAtIso,
    gameVersion: input.gameVersion,
    world: { ...input.world },
  };

  const checksum = checksumOf({ metadata: metadataWithoutChecksum, ...body });

  return Object.freeze({
    metadata: Object.freeze({ ...metadataWithoutChecksum, checksum }),
    ...body,
  });
}

/** Recomputes a record's checksum, for verification. */
export function recomputeChecksum(record: SaveRecord): string {
  // The checksum is computed over everything EXCEPT itself, so it is dropped
  // here rather than destructured into an unused binding.
  const metadata: Record<string, unknown> = { ...record.metadata };
  delete metadata.checksum;
  return checksumOf({
    metadata,
    anchor: record.anchor,
    attempt: record.attempt,
    player: record.player,
    distances: record.distances,
    progression: record.progression,
    statistics: record.statistics,
    extensions: record.extensions,
  });
}

export interface RestoreResult {
  /** The anchor the caller must install before trusting airborne coordinates. */
  readonly anchor: SaveAnchor;
  readonly attemptId: string;
  readonly attemptStartTick: number;
  readonly attemptStartedAtIso: string;
  readonly resetCount: number;
  readonly lifetimeFurthestRoutePositionMetres: number;
}

/**
 * Writes a validated record into a live `GameState`.
 *
 * **Mutates `state` in place** rather than returning a new one, because the
 * simulation holds a reference to it and the rest of the codebase assumes
 * that reference is stable.
 *
 * The maximum running speed is RECOMPUTED from the restored experience rather
 * than read from the save (section 6). That is what makes a save survive a
 * progression-curve change: the experience is the fact, the speed is an
 * opinion about it, and the opinion belongs to the running build.
 */
export function restoreSave(
  record: SaveRecord,
  state: GameState,
  config: GameConfig,
): RestoreResult {
  const player = state.player;
  const saved = record.player;

  player.stationMetres = saved.stationMetres;
  player.stationCompensationMetres = saved.stationCompensationMetres;
  player.lateralMetres = saved.lateralMetres;
  player.heightMetres = saved.heightMetres;
  player.headingOffsetRadians = saved.headingOffsetRadians;
  player.speedMetresPerSecond = saved.speedMetresPerSecond;
  player.verticalSpeedMetresPerSecond = saved.verticalSpeedMetresPerSecond;
  player.grounded = saved.grounded;
  player.movementState = saved.movementState;
  player.stationFrozen = saved.stationFrozen;
  player.sectionIndex = saved.sectionIndex;
  player.airborneCartesian = saved.airborneCartesian;
  player.airPositionX = saved.airPositionX;
  player.airPositionY = saved.airPositionY;
  player.airPositionZ = saved.airPositionZ;
  player.airVelocityX = saved.airVelocityX;
  player.airVelocityY = saved.airVelocityY;
  player.airVelocityZ = saved.airVelocityZ;
  player.airReferenceSurfaceY = saved.airReferenceSurfaceY;
  player.takeoffSpeedMetresPerSecond = saved.takeoffSpeedMetresPerSecond;
  player.takeoffStationMetres = saved.takeoffStationMetres;
  player.takeoffSectionIndex = saved.takeoffSectionIndex;
  player.flightHorizontalMetres = saved.flightHorizontalMetres;
  player.jumpHoldRemainingSeconds = saved.jumpHoldRemainingSeconds;
  player.jumpArmed = true;
  player.runTargetMetresPerSecond = saved.runTargetMetresPerSecond;
  player.staminaUnits = saved.staminaUnits;
  player.flying = saved.flying;
  // Never restored as true. A save is only written from a non-finalised
  // attempt, and a finalised failure is represented by the NEW attempt the
  // failure transaction wrote (section 12). Setting it here would be the
  // "resurrect a failed attempt" behaviour the brief forbids.
  player.attemptFailed = false;

  state.distances.routePositionMetres = record.distances.routePositionMetres;
  state.distances.furthestRoutePositionMetres = record.distances.furthestRoutePositionMetres;
  state.distances.actualMovementMetres = record.distances.actualMovementMetres;
  state.distances.lifetimeRunningMetres = record.distances.lifetimeRunningMetres;
  state.distances.bypassedForwardMetres = record.distances.bypassedForwardMetres;
  state.distances.bypassedBackwardMetres = record.distances.bypassedBackwardMetres;
  state.distances.crossSectionJumps = record.distances.crossSectionJumps;
  state.distances.failedJumps = record.distances.failedJumps;
  state.distances.successfulLandings = record.distances.successfulLandings;
  state.distances.poweredFlightMetres = record.distances.poweredFlightMetres;
  state.distances.unpoweredAirborneMetres = record.distances.unpoweredAirborneMetres;
  state.distances.flightActivations = record.distances.flightActivations;
  state.distances.flightRecoveries = record.distances.flightRecoveries;

  state.progression.experienceMetres = record.progression.experienceMetres;
  state.progression.eligibleRunningMetres = record.progression.eligibleRunningMetres;
  state.progression.attemptExperienceMetres = record.progression.attemptExperienceMetres;
  state.progression.maxRunSpeedMetresPerSecond = config.progression.enabled
    ? maxRunSpeedForExperience(record.progression.experienceMetres, config.progression)
    : 0;

  state.tick = record.statistics.totalTicks;
  state.fallCount = record.statistics.fallCount;
  state.attemptNumber = record.attempt.attemptNumber;
  // The fall tick is only used to space out consecutive resets, and a restored
  // session has not just fallen. Zero is the safe value: it cannot be in the
  // future of the restored tick.
  state.lastFallTick = 0;
  // Section 12: "the simulation must remain paused until the player explicitly
  // resumes". The loop owns pausing, and this makes the state agree with it.
  state.paused = true;

  return {
    anchor: record.anchor,
    attemptId: record.attempt.attemptId,
    attemptStartTick: record.attempt.startTick,
    attemptStartedAtIso: record.attempt.startedAtIso,
    resetCount: record.statistics.resetCount,
    lifetimeFurthestRoutePositionMetres: record.statistics.lifetimeFurthestRoutePositionMetres,
  };
}

/** The speed the restored experience grants under the running build's curve. */
export function derivedMaxRunSpeed(record: SaveRecord, config: GameConfig): number {
  if (!config.progression.enabled) {
    return PRODUCTION_MAX_RUN_SPEED_METRES_PER_SECOND;
  }
  return maxRunSpeedForExperience(record.progression.experienceMetres, config.progression);
}
