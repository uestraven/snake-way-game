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

  constructor(container: HTMLElement) {
    this.element = document.createElement('div');
    this.element.className = 'save-indicator';
    this.element.dataset.testid = 'save-indicator';
    this.element.hidden = true;
    container.appendChild(this.element);
  }

  set(status: SaveStatus, detail: string): void {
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
