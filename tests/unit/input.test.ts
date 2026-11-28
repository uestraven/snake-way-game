import { describe, expect, it } from 'vitest';
import { EMPTY_INPUT, InputManager } from '../../src/core/InputManager.js';
import { intentFromInput } from '../../src/player/PlayerController.js';

describe('InputManager', () => {
  it('tracks held keys for both WASD and arrows', () => {
    const input = new InputManager();
    input.handleKeyDown('KeyW');
    expect(input.snapshot.forward).toBe(true);
    input.handleKeyUp('KeyW');
    expect(input.snapshot.forward).toBe(false);

    input.handleKeyDown('ArrowUp');
    expect(input.snapshot.forward).toBe(true);
    input.handleKeyUp('ArrowUp');

    input.handleKeyDown('ArrowLeft');
    input.handleKeyDown('ShiftRight');
    expect(input.snapshot.steerLeft).toBe(true);
    expect(input.snapshot.run).toBe(true);
  });

  it('ignores unbound keys', () => {
    const input = new InputManager();
    expect(input.handleKeyDown('KeyQ')).toBe(false);
    expect(input.snapshot).toEqual(EMPTY_INPUT);
  });

  it('reports Escape to the pause callback instead of as movement', () => {
    let toggles = 0;
    const input = new InputManager({ onPauseToggle: () => (toggles += 1) });
    expect(input.handleKeyDown('Escape')).toBe(true);
    expect(toggles).toBe(1);
    expect(input.snapshot).toEqual(EMPTY_INPUT);
  });

  it('clears every held key and reports the reason', () => {
    const reasons: string[] = [];
    const input = new InputManager({ onInputCleared: (reason) => reasons.push(reason) });
    input.handleKeyDown('KeyW');
    input.handleKeyDown('ShiftLeft');
    input.clearHeldInputs('window blur');
    expect(input.snapshot).toEqual(EMPTY_INPUT);
    expect(reasons).toEqual(['window blur']);
    expect(input.inputClearedCount).toBe(1);
    expect(input.lastInputClearReason).toBe('window blur');
  });
});

describe('intentFromInput', () => {
  it('maps forward and backward, cancelling when both are held', () => {
    expect(intentFromInput({ ...EMPTY_INPUT, forward: true }).throttle).toBe(1);
    expect(intentFromInput({ ...EMPTY_INPUT, backward: true }).throttle).toBe(-1);
    expect(intentFromInput({ ...EMPTY_INPUT, forward: true, backward: true }).throttle).toBe(0);
  });

  it('maps steering, cancelling when both are held', () => {
    expect(intentFromInput({ ...EMPTY_INPUT, steerLeft: true }).steer).toBe(-1);
    expect(intentFromInput({ ...EMPTY_INPUT, steerRight: true }).steer).toBe(1);
    expect(intentFromInput({ ...EMPTY_INPUT, steerLeft: true, steerRight: true }).steer).toBe(0);
  });

  it('only treats Shift as running when forward is also held (R05)', () => {
    expect(intentFromInput({ ...EMPTY_INPUT, run: true }).wantsRun).toBe(false);
    expect(intentFromInput({ ...EMPTY_INPUT, run: true }).throttle).toBe(0);
    expect(intentFromInput({ ...EMPTY_INPUT, run: true, backward: true }).wantsRun).toBe(false);
    expect(intentFromInput({ ...EMPTY_INPUT, run: true, forward: true }).wantsRun).toBe(true);
  });
});
