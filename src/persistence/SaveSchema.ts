/**
 * The save schema (M1.3 section 6).
 *
 * This file is the CONTRACT. Field names and units are part of it, and a
 * change to any of them is a schema version bump with a migration, not an
 * edit. `docs/architecture/SAVE_STATE_CONTRACT.md` describes it in prose and
 * this is the authority.
 *
 * ## What is in here and what is not
 *
 * Only AUTHORITATIVE state: values the simulation cannot recompute. The audit
 * in `docs/architecture/PERSISTENCE.md` §2 classifies every field of
 * `GameState`, and the three exclusions worth repeating here are:
 *
 *  - **derived attributes** -- the maximum running speed is a function of
 *    lifetime experience through the progression curve, so storing it would
 *    create a second source of truth that a future curve change would
 *    silently contradict. Section 6 forbids it explicitly;
 *  - **rendering and cached geometry** -- poses, meshes, chunk caches and the
 *    camera are all reconstructed from the simulation;
 *  - **input** -- held keys and pending control events are cleared on load
 *    (section 12), because a key the player is not holding must not still be
 *    held after a reload.
 *
 * ## Units
 *
 * Every field carries its unit in its name, per the project conventions. The
 * one exception is the timestamp fields, which are ISO-8601 strings and are
 * **metadata only**: section 6 is explicit that wall-clock time must never
 * cause gameplay progression, and nothing in the restore path reads them.
 */

/** Identifies the file and record format. Changing this invalidates saves. */
export const SAVE_FORMAT_ID = 'snakeway-save' as const;

/**
 * The schema version this build writes.
 *
 * Bumped whenever the shape or meaning of a persisted field changes. A save
 * with a LOWER version is migrated (`SaveMigrator`); a save with a HIGHER
 * version is rejected rather than guessed at, because a future field this
 * build cannot see may carry meaning this build would silently drop.
 */
export const SAVE_SCHEMA_VERSION = 1;

/** Movement states that may legitimately appear in a save. */
export const PERSISTED_MOVEMENT_STATES = [
  'idle',
  'walking',
  'running',
  'reversing',
  'braking',
  'airborne',
  'flying',
] as const;

export type PersistedMovementState = (typeof PERSISTED_MOVEMENT_STATES)[number];

/** Why an attempt ended. Extend by adding, never by renaming. */
export type AttemptFailureReason = 'fell-below-boundary' | 'unknown';

export type AttemptStatus = 'active' | 'failed';

export interface SaveWorldIdentity {
  /** `WORLD_GENERATION_VERSION` at write time. */
  readonly generationVersion: number;
  readonly worldSeed: string;
  /** `worldIdentityHash` over the generator's INPUTS. */
  readonly worldIdentityHash: string;
  /** The route manifest's `contentHash`. */
  readonly manifestIdentity: string;
}

export interface SaveMetadata {
  readonly formatId: typeof SAVE_FORMAT_ID;
  readonly schemaVersion: number;
  /**
   * Monotonic revision, incremented on every committed write.
   *
   * This is the ordering authority for the whole system: a write is accepted
   * only if its revision exceeds the stored one. It is what stops a stale
   * autosave from overwriting a newer failure transaction (section 13) and
   * what stops a second tab from overwriting a newer save (section 14).
   */
  readonly revision: number;
  /**
   * Increments once per finalised attempt failure.
   *
   * Revision alone is not enough. Two sessions can each hold revision 40 and
   * one of them may have recorded a failure; the epoch makes "this save is
   * from a superseded attempt" visible rather than inferred from a number
   * that could legitimately be equal.
   */
  readonly attemptEpoch: number;
  readonly profileId: string;
  readonly createdAtIso: string;
  readonly savedAtIso: string;
  /** The app build that wrote it, where known. Informational. */
  readonly gameVersion: string;
  readonly world: SaveWorldIdentity;
  /**
   * FNV-1a over the canonical serialisation of everything except itself.
   *
   * For CORRUPTION detection. Section 15 is explicit that this is not a
   * security or anti-cheat mechanism and this comment is part of the contract:
   * a player who edits their own save will produce a matching checksum if they
   * recompute it, and that is their business in a local single-player game.
   */
  readonly checksum: string;
}

/**
 * The floating-origin anchor at the moment of the snapshot.
 *
 * Load-bearing, and the subtlest field in the schema. Airborne position and
 * velocity (`air*` below) are expressed in ANCHOR-FRAME coordinates -- metres
 * relative to the start frame of the anchor chunk -- so they are meaningless
 * without knowing which chunk that was. Chunk geometry is a pure function of
 * (seed, chunk index), so restoring the anchor reconstructs the frame exactly
 * and the airborne coordinates mean again what they meant.
 */
export interface SaveAnchor {
  readonly sectionIndex: number;
  readonly chunkIndex: number;
}

export interface SavePlayerState {
  // ---- curvilinear (grounded) chart ---------------------------------------
  readonly stationMetres: number;
  /** Kahan residual. Part of the authoritative station, not an optimisation. */
  readonly stationCompensationMetres: number;
  readonly lateralMetres: number;
  readonly heightMetres: number;
  readonly headingOffsetRadians: number;
  readonly speedMetresPerSecond: number;
  readonly verticalSpeedMetresPerSecond: number;
  readonly grounded: boolean;
  readonly movementState: PersistedMovementState;
  readonly stationFrozen: boolean;
  readonly sectionIndex: number;

