/**
 * One writer per profile (M1.3 section 14).
 *
 * ## The problem
 *
 * Two tabs, each with a live simulation, each autosaving every five seconds.
 * Without coordination the later write wins, so a player running in tab A
 * loses ten minutes because tab B — left open from yesterday, paused at
 * kilometre 12 — happens to autosave. Worse, tab B can resurrect an attempt
 * that tab A has already failed.
 *
 * ## Three mechanisms, because none of them is sufficient alone
 *
 * 1. **The Web Locks API** gives genuine mutual exclusion and, crucially,
 *    releases automatically when a tab crashes or is closed — which a
 *    heartbeat lease cannot do promptly and an in-memory boolean cannot do at
 *    all. It is the primary mechanism. Section 14 forbids relying solely on an
 *    in-memory boolean, and this is why.
 *
 * 2. **The repository's revision ordering** is the backstop that does not
 *    depend on any lock. Even if two tabs somehow both believe they own the
 *    profile — an unsupported browser, a lock released at the wrong moment —
 *    a stale write still loses, because the compare-and-swap happens inside
 *    the storage transaction. This is the mechanism that makes the guarantee
 *    hold rather than merely usually hold.
 *
 * 3. **BroadcastChannel** tells the other tabs, so the second tab can say
 *    "this pilgrimage is open in another tab" instead of silently refusing to
 *    save. It is a courtesy, not a guarantee: a message can be missed and
 *    nothing correctness-bearing depends on it.
 *
 * ## Recovery after a crash
 *
 * Web Locks are held by a page, so a crashed or closed tab releases its lock
 * without any timeout, cleanup or stale-lease logic. Where Web Locks are
 * unavailable the fallback degrades to mechanism 2 alone: both tabs believe
 * they own writes, and the ordering rule keeps the newest save correct while
 * both tabs' indicators report "superseded" for the loser.
 */

export type OwnershipState = 'owner' | 'observer' | 'unsupported';

export interface OwnershipEvents {
  readonly onStateChange?: (state: OwnershipState, detail: string) => void;
  /** Another tab announced it has taken the profile. */
  readonly onTakenElsewhere?: () => void;
}

interface LockManagerLike {
  request(
    name: string,
    options: { readonly mode: 'exclusive'; readonly signal?: AbortSignal },
    callback: () => Promise<void>,
  ): Promise<void>;
}

/** The channel message shape. Deliberately tiny. */
interface OwnershipMessage {
  readonly type: 'claimed' | 'released';
  readonly profileId: string;
  readonly sessionId: string;
}

export class SessionOwnership {
  private readonly profileId: string;
  private readonly events: OwnershipEvents;
  private readonly sessionId: string;
  private channel: BroadcastChannel | null = null;
  private abort: AbortController | null = null;
  private stateValue: OwnershipState = 'observer';
  private held = false;

  constructor(profileId: string, events: OwnershipEvents = {}) {
    this.profileId = profileId;
    this.events = events;
    this.sessionId = `${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
  }

  get state(): OwnershipState {
    return this.stateValue;
  }

  get isOwner(): boolean {
    return this.stateValue === 'owner' || this.stateValue === 'unsupported';
  }

  private setState(state: OwnershipState, detail: string): void {
    if (this.stateValue === state) {
      return;
    }
    this.stateValue = state;
    this.events.onStateChange?.(state, detail);
  }

  /**
   * Attempts to take exclusive write ownership.
   *
   * Resolves as soon as ownership is decided; the lock itself is held for the
   * lifetime of the page by a promise that is deliberately never resolved
   * until `release` is called. That is the documented Web Locks idiom for a
   * long-held lock.
   */
  async claim(): Promise<OwnershipState> {
    this.openChannel();

    const locks = (globalThis.navigator as { locks?: LockManagerLike } | undefined)?.locks;
    if (locks === undefined) {
      // Section 14 asks for browser compatibility to be evaluated. Web Locks
      // is unavailable in some older browsers and in some private-browsing
      // modes, so the fallback is explicit rather than a crash: ownership is
      // reported as `unsupported`, writes are allowed, and correctness rests
      // on the repository's ordering rule alone. The UI says so.
      this.setState('unsupported', 'the Web Locks API is unavailable in this browser');
      return this.stateValue;
    }

    const lockName = `snakeway-write:${this.profileId}`;
    const abort = new AbortController();
    this.abort = abort;

    return new Promise<OwnershipState>((resolve) => {
      let settled = false;
      const settle = (state: OwnershipState, detail: string): void => {
        if (settled) {
          return;
        }
        settled = true;
        this.setState(state, detail);
        resolve(state);
      };

      void locks
        .request(lockName, { mode: 'exclusive', signal: abort.signal }, async () => {
          this.held = true;
          settle('owner', '');
          this.announce('claimed');
          // Hold the lock until `release` aborts the request. Resolving here
          // would release it immediately, which is the easy mistake with this
          // API.
          await new Promise<void>((holdForever) => {
            abort.signal.addEventListener('abort', () => holdForever());
          });
          this.held = false;
        })
        .catch(() => {
          // Aborted, or the request failed. Aborting is how `release` works,
          // so this is not necessarily an error.
          if (!settled) {
            settle('observer', 'another tab holds this pilgrimage');
          }
        });

      // The lock request waits indefinitely for a held lock, so a short
      // deadline distinguishes "free" from "held by someone else" without
      // blocking startup. 250 ms is far longer than acquiring a free lock
      // takes and far shorter than a player would notice.
      globalThis.setTimeout(() => {
        if (!settled) {
          settle('observer', 'another tab holds this pilgrimage');
        }
      }, 250);
    });
  }

  /** Releases ownership, allowing another tab to take it. */
  release(): void {
    this.announce('released');
    this.abort?.abort();
    this.abort = null;
    this.held = false;
    this.setState('observer', 'released');
  }

  private openChannel(): void {
    if (this.channel !== null || typeof BroadcastChannel === 'undefined') {
      return;
    }
    try {
      this.channel = new BroadcastChannel('snakeway-ownership');
      this.channel.onmessage = (event: MessageEvent<OwnershipMessage>) => {
        const message = event.data;
        if (message.profileId !== this.profileId || message.sessionId === this.sessionId) {
          return;
        }
        if (message.type === 'claimed' && !this.held) {
          this.setState('observer', 'another tab claimed this pilgrimage');
          this.events.onTakenElsewhere?.();
        }
      };
    } catch {
      // A broken or unavailable channel costs nothing: it is the courtesy
      // mechanism, not a correctness one.
      this.channel = null;
    }
  }

  private announce(type: OwnershipMessage['type']): void {
    try {
      this.channel?.postMessage({ type, profileId: this.profileId, sessionId: this.sessionId });
    } catch {
      // Ignored, for the same reason.
    }
  }

  dispose(): void {
    this.release();
    try {
      this.channel?.close();
    } catch {
      // Ignored.
    }
    this.channel = null;
  }
}
