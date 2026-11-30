/**
 * Validating a save before it is trusted (M1.3 sections 15 and 24).
 *
 * Everything here treats a stored record as HOSTILE INPUT, not because a
 * player is an attacker — section 15 is explicit that this is not a security
 * mechanism — but because the alternative to validating is restoring `NaN`
 * into a velocity and watching the simulation produce a character with no
 * position. A corrupt save that is rejected with a message is recoverable; one
 * that is loaded is not.
 *
 * The validator returns every problem it finds rather than the first, because
 * a truncated save usually has several and a report naming one of them is a
 * worse diagnostic.
 *
 * ## What is NOT validated here
 *
 * Revision ordering and world compatibility are decided by the caller, not
 * here: whether revision 40 is stale depends on what is already stored, and
 * whether a world identity is acceptable depends on the running build. Both
 * are separate questions with separate answers (`SaveRepository` and
 * `SaveCompatibility`), and folding them in would make this function need the
 * world.
 */

import { ROUTE_LENGTH_METRES } from '../config/GameConfig.js';
import {
  PERSISTED_MOVEMENT_STATES,
  SAVE_FORMAT_ID,
  SAVE_SCHEMA_VERSION,
  type AttemptHistoryEntry,
  type SaveRecord,
} from './SaveSchema.js';
import { recomputeChecksum } from './SaveSerializer.js';

export type SaveProblemCode =
  | 'not-an-object'
  | 'wrong-format'
  | 'schema-too-new'
  | 'schema-unsupported'
  | 'missing-field'
  | 'not-finite'
  | 'out-of-range'
  | 'invalid-enum'
  | 'contradictory-state'
  | 'checksum-mismatch';

export interface SaveProblem {
  readonly code: SaveProblemCode;
  readonly path: string;
  readonly detail: string;
}

export interface ValidationResult {
  readonly valid: boolean;
  readonly problems: readonly SaveProblem[];
}

const VALID: ValidationResult = { valid: true, problems: [] };

function problem(code: SaveProblemCode, path: string, detail: string): SaveProblem {
  return { code, path, detail };
}

/** Largest stamina any configuration is allowed to grant. A sanity bound. */
const MAXIMUM_PLAUSIBLE_STAMINA = 100_000;

/**
 * Validates a parsed record's structure, ranges and self-consistency.
 *
 * `maximumStamina` is passed in rather than imported so that a configuration
 * with a different maximum does not make every existing save invalid.
 */
