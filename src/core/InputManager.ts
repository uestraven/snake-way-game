/**
 * Keyboard input.
 *
 * The simulation never reads the DOM. It reads an `InputSnapshot`, which is a
 * plain value, so every movement rule can be unit tested without a browser.
 *
 * Two behaviours are requirements rather than conveniences:
 *   - losing window focus clears all held keys (otherwise the character keeps
 *     walking while the player is in another tab), and
 *   - a visibility change clears all held keys for the same reason.
 */

export interface InputSnapshot {
  readonly forward: boolean;
  readonly backward: boolean;
  readonly steerLeft: boolean;
  readonly steerRight: boolean;
  readonly run: boolean;
  readonly jump: boolean;
  /**
   * Net change requested to the running-speed target this step, in steps.
   *
   * Edge-triggered and consumed each step, unlike the held flags above: a
   * notch of the wheel or a tap of the bracket keys is an event, not a state.
   * M1.1 section 9.
   */
  readonly runTargetDelta: number;
}

export const EMPTY_INPUT: InputSnapshot = {
  runTargetDelta: 0,
  forward: false,
  backward: false,
  steerLeft: false,
  steerRight: false,
  run: false,
  jump: false,
};

export type InputAction =
  | 'forward'
  | 'backward'
  | 'steerLeft'
  | 'steerRight'
  | 'run'
  | 'jump'
  | 'runTargetUp'
  | 'runTargetDown';

/** Physical key code -> action. Key codes are layout independent. */
export const DEFAULT_KEY_BINDINGS: Readonly<Record<string, InputAction>> = {
  KeyW: 'forward',
  ArrowUp: 'forward',
  KeyS: 'backward',
  ArrowDown: 'backward',
  KeyA: 'steerLeft',
  ArrowLeft: 'steerLeft',
  KeyD: 'steerRight',
  ArrowRight: 'steerRight',
  ShiftLeft: 'run',
  ShiftRight: 'run',
  Space: 'jump',
  // Running-speed target (M1.1 section 9). Bracket keys and the numpad +/-,
  // chosen because neither collides with movement, Shift, Space or Esc, and
  // because the mouse wheel is reserved: the camera may want it later and a
  // control that changes your speed must not be one you hit while looking
  // around. The wheel is ALSO bound, in main.ts, since the brief suggests it.
  BracketRight: 'runTargetUp',
  BracketLeft: 'runTargetDown',
  NumpadAdd: 'runTargetUp',
  NumpadSubtract: 'runTargetDown',
  Equal: 'runTargetUp',
  Minus: 'runTargetDown',
};

export interface InputManagerCallbacks {
  /** Esc. Toggles pause / releases pointer capture. */
  readonly onPauseToggle?: () => void;
  /** Fired whenever held inputs are dropped, with the reason, for the dev HUD. */
  readonly onInputCleared?: (reason: string) => void;
}

export class InputManager {
  private readonly held = new Set<InputAction>();
  private readonly bindings: Readonly<Record<string, InputAction>>;
  private readonly callbacks: InputManagerCallbacks;
  private clearedCount = 0;
  private pendingRunTargetDelta = 0;
  private lastClearReason = 'none';

  constructor(
    callbacks: InputManagerCallbacks = {},
    bindings: Readonly<Record<string, InputAction>> = DEFAULT_KEY_BINDINGS,
  ) {
    this.callbacks = callbacks;
    this.bindings = bindings;
  }

  /**
   * The snapshot, and the point at which the pending target delta is consumed.
   *
   * Reading the snapshot clears the accumulated delta, because it is an event
   * count rather than a state: leaving it set would apply one wheel notch on
   * every subsequent step.
   */
  get snapshot(): InputSnapshot {
    const runTargetDelta = this.pendingRunTargetDelta;
    this.pendingRunTargetDelta = 0;
    return {
      forward: this.held.has('forward'),
      backward: this.held.has('backward'),
      steerLeft: this.held.has('steerLeft'),
      steerRight: this.held.has('steerRight'),
      run: this.held.has('run'),
      jump: this.held.has('jump'),
      runTargetDelta,
    };
  }

  /** Applies a wheel or key notch to the running-speed target. */
  adjustRunTarget(steps: number): void {
    this.pendingRunTargetDelta += steps;
  }

  get inputClearedCount(): number {
    return this.clearedCount;
  }

  get lastInputClearReason(): string {
    return this.lastClearReason;
  }

  handleKeyDown(code: string): boolean {
    if (code === 'Escape') {
      this.callbacks.onPauseToggle?.();
      return true;
    }
    const action = this.bindings[code];
    if (action === undefined) {
      return false;
    }
    // The target controls are edge-triggered: holding the key does not ramp.
    if (action === 'runTargetUp') {
      this.pendingRunTargetDelta += 1;
      return true;
    }
    if (action === 'runTargetDown') {
      this.pendingRunTargetDelta -= 1;
      return true;
    }
    this.held.add(action);
    return true;
  }

  handleKeyUp(code: string): boolean {
    const action = this.bindings[code];
    if (action === undefined) {
      return false;
    }
    this.held.delete(action);
    return true;
  }

  /** Drops every held key. Called on blur and on visibility change. */
  clearHeldInputs(reason: string): void {
    const hadAny = this.held.size > 0;
    this.held.clear();
    this.clearedCount += 1;
    this.lastClearReason = reason;
    if (hadAny) {
      this.callbacks.onInputCleared?.(reason);
    }
  }

  /** Wires DOM listeners. Returns a detach function. */
  attach(target: Window): () => void {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }
      if (this.handleKeyDown(event.code)) {
        event.preventDefault();
      }
    };
    const onKeyUp = (event: KeyboardEvent): void => {
      if (this.handleKeyUp(event.code)) {
        event.preventDefault();
      }
    };
    const onBlur = (): void => this.clearHeldInputs('window blur');
    const onVisibility = (): void => {
      if (target.document.visibilityState !== 'visible') {
        this.clearHeldInputs('visibility change');
      }
    };

    target.addEventListener('keydown', onKeyDown);
    target.addEventListener('keyup', onKeyUp);
    target.addEventListener('blur', onBlur);
    target.document.addEventListener('visibilitychange', onVisibility);

    return () => {
      target.removeEventListener('keydown', onKeyDown);
      target.removeEventListener('keyup', onKeyUp);
      target.removeEventListener('blur', onBlur);
      target.document.removeEventListener('visibilitychange', onVisibility);
    };
  }
}
