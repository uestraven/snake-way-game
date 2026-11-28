/**
 * Fixed-timestep simulation loop.
 *
 * The simulation advances in fixed steps of 1/60 s. Rendering consumes
 * whatever state the simulation has produced and interpolates between the
 * previous and current step using `interpolationAlpha`. Nothing in the
 * simulation reads wall-clock time, so journey progress cannot be earned by
 * leaving the tab open.
 *
 * Bounding rules, all of which are requirements:
 *   - at most `maxStepsPerFrame` steps run per rendered frame, so a slow frame
 *     cannot cascade into a longer frame;
 *   - accumulated time above `maxAccumulatedSeconds` is DISCARDED rather than
 *     simulated, so a tab that was suspended for ten minutes does not run
 *     36,000 catch-up steps on resume;
 *   - while paused, `advance` runs no steps and keeps the accumulator empty, so
 *     resuming does not inject the elapsed wall-clock time as movement.
 *
 * Known limitation: because excess time is discarded, a machine that cannot
 * sustain 60 simulation steps per second will run the simulation in slow
 * motion rather than skipping ahead. That is the correct trade for this game
 * (progress must be earned) but it means the simulation clock and the wall
 * clock can diverge; the HUD reports both.
 */

export interface FixedTimestepStats {
  /** Steps run during the last `advance` call. */
  readonly stepsLastFrame: number;
  /** Total steps run since construction. */
  readonly totalSteps: number;
  /** Total simulated seconds. */
  readonly simulatedSeconds: number;
  /** Seconds thrown away because the accumulator was over the bound. */
  readonly discardedSeconds: number;
  /** Number of times the accumulator had to be clamped. */
  readonly clampEvents: number;
  /** Leftover accumulator, used as the render interpolation alpha. */
  readonly interpolationAlpha: number;
}

export interface FixedTimestepLoopOptions {
  readonly fixedStepHz: number;
  readonly maxStepsPerFrame: number;
  readonly maxAccumulatedSeconds: number;
}

export class FixedTimestepLoop {
  readonly fixedStepSeconds: number;
  private readonly maxStepsPerFrame: number;
  private readonly maxAccumulatedSeconds: number;

  private accumulatorSeconds = 0;
  private stepsLast = 0;
  private steps = 0;
  private discarded = 0;
  private clamps = 0;
  private paused = false;

  constructor(options: FixedTimestepLoopOptions) {
    if (options.fixedStepHz <= 0) {
      throw new Error('fixedStepHz must be positive');
    }
    this.fixedStepSeconds = 1 / options.fixedStepHz;
    this.maxStepsPerFrame = options.maxStepsPerFrame;
    this.maxAccumulatedSeconds = options.maxAccumulatedSeconds;
  }

  get isPaused(): boolean {
    return this.paused;
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    if (paused) {
      this.accumulatorSeconds = 0;
    }
  }

  /** Drops pending time without simulating it. Used when a tab becomes visible again. */
  discardPendingTime(): void {
    this.discarded += this.accumulatorSeconds;
    this.accumulatorSeconds = 0;
  }

  get stats(): FixedTimestepStats {
    return {
      stepsLastFrame: this.stepsLast,
      totalSteps: this.steps,
      simulatedSeconds: this.steps * this.fixedStepSeconds,
      discardedSeconds: this.discarded,
      clampEvents: this.clamps,
      interpolationAlpha: this.accumulatorSeconds / this.fixedStepSeconds,
    };
  }

  /**
   * Feeds one rendered frame's elapsed time into the simulation.
   *
   * `step` is invoked once per fixed step with the fixed delta — never with the
   * frame delta.
   */
  advance(frameDeltaSeconds: number, step: (fixedDeltaSeconds: number) => void): number {
    this.stepsLast = 0;
    if (this.paused) {
      this.accumulatorSeconds = 0;
      return 0;
    }
    if (!Number.isFinite(frameDeltaSeconds) || frameDeltaSeconds <= 0) {
      return 0;
    }

    this.accumulatorSeconds += frameDeltaSeconds;

    if (this.accumulatorSeconds > this.maxAccumulatedSeconds) {
      this.discarded += this.accumulatorSeconds - this.maxAccumulatedSeconds;
      this.accumulatorSeconds = this.maxAccumulatedSeconds;
      this.clamps += 1;
    }

    let stepsRun = 0;
    while (this.accumulatorSeconds >= this.fixedStepSeconds && stepsRun < this.maxStepsPerFrame) {
      this.accumulatorSeconds -= this.fixedStepSeconds;
      step(this.fixedStepSeconds);
      stepsRun += 1;
    }

    if (stepsRun === this.maxStepsPerFrame && this.accumulatorSeconds >= this.fixedStepSeconds) {
      // We hit the per-frame budget. Drop the remainder rather than carrying a
      // growing debt into the next frame.
      this.discarded += this.accumulatorSeconds;
      this.accumulatorSeconds = 0;
      this.clamps += 1;
    }

    this.stepsLast = stepsRun;
    this.steps += stepsRun;
    return stepsRun;
  }
}