export function validateSaveRecord(
  candidate: unknown,
  options: { readonly maximumStamina: number; readonly sectionCount?: number } = {
    maximumStamina: 100,
  },
): ValidationResult {
  const problems: SaveProblem[] = [];

  if (typeof candidate !== 'object' || candidate === null || Array.isArray(candidate)) {
    return { valid: false, problems: [problem('not-an-object', '$', typeof candidate)] };
  }
  const record = candidate as Partial<SaveRecord>;

  // ---- metadata and format ------------------------------------------------
  const metadata = record.metadata;
  if (metadata === undefined || typeof metadata !== 'object') {
    return { valid: false, problems: [problem('missing-field', '$.metadata', 'absent')] };
  }
  // Read through `unknown` before comparing.
  //
  // The declared type says `formatId` can only be the one literal, so inside
  // the mismatch branch TypeScript narrows it to `never` and refuses to
  // interpolate it. That narrowing is correct about well-formed data and
  // useless here: a validator's whole job is the ill-formed case, where the
  // field may be any value at all.
  const declaredFormat: unknown = (metadata as { formatId?: unknown }).formatId;
  if (declaredFormat !== SAVE_FORMAT_ID) {
    problems.push(
      problem(
        'wrong-format',
        '$.metadata.formatId',
        `expected ${SAVE_FORMAT_ID}, got ${JSON.stringify(declaredFormat)}`,
      ),
    );
  }
  if (typeof metadata.schemaVersion !== 'number' || !Number.isInteger(metadata.schemaVersion)) {
    problems.push(problem('missing-field', '$.metadata.schemaVersion', 'absent or not an integer'));
  } else if (metadata.schemaVersion > SAVE_SCHEMA_VERSION) {
    // A newer save may contain fields this build cannot see. Loading it would
    // silently drop them on the next write, so it is refused rather than
    // partially honoured (section 9).
    problems.push(
      problem(
        'schema-too-new',
        '$.metadata.schemaVersion',
        `save is version ${metadata.schemaVersion}, this build understands ${SAVE_SCHEMA_VERSION}`,
      ),
    );
  } else if (metadata.schemaVersion < 1) {
    problems.push(problem('schema-unsupported', '$.metadata.schemaVersion', 'below 1'));
  }

  for (const [path, value] of [
    ['$.metadata.revision', metadata.revision],
    ['$.metadata.attemptEpoch', metadata.attemptEpoch],
  ] as const) {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
      problems.push(
        problem('out-of-range', path, `expected a non-negative integer, got ${String(value)}`),
      );
    }
  }
  if (typeof metadata.profileId !== 'string' || metadata.profileId.length === 0) {
    problems.push(problem('missing-field', '$.metadata.profileId', 'absent or empty'));
  }
  const world = metadata.world;
  if (world === undefined || typeof world !== 'object') {
    problems.push(problem('missing-field', '$.metadata.world', 'absent'));
  } else {
    if (typeof world.worldSeed !== 'string' || world.worldSeed.length === 0) {
      problems.push(problem('missing-field', '$.metadata.world.worldSeed', 'absent or empty'));
    }
    if (typeof world.worldIdentityHash !== 'string' || world.worldIdentityHash.length === 0) {
      problems.push(problem('missing-field', '$.metadata.world.worldIdentityHash', 'absent'));
    }
    if (typeof world.manifestIdentity !== 'string') {
      problems.push(problem('missing-field', '$.metadata.world.manifestIdentity', 'absent'));
    }
    if (typeof world.generationVersion !== 'number' || !Number.isInteger(world.generationVersion)) {
      problems.push(problem('missing-field', '$.metadata.world.generationVersion', 'absent'));
    }
  }

  // ---- attempt ------------------------------------------------------------
  const attempt = record.attempt;
  if (attempt === undefined || typeof attempt !== 'object') {
    problems.push(problem('missing-field', '$.attempt', 'absent'));
  } else {
    if (typeof attempt.attemptId !== 'string' || attempt.attemptId.length === 0) {
      problems.push(problem('missing-field', '$.attempt.attemptId', 'absent or empty'));
    }
    if (typeof attempt.attemptNumber !== 'number' || attempt.attemptNumber < 1) {
      problems.push(problem('out-of-range', '$.attempt.attemptNumber', 'below 1'));
    }
    if (attempt.status !== 'active' && attempt.status !== 'failed') {
      problems.push(problem('invalid-enum', '$.attempt.status', String(attempt.status)));
    }
  }

  // ---- the player ---------------------------------------------------------
  const player = record.player;
  if (player === undefined || typeof player !== 'object') {
    return {
      valid: false,
      problems: [...problems, problem('missing-field', '$.player', 'absent')],
    };
  }

  const numericFields: ReadonlyArray<readonly [string, unknown]> = [
    ['stationMetres', player.stationMetres],
    ['stationCompensationMetres', player.stationCompensationMetres],
    ['lateralMetres', player.lateralMetres],
    ['heightMetres', player.heightMetres],
    ['headingOffsetRadians', player.headingOffsetRadians],
    ['speedMetresPerSecond', player.speedMetresPerSecond],
    ['verticalSpeedMetresPerSecond', player.verticalSpeedMetresPerSecond],
    ['airPositionX', player.airPositionX],
    ['airPositionY', player.airPositionY],
    ['airPositionZ', player.airPositionZ],
    ['airVelocityX', player.airVelocityX],
    ['airVelocityY', player.airVelocityY],
    ['airVelocityZ', player.airVelocityZ],
    ['airReferenceSurfaceY', player.airReferenceSurfaceY],
    ['takeoffSpeedMetresPerSecond', player.takeoffSpeedMetresPerSecond],
    ['takeoffStationMetres', player.takeoffStationMetres],
    ['flightHorizontalMetres', player.flightHorizontalMetres],
    ['jumpHoldRemainingSeconds', player.jumpHoldRemainingSeconds],
    ['runTargetMetresPerSecond', player.runTargetMetresPerSecond],
    ['staminaUnits', player.staminaUnits],
  ];
  for (const [field, value] of numericFields) {
    if (typeof value !== 'number') {
      problems.push(
        problem('missing-field', `$.player.${field}`, `expected a number, got ${typeof value}`),
      );
    } else if (!Number.isFinite(value)) {
      // NaN and +/-Infinity. This is the single most important check in the
      // file: a NaN velocity propagates to the position in one step and the
      // character ceases to have a location at all.
      problems.push(problem('not-finite', `$.player.${field}`, String(value)));
    }
  }

  if (typeof player.stationMetres === 'number' && Number.isFinite(player.stationMetres)) {
    if (player.stationMetres < 0) {
      problems.push(problem('out-of-range', '$.player.stationMetres', 'negative'));
    } else if (player.stationMetres > ROUTE_LENGTH_METRES) {
      problems.push(
        problem(
          'out-of-range',
          '$.player.stationMetres',
          `${player.stationMetres} exceeds the route length ${ROUTE_LENGTH_METRES}`,
        ),
      );
    }
  }
  if (typeof player.staminaUnits === 'number' && Number.isFinite(player.staminaUnits)) {
    if (player.staminaUnits < 0) {
      problems.push(problem('out-of-range', '$.player.staminaUnits', 'negative'));
    } else if (player.staminaUnits > Math.min(options.maximumStamina, MAXIMUM_PLAUSIBLE_STAMINA)) {
      problems.push(
        problem(
          'out-of-range',
          '$.player.staminaUnits',
          `${player.staminaUnits} exceeds the configured maximum ${options.maximumStamina}`,
        ),
      );
    }
  }
  if (
    typeof player.sectionIndex !== 'number' ||
    !Number.isInteger(player.sectionIndex) ||
    player.sectionIndex < 0
  ) {
    problems.push(problem('out-of-range', '$.player.sectionIndex', String(player.sectionIndex)));
  } else if (options.sectionCount !== undefined && player.sectionIndex >= options.sectionCount) {
    problems.push(
      problem(
        'out-of-range',
        '$.player.sectionIndex',
        `${player.sectionIndex} but the world has ${options.sectionCount} sections`,
      ),
    );
  }
  if (!PERSISTED_MOVEMENT_STATES.some((state) => state === player.movementState)) {
    problems.push(problem('invalid-enum', '$.player.movementState', String(player.movementState)));
  }
  for (const [field, value] of [
    ['grounded', player.grounded],
    ['airborneCartesian', player.airborneCartesian],
    ['flying', player.flying],
    ['stationFrozen', player.stationFrozen],
  ] as const) {
    if (typeof value !== 'boolean') {
      problems.push(
        problem('missing-field', `$.player.${field}`, `expected a boolean, got ${typeof value}`),
      );
    }
  }

  // ---- self-consistency ---------------------------------------------------
  //
  // These catch a save that is structurally fine and describes a state the
  // simulation cannot be in. Restoring one would not crash; it would produce a
  // character that is standing on the road and flying at the same time, and
  // the resulting behaviour would be a mystery rather than a message.
  if (player.grounded === true && player.flying === true) {
    problems.push(problem('contradictory-state', '$.player', 'grounded and flying are both true'));
  }
  if (player.grounded === true && player.airborneCartesian === true) {
    problems.push(
      problem('contradictory-state', '$.player', 'grounded and airborneCartesian are both true'),
    );
  }
  if (player.flying === true && player.airborneCartesian === false) {
    problems.push(
      problem(
        'contradictory-state',
        '$.player',
        'flying without the Cartesian airborne chart, which flight is integrated in',
      ),
    );
  }
  if (player.movementState === 'flying' && player.flying !== true) {
    problems.push(
      problem(
        'contradictory-state',
        '$.player.movementState',
        'state is flying but flying is false',
      ),
    );
  }
  if (
    player.grounded === true &&
    typeof player.heightMetres === 'number' &&
    player.heightMetres !== 0
  ) {
    problems.push(
      problem(
        'contradictory-state',
        '$.player.heightMetres',
        `grounded with a height of ${player.heightMetres} m`,
      ),
    );
  }

  // ---- the remaining ledgers ----------------------------------------------
  for (const [group, fields] of [
    ['distances', record.distances],
    ['progression', record.progression],
    ['statistics', record.statistics],
  ] as const) {
    if (fields === undefined || typeof fields !== 'object') {
      problems.push(problem('missing-field', `$.${group}`, 'absent'));
      continue;
    }
    for (const [field, value] of Object.entries(fields)) {
      if (typeof value !== 'number') {
        continue;
      }
      if (!Number.isFinite(value)) {
        problems.push(problem('not-finite', `$.${group}.${field}`, String(value)));
      } else if (value < 0) {
        // Every ledger here is a cumulative count or distance. A negative one
        // means corruption, not a legitimate state -- the only signed
        // quantities in the save are on the player.
        problems.push(problem('out-of-range', `$.${group}.${field}`, `negative: ${value}`));
      }
    }
  }

  const anchor = record.anchor;
  if (anchor === undefined || typeof anchor !== 'object') {
    problems.push(problem('missing-field', '$.anchor', 'absent'));
  } else {
    for (const [field, value] of [
      ['sectionIndex', anchor.sectionIndex],
      ['chunkIndex', anchor.chunkIndex],
    ] as const) {
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
        problems.push(problem('out-of-range', `$.anchor.${field}`, String(value)));
      }
    }
  }

  // ---- checksum, last -----------------------------------------------------
  //
  // Last because a structurally broken record cannot be canonicalised: the
  // checksum function throws on a non-finite number, by design, so it is only
  // asked once the fields are known to be sane. A mismatch here with
  // everything else passing is the signature of a partially flushed write.
  if (typeof metadata.checksum !== 'string' || metadata.checksum.length === 0) {
    problems.push(problem('missing-field', '$.metadata.checksum', 'absent'));
  } else if (problems.length === 0) {
    let recomputed: string;
    try {
      recomputed = recomputeChecksum(record as SaveRecord);
    } catch (error) {
      problems.push(
        problem('not-finite', '$', error instanceof Error ? error.message : 'uncanonicalisable'),
      );
      return { valid: false, problems };
    }
    if (recomputed !== metadata.checksum) {
      problems.push(
        problem(
          'checksum-mismatch',
          '$.metadata.checksum',
          `stored ${metadata.checksum}, recomputed ${recomputed}`,
        ),
      );
    }
  }

  return problems.length === 0 ? VALID : { valid: false, problems };
}

