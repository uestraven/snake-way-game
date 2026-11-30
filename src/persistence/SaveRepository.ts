/**
 * Storage, and the ordering rules that make it safe (M1.3 sections 5, 13, 14).
 *
 * ## The interface exists so the rules can be tested without a browser
 *
 * Section 5 requires persistence to be testable without relying exclusively
 * on browser integration tests, and the rules worth testing are the ORDERING
 * rules: a stale autosave must lose to a newer failure transaction, a second
 * tab must not overwrite a newer save, an interrupted write must not leave a
 * half-record. Those are properties of the repository contract, not of
 * IndexedDB, so they are stated here and exercised against an in-memory
 * implementation that can be made to fail on demand.
 *
 * ## The ordering rule, stated once
 *
 * A write is accepted only if it is NEWER than what is stored, where newer
 * means:
 *
 *     (attemptEpoch, revision) compared lexicographically
 *
 * The epoch dominates. A save from attempt epoch 3 always loses to one from
 * epoch 4 whatever its revision, which is what makes a finalised failure
 * final: the failure transaction bumps the epoch, so every autosave captured
 * during the attempt that just ended is now from a superseded epoch and is
 * rejected on arrival rather than racing on revision alone.
 *
 * Within an epoch, revision orders writes from the same session and detects
 * writes from a different one.
 *
 * ## Atomicity
 *
 * Every operation that must be all-or-nothing happens inside ONE IndexedDB
 * transaction, which gives genuine atomicity and a genuine compare-and-swap:
 * the read of the stored revision and the write that depends on it are in the
 * same transaction, so no second tab can interleave between them. That is why
 * the compare-and-swap lives in the repository rather than in `SaveManager`,
 * where it would be two awaits with a gap.
 */

import type { AttemptHistoryEntry, SaveRecord } from './SaveSchema.js';

/** Why a write was refused. */
export type WriteRejection =
  | 'stale-revision'
  | 'stale-epoch'
  | 'not-owner'
  | 'storage-unavailable'
  | 'quota-exceeded'
  | 'transaction-aborted';

export type WriteOutcome =
  | { readonly committed: true; readonly revision: number }
  | { readonly committed: false; readonly rejection: WriteRejection; readonly detail: string };

export interface StoredSave {
  readonly record: SaveRecord;
  /** Bounded recovery copies, newest first (section 15). */
  readonly recovery: readonly SaveRecord[];
}

/**
 * Is `candidate` newer than `stored`?
 *
 * Exported because the manager, the import path and the tests all need the
 * same answer, and three implementations of a two-field comparison is how
 * ordering bugs happen.
 */
export function isNewer(
  candidate: { readonly attemptEpoch: number; readonly revision: number },
  stored: { readonly attemptEpoch: number; readonly revision: number } | null,
): boolean {
  if (stored === null) {
    return true;
  }
  if (candidate.attemptEpoch !== stored.attemptEpoch) {
    return candidate.attemptEpoch > stored.attemptEpoch;
  }
  return candidate.revision > stored.revision;
}

export interface FailureTransaction {
  /** The record for the NEW attempt, with an incremented epoch. */
  readonly newAttemptSave: SaveRecord;
  /** The attempt that just ended. */
  readonly history: AttemptHistoryEntry;
}

export interface SaveRepository {
  /** Whether durable storage is available at all (section 18). */
  isAvailable(): Promise<boolean>;

  /** The current save for a profile, or null. Never throws on absence. */
  load(profileId: string): Promise<StoredSave | null>;

  /**
   * Writes a save if it is newer than what is stored.
   *
   * The comparison and the write are one transaction, so this is a
   * compare-and-swap rather than a read followed by a hopeful put.
   */
  commitSave(record: SaveRecord): Promise<WriteOutcome>;

  /**
   * Commits a finalised failure: the history entry and the new attempt's save,
   * atomically (section 13).
   *
   * Either both land or neither does. A partial commit is the one outcome that
   * would leave the two attempts "as contradictory active states", which the
   * brief forbids by name.
   */
  commitFailure(transaction: FailureTransaction): Promise<WriteOutcome>;

  /** Failed attempts, newest first, bounded by `limit`. */
  attemptHistory(profileId: string, limit?: number): Promise<readonly AttemptHistoryEntry[]>;

  /** Replaces a profile wholesale, for a validated import (section 17). */
  replaceProfile(
    record: SaveRecord,
    history: readonly AttemptHistoryEntry[],
  ): Promise<WriteOutcome>;

  /** Deletes a profile. Only ever called with explicit confirmation. */
  deleteProfile(profileId: string): Promise<void>;

  /** Estimated bytes used and available, where the browser reports them. */
  estimateUsage(): Promise<{
    readonly usageBytes: number | null;
    readonly quotaBytes: number | null;
  }>;
}

/**
 * How many recovery copies to keep (section 15).
 *
 * Three, and bounded for a reason section 22 names: autosaving every five
 * seconds for a journey measured in hundreds of hours cannot keep history per
 * write. Three gives one copy to fall back to if the newest is corrupt, one
 * behind that if the corruption predates the newest, and a hard stop.
 *
 * Recovery copies are only ever used when the current record FAILS validation,
 * and never to roll back a committed failure — a recovery copy from a
 * superseded epoch is refused by the same ordering rule as any other write.
 */
export const RECOVERY_COPIES = 3;

