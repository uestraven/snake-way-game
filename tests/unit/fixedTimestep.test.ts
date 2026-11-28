/**
 * Fixed-timestep behaviour (M0-C).
 *
 * Tolerances. Step counts are exact integers, so these assertions are exact.
 * The frame-schedule equivalence test compares accumulated step counts, which
 * must match exactly because the accumulator arithmetic is identical.
 */

import { describe, expect, it } from 'vitest';
import { FixedTimestepLoop } from '../../src/core/GameLoop.js';

const OPTIONS = { fixedStepHz: 60, maxStepsPerFrame: 5, maxAccumulatedSeconds: 0.25 };

describe('FixedTimestepLoop', () => {
  it('runs one step per 1/60 s of frame time', () => {
    const loop = new FixedTimestepLoop(OPTIONS);
    let steps = 0;
    loop.advance(1 / 60, () => (steps += 1));
    expect(steps).toBe(1);
    expect(loop.stats.simulatedSeconds).toBeCloseTo(1 / 60, 12);
  });

  it('always passes the fixed delta, never the frame delta', () => {
    const loop = new FixedTimestepLoop(OPTIONS);
    const deltas: number[] = [];
    loop.advance(0.1, (dt) => deltas.push(dt));
    expect(deltas.length).toBe(5);
    for (const dt of deltas) {
      expect(dt).toBe(1 / 60);
    }
  });

  it('produces the same number of steps for different frame schedules', () => {
    const smooth = new FixedTimestepLoop(OPTIONS);
    const jittery = new FixedTimestepLoop(OPTIONS);
    let smoothSteps = 0;
    let jitterySteps = 0;

    // 1 second at a steady 60 fps.
    for (let i = 0; i < 60; i += 1) {
      smooth.advance(1 / 60, () => (smoothSteps += 1));
    }
    // 1 second at an uneven 30/120 fps alternation. 30 frames of 1/30 s.
    for (let i = 0; i < 30; i += 1) {
      jittery.advance(1 / 30, () => (jitterySteps += 1));
    }

    expect(smoothSteps).toBe(60);
    expect(jitterySteps).toBe(60);
  });

  it('bounds catch-up after a long suspension instead of replaying it', () => {
    const loop = new FixedTimestepLoop(OPTIONS);
    let steps = 0;
    // Ten minutes of wall-clock time arrives in one frame.
    loop.advance(600, () => (steps += 1));
    expect(steps).toBe(OPTIONS.maxStepsPerFrame);
    expect(loop.stats.discardedSeconds).toBeGreaterThan(599);
  });

  it('never carries a growing debt across frames', () => {
    const loop = new FixedTimestepLoop(OPTIONS);
    let steps = 0;
    for (let i = 0; i < 20; i += 1) {
      loop.advance(1, () => (steps += 1));
    }
    expect(steps).toBe(20 * OPTIONS.maxStepsPerFrame);
    expect(loop.stats.interpolationAlpha).toBeLessThan(1);
  });

  it('runs no steps while paused and does not bank the elapsed time', () => {
    const loop = new FixedTimestepLoop(OPTIONS);
    let steps = 0;
    loop.setPaused(true);
    for (let i = 0; i < 100; i += 1) {
      loop.advance(1 / 60, () => (steps += 1));
    }
    expect(steps).toBe(0);
    loop.setPaused(false);
    loop.advance(1 / 60, () => (steps += 1));
    expect(steps).toBe(1);
  });

  it('discards pending time on request, for example when a tab becomes visible', () => {
    const loop = new FixedTimestepLoop(OPTIONS);
    let steps = 0;
    loop.advance(0.016, () => (steps += 1));
    loop.discardPendingTime();
    expect(loop.stats.interpolationAlpha).toBe(0);
    loop.advance(0.001, () => (steps += 1));
    expect(steps).toBe(0);
  });

  it('ignores non-positive and non-finite frame deltas', () => {
    const loop = new FixedTimestepLoop(OPTIONS);
    let steps = 0;
    loop.advance(0, () => (steps += 1));
    loop.advance(-1, () => (steps += 1));
    loop.advance(Number.NaN, () => (steps += 1));
    expect(steps).toBe(0);
  });

  it('exposes an interpolation alpha in [0, 1)', () => {
    const loop = new FixedTimestepLoop(OPTIONS);
    loop.advance(1 / 60 + 1 / 200, () => undefined);
    expect(loop.stats.interpolationAlpha).toBeGreaterThan(0);
    expect(loop.stats.interpolationAlpha).toBeLessThan(1);
  });

  it('rejects a non-positive frequency', () => {
    expect(() => new FixedTimestepLoop({ ...OPTIONS, fixedStepHz: 0 })).toThrow(/positive/);
  });
});
