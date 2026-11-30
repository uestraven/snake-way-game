# ADR-0021: Session ownership through Web Locks, with the ordering rule as the guarantee

Status: accepted
Date: 2026-11-29
Milestone: M1.3

## Context

M1.3 section 14 requires that simultaneous sessions cannot silently overwrite
each other, asks for several mechanisms to be evaluated (Web Locks, IndexedDB
transactional revision checks, BroadcastChannel, leases), and forbids relying
solely on an in-memory boolean.

The hazard is specific: two tabs, each with a live simulation, each autosaving
every five seconds. A player running in tab A loses ten minutes because tab B
-- left open from yesterday, paused at kilometre 12 -- autosaves. Worse, tab B
can resurrect an attempt tab A has already failed.

## Decision

**Three mechanisms, with the correctness guarantee resting on the one that
depends on nothing.**

### 1. Web Locks — the primary mechanism

An exclusive lock named for the profile, held for the page's lifetime. The
property that makes it the right primary is that it is **released
automatically when the tab crashes or is closed** -- no timeout, no heartbeat,
no stale-lease logic. A second tab's request does not resolve, so after a 250 ms
deadline it declares itself an observer and refuses to write.

### 2. The repository's ordering rule — the guarantee

`(attemptEpoch, revision)` compared inside the storage transaction
(ADR-0020). **This is what makes the requirement hold rather than usually
hold.** Even if two tabs both believed they owned the profile -- an unsupported
browser, a lock released at an unlucky moment, a bug in this file -- a stale
write still loses, because the compare-and-swap is in the transaction.

### 3. BroadcastChannel — a courtesy

Tabs announce claims so a second tab can explain itself immediately rather
than after its first refused write. Nothing correctness-bearing depends on it.

### Where Web Locks are unavailable

Reported as `unsupported` rather than silently treated as ownership. Writes are
allowed and correctness rests on mechanism 2 alone: the newest save wins and
the loser's indicator says `superseded`. The UI states which mode it is in,
because a player whose second tab is silently losing writes deserves to know
that is what is happening.

## Alternatives considered

| Approach | Why not |
| --- | --- |
| **An in-memory flag** | Forbidden by section 14, and rightly: it is per-tab, so each tab's flag says it owns the profile. |
| **A lease in IndexedDB with a heartbeat** | Works, and recovers from a crash only after the lease expires -- so a player who crashes and reopens waits out the timeout before they can save. Web Locks release instantly. A lease would also need its own writes, which interleave with save writes. |
| **`localStorage` as a mutex** | The `storage` event is the only cross-tab signal and it does not fire in the writing tab; the pattern is racy by construction. |
| **Service worker as a single writer** | A genuine solution, and a much larger one: a worker lifecycle, message passing for every save, and a new failure mode when the worker is evicted. Disproportionate for a single-player local game. |
| **Allowing both tabs to write and merging** | There is no sensible merge of two divergent journeys. The newest wins and the other is told. |
| **Refusing to run at all in a second tab** | Tempting, and worse for the player: a second tab is a reasonable thing to open (to read the journal, to check a route), and it is harmless as long as it does not write. |

## Consequences

- One session writes. A second tab plays but cannot save, and says so.
- Ownership recovers immediately after a crash, with no timeout, because the
  lock is released by the browser.
- The guarantee does not depend on Web Locks being present, which is what makes
  it a guarantee rather than a browser-support matrix.
- A second tab that takes ownership (because the first was closed) continues
  from the stored save's revision and epoch, so it does not restart them.

## Open risks

| # | Risk |
| --- | --- |
| 1 | The 250 ms deadline distinguishes "lock is free" from "lock is held". On a pathologically loaded machine a free lock could take longer to acquire, and the tab would wrongly declare itself an observer -- failing safe (it refuses to write) but confusing. |
| 2 | Web Locks are per-origin, so two different profiles in one browser would contend for the same lock if profiles are ever added. The lock name includes the profile id to make that a one-line fix rather than a redesign. |
| 3 | Browser tests cover two pages in one Playwright context. Two separate browser windows, or two devices sharing storage through a sync service, are not tested and the latter is not supportable at all. |