/**
 * An in-memory repository, for tests and for an explicitly temporary session.
 *
 * It implements the ordering rules exactly as the IndexedDB one does, which is
 * the point: the rules are tested here, at speed, and the IndexedDB
 * implementation is then only responsible for being IndexedDB.
 */
/*
 * The in-memory repository satisfies an asynchronous interface with
 * synchronous code, so its methods return resolved promises rather than being
 * `async` with nothing to await. That is the honest shape: there is no I/O
 * here, and marking the methods `async` would suggest there is.
 */
export class InMemorySaveRepository implements SaveRepository {
  private readonly saves = new Map<string, SaveRecord>();
  private readonly recovery = new Map<string, SaveRecord[]>();
  private readonly history = new Map<string, AttemptHistoryEntry[]>();
  /** Set to make the next write fail, for testing storage failures. */
  failNextWrite: WriteRejection | null = null;
  /** Set to make the repository unavailable. */
  available = true;
  writeCount = 0;

  isAvailable(): Promise<boolean> {
    return Promise.resolve(this.available);
  }

  load(profileId: string): Promise<StoredSave | null> {
    const record = this.saves.get(profileId);
    if (record === undefined) {
      return Promise.resolve(null);
    }
    return Promise.resolve({ record, recovery: [...(this.recovery.get(profileId) ?? [])] });
  }

  private rejectIfRequested(): WriteOutcome | null {
    if (this.failNextWrite !== null) {
      const rejection = this.failNextWrite;
      this.failNextWrite = null;
      return { committed: false, rejection, detail: 'injected failure' };
    }
    if (!this.available) {
      return { committed: false, rejection: 'storage-unavailable', detail: 'unavailable' };
    }
    return null;
  }

  commitSave(record: SaveRecord): Promise<WriteOutcome> {
    const injected = this.rejectIfRequested();
    if (injected !== null) {
      return Promise.resolve(injected);
    }
    const stored = this.saves.get(record.metadata.profileId) ?? null;
    if (!isNewer(record.metadata, stored?.metadata ?? null)) {
      return Promise.resolve({
        committed: false,
        rejection:
          stored !== null && record.metadata.attemptEpoch < stored.metadata.attemptEpoch
            ? 'stale-epoch'
            : 'stale-revision',
        detail:
          stored === null
            ? 'no stored save'
            : `incoming (epoch ${record.metadata.attemptEpoch}, rev ${record.metadata.revision}) ` +
              `is not newer than stored (epoch ${stored.metadata.attemptEpoch}, rev ${stored.metadata.revision})`,
      });
    }
    if (stored !== null) {
      const copies = this.recovery.get(record.metadata.profileId) ?? [];
      copies.unshift(stored);
      this.recovery.set(record.metadata.profileId, copies.slice(0, RECOVERY_COPIES));
    }
    this.saves.set(record.metadata.profileId, record);
    this.writeCount += 1;
    return Promise.resolve({ committed: true, revision: record.metadata.revision });
  }

  commitFailure(transaction: FailureTransaction): Promise<WriteOutcome> {
    const injected = this.rejectIfRequested();
    if (injected !== null) {
      return Promise.resolve(injected);
    }
    const profileId = transaction.newAttemptSave.metadata.profileId;
    const stored = this.saves.get(profileId) ?? null;
    if (!isNewer(transaction.newAttemptSave.metadata, stored?.metadata ?? null)) {
      return Promise.resolve({
        committed: false,
        rejection: 'stale-revision',
        detail: 'failure transaction is not newer than the stored save',
      });
    }
    // Both mutations, or neither. In memory that is trivially true because
    // nothing can interleave; the IndexedDB implementation gets it from the
    // transaction.
    const entries = this.history.get(profileId) ?? [];
    entries.unshift(transaction.history);
    this.history.set(profileId, entries);
    this.saves.set(profileId, transaction.newAttemptSave);
    this.writeCount += 1;
    return Promise.resolve({
      committed: true,
      revision: transaction.newAttemptSave.metadata.revision,
    });
  }

  attemptHistory(profileId: string, limit = 50): Promise<readonly AttemptHistoryEntry[]> {
    return Promise.resolve((this.history.get(profileId) ?? []).slice(0, limit));
  }

  replaceProfile(
    record: SaveRecord,
    history: readonly AttemptHistoryEntry[],
  ): Promise<WriteOutcome> {
    const injected = this.rejectIfRequested();
    if (injected !== null) {
      return Promise.resolve(injected);
    }
    // Deliberately NOT subject to the ordering rule: an import is an explicit
    // player decision to replace what is stored, including with something
    // older (section 17). The confirmation happens in the UI, not here.
    this.saves.set(record.metadata.profileId, record);
    this.history.set(record.metadata.profileId, [...history]);
    this.recovery.delete(record.metadata.profileId);
    this.writeCount += 1;
    return Promise.resolve({ committed: true, revision: record.metadata.revision });
  }

  deleteProfile(profileId: string): Promise<void> {
    this.saves.delete(profileId);
    this.recovery.delete(profileId);
    this.history.delete(profileId);
    return Promise.resolve();
  }

  estimateUsage(): Promise<{
    readonly usageBytes: number | null;
    readonly quotaBytes: number | null;
  }> {
    let bytes = 0;
    for (const record of this.saves.values()) {
      bytes += JSON.stringify(record).length;
    }
    return Promise.resolve({ usageBytes: bytes, quotaBytes: null });
  }
}
