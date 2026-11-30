/**
 * The IndexedDB implementation of `SaveRepository` (M1.3 sections 5, 18).
 *
 * ## Why the native API and no dependency
 *
 * Section 5 asks for either the native API or a justified small dependency.
 * The native API won, and the justification is the size of what is actually
 * needed: three object stores, two transactions, and `onsuccess`/`onerror`
 * wrapped in promises. That is the file below. A wrapper library would add a
 * dependency to the build, a supply-chain surface and a second set of error
 * semantics to learn, in exchange for removing about forty lines of callback
 * plumbing. See ADR-0019.
 *
 * ## Why the ordering rules are in the transaction
 *
 * The compare-and-swap that stops a stale write (`SaveRepository.isNewer`)
 * reads the stored record and then writes, and those two steps must not be
 * interleaved by another tab. An IndexedDB `readwrite` transaction gives
 * exactly that: operations inside one transaction see a consistent view and
 * commit atomically. So the read and the write are issued inside the same
 * transaction and the decision is made in its callback, not after an `await`.
 *
 * This is the difference between a rule and a hope, and it is the reason the
 * failure transaction (section 13) can be called atomic without qualification
 * once the transaction's `complete` event has fired.
 */

import {
  isNewer,
  RECOVERY_COPIES,
  type FailureTransaction,
  type SaveRepository,
  type StoredSave,
  type WriteOutcome,
  type WriteRejection,
} from './SaveRepository.js';
import type { AttemptHistoryEntry, SaveRecord } from './SaveSchema.js';

const DATABASE_NAME = 'snakeway';
/**
 * Bumped only when the object STORES change, not when the save schema does.
 *
 * Two independent versions, deliberately: the save schema describes the shape
 * of a record and is migrated by `SaveMigrator`; this describes the shape of
 * the database and is migrated by `onupgradeneeded`. Conflating them would
 * mean every schema change forced a database upgrade.
 */
const DATABASE_VERSION = 1;

const SAVE_STORE = 'saves';
const RECOVERY_STORE = 'recovery';
const HISTORY_STORE = 'attempts';

/** Shape stored in the recovery store. */
interface RecoveryRow {
  readonly key: string;
  readonly profileId: string;
  readonly revision: number;
  readonly attemptEpoch: number;
  readonly record: SaveRecord;
}

interface HistoryRow {
  readonly key: string;
  readonly profileId: string;
  readonly attemptNumber: number;
  readonly entry: AttemptHistoryEntry;
}

/** Classifies a DOMException into a rejection the UI can explain. */
function classifyError(error: unknown): { rejection: WriteRejection; detail: string } {
  const name = error instanceof DOMException ? error.name : '';
  const message = error instanceof Error ? error.message : String(error);
  if (name === 'QuotaExceededError') {
    return { rejection: 'quota-exceeded', detail: message };
  }
  if (name === 'AbortError' || name === 'TransactionInactiveError') {
    return { rejection: 'transaction-aborted', detail: message };
  }
  if (name === 'VersionError' || name === 'InvalidStateError' || name === 'SecurityError') {
    return { rejection: 'storage-unavailable', detail: `${name}: ${message}` };
  }
  return { rejection: 'transaction-aborted', detail: message || name || 'unknown error' };
}

export class IndexedDbSaveRepository implements SaveRepository {
  private database: IDBDatabase | null = null;
  private opening: Promise<IDBDatabase> | null = null;