/** Validates an attempt-history entry. Looser: it is a record, not state. */
export function validateAttemptHistoryEntry(candidate: unknown): ValidationResult {
  if (typeof candidate !== 'object' || candidate === null) {
    return { valid: false, problems: [problem('not-an-object', '$', typeof candidate)] };
  }
  const entry = candidate as Partial<AttemptHistoryEntry>;
  const problems: SaveProblem[] = [];
  if (typeof entry.attemptId !== 'string' || entry.attemptId.length === 0) {
    problems.push(problem('missing-field', '$.attemptId', 'absent'));
  }
  if (typeof entry.attemptNumber !== 'number' || entry.attemptNumber < 1) {
    problems.push(problem('out-of-range', '$.attemptNumber', String(entry.attemptNumber)));
  }
  for (const [field, value] of [
    ['furthestRoutePositionMetres', entry.furthestRoutePositionMetres],
    ['failureRoutePositionMetres', entry.failureRoutePositionMetres],
    ['ticks', entry.ticks],
    ['experienceAtEndMetres', entry.experienceAtEndMetres],
  ] as const) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
      problems.push(problem('out-of-range', `$.${field}`, String(value)));
    }
  }
  return problems.length === 0 ? VALID : { valid: false, problems };
}

/** A one-line summary of why a save was rejected, for the player. */
export function describeProblems(problems: readonly SaveProblem[]): string {
  if (problems.length === 0) {
    return 'no problems';
  }
  const first = problems[0];
  const rest = problems.length - 1;
  const head = first === undefined ? 'unknown' : `${first.path}: ${first.detail}`;
  return rest > 0 ? `${head} (and ${rest} more)` : head;
}
