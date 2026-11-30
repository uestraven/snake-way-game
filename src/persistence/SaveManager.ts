/**
 * Orchestration: when to save, in what order, and what to do when it fails
 * (M1.3 sections 7, 10, 11, 13).
 *
 * This is where the milestone's hardest requirement lives. Section 13:
 *
 * > Once gameplay determines that an attempt has irreversibly failed, the save
 * > system must not ordinarily restore that attempt.
 *
 * ## How that is achieved, in three mechanisms
 *
 * 1. **An epoch, not just a revision.** The failure transaction increments
 *    `attemptEpoch`, and the repository's ordering rule makes the epoch
 *    dominate the revision. Every autosave captured during the attempt that
 *    just ended is therefore from a superseded epoch and is rejected on
 *    arrival. It does not matter whether such an autosave was queued before
 *    the failure, is in flight during it, or arrives after it.
 *
 * 2. **One write at a time, in order.** Writes are serialised through a single
 *    promise chain. Two overlapping IndexedDB transactions cannot be ordered
 *    by the database alone -- whichever commits last wins -- so the ordering
 *    is imposed here, before the transaction starts.
 *
 * 3. **A gate on continuation.** If the failure transaction cannot be
 *    committed, `failureUncommitted` is set, every subsequent autosave is
 *    refused, and the UI is told to stop the session rather than let the
 *    player continue in a state the storage does not know about. Section 13
 *    asks for exactly this: "prevent ambiguous continuation".
 *
 * ## What this cannot promise
 *
 * If the process dies before the failure transaction reaches durable storage,
 * the failure is not recorded, and on the next load the player resumes from
 * the last autosave of the attempt that (in the dead process) had failed.
 * Section 13 asks for that limitation to be documented rather than
 * papered over, and `docs/architecture/ATTEMPT_LIFECYCLE.md` documents it. The
 * rollback window is bounded by the autosave interval.
 */

import type { GameState } from '../core/GameState.js';
import {
  captureSave,
  snapshotState,
  type CaptureInput,
  type StateSnapshot,
} from './SaveSerializer.js';
import type {
  AttemptFailureReason,
  AttemptHistoryEntry,
  SaveAnchor,
  SaveRecord,
  SaveWorldIdentity,
} from './SaveSchema.js';
import type { SaveRepository, WriteOutcome } from './SaveRepository.js';

/** What the save indicator shows (section 10). */
export type SaveStatus = 'idle' | 'saving' | 'saved' | 'failed' | 'blocked';

export interface SaveManagerEvents {
  /** Status changed. `detail` carries the reason for `failed` and `blocked`. */
  readonly onStatus?: (status: SaveStatus, detail: string) => void;
  /**
   * A failure transaction could not be committed.
   *
   * The session must stop. Continuing would advance a journey whose failure
   * the storage does not know about, and a later autosave would then look
   * like a legitimate continuation of an attempt that is over.
   */
  readonly onFailureUncommitted?: (detail: string) => void;
  /** Write ownership was lost (another tab took over). */
  readonly onOwnershipLost?: () => void;
}

export interface SaveManagerOptions {
  readonly repository: SaveRepository;
  readonly profileId: string;
  readonly world: SaveWorldIdentity;
  readonly gameVersion: string;
  /** Simulated seconds between autosaves. Section 10 proposes five. */
  readonly autosaveIntervalSeconds?: number;
  readonly events?: SaveManagerEvents;
  /** Injectable clock, so tests do not depend on the wall clock. */
  readonly now?: () => Date;
  /** Injectable identity, so tests get deterministic attempt ids. */
  readonly makeId?: () => string;
}

/**
 * Session bookkeeping the save needs and the simulation does not own.
 *
 * `GameState` deliberately knows nothing about attempts-as-records: it has an
 * `attemptNumber` and that is all. Identity, start tick and epoch belong to
 * the persistence layer, because they only mean anything once something is
 * written down.
 */
interface SessionBook {
  attemptId: string;
  attemptStartTick: number;
  attemptStartedAtIso: string;
  createdAtIso: string;
  revision: number;
  attemptEpoch: number;
  resetCount: number;
  lifetimeFurthestRoutePositionMetres: number;
}