  /**
   * Opens (and upgrades) the database, once.
   *
   * The promise is cached rather than the connection, so concurrent callers
   * during startup share one open rather than racing two.
   */
  private open(): Promise<IDBDatabase> {
    if (this.database !== null) {
      return Promise.resolve(this.database);
    }
    if (this.opening !== null) {
      return this.opening;
    }
    this.opening = new Promise<IDBDatabase>((resolve, reject) => {
      const indexedDb = globalThis.indexedDB;
      if (indexedDb === undefined) {
        reject(new Error('IndexedDB is not available in this context'));
        return;
      }
      const request = indexedDb.open(DATABASE_NAME, DATABASE_VERSION);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(SAVE_STORE)) {
          database.createObjectStore(SAVE_STORE, { keyPath: 'profileId' });
        }
        if (!database.objectStoreNames.contains(RECOVERY_STORE)) {
          const store = database.createObjectStore(RECOVERY_STORE, { keyPath: 'key' });
          store.createIndex('byProfile', 'profileId', { unique: false });
        }
        if (!database.objectStoreNames.contains(HISTORY_STORE)) {
          const store = database.createObjectStore(HISTORY_STORE, { keyPath: 'key' });
          store.createIndex('byProfile', 'profileId', { unique: false });
        }
      };
      request.onsuccess = () => {
        const database = request.result;
        // A second tab upgrading the database blocks this connection, so the
        // connection closes itself rather than holding the upgrade off
        // forever. The next operation reopens.
        database.onversionchange = () => {
          database.close();
          this.database = null;
          this.opening = null;
        };
        this.database = database;
        resolve(database);
      };
      request.onerror = () => reject(request.error ?? new Error('IndexedDB open failed'));
      request.onblocked = () =>
        reject(new Error('IndexedDB upgrade blocked by another connection'));
    }).catch((error: unknown) => {
      this.opening = null;
      throw error;
    });
    return this.opening;
  }

  async isAvailable(): Promise<boolean> {
    try {
      await this.open();
      return true;
    } catch {
      return false;
    }
  }

  async load(profileId: string): Promise<StoredSave | null> {
    const database = await this.open();
    return new Promise<StoredSave | null>((resolve, reject) => {
      const transaction = database.transaction([SAVE_STORE, RECOVERY_STORE], 'readonly');
      const saveRequest = transaction.objectStore(SAVE_STORE).get(profileId);
      const recoveryRequest = transaction
        .objectStore(RECOVERY_STORE)
        .index('byProfile')
        .getAll(profileId);
      transaction.oncomplete = () => {
        const row = saveRequest.result as { readonly record?: SaveRecord } | undefined;
        if (row?.record === undefined) {
          resolve(null);
          return;
        }
        const copies = (recoveryRequest.result as RecoveryRow[] | undefined) ?? [];
        resolve({
          record: row.record,
          recovery: copies
            .sort((a, b) =>
              a.attemptEpoch !== b.attemptEpoch
                ? b.attemptEpoch - a.attemptEpoch
                : b.revision - a.revision,
            )
            .map((copy) => copy.record),
        });
      };
      transaction.onerror = () => reject(transaction.error ?? new Error('load failed'));
      transaction.onabort = () => reject(transaction.error ?? new Error('load aborted'));
    });
  }

  /**
   * Compare-and-swap inside one transaction.
   *
   * `extra` runs in the same transaction, which is how the failure
   * transaction adds its history entry atomically with the new attempt's save.
   */
  private async commitWithOrdering(
    record: SaveRecord,
    extra?: (transaction: IDBTransaction) => void,
  ): Promise<WriteOutcome> {
    let database: IDBDatabase;
    try {
      database = await this.open();
    } catch (error) {
      return { committed: false, ...classifyError(error) };
    }

    return new Promise<WriteOutcome>((resolve) => {
      let outcome: WriteOutcome = {
        committed: false,
        rejection: 'transaction-aborted',
        detail: 'transaction produced no outcome',
      };
      let transaction: IDBTransaction;
      try {
        transaction = database.transaction(
          [SAVE_STORE, RECOVERY_STORE, HISTORY_STORE],
          'readwrite',
        );
      } catch (error) {
        resolve({ committed: false, ...classifyError(error) });
        return;
      }

      const saves = transaction.objectStore(SAVE_STORE);
      const profileId = record.metadata.profileId;
      const existing = saves.get(profileId);

      existing.onsuccess = () => {
        const row = existing.result as { readonly record?: SaveRecord } | undefined;
        const stored = row?.record ?? null;
        if (!isNewer(record.metadata, stored?.metadata ?? null)) {
          outcome = {
            committed: false,
            rejection:
              stored !== null && record.metadata.attemptEpoch < stored.metadata.attemptEpoch
                ? 'stale-epoch'
                : 'stale-revision',
            detail:
              stored === null
                ? 'no stored save to compare'
                : `incoming (epoch ${record.metadata.attemptEpoch}, rev ${record.metadata.revision}) ` +
                  `is not newer than stored (epoch ${stored.metadata.attemptEpoch}, rev ${stored.metadata.revision})`,
          };
          // Aborting is the correct response: it guarantees nothing was
          // written, including by `extra`, so a rejected failure transaction
          // leaves no orphaned history entry.
          transaction.abort();
          return;
        }

        if (stored !== null) {
          const copy: RecoveryRow = {
            key: `${profileId}:${stored.metadata.attemptEpoch}:${stored.metadata.revision}`,
            profileId,
            revision: stored.metadata.revision,
            attemptEpoch: stored.metadata.attemptEpoch,
            record: stored,
          };
          transaction.objectStore(RECOVERY_STORE).put(copy);
        }

        saves.put({ profileId, record });
        extra?.(transaction);
        outcome = { committed: true, revision: record.metadata.revision };
        // Bounded recovery: trim after the write, in the same transaction, so
        // storage cannot grow without limit over a journey measured in
        // hundreds of hours (section 22).
        this.trimRecovery(transaction, profileId);
      };
      existing.onerror = () => {
        outcome = { committed: false, ...classifyError(existing.error) };
      };

      transaction.oncomplete = () => resolve(outcome);
      transaction.onabort = () => {
        if (outcome.committed) {
          // The transaction aborted AFTER the handler decided to commit --
          // quota, or a crash mid-flush. Report the truth: nothing landed.
          resolve({ committed: false, ...classifyError(transaction.error) });
          return;
        }
        resolve(outcome);
      };
      transaction.onerror = () => {
        if (!outcome.committed) {
          outcome = { committed: false, ...classifyError(transaction.error) };
        }
      };
    });
  }

  private trimRecovery(transaction: IDBTransaction, profileId: string): void {
    const index = transaction.objectStore(RECOVERY_STORE).index('byProfile');
    const request = index.getAll(profileId);
    request.onsuccess = () => {
      const copies = ((request.result as RecoveryRow[] | undefined) ?? []).sort((a, b) =>
        a.attemptEpoch !== b.attemptEpoch
          ? b.attemptEpoch - a.attemptEpoch
          : b.revision - a.revision,
      );
      for (const stale of copies.slice(RECOVERY_COPIES)) {
        transaction.objectStore(RECOVERY_STORE).delete(stale.key);
      }
    };
  }

  async commitSave(record: SaveRecord): Promise<WriteOutcome> {
    return this.commitWithOrdering(record);
  }

  async commitFailure(transaction: FailureTransaction): Promise<WriteOutcome> {
    const { newAttemptSave, history } = transaction;
    return this.commitWithOrdering(newAttemptSave, (idbTransaction) => {
      const row: HistoryRow = {
        key: `${newAttemptSave.metadata.profileId}:${history.attemptNumber}:${history.attemptId}`,
        profileId: newAttemptSave.metadata.profileId,
        attemptNumber: history.attemptNumber,
        entry: history,
      };
      idbTransaction.objectStore(HISTORY_STORE).put(row);
    });
  }

  async attemptHistory(profileId: string, limit = 50): Promise<readonly AttemptHistoryEntry[]> {
    const database = await this.open();
    return new Promise<readonly AttemptHistoryEntry[]>((resolve, reject) => {
      const transaction = database.transaction([HISTORY_STORE], 'readonly');
      const request = transaction.objectStore(HISTORY_STORE).index('byProfile').getAll(profileId);
      transaction.oncomplete = () => {
        const rows = ((request.result as HistoryRow[] | undefined) ?? []).sort(
          (a, b) => b.attemptNumber - a.attemptNumber,
        );
        resolve(rows.slice(0, limit).map((row) => row.entry));
      };
      transaction.onerror = () => reject(transaction.error ?? new Error('history read failed'));
      transaction.onabort = () => reject(transaction.error ?? new Error('history read aborted'));
    });
  }

  async replaceProfile(
    record: SaveRecord,
    history: readonly AttemptHistoryEntry[],
  ): Promise<WriteOutcome> {
    let database: IDBDatabase;
    try {
      database = await this.open();
    } catch (error) {
      return { committed: false, ...classifyError(error) };
    }
    const profileId = record.metadata.profileId;
    return new Promise<WriteOutcome>((resolve) => {
      let outcome: WriteOutcome = {
        committed: false,
        rejection: 'transaction-aborted',
        detail: 'no outcome',
      };
      let transaction: IDBTransaction;
      try {
        transaction = database.transaction(
          [SAVE_STORE, RECOVERY_STORE, HISTORY_STORE],
          'readwrite',
        );
      } catch (error) {
        resolve({ committed: false, ...classifyError(error) });
        return;
      }
      // An import REPLACES, and is not subject to the ordering rule: the
      // player has explicitly asked for this, possibly with an older save
      // (section 17). The confirmation is the UI's job; atomicity is this
      // transaction's.
      transaction.objectStore(SAVE_STORE).put({ profileId, record });
      const recovery = transaction.objectStore(RECOVERY_STORE);
      const existingRecovery = recovery.index('byProfile').getAllKeys(profileId);
      existingRecovery.onsuccess = () => {
        for (const key of (existingRecovery.result as IDBValidKey[] | undefined) ?? []) {
          recovery.delete(key);
        }
      };
      const historyStore = transaction.objectStore(HISTORY_STORE);
      const existingHistory = historyStore.index('byProfile').getAllKeys(profileId);
      existingHistory.onsuccess = () => {
        for (const key of (existingHistory.result as IDBValidKey[] | undefined) ?? []) {
          historyStore.delete(key);
        }
        for (const entry of history) {
          historyStore.put({
            key: `${profileId}:${entry.attemptNumber}:${entry.attemptId}`,
            profileId,
            attemptNumber: entry.attemptNumber,
            entry,
          } satisfies HistoryRow);
        }
      };
      outcome = { committed: true, revision: record.metadata.revision };
      transaction.oncomplete = () => resolve(outcome);
      transaction.onabort = () =>
        resolve({ committed: false, ...classifyError(transaction.error) });
      transaction.onerror = () =>
        resolve({ committed: false, ...classifyError(transaction.error) });
    });
  }

  async deleteProfile(profileId: string): Promise<void> {
    const database = await this.open();
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(
        [SAVE_STORE, RECOVERY_STORE, HISTORY_STORE],
        'readwrite',
      );
      transaction.objectStore(SAVE_STORE).delete(profileId);
      for (const storeName of [RECOVERY_STORE, HISTORY_STORE]) {
        const store = transaction.objectStore(storeName);
        const keys = store.index('byProfile').getAllKeys(profileId);
        keys.onsuccess = () => {
          for (const key of (keys.result as IDBValidKey[] | undefined) ?? []) {
            store.delete(key);
          }
        };
      }
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error('delete failed'));
      transaction.onabort = () => reject(transaction.error ?? new Error('delete aborted'));
    });
  }

  async estimateUsage(): Promise<{
    readonly usageBytes: number | null;
    readonly quotaBytes: number | null;
  }> {
    const storage = globalThis.navigator?.storage;
    if (storage?.estimate === undefined) {
      return { usageBytes: null, quotaBytes: null };
    }
    try {
      const estimate = await storage.estimate();
      return {
        usageBytes: estimate.usage ?? null,
        quotaBytes: estimate.quota ?? null,
      };
    } catch {
      return { usageBytes: null, quotaBytes: null };
    }
  }
}
