# ADR-0019: IndexedDB through the native API, with no dependency

Status: accepted
Date: 2026-11-29
Milestone: M1.3

## Context

M1.3 section 5 requires IndexedDB as the primary browser persistence mechanism
and asks for "an appropriately lightweight implementation using either the
native IndexedDB API or a justified small dependency".

The native API is callback-based and famously unpleasant: `open` with an
`onupgradeneeded` handler, transactions with `oncomplete`/`onerror`/`onabort`,
requests with their own `onsuccess`. The usual answer is a wrapper library.

What persistence actually needs here is small and known in advance:

- three object stores (the current save, bounded recovery copies, attempt
  history);
- two compound operations (a compare-and-swap write, and an atomic
  failure transaction);
- one query (attempt history by profile);
- quota and persistence reporting, which are a different API anyway
  (`navigator.storage`).

## Decision

**Use the native IndexedDB API directly, and add no dependency.**

`IndexedDbSaveRepository` wraps the callbacks in promises at the boundary, in
about three hundred lines including its comments, and implements the
`SaveRepository` interface that the rest of the system is written against.

Two consequences shaped the implementation:

- **The compare-and-swap lives inside the transaction.** The stored revision is
  read and the new record written in one `readwrite` transaction, with the
  decision made in the request's `onsuccess` callback rather than after an
  `await`. A wrapper that promisified each operation individually would make
  this harder rather than easier, because `await` between the read and the
  write is exactly what must not happen.
- **The interface, not the implementation, is what the tests target.**
  `InMemorySaveRepository` implements the same ordering rules and can be made
  to fail on demand, so the rules have 49 unit tests that run in milliseconds.
  The IndexedDB class is then only responsible for being IndexedDB, and the
  browser tests check that.

## Alternatives considered

| Approach | Why not |
| --- | --- |
| **`idb` (Jake Archibald's wrapper)** | The best of them, and still a dependency added to a project that currently has exactly one runtime dependency (`three`). It would remove perhaps forty lines of callback plumbing in exchange for a supply-chain surface, a version to track, and a second set of error semantics to learn. The judgement is that forty lines is cheaper than a dependency for the life of the project. |
| **`localStorage`** | Synchronous, string-only, and typically capped around 5 MB. The synchronicity is tempting — it would make close-time saving reliable — but it blocks the main thread during a write, which is exactly what section 10 forbids, and it is the storage most aggressively evicted. |
| **The File System Access API** | Real files, which a player could back up themselves. Requires a user gesture per session, is not available in every browser, and would make ordinary autosaving a permission prompt. Export already covers the "real file" need. |
| **A backend** | Forbidden by section 5, and it would turn a single-player pilgrimage into an account. |
| **Writing both IndexedDB and `localStorage`** | Two sources of truth, two ordering rules, and a new failure mode where they disagree. The recovery copies already cover "the newest record is unreadable". |

## Consequences

- No new dependency. The project still has one runtime dependency.
- The callback plumbing is in one file and is the only place that knows
  IndexedDB exists. Everything upstream talks to `SaveRepository`.
- Error classification is explicit: `QuotaExceededError`, `AbortError`,
  `VersionError`, `InvalidStateError` and `SecurityError` each map to a
  rejection the UI can explain, rather than to a generic failure.
- A second tab upgrading the database closes this connection
  (`onversionchange`) rather than blocking the upgrade indefinitely. The next
  operation reopens.
- The database version is separate from the save schema version, deliberately:
  one describes the stores and the other describes a record, and conflating
  them would mean every schema change forced a database upgrade.

## Open risks

| # | Risk |
| --- | --- |
| 1 | The native API's error paths are easy to get subtly wrong -- `onabort` after a handler has already decided to commit is the one that caught me, and it is handled by reporting the abort rather than the intended commit. Other paths may be less well covered. |
| 2 | Browser tests exercise one browser (headless Chromium). Firefox and Safari have historically differed in IndexedDB behaviour under storage pressure and in private browsing. |
| 3 | No dependency also means no upstream fixing bugs in this plumbing. |
