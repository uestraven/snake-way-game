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
}

export const EMPTY_INPUT: InputSnapshot = {
  forward: false,
  backward: false,
  steerLeft: false,
  steerRight: false,
  run: false,
  jump: false,
};

export type InputAction = 'forward' | 'backward' | 'steerLeft' | 'steerRight' | 'run' | 'jump';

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
  private lastClearReason = 'none';

  constructor(
    callbacks: InputManagerCallbacks = {},
    bindings: Readonly<Record<string, InputAction>> = DEFAULT_KEY_BINDINGS,
  ) {
    this.callbacks = callbacks;
    this.bindings = bindings;
  }

  get snapshot(): InputSnapshot {
    return {
      forward: this.held.has('forward'),
      backward: this.held.has('backward'),
      steerLeft: this.held.has('steerLeft'),
      steerRight: this.held.has('steerRight'),
      run: this.held.has('run'),
      jump: this.held.has('jump'),
    };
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