  // ---- Cartesian (airborne) chart -----------------------------------------
  readonly airborneCartesian: boolean;
  readonly airPositionX: number;
  readonly airPositionY: number;
  readonly airPositionZ: number;
  readonly airVelocityX: number;
  readonly airVelocityY: number;
  readonly airVelocityZ: number;
  readonly airReferenceSurfaceY: number;
  readonly takeoffSpeedMetresPerSecond: number;
  readonly takeoffStationMetres: number;
  readonly takeoffSectionIndex: number;
  readonly flightHorizontalMetres: number;
  readonly jumpHoldRemainingSeconds: number;
  /**
   * Whether the jump input has been released since the last takeoff.
   *
   * Persisted as `true` regardless of its live value, deliberately: held input
   * is cleared on load (section 12), so after a restore the player is not
   * holding the jump key, and a `false` would mean the next press was ignored.
   * The serialiser does this, not the schema; the field exists because the
   * restore path needs something to write.
   */
  readonly jumpArmed: boolean;

  // ---- resources and selections -------------------------------------------
  readonly runTargetMetresPerSecond: number;
  readonly staminaUnits: number;
  readonly flying: boolean;
}

export interface SaveDistanceLedger {
  readonly routePositionMetres: number;
  readonly furthestRoutePositionMetres: number;
  readonly actualMovementMetres: number;
  readonly lifetimeRunningMetres: number;
  readonly bypassedForwardMetres: number;
  readonly bypassedBackwardMetres: number;
  readonly crossSectionJumps: number;
  readonly failedJumps: number;
  readonly successfulLandings: number;
  readonly poweredFlightMetres: number;
  readonly unpoweredAirborneMetres: number;
  readonly flightActivations: number;
  readonly flightRecoveries: number;
}

/**
 * Permanent progression.
 *
 * `experienceMetres` is the ONLY authoritative value here. The maximum running
 * speed is deliberately absent: section 6 forbids storing the derived
 * attribute as the source of truth, and the reason is concrete -- M1.1 and
 * M1.2 each replaced the progression curve, and a save that had stored the
 * derived speed would have kept a speed the new curve does not grant.
 */
export interface SaveProgression {
  readonly experienceMetres: number;
  readonly eligibleRunningMetres: number;
  readonly attemptExperienceMetres: number;
  /**
   * Which progression model the experience was earned under.
   *
   * Recorded so that a future curve change can decide what to do rather than
   * silently reinterpreting the number. Nothing reads it yet.
   */
  readonly progressionModelVersion: number;
}

export interface SaveAttempt {
  readonly attemptId: string;
  readonly attemptNumber: number;
  readonly status: AttemptStatus;
  /** Fixed steps simulated when this attempt began. */
  readonly startTick: number;
  readonly startedAtIso: string;
}

export interface SaveStatistics {
  /**
   * Fixed steps simulated in this profile's lifetime.
   *
   * Active playtime is `tick * fixedStep`, which is SIMULATED time and
   * therefore cannot be inflated by leaving the tab open: the loop discards
   * pending time rather than catching up. Section 12 requires that elapsed
   * wall-clock time is never simulated, and storing ticks rather than seconds
   * makes it structurally impossible to confuse the two.
   */
  readonly totalTicks: number;
  readonly fallCount: number;
  readonly resetCount: number;
  readonly lifetimeFurthestRoutePositionMetres: number;
}

/** One finished attempt, for the journal (section 20). */
export interface AttemptHistoryEntry {
  readonly attemptId: string;
  readonly attemptNumber: number;
  readonly furthestRoutePositionMetres: number;
  readonly failureRoutePositionMetres: number;
  readonly failureReason: AttemptFailureReason;
  /** Fixed steps the attempt lasted. */
  readonly ticks: number;
  readonly endedAtIso: string;
  readonly experienceAtEndMetres: number;
}

/**
 * Reserved for systems that do not exist yet (section 6).
 *
 * Present from version 1 so that adding Princess Snake's quest state or King
 * Kai's arrival does not need a schema bump -- an unknown key here is carried
 * through untouched rather than rejected, which is what makes the extension
 * strategy versioned rather than hopeful.
 */
export interface SaveExtensions {
  readonly [key: string]: unknown;
}

export interface SaveRecord {
  readonly metadata: SaveMetadata;
  readonly anchor: SaveAnchor;
  readonly attempt: SaveAttempt;
  readonly player: SavePlayerState;
  readonly distances: SaveDistanceLedger;
  readonly progression: SaveProgression;
  readonly statistics: SaveStatistics;
  readonly extensions: SaveExtensions;
}

/** The exported file format (sections 16 and 17). */
export interface SaveFile {
  readonly formatId: typeof SAVE_FORMAT_ID;
  readonly schemaVersion: number;
  readonly exportedAtIso: string;
  readonly save: SaveRecord;
  readonly attemptHistory: readonly AttemptHistoryEntry[];
}

/** The progression model M1.2's anchors represent. */
export const PROGRESSION_MODEL_VERSION = 2;
