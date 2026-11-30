/**
 * The save indicator (M1.3 section 10).
 *
 * Four states, and the distinction between them is the requirement:
 *
 * | State | Meaning |
 * | --- | --- |
 * | `saving` | a write is in flight; nothing is guaranteed yet |
 * | `saved` | the storage transaction has COMMITTED |
 * | `failed` | the write did not land, and why |
 * | `blocked` | saving is not possible: another tab owns it, or a failure transaction is unrecorded |
 *
 * Section 10 is explicit that a save must not be reported as successful before
 * the transaction commits, which is why `saved` is driven by the repository's
 * outcome rather than by the attempt to write. The `blocked` state exists
 * because "failed" would understate it: a failed autosave will be retried five
 * seconds later and is usually transient, whereas blocked means the session
 * must not continue accumulating progress it cannot record.
 *
 * `saved` fades to idle after a few seconds so the HUD is not permanently
 * decorated, but the last successful save TIME stays available in the pause
 * menu and the main menu, where a player who wants to know can look.
 */

import type { SaveStatus } from '../persistence/SaveManager.js';

/** How long the "saved" confirmation stays visible, milliseconds. */
const CONFIRMATION_MILLISECONDS = 2_500;

export class SaveIndicator {
  private readonly element: HTMLElement;
  /**
   * `ReturnType<typeof setTimeout>` rather than `number`, because the tests
   * typecheck against Node's types where it is a `Timeout` object.
   */
  private fadeHandle: ReturnType<typeof globalThis.setTimeout> | null = null;
  private status: SaveStatus = 'idle';
  private detail = '';
  /** When the last successful save committed, for the HUD's status line. */
  private lastSavedAt: Date | null = null;

  constructor(container: HTMLElement) {
    this.element = document.createElement('div');
    this.element.className = 'save-indicator';
    this.element.dataset.testid = 'save-indicator';
    this.element.hidden = true;
    container.appendChild(this.element);
  }

  /**
   * The current status as one HUD line (M1.4-A section 13).
   *
   * The indicator itself fades, deliberately: "saved" stops being news within
   * a second or two. The HUD row does not fade, because section 13 lists save
   * status among the things the gameplay HUD shows at all times — a player
   * hours into a session needs to be able to CHECK, not to have happened to be
   * looking when the flash appeared. Both read the same state.
   */
  describe(): string {
    switch (this.status) {
      case 'saving':
        return 'saving…';
      case 'saved':
        return this.lastSavedAt === null
          ? 'saved'
          : `saved at ${this.lastSavedAt.toLocaleTimeString('en-GB')}`;
      case 'failed':
        return `FAILED — ${this.detail}`;
      case 'blocked':
        return `BLOCKED — ${this.detail}`;
      case 'idle':
      default:
        return this.lastSavedAt === null
          ? 'nothing saved yet this session'
          : `last saved at ${this.lastSavedAt.toLocaleTimeString('en-GB')}`;
    }
  }

  set(status: SaveStatus, detail: string): void {
    this.status = status;
    this.detail = detail;
    if (status === 'saved') {
      this.lastSavedAt = new Date();
    }
    if (this.fadeHandle !== null) {
      globalThis.clearTimeout(this.fadeHandle);
      this.fadeHandle = null;
    }
    this.element.dataset.status = status;
    switch (status) {
      case 'saving':
        this.show('saving…');
        break;
      case 'saved':
        this.show('saved');
        // Fade, rather than linger. The information is "your progress is
        // recorded", which stops being news almost immediately.
        this.fadeHandle = globalThis.setTimeout(() => {
          this.element.hidden = true;
          this.fadeHandle = null;
        }, CONFIRMATION_MILLISECONDS);
        break;
      case 'failed':
        // No fade: a failed save is something the player needs to see and
        // act on, and hiding it after two seconds would be hiding it.
        this.show(`SAVE FAILED — ${detail}`);
        break;
      case 'blocked':
        this.show(`SAVING BLOCKED — ${detail}`);
        break;
      case 'idle':
      default:
        this.element.hidden = true;
        break;
    }
  }

  private show(text: string): void {
    this.element.textContent = text;
    this.element.hidden = false;
  }

  dispose(): void {
    if (this.fadeHandle !== null) {
      globalThis.clearTimeout(this.fadeHandle);
    }
    this.element.remove();
  }
}