export const DEFAULT_AUTOSAVE_INTERVAL_SECONDS = 5;

function randomId(): string {
  const bytes = new Uint8Array(8);
  const crypto = globalThis.crypto;
  if (crypto?.getRandomValues !== undefined) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export class SaveManager {
  private readonly options: SaveManagerOptions;
  private readonly repository: SaveRepository;
  private readonly events: SaveManagerEvents;
  private readonly now: () => Date;
  private readonly makeId: () => string;

  private book: SessionBook;
  /** Serialises writes. Every write awaits the previous one. */
  private writeChain: Promise<unknown> = Promise.resolve();
  private simulatedSecondsSinceSave = 0;
  private statusValue: SaveStatus = 'idle';
  private statusDetail = '';
  /** Set when a failure transaction could not be committed. Blocks saving. */
  private failureUncommitted = false;
  /** Set once a developer operation has touched the state (section 21). */
  private developerSuspended = false;
  private ownsWrites = true;
  private lastCommittedAtIso: string | null = null;
  /** Measurements for section 22. */
  private lastSaveBytes = 0;
  private lastCaptureMicroseconds = 0;
  private lastCommitMilliseconds = 0;
  private commitCount = 0;

  constructor(options: SaveManagerOptions) {
    this.options = options;
    this.repository = options.repository;
    this.events = options.events ?? {};
    this.now = options.now ?? (() => new Date());
    this.makeId = options.makeId ?? randomId;
    const iso = this.now().toISOString();
    this.book = {
      attemptId: this.makeId(),
      attemptStartTick: 0,
      attemptStartedAtIso: iso,
      createdAtIso: iso,
      revision: 0,
      attemptEpoch: 0,
      resetCount: 0,
      lifetimeFurthestRoutePositionMetres: 0,
    };
  }

  get status(): SaveStatus {
    return this.statusValue;
  }

  get statusMessage(): string {
    return this.statusDetail;
  }

  get lastSavedAtIso(): string | null {
    return this.lastCommittedAtIso;
  }

  get isBlocked(): boolean {
    return this.failureUncommitted || !this.ownsWrites || this.developerSuspended;
  }

  get attemptEpoch(): number {
    return this.book.attemptEpoch;
  }

  get revision(): number {
    return this.book.revision;
  }

  /** Measurements for the performance section. */
  get metrics(): {
    readonly lastSaveBytes: number;
    readonly lastCaptureMicroseconds: number;
    readonly lastCommitMilliseconds: number;
    readonly commitCount: number;
  } {
    return {
      lastSaveBytes: this.lastSaveBytes,
      lastCaptureMicroseconds: this.lastCaptureMicroseconds,
      lastCommitMilliseconds: this.lastCommitMilliseconds,
      commitCount: this.commitCount,
    };
  }

  /**
   * Adopts the bookkeeping of a loaded save, so the session continues its
   * revision and epoch rather than restarting them.
   *
   * Restarting them is the defect this prevents: a fresh session writing
   * revision 1 against a stored revision 40 would be rejected forever, and a
   * fresh session writing epoch 0 against a stored epoch 3 would be a
   * superseded-epoch write on every autosave.
   */
  adoptLoadedSave(record: SaveRecord): void {
    this.book = {
      attemptId: record.attempt.attemptId,
      attemptStartTick: record.attempt.startTick,
      attemptStartedAtIso: record.attempt.startedAtIso,
      createdAtIso: record.metadata.createdAtIso,
      revision: record.metadata.revision,
      attemptEpoch: record.metadata.attemptEpoch,
      resetCount: record.statistics.resetCount,
      lifetimeFurthestRoutePositionMetres: record.statistics.lifetimeFurthestRoutePositionMetres,
    };
    this.lastCommittedAtIso = record.metadata.savedAtIso;
    this.failureUncommitted = false;
    this.simulatedSecondsSinceSave = 0;
  }

  /** Starts a brand-new pilgrimage. Revision and epoch restart from zero. */
  beginNewPilgrimage(): void {
    const iso = this.now().toISOString();
    this.book = {
      attemptId: this.makeId(),
      attemptStartTick: 0,
      attemptStartedAtIso: iso,
      createdAtIso: iso,
      revision: 0,
      attemptEpoch: 0,
      resetCount: 0,
      lifetimeFurthestRoutePositionMetres: 0,
    };
    this.failureUncommitted = false;
    this.lastCommittedAtIso = null;
    this.simulatedSecondsSinceSave = 0;
  }

  /**
   * Stops this session writing to the player's save (M1.3 section 21).
   *
   * Developer operations -- teleporting, granting experience, setting stamina,
   * loading a test world -- produce a state that is not the result of
   * gameplay. Section 21 requires that they cannot "silently contaminate
   * normal persistent progress", and the cheapest sound way to guarantee that
   * is to stop saving the moment one of them happens, rather than to try to
   * un-pick their effects afterwards.
   *
   * It is one-way for the session: there is no "resume saving" call, because
   * the state is contaminated and there is no way back to a trustworthy one.
   * Reloading the page starts a clean session from the last legitimate save.
   */
  suspendForDeveloperUse(reason: string): void {
    if (this.developerSuspended) {
      return;
    }
    this.developerSuspended = true;
    this.setStatus('blocked', `developer tools in use (${reason}); this session will not be saved`);
  }

  get isDeveloperSuspended(): boolean {
    return this.developerSuspended;
  }

  setOwnsWrites(owns: boolean): void {
    if (this.ownsWrites === owns) {
      return;
    }
    this.ownsWrites = owns;
    if (!owns) {
      this.setStatus('blocked', 'another tab owns this pilgrimage');
      this.events.onOwnershipLost?.();
    }
  }

  private setStatus(status: SaveStatus, detail: string): void {
    this.statusValue = status;
    this.statusDetail = detail;
    this.events.onStatus?.(status, detail);
  }

  /**
   * Captures a coherent snapshot. MUST be called at a step boundary.
   *
   * Synchronous and complete: nothing it returns aliases live state, so the
   * asynchronous write that follows cannot observe a half-advanced simulation
   * (section 7).
   */
  capture(
    state: GameState | StateSnapshot,
    anchor: SaveAnchor,
    overrides: Partial<CaptureInput> = {},
  ): SaveRecord {
    const startedAt = globalThis.performance?.now?.() ?? 0;
    const record = captureSave({
      state,
      anchor,
      world: this.options.world,
      profileId: this.options.profileId,
      attemptId: this.book.attemptId,
      attemptStartTick: this.book.attemptStartTick,
      attemptStartedAtIso: this.book.attemptStartedAtIso,
      attemptStatus: 'active',
      createdAtIso: this.book.createdAtIso,
      savedAtIso: this.now().toISOString(),
      revision: this.book.revision + 1,
      attemptEpoch: this.book.attemptEpoch,
      gameVersion: this.options.gameVersion,
      resetCount: this.book.resetCount,
      lifetimeFurthestRoutePositionMetres: Math.max(
        this.book.lifetimeFurthestRoutePositionMetres,
        state.distances.furthestRoutePositionMetres,
      ),
      ...overrides,
    });
    const finishedAt = globalThis.performance?.now?.() ?? 0;
    this.lastCaptureMicroseconds = (finishedAt - startedAt) * 1000;
    return record;
  }

  /**
   * Advances the autosave timer with SIMULATED time.
   *
   * Simulated, not wall-clock, for the reason section 12 gives: a suspended
   * tab must not accumulate progress of any kind. The loop discards pending
   * time rather than catching up, so a tab left open for an hour advances this
   * by nothing.
   *
   * Returns the record it captured, if it decided to save, so the caller can
   * see what was written without reaching into the manager.
   */
  tick(state: GameState, anchor: SaveAnchor, simulatedSeconds: number): SaveRecord | null {
    if (this.isBlocked) {
      return null;
    }
    this.simulatedSecondsSinceSave += simulatedSeconds;
    const interval = this.options.autosaveIntervalSeconds ?? DEFAULT_AUTOSAVE_INTERVAL_SECONDS;
    if (this.simulatedSecondsSinceSave < interval) {
      return null;
    }
    this.simulatedSecondsSinceSave = 0;
    const snapshot = snapshotState(state);
    const record = this.capture(snapshot, anchor);
    void this.enqueueSave(snapshot, anchor);
    return record;
  }

  /** A manual save, for the pause menu. Resolves when the write settles. */
  async saveNow(state: GameState, anchor: SaveAnchor): Promise<WriteOutcome> {
    if (this.developerSuspended) {
      return {
        committed: false,
        rejection: 'not-owner',
        detail: 'developer tools have been used; this session is not saved',
      };
    }
    if (this.failureUncommitted) {
      return {
        committed: false,
        rejection: 'transaction-aborted',
        detail: 'a finalised failure has not been recorded; the session cannot be saved',
      };
    }
    if (!this.ownsWrites) {
      return {
        committed: false,
        rejection: 'not-owner',
        detail: 'another tab owns this pilgrimage',
      };
    }
    this.simulatedSecondsSinceSave = 0;
    return this.enqueueSave(snapshotState(state), anchor);
  }

  /**
   * Queues a write behind every previous one.
   *
   * The chain is what makes revision ordering mean anything: without it, an
   * autosave captured at revision 41 and a manual save captured at 42 could
   * reach IndexedDB in either order, and the repository's compare-and-swap
   * would reject the one that arrived second -- which might be the newer one.
   */
  private enqueueSave(snapshot: StateSnapshot, anchor: SaveAnchor): Promise<WriteOutcome> {
    const queued = this.writeChain.then(async () => {
      this.setStatus('saving', '');
      // The REVISION is assigned here, not at capture time.
      //
      // Two saves queued without awaiting would otherwise both claim
      // `revision + 1`, and the repository would reject the second as stale --
      // measured, with three un-awaited saves committing only the first. The
      // state was already frozen at the step boundary, so assigning the
      // revision late costs nothing and fixes the ordering.
      const record = this.capture(snapshot, anchor);
      const startedAt = globalThis.performance?.now?.() ?? 0;
      let outcome: WriteOutcome;
      try {
        outcome = await this.repository.commitSave(record);
      } catch (error) {
        outcome = {
          committed: false,
          rejection: 'transaction-aborted',
          detail: error instanceof Error ? error.message : String(error),
        };
      }
      this.lastCommitMilliseconds = (globalThis.performance?.now?.() ?? 0) - startedAt;
      if (outcome.committed) {
        // The revision only advances once the transaction has COMMITTED.
        // Advancing it at capture time would mean a failed write left a gap
        // and the next save would be rejected as stale.
        this.book.revision = outcome.revision;
        this.book.lifetimeFurthestRoutePositionMetres =
          record.statistics.lifetimeFurthestRoutePositionMetres;
        this.lastCommittedAtIso = record.metadata.savedAtIso;
        this.lastSaveBytes = JSON.stringify(record).length;
        this.commitCount += 1;
        this.setStatus('saved', '');
      } else if (outcome.rejection === 'stale-epoch' || outcome.rejection === 'stale-revision') {
        // Not an error: this is the ordering rule doing its job. A stale write
        // is expected after a failure transaction or when another tab is
        // ahead, and reporting it as a failure would train the player to
        // ignore the indicator.
        this.setStatus('idle', `superseded (${outcome.rejection})`);
      } else {
        this.setStatus('failed', `${outcome.rejection}: ${outcome.detail}`);
      }
      return outcome;
    });
    // Keep the chain alive even when a link rejects.
    this.writeChain = queued.catch(() => undefined);
    return queued;
  }

  /**
   * Commits a finalised attempt failure, atomically (section 13).
   *
   * Called AFTER the simulation has reset, with the statistics of the attempt
   * that ended. Both the history entry and the new attempt's save land in one
   * transaction, with an incremented epoch that supersedes every autosave from
   * the attempt that just ended.
   */
  async commitFailure(options: {
    readonly state: GameState;
    readonly anchor: SaveAnchor;
    readonly failedAttempt: {
      readonly attemptNumber: number;
      readonly furthestRoutePositionMetres: number;
      readonly failureRoutePositionMetres: number;
      readonly ticks: number;
      readonly reason: AttemptFailureReason;
      readonly experienceAtEndMetres: number;
    };
  }): Promise<WriteOutcome> {
    const { state, anchor, failedAttempt } = options;
    const endedAtIso = this.now().toISOString();

    const history: AttemptHistoryEntry = {
      attemptId: this.book.attemptId,
      attemptNumber: failedAttempt.attemptNumber,
      furthestRoutePositionMetres: failedAttempt.furthestRoutePositionMetres,
      failureRoutePositionMetres: failedAttempt.failureRoutePositionMetres,
      failureReason: failedAttempt.reason,
      ticks: failedAttempt.ticks,
      endedAtIso,
      experienceAtEndMetres: failedAttempt.experienceAtEndMetres,
    };

    // The new attempt's identity and epoch. The epoch bump is the mechanism:
    // it supersedes every save from the attempt that just ended.
    const newAttemptId = this.makeId();
    const newEpoch = this.book.attemptEpoch + 1;
    const newAttemptSave = this.capture(state, anchor, {
      attemptId: newAttemptId,
      attemptStartTick: state.tick,
      attemptStartedAtIso: endedAtIso,
      attemptEpoch: newEpoch,
      revision: this.book.revision + 1,
      lifetimeFurthestRoutePositionMetres: Math.max(
        this.book.lifetimeFurthestRoutePositionMetres,
        failedAttempt.furthestRoutePositionMetres,
      ),
      resetCount: this.book.resetCount + 1,
    });

    const queued = this.writeChain.then(async () => {
      this.setStatus('saving', 'recording the failed attempt');
      let outcome: WriteOutcome;
      try {
        outcome = await this.repository.commitFailure({ newAttemptSave, history });
      } catch (error) {
        outcome = {
          committed: false,
          rejection: 'transaction-aborted',
          detail: error instanceof Error ? error.message : String(error),
        };
      }
      if (outcome.committed) {
        // Adopt the new attempt only once it is durable. Adopting first would
        // mean a failed transaction left the session claiming an epoch that
        // storage has never seen, and the next autosave would overwrite the
        // still-current old attempt with the new one's state.
        this.book = {
          ...this.book,
          attemptId: newAttemptId,
          attemptStartTick: newAttemptSave.attempt.startTick,
          attemptStartedAtIso: endedAtIso,
          attemptEpoch: newEpoch,
          revision: outcome.revision,
          resetCount: this.book.resetCount + 1,
          lifetimeFurthestRoutePositionMetres:
            newAttemptSave.statistics.lifetimeFurthestRoutePositionMetres,
        };
        this.lastCommittedAtIso = newAttemptSave.metadata.savedAtIso;
        this.simulatedSecondsSinceSave = 0;
        this.commitCount += 1;
        this.setStatus('saved', 'failed attempt recorded');
      } else {
        this.failureUncommitted = true;
        this.setStatus('blocked', `${outcome.rejection}: ${outcome.detail}`);
        this.events.onFailureUncommitted?.(`${outcome.rejection}: ${outcome.detail}`);
      }
      return outcome;
    });
    this.writeChain = queued.catch(() => undefined);
    return queued;
  }

  /** Retries a failure transaction that could not be committed. */
  async retryFailureCommit(
    state: GameState,
    anchor: SaveAnchor,
    failedAttempt: Parameters<SaveManager['commitFailure']>[0]['failedAttempt'],
  ): Promise<WriteOutcome> {
    this.failureUncommitted = false;
    return this.commitFailure({ state, anchor, failedAttempt });
  }

  /**
   * Captures a record for EXPORT, stamped with the committed revision.
   *
   * `capture` stamps `revision + 1` because it is building a candidate write.
   * An export is not a write, and stamping it as one made an exported file
   * look one revision newer than the save it came from -- so importing it back
   * compared as "same" rather than "older", and the warning section 17
   * requires never appeared. A browser test caught it.
   *
   * The content may still be ahead of the last committed save (the player has
   * run since), which is why `compareToCurrent` breaks a revision tie on
   * actual progress rather than trusting the number alone.
   */
  captureForExport(state: GameState, anchor: SaveAnchor): SaveRecord {
    return this.capture(state, anchor, { revision: this.book.revision });
  }

  /** Waits for every queued write to settle. For tests and for save-and-quit. */
  async drain(): Promise<void> {
    await this.writeChain;
  }
}
