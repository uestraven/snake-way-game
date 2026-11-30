/**
 * World compatibility and schema migration (M1.3 sections 8, 9).
 *
 * Three update categories, and the only interesting one is the third.
 *
 * | Category | Behaviour |
 * | --- | --- |
 * | compatible gameplay or presentation change | load normally |
 * | save schema change | migrate, keeping the original until the migration commits |
 * | incompatible world generation | **refuse, explain, retain, offer export** |
 *
 * ## Why an incompatible world is refused rather than relocated
 *
 * A save's authority is a station: a number of metres along a road whose shape
 * is a pure function of (seed, generation version). Change the generator and
 * the station still exists, but it now names a different piece of road — the
 * player would resume at "kilometre 412,006" and find a hairpin where they
 * left a straight, or a 200 m drop where they left ground.
 *
 * Section 9 forbids relocating the player automatically and forbids loading
 * silently into different geometry. So the save is kept, the mismatch is
 * explained in terms the player can act on, and export is offered. A future
 * migration that keeps permanent experience and restarts the attempt is
 * sketched in `SAVE_COMPATIBILITY.md` and is explicitly NOT performed here:
 * the brief says it requires the player's authorisation and an implemented
 * policy, and M1.3 has neither.
 *
 * ## Why the manifest identity is a warning rather than a refusal
 *
 * The manifest is a derived index: proximity pairs and position anchors
 * computed FROM the geometry. A manifest mismatch with a matching world
 * identity means the index was rebuilt, not that the road moved — the road is
 * the generator's output and the generator is pinned by the world identity.
 * Treating it as fatal would invalidate every save whenever the manifest is
 * regenerated, which happens for reasons that do not touch the road.
 */

import { SAVE_SCHEMA_VERSION, type SaveRecord, type SaveWorldIdentity } from './SaveSchema.js';

export type CompatibilityVerdict =
  'compatible' | 'migratable' | 'schema-too-new' | 'world-mismatch';

export interface CompatibilityResult {
  readonly verdict: CompatibilityVerdict;
  /** A sentence for the player, not a stack trace. */
  readonly message: string;
  /** True when the save must be retained and offered for export (section 9). */
  readonly retainForExport: boolean;
  /** Differences worth showing, for the UI. */
  readonly differences: readonly string[];
}

export function assessCompatibility(
  record: SaveRecord,
  current: SaveWorldIdentity,
): CompatibilityResult {
  const saved = record.metadata.world;
  const differences: string[] = [];

  if (saved.worldSeed !== current.worldSeed) {
    differences.push(`world seed ${saved.worldSeed} -> ${current.worldSeed}`);
  }
  if (saved.generationVersion !== current.generationVersion) {
    differences.push(
      `generation version ${saved.generationVersion} -> ${current.generationVersion}`,
    );
  }
  if (saved.worldIdentityHash !== current.worldIdentityHash) {
    differences.push(`world identity ${saved.worldIdentityHash} -> ${current.worldIdentityHash}`);
  }
  if (saved.manifestIdentity !== current.manifestIdentity) {
    differences.push(`manifest ${saved.manifestIdentity} -> ${current.manifestIdentity}`);
  }

  // The world identity hash covers the seed, the generation version and every
  // route parameter that changes the road's shape, so it is the single
  // authoritative test. Checking it rather than the fields individually means
  // a future parameter cannot be forgotten here.
  if (saved.worldIdentityHash !== current.worldIdentityHash) {
    return {
      verdict: 'world-mismatch',
      message:
        'This save was made on a different Snake Way. The road has been regenerated since, ' +
        'so the saved position no longer describes the same place. Your save has been kept ' +
        'and can be exported.',
      retainForExport: true,
      differences,
    };
  }

  if (record.metadata.schemaVersion > SAVE_SCHEMA_VERSION) {
    return {
      verdict: 'schema-too-new',
      message:
        `This save was written by a newer version of the game (save format ` +
        `${record.metadata.schemaVersion}; this build understands ${SAVE_SCHEMA_VERSION}). ` +
        'It has been kept and can be exported, but loading it here could lose information.',
      retainForExport: true,
      differences,
    };
  }

  if (record.metadata.schemaVersion < SAVE_SCHEMA_VERSION) {
    return {
      verdict: 'migratable',
      message: `Updating the save format from ${record.metadata.schemaVersion} to ${SAVE_SCHEMA_VERSION}.`,
      retainForExport: false,
      differences,
    };
  }

  return {
    verdict: 'compatible',
    message: 'compatible',
    retainForExport: false,
    // A manifest difference alone is reported but not acted on, for the
    // reason in this file's header.
    differences,
  };
}

/** One step of a migration chain: version N to version N+1. */
export interface Migration {
  readonly fromVersion: number;
  readonly toVersion: number;
  readonly describe: string;
  readonly apply: (record: Record<string, unknown>) => Record<string, unknown>;
}

/**
 * The migration chain. Empty at schema version 1, and that is not a stub.
 *
 * The structure exists now so that version 2 is a data change rather than an
 * architecture change: add a `Migration`, and `migrateSaveRecord` composes it.
 * Shipping the mechanism with the first schema is the cheapest moment to get
 * it right, and it is the difference between a migration path and an intention
 * to build one.
 */
export const MIGRATIONS: readonly Migration[] = [];

export type MigrationResult =
  | {
      readonly ok: true;
      readonly record: Record<string, unknown>;
      readonly applied: readonly string[];
    }
  | { readonly ok: false; readonly reason: string };

/**
 * Migrates a record up to the current schema version.
 *
 * The ORIGINAL is never mutated and the caller is expected not to overwrite
 * the stored save until the migrated record has been validated and committed
 * (section 9: "Do not overwrite the original save until migration succeeds and
 * the migrated state is committed").
 */
export function migrateSaveRecord(candidate: Record<string, unknown>): MigrationResult {
  const metadata = candidate.metadata;
  if (typeof metadata !== 'object' || metadata === null) {
    return { ok: false, reason: 'no metadata to read a schema version from' };
  }
  const declaredVersion = (metadata as { schemaVersion?: unknown }).schemaVersion;
  if (typeof declaredVersion !== 'number' || !Number.isInteger(declaredVersion)) {
    return { ok: false, reason: 'schema version is absent or not an integer' };
  }
  if (declaredVersion > SAVE_SCHEMA_VERSION) {
    return {
      ok: false,
      reason: `save format ${declaredVersion} is newer than this build understands`,
    };
  }
  let version: number = declaredVersion;

  let record: Record<string, unknown> = structuredCloneOrJson(candidate);
  const applied: string[] = [];
  let guard = 0;
  while (version < SAVE_SCHEMA_VERSION) {
    const migration = MIGRATIONS.find(
      (candidateMigration) => candidateMigration.fromVersion === version,
    );
    if (migration === undefined) {
      return {
        ok: false,
        reason: `no migration from save format ${version} to ${version + 1}`,
      };
    }
    record = migration.apply(record);
    applied.push(migration.describe);
    version = migration.toVersion;
    guard += 1;
    if (guard > 64) {
      return { ok: false, reason: 'migration chain did not terminate' };
    }
  }
  return { ok: true, record, applied };
}

/**
 * A deep copy that works in a browser and in Node's test environment.
 *
 * `structuredClone` is the right tool and is not always present; the JSON
 * round trip is adequate because a save record is, by construction, JSON.
 */
function structuredCloneOrJson(value: Record<string, unknown>): Record<string, unknown> {
  const clone = (globalThis as { structuredClone?: <T>(input: T) => T }).structuredClone;
  if (clone !== undefined) {
    return clone(value);
  }
  return JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
}
