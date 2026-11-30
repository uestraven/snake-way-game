/**
 * Export and import of save files (M1.3 sections 16, 17).
 *
 * ## The file format
 *
 * A `.snakeway-save.json` file is UTF-8 JSON containing format metadata, the
 * save record, and the attempt history. It is independently validatable: the
 * checksum is over the record's canonical form, so a third party (or a future
 * version of this game) can verify it without running the game. That is a
 * stated requirement, and it is the reason the checksum covers the record
 * rather than the whole file -- a file-level checksum would change if the
 * export timestamp changed, making two exports of the same save look
 * different.
 *
 * ## What is deliberately not in the file
 *
 * No browser identity, no device information, no user agent, no storage paths,
 * nothing about the machine. Section 16 asks for that explicitly and it is
 * worth stating positively: the file contains the journey and nothing else, so
 * a player can share it or attach it to a bug report without sharing anything
 * about themselves.
 *
 * ## Importing an older backup
 *
 * Allowed, with explicit confirmation, and this is a deliberate design
 * position rather than an oversight. Section 17 is clear-eyed about it: this
 * is a local single-player game, a player who keeps a file can restore it, and
 * claiming otherwise would require an external authority the game does not
 * have. What the game DOES guarantee is that it never happens by accident --
 * an import is never automatic, the summary states plainly that the backup is
 * older, and ordinary Continue never reaches for a backup.
 */

import {
  SAVE_FORMAT_ID,
  SAVE_SCHEMA_VERSION,
  type AttemptHistoryEntry,
  type SaveFile,
  type SaveRecord,
} from './SaveSchema.js';
import {
  validateAttemptHistoryEntry,
  validateSaveRecord,
  type SaveProblem,
} from './SaveValidator.js';

/** Largest import this will parse, in bytes (section 24). */
export const MAXIMUM_IMPORT_BYTES = 2 * 1024 * 1024;

export function buildSaveFile(
  record: SaveRecord,
  attemptHistory: readonly AttemptHistoryEntry[],
  exportedAtIso: string,
): SaveFile {
  return {
    formatId: SAVE_FORMAT_ID,
    schemaVersion: SAVE_SCHEMA_VERSION,
    exportedAtIso,
    save: record,
    attemptHistory: [...attemptHistory],
  };
}

/** Serialises a save file for download. Pretty-printed so it is inspectable. */
export function serialiseSaveFile(file: SaveFile): string {
  return `${JSON.stringify(file, null, 2)}\n`;
}

/**
 * A descriptive default filename (section 16).
 *
 * Contains the date and the revision, so a folder of backups sorts
 * chronologically and two exports from the same day are distinguishable.
 */
export function suggestedFilename(record: SaveRecord, exportedAt: Date): string {
  const date = exportedAt.toISOString().slice(0, 10);
  const kilometres = Math.floor(record.player.stationMetres / 1000);
  return `snakeway-${date}-km${kilometres}-r${record.metadata.revision}.snakeway-save.json`;
}

export type ImportRejection =
  'too-large' | 'not-json' | 'wrong-format' | 'invalid-save' | 'invalid-history';

export type ImportResult =
  | {
      readonly ok: true;
      readonly file: SaveFile;
      readonly summary: ImportSummary;
    }
  | {
      readonly ok: false;
      readonly rejection: ImportRejection;
      readonly detail: string;
      readonly problems?: readonly SaveProblem[];
    };

export interface ImportSummary {
  readonly routePositionMetres: number;
  readonly routeFraction: number;
  readonly experienceMetres: number;
  readonly attemptNumber: number;
  readonly savedAtIso: string;
  readonly revision: number;
  readonly attemptEpoch: number;
  readonly worldSeed: string;
  readonly worldIdentityHash: string;
  readonly attemptHistoryCount: number;
}

/**
 * Parses and validates a file WITHOUT touching stored state.
 *
 * Step one of section 17's ten-step sequence, and deliberately separate from
 * the commit: the player sees the summary and confirms before anything is
 * replaced, so a bad file cannot destroy a good save even momentarily.
 */
