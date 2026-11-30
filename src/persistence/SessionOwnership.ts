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

interface LockLike {
  readonly name: string;
}

interface LockManagerLike {
  request(
    name: string,
    options: {
      readonly mode: 'exclusive';
      readonly signal?: AbortSignal;
      readonly ifAvailable?: boolean;
    },
    callback: (lock: LockLike | null) => Promise<void>,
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
  /**
   * Resolves the promise that holds the Web Lock open.
   *
   * The lock is held for as long as the `request` callback has not returned,
   * so "release" means resolving the promise that callback is awaiting. An
   * AbortController cannot be used here: `signal` and `ifAvailable` are
   * mutually exclusive in the Web Locks specification (D-33).
   */
  private releaseHold: (() => void) | null = null;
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

      // `ifAvailable` rather than a deadline (D-33).
      //
      // The first version raced the lock grant against a 250 ms timer, on the
      // reasoning that acquiring a FREE lock is much faster than that and a
      // held one never resolves. The reasoning was wrong in exactly the
      // circumstance that matters: the grant is delivered on the task queue,
      // and during boot that queue is behind a 1.5 MB bundle parse, an
      // IndexedDB open and shader compilation. A single tab with nobody else
      // running therefore declared ITSELF an observer and stopped saving --
      // which M1.3 recorded as outstanding issue 10, a risk it had reasoned
      // about and left in. It then happened, reproducibly, and was found in a
      // screenshot captured for something else entirely.
      //
      // `ifAvailable: true` is the API's own answer to the question the timer
      // was guessing at: the callback is invoked immediately either with the
      // lock, or with `null` if someone else holds it. No timer, no race, and
      // no dependence on how loaded the machine is.
      // NOTE: `signal` must NOT be passed alongside `ifAvailable`. The Web
      // Locks specification throws a TypeError for that combination, so the
      // request went straight to the catch below and the FIRST tab reported
      // itself an observer -- a worse version of the bug being fixed here, and
      // caught by the existing two-tab browser test. Release therefore works
      // by resolving the hold promise rather than by aborting the request.
      void locks
        .request(lockName, { mode: 'exclusive', ifAvailable: true }, async (lock) => {
          if (lock === null) {
            settle('observer', 'another tab holds this pilgrimage');
            return;
          }
          this.held = true;
          settle('owner', '');
          this.announce('claimed');
          // Hold the lock until `release` is called. Returning here would
          // release it immediately, which is the easy mistake with this API.
          await new Promise<void>((holdForever) => {
            this.releaseHold = holdForever;
          });
          this.held = false;
          this.releaseHold = null;
        })
        .catch(() => {
          if (!settled) {
            settle('observer', 'the write lock could not be acquired');
          }
        });

      // A safety net, not a discriminator: `ifAvailable` always calls back, so
      // this only fires if the API never does. Five seconds rather than 250 ms
      // because nothing is being distinguished by it any more.
      globalThis.setTimeout(() => {
        if (!settled) {
          settle('observer', 'the Web Locks API did not respond');
        }
      }, 5_000);
    });
  }

  /** Releases ownership, allowing another tab to take it. */
  release(): void {
    this.announce('released');
    this.releaseHold?.();
    this.releaseHold = null;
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
