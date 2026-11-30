# Attempt Lifecycle

**Milestone:** M1.3
**Status:** implemented; human validation pending
**Scope:** what an attempt is, how a failure is finalised, the ordering rules
that make a failure stick, multiple-tab coordination, and the crash-consistency
guarantees — including the ones that do not hold.

This is the document for M1.3's hardest requirement:

> Once gameplay determines that an attempt has irreversibly failed, the save
> system must not ordinarily restore that attempt.

---

## 1. What an attempt is

An attempt is one journey from kilometre zero to wherever it ends. It ends
when the character crosses the irreversible failure boundary — 140 m below the
surface it left (R07, M1.2 §15) — and the next attempt begins immediately at
kilometre zero with the permanent running experience intact (R08).

The simulation has always modelled this: `applyPrototypeReset` increments
`attemptNumber`, clears the per-attempt ledgers, and preserves
`experienceMetres`. What M1.3 adds is that the transition is **written down**.

An attempt therefore has, in persistence terms:

| | |
| --- | --- |
| `attemptId` | an opaque identity, so two attempts with the same number (across an import, say) are still distinguishable |
| `attemptNumber` | the human-facing count |
| `startTick` | so the attempt's active duration is `tick - startTick`, in simulated time |
| `attemptEpoch` | **the ordering authority.** Increments once per finalised failure |

---

## 2. The two numbers that order every write

Every save record carries `(attemptEpoch, revision)`, and a write is accepted
only if it is newer, compared lexicographically:

```
accept  iff  incoming.attemptEpoch >  stored.attemptEpoch
        or  (incoming.attemptEpoch === stored.attemptEpoch
             and incoming.revision  >  stored.revision)
```

**The epoch dominates.** That single fact is what makes a finalised failure
final: the failure transaction increments the epoch, so every autosave taken
during the attempt that just ended is now from a superseded epoch and is
rejected on arrival — whether it was queued before the failure, was in flight
during it, or arrives afterwards.

Revision alone would not do. Two sessions can legitimately both hold revision
40; the epoch makes "this save belongs to an attempt that is over" an explicit
fact rather than something inferred from a number that could be equal.

### Where the comparison happens

Inside the storage transaction. The repository reads the stored record and
writes the new one in **one** IndexedDB `readwrite` transaction, so it is a
genuine compare-and-swap: no second tab can interleave between the read and
the write. Doing it in the manager, as two awaits with a gap, would be a hope
rather than a rule.

### Write serialisation

Writes are also queued through a single promise chain in `SaveManager`. Two
overlapping IndexedDB transactions cannot be ordered by the database — whichever
commits last wins — so the order is imposed before the transaction starts.

---

## 3. The failure transaction

When the simulation finalises a fall, `SessionCoordinator` notices (it watches
`resetCount`) and commits **one transaction** containing:

1. the **attempt-history entry** for the attempt that ended: its number, its
   furthest position, where it failed, how long it lasted in simulated ticks,
   the reason, and the experience at the end;
2. the **new attempt's save**, with `attemptEpoch + 1`, `revision + 1`, a new
   `attemptId`, and the state the simulation reset to.

Either both land or neither does. A partial commit is the one outcome that
would leave the two attempts as "contradictory active states", which the brief
forbids by name, and IndexedDB's transaction semantics are what rule it out.

### The epoch is adopted only after the commit

`SaveManager` does not advance its own bookkeeping until the transaction has
committed. This was a defect in the first implementation and its consequence is
worth recording: adopting the new epoch first meant a *failed* transaction left
the session claiming an epoch storage had never seen, and the next autosave
would then overwrite the still-current old attempt with the new attempt's
state — losing the player's progress to a write that did not land. There is a
test for it.

### If the transaction cannot be committed

The session is **blocked**:

- `failureUncommitted` is set;
- every subsequent autosave and manual save is refused;
- the game pauses and the pause menu opens with the reason;
- the save indicator shows `SAVING BLOCKED`.

Section 13 asks for exactly this — "prevent ambiguous continuation" — and the
alternative is worse than it sounds: a session that kept playing would
accumulate a journey whose failure the storage does not know about, and its
next successful autosave would look like a legitimate continuation of an
attempt that is over.

The transaction can be retried once storage recovers
(`retryFailureCommit`), and a retry that succeeds unblocks the session.

---

## 4. Crash consistency

Section 13 asks for interruption to be tested at six points and for the
guarantees to be stated precisely. They are, including the one that is not a
guarantee.

