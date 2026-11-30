# ADR-0020: Epoch-ordered writes, and the atomic failure transaction

Status: accepted
Date: 2026-11-29
Milestone: M1.3

## Context

M1.3 section 13 states the milestone's hardest requirement:

> Once gameplay determines that an attempt has irreversibly failed, the save
> system must not ordinarily restore that attempt.

and asks to "prevent an ordinary autosave from overwriting a newer failure
transaction", investigating "appropriate revision ordering, write serialization
and transaction boundaries".

The hazard is concrete. Autosaves happen every five seconds of simulated time.
A player at kilometre 80,000 falls. The simulation resets to kilometre zero,
keeping the experience. In the window around that reset there may be:

- an autosave captured before the fall, queued and not yet written;
- an autosave in flight, its transaction already open;
- the failure transaction itself;
- the first autosave of the new attempt.

If any of the first two lands after the failure, the player is back at
kilometre 80,000 and the fall never happened. R07 -- "falling beyond the
irreversible failure boundary resets the attempt" -- would be a suggestion.

A monotonic revision alone does not solve it. Revisions are per-session
counters, and two sessions (two tabs, or a session that reloaded) can
legitimately hold the same one. Comparing timestamps is worse: clocks are
wrong, and a save's wall-clock time is metadata that must never drive
gameplay.

## Decision

**Order every write by `(attemptEpoch, revision)`, compared
lexicographically, with the comparison performed inside the storage
transaction. Increment the epoch in an atomic failure transaction.**

```
accept  iff  incoming.attemptEpoch >  stored.attemptEpoch
        or  (incoming.attemptEpoch === stored.attemptEpoch
             and incoming.revision  >  stored.revision)
```

Three parts, each necessary:

1. **The epoch dominates the revision.** The failure transaction increments it,
   so every save from the attempt that just ended is from a superseded epoch
   and is rejected on arrival -- regardless of when it arrives or what revision
   it carries.

2. **The comparison is inside one IndexedDB `readwrite` transaction.** The read
   of the stored record and the dependent write cannot be interleaved by
   another tab. This makes it a compare-and-swap rather than a read followed by
   a hopeful put.

3. **Writes are serialised through one promise chain** before a transaction
   starts. Two overlapping transactions cannot be ordered by the database --
   whichever commits last wins -- so the order is imposed in the manager.

The failure transaction writes the attempt-history entry and the new attempt's
save **in one transaction**: either both land or neither does. A partial commit
is the one outcome that leaves two attempts as contradictory active states,
which the brief forbids by name.

### The epoch is adopted only after the commit

`SaveManager` does not advance its own epoch until the transaction has
committed. This was a defect in the first implementation, and its consequence
is the reason the decision is recorded: adopting first meant a *failed*
transaction left the session claiming an epoch storage had never seen, and the
next autosave would overwrite the still-current old attempt with the new
attempt's state -- losing real progress to a write that did not land.

### If the failure transaction cannot be committed

The session is blocked: no further saves, the game pauses, the reason is shown,
and a retry is offered. Section 13 asks to "prevent ambiguous continuation",
and a session that kept playing would accumulate a journey whose failure the
storage does not know about.

## Alternatives considered

| Approach | Why not |
| --- | --- |
| **Revision only** | Cannot distinguish "an older save from this attempt" from "a save from an attempt that has since ended", because two sessions can hold the same revision. The epoch is the fact that makes the distinction explicit rather than inferred. |
| **Timestamps** | Clocks are wrong, clocks move backwards, and section 6 forbids wall-clock time from affecting gameplay. A save's time is metadata. |
| **A write lock held across the failure** | Would serialise writes but not reject a stale one that arrives after the lock is released, which is the actual hazard. It also does not survive a crash. |
| **Deleting queued autosaves on failure** | Requires knowing about every queued write, including one whose transaction is already open inside IndexedDB. The ordering rule does not need to know: a stale write can be allowed to arrive and simply lose. |
| **Blocking gameplay until the failure commits** | Section 13 permits this ("where necessary") and it was rejected as unnecessary: the epoch makes a late autosave harmless, so the only case that needs to stop the session is a failure transaction that cannot be committed at all. Pausing on every fall would add a visible stall to an ordinary gameplay event. |
| **A single "latest wins" store with no comparison** | The default behaviour, and precisely the defect. |

## Consequences

- A finalised failure survives any arrival order of any number of stale writes.
  Tested directly, including a recovery copy attempting the resurrection.
- A second tab cannot overwrite a newer save even where Web Locks are
  unavailable, because the ordering rule does not depend on the lock
  (ADR-0021).
- A rejected stale write is **not** reported as an error. It is the rule
  working, and reporting it as "save failed" would train the player to ignore
  the indicator.
- There is one window the rule cannot close: if the process dies between the
  simulation finalising the fall and the transaction committing, the failure is
  not recorded and the attempt resumes. Documented in
  `ATTEMPT_LIFECYCLE.md` §4 rather than claimed away.
- An import deliberately bypasses the ordering rule, because it is an explicit
  decision to replace what is stored, possibly with something older. The
  confirmation is in the UI.

## Open risks

| # | Risk |
| --- | --- |
| 1 | The epoch is a 53-bit integer incremented once per failure. A player who fails a thousand times a day for a century would not approach the limit, but nothing enforces a bound. |
| 2 | The ordering rule makes a stale write silent. A session that is permanently behind -- a second tab the player forgot -- shows `superseded` in its indicator, which is honest but easy to miss. |
| 3 | `commitFailure` is called from a `resetCount` observation one frame after the reset. A gameplay change that reset the attempt without advancing `resetCount` would silently stop recording failures. The coupling is documented but not enforced by a type. |
