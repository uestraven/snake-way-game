/**
 * Binding persistence to the simulation's lifecycle (M1.3 sections 7, 12, 13).
 *
 * `SaveManager` knows how to write; this knows WHEN, and what the simulation
 * was doing at the time. It is the only module that touches both, which keeps
 * the simulation free of any knowledge of saving — the dependency arrow in
 * `CLAUDE.md` runs one way, and persistence is downstream of the simulation
 * just as rendering is.
 *
 * ## The failure hook
 *
 * The simulation resets an attempt inside `step`, synchronously, and that is
 * gameplay behaviour this milestone must not change (section 2). So the
 * coordinator detects the reset rather than intercepting it: it watches
 * `resetCount` and, when it increases, commits the failure transaction with
 * the statistics of the attempt that just ended.
 *
 * Detecting rather than intercepting has one consequence worth stating: there
 * is a window, bounded by one frame, in which the attempt has ended in the
 * simulation and not yet in storage. If the process dies in that window the
 * failure is not recorded. That is the crash-consistency limitation section 13
 * asks to be documented rather than claimed away, and
 * `ATTEMPT_LIFECYCLE.md` documents it.
 *
 * The statistics of the ending attempt have to be captured BEFORE the reset
 * clears them, so the coordinator keeps a one-frame-old copy of the few values
 * the history entry needs. That copy is the only state it owns.
 */

import type { GameConfig } from '../config/GameConfig.js';
import type { Simulation } from '../core/Simulation.js';
import type { SaveManager } from './SaveManager.js';
import type { AttemptFailureReason, SaveAnchor } from './SaveSchema.js';
import type { WriteOutcome } from './SaveRepository.js';

/** What the history entry needs, sampled before a reset can clear it. */
interface AttemptWatermark {
  attemptNumber: number;
  furthestRoutePositionMetres: number;
  routePositionMetres: number;
  experienceMetres: number;
  startTick: number;
}

export interface SessionCoordinatorOptions {
  readonly simulation: Simulation;
  readonly manager: SaveManager;
  readonly config: () => GameConfig;
  /** Called when a failure has been recorded, so the UI can react. */
  readonly onFailureRecorded?: (outcome: WriteOutcome) => void;
}

export class SessionCoordinator {
  private readonly simulation: Simulation;
  private readonly manager: SaveManager;
  private readonly onFailureRecorded: ((outcome: WriteOutcome) => void) | undefined;
  private watermark: AttemptWatermark;
  private lastResetCount: number;
  /** Set while a failure transaction is in flight, to avoid double-committing. */
  private committingFailure = false;

  constructor(options: SessionCoordinatorOptions) {
    this.simulation = options.simulation;
    this.manager = options.manager;
    this.onFailureRecorded = options.onFailureRecorded;
    this.lastResetCount = options.simulation.resetCount;
    this.watermark = this.sampleWatermark();
  }

  private sampleWatermark(): AttemptWatermark {
    const state = this.simulation.state;
    return {
      attemptNumber: state.attemptNumber,
      furthestRoutePositionMetres: state.distances.furthestRoutePositionMetres,
      routePositionMetres: state.distances.routePositionMetres,
      experienceMetres: state.progression.experienceMetres,
      startTick: state.tick,
    };
  }

  private get anchor(): SaveAnchor {
    const anchor = this.simulation.anchor;
    return { sectionIndex: anchor.sectionIndex, chunkIndex: anchor.chunkIndex };
  }

  /** Adopts the attempt bookkeeping after a load or a new pilgrimage. */
  resynchronise(): void {
    this.lastResetCount = this.simulation.resetCount;
    this.watermark = this.sampleWatermark();
  }

  /**
   * Called once per frame, AFTER the fixed steps have run.
   *
   * After, not between: a snapshot taken mid-frame could sit between two
   * fixed steps, which section 7 forbids, and calling this from inside the
   * step callback would do exactly that.
   */
  afterFrame(simulatedSeconds: number): void {
    const resetCount = this.simulation.resetCount;
    if (resetCount > this.lastResetCount) {
      // The attempt ended during this frame. Commit the failure before any
      // autosave can run, so the ordering is never in doubt.
      this.lastResetCount = resetCount;
      void this.recordFailure('fell-below-boundary');
      // The watermark now belongs to the NEW attempt.
      this.watermark = this.sampleWatermark();
      return;
    }

    // Keep the watermark current. Sampling every frame is what makes the
    // history entry describe the attempt that ended rather than the one that
    // started: by the time a reset is visible, the live state has already been
    // cleared.
    this.watermark = this.sampleWatermark();

    this.manager.tick(this.simulation.state, this.anchor, simulatedSeconds);
  }

  private async recordFailure(reason: AttemptFailureReason): Promise<void> {
    if (this.committingFailure) {
      return;
    }
    this.committingFailure = true;
    try {
      const outcome = await this.manager.commitFailure({
        state: this.simulation.state,
        anchor: this.anchor,
        failedAttempt: {
          attemptNumber: this.watermark.attemptNumber,
          furthestRoutePositionMetres: this.watermark.furthestRoutePositionMetres,
          failureRoutePositionMetres: this.watermark.routePositionMetres,
          ticks: Math.max(0, this.simulation.state.tick - this.watermark.startTick),
          reason,
          experienceAtEndMetres: this.watermark.experienceMetres,
        },
      });
      this.onFailureRecorded?.(outcome);
    } finally {
      this.committingFailure = false;
    }
  }

  /** A manual save, for the pause menu. */
  async saveNow(): Promise<WriteOutcome> {
    return this.manager.saveNow(this.simulation.state, this.anchor);
  }

  /** Captures a record without writing it, for export. */
  captureForExport(): ReturnType<SaveManager['capture']> {
    return this.manager.captureForExport(this.simulation.state, this.anchor);
  }

  /** Waits for every queued write. Used by save-and-quit and by tests. */
  async drain(): Promise<void> {
    await this.manager.drain();
  }
}