| Interrupted | Outcome |
| --- | --- |
| **before the failure is finalised** | nothing has changed. The next load resumes the last autosave of the attempt in progress, which is correct: the attempt had not failed |
| **during failure preparation** (snapshot taken, transaction not started) | same as above. The failure is not recorded, and the attempt is resumed |
| **during the storage transaction** | IndexedDB is atomic. Either the transaction committed before the process died, in which case the failure and the new attempt are both there, or it did not, in which case neither is and the attempt is resumed |
| **after the commit** | the failure stands. The new attempt loads at kilometre zero with the experience intact |
| **before the new attempt renders** | irrelevant to persistence: the record is already durable, and rendering is reconstructed from it |
| **with an older autosave queued** | the queued write is from a superseded epoch and is rejected on arrival. Tested directly |

### The limitation, stated plainly

**If the process dies between the simulation finalising a fall and the
transaction committing, the failure is not recorded.** The next load resumes
the attempt that fell — at the last committed autosave, so up to five seconds
of simulated time before the fall.

This is a real property of a local browser application, not an oversight: a
guarantee stronger than this would need the write to be synchronous with the
gameplay decision, and IndexedDB has no synchronous write. The window is
bounded by one frame of work plus the transaction duration, which the browser
measurement puts in the low milliseconds.

The brief asks for this to be documented rather than claimed away, and the
reason that matters is the player's trust: a system that claimed crash-proof
failure recording and then resurrected an attempt would be worse than one that
says where its edge is.

---

## 5. Multiple tabs

Three mechanisms, because none is sufficient alone.

### 1. Web Locks — the primary mechanism

`navigator.locks.request` with an exclusive lock named for the profile. The
lock is held for the page's lifetime, and — the property that matters — it is
**released automatically when the tab crashes or is closed**. A heartbeat
lease cannot do that promptly and an in-memory flag cannot do it at all, which
is why section 14 forbids relying on the latter.

The request is made with **`ifAvailable: true`**, so the browser answers
immediately: the callback receives the lock if it was free, or `null` if
another tab holds it. A tab that receives `null` reports itself as an
**observer** — it will not write, and it says "this pilgrimage is open in
another tab".

M1.3 instead raced the grant against a 250 ms deadline, on the reasoning that a
free lock arrives far sooner than that. It does not always: the grant is
delivered on the task queue, and during boot that queue is behind the bundle
parse, the IndexedDB open and shader compilation, so a single tab could and did
declare itself an observer and stop saving. `ifAvailable` answers the question
directly rather than inferring it from a timer. See `M1_4_A.md` D-33.

Note that `signal` and `ifAvailable` are **mutually exclusive** in the
specification, so release works by resolving the promise the lock callback
awaits rather than by aborting the request.

### 2. Revision ordering — the backstop that depends on nothing

Even if two tabs somehow both believed they owned the profile — an unsupported
browser, a lock released at an unlucky moment — a stale write still loses,
because the compare-and-swap happens inside the storage transaction. **This is
the mechanism that makes the guarantee hold rather than usually hold**, and it
is why the unit tests exercise it directly rather than only through the lock.

### 3. BroadcastChannel — a courtesy

Tabs announce claims so a second tab can explain itself immediately rather
than after its first refused write. Nothing correctness-bearing depends on it;
a missed message costs a worse message, not a lost save.

### Where Web Locks are unavailable

Reported as `unsupported` rather than silently treated as ownership. Writes
are allowed and correctness rests on mechanism 2 alone: both tabs write, the
newest save wins, and the loser's indicator says `superseded`. The UI states
which mode it is in.

---

## 6. Recovery, and what it must never do

Up to three previous saves are retained per profile (`RECOVERY_COPIES`), newest
first, trimmed inside the same transaction that writes a new one. Bounded by
construction rather than by a cleanup pass, because a journey of hundreds of
hours autosaving every five seconds cannot keep history per write.

A recovery copy is used **only** when the current record fails validation, and
the player is told that is what happened.

**A recovery copy can never resurrect a failed attempt.** It is subject to the
same ordering rule as any other write, so a copy from a superseded epoch is
rejected. Section 15 asks for this explicitly and there is a test that
attempts exactly that resurrection and asserts the rejection.

An unrecoverable save is **never silently deleted** (section 15). It is
retained, the main menu explains that it could not be read, and it can still be
exported — a corrupt save is sometimes still diagnosable, and deleting the
evidence helps nobody.

---

## 7. The one path that can roll an attempt back

An explicitly imported older backup. Section 17 permits it, and the reasoning
is sound: this is a local single-player game, a player who keeps a file can
restore it, and preventing it would need an external authority the game does
not have.

What the game guarantees instead:

- it **never** happens automatically — ordinary Continue never reaches for a
  backup;
- the import summary states that the backup is older and **quantifies what it
  costs** in kilometres of furthest progress and kilometres of experience;
- it requires an explicit confirmation distinct from Continue;
- the current save is preserved if the import fails at any stage.