export function parseSaveFile(
  text: string,
  options: { readonly maximumStamina: number; readonly routeLengthMetres: number },
): ImportResult {
  // Byte length, not character length: a multi-byte file can be larger than
  // its string length suggests.
  const byteLength = new TextEncoder().encode(text).length;
  if (byteLength > MAXIMUM_IMPORT_BYTES) {
    return {
      ok: false,
      rejection: 'too-large',
      detail: `${byteLength} bytes exceeds the ${MAXIMUM_IMPORT_BYTES}-byte limit`,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return {
      ok: false,
      rejection: 'not-json',
      detail: error instanceof Error ? error.message : 'could not be parsed',
    };
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { ok: false, rejection: 'wrong-format', detail: 'not a JSON object' };
  }
  const file = parsed as Partial<SaveFile>;
  if (file.formatId !== SAVE_FORMAT_ID) {
    return {
      ok: false,
      rejection: 'wrong-format',
      detail: `expected format "${SAVE_FORMAT_ID}", found "${String(file.formatId)}"`,
    };
  }

  const validation = validateSaveRecord(file.save, { maximumStamina: options.maximumStamina });
  if (!validation.valid) {
    return {
      ok: false,
      rejection: 'invalid-save',
      detail: 'the save inside the file is not valid',
      problems: validation.problems,
    };
  }
  const record = file.save as SaveRecord;

  const history = file.attemptHistory ?? [];
  if (!Array.isArray(history)) {
    return { ok: false, rejection: 'invalid-history', detail: 'attemptHistory is not an array' };
  }
  for (const [index, entry] of history.entries()) {
    const entryValidation = validateAttemptHistoryEntry(entry);
    if (!entryValidation.valid) {
      return {
        ok: false,
        rejection: 'invalid-history',
        detail: `attempt history entry ${index} is not valid`,
        problems: entryValidation.problems,
      };
    }
  }

  return {
    ok: true,
    file: {
      formatId: SAVE_FORMAT_ID,
      schemaVersion: record.metadata.schemaVersion,
      exportedAtIso: typeof file.exportedAtIso === 'string' ? file.exportedAtIso : '',
      save: record,
      attemptHistory: history,
    },
    summary: {
      routePositionMetres: record.player.stationMetres,
      routeFraction: record.player.stationMetres / options.routeLengthMetres,
      experienceMetres: record.progression.experienceMetres,
      attemptNumber: record.attempt.attemptNumber,
      savedAtIso: record.metadata.savedAtIso,
      revision: record.metadata.revision,
      attemptEpoch: record.metadata.attemptEpoch,
      worldSeed: record.metadata.world.worldSeed,
      worldIdentityHash: record.metadata.world.worldIdentityHash,
      attemptHistoryCount: history.length,
    },
  };
}

export type BackupAge = 'newer' | 'same' | 'older' | 'no-current-save';

/**
 * Whether an imported file predates what is stored (section 17).
 *
 * Compared on (epoch, revision), the same ordering the repository uses, rather
 * than on the timestamp -- a timestamp can be wrong, and the epoch is the
 * thing that says "this is from an attempt that has since ended".
 */
export function compareToCurrent(
  incoming: SaveRecord,
  current: SaveRecord | null,
): { readonly age: BackupAge; readonly message: string } {
  if (current === null) {
    return { age: 'no-current-save', message: 'There is no existing save to replace.' };
  }
  const incomingKey = [incoming.metadata.attemptEpoch, incoming.metadata.revision] as const;
  const currentKey = [current.metadata.attemptEpoch, current.metadata.revision] as const;

  const lostMetresAtTie =
    current.distances.furthestRoutePositionMetres - incoming.distances.furthestRoutePositionMetres;
  const lostExperienceAtTie =
    current.progression.experienceMetres - incoming.progression.experienceMetres;

  if (incomingKey[0] === currentKey[0] && incomingKey[1] === currentKey[1]) {
    // A revision TIE is not necessarily a match.
    //
    // Revision orders committed WRITES, and an exported file is not a write:
    // it is stamped with the last committed revision and may contain content
    // from after it (the player ran, then exported). So when the numbers tie,
    // actual progress is the honest discriminator -- and getting this wrong
    // meant an export taken 300 m earlier compared as "same" and the
    // older-backup warning never appeared.
    if (lostMetresAtTie <= 0 && lostExperienceAtTie <= 0) {
      return { age: 'same', message: 'This backup matches your current save.' };
    }
  }
  const incomingIsOlder =
    incomingKey[0] < currentKey[0] ||
    (incomingKey[0] === currentKey[0] &&
      (incomingKey[1] < currentKey[1] ||
        (incomingKey[1] === currentKey[1] && (lostMetresAtTie > 0 || lostExperienceAtTie > 0))));
  if (incomingIsOlder) {
    const lostMetres = Math.max(
      0,
      current.distances.furthestRoutePositionMetres -
        incoming.distances.furthestRoutePositionMetres,
    );
    const lostExperience = Math.max(
      0,
      current.progression.experienceMetres - incoming.progression.experienceMetres,
    );
    return {
      age: 'older',
      message:
        'This backup is OLDER than your current save. Restoring it will roll your ' +
        `pilgrimage back by ${(lostMetres / 1000).toFixed(1)} km of furthest progress and ` +
        `${(lostExperience / 1000).toFixed(1)} km of running experience. ` +
        'This cannot be undone unless you export your current save first.',
    };
  }
  return {
    age: 'newer',
    message: 'This backup is newer than your current save.',
  };
}
