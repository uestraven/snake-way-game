# Persistence

**Milestone:** M1.3
**Status:** implemented; human validation pending
**Scope:** what is saved, where it lives, when it is written, and every
guarantee the system does and does not make.

Companion documents: `SAVE_STATE_CONTRACT.md` (the schema, field by field),
`ATTEMPT_LIFECYCLE.md` (failure transactions and crash consistency),
`SAVE_COMPATIBILITY.md` (world identity and migration),
`docs/evidence/persistence.txt` (measurements).

---

## 1. What the system is for

A pilgrimage of 1,000,000 km takes, at the measured progression curve, about
1,194 hours of active travel. That is not a session; it is a commitment
measured in months or years. Persistence is what makes it attemptable at all.

It is **not** a checkpoint system, a recovery mechanic, or a source of
progression. Section 1 of the brief is explicit, and the design follows:

- saving records consequences, it does not soften them;
- a finalised failure is final, and reloading does not undo it;
- nothing advances while the game is closed.

---

## 2. The authoritative-state audit

Everything in `GameState`, classified. This is the audit section 4 asks for,
and it is the reason the schema contains what it contains.

### Authoritative — saved

| Field | Why it cannot be recomputed |
| --- | --- |
| `stationMetres` | the journey. The one irreplaceable number |
| `stationCompensationMetres` | the Kahan residual. Part of the station's value, not an optimisation: dropping it reintroduces 131–299 m of drift over the route |
| `lateralMetres`, `headingOffsetRadians` | where on the road, and facing where |
| `speedMetresPerSecond`, `verticalSpeedMetresPerSecond` | momentum. Section 12 forbids clearing it just because the browser closed |
| `heightMetres`, `grounded`, `stationFrozen`, `movementState` | which chart the character is in |
| `sectionIndex` | which road section |
| `airborneCartesian`, `airPosition{X,Y,Z}`, `airVelocity{X,Y,Z}`, `airReferenceSurfaceY` | the airborne chart. Anchor-frame, so meaningless without the anchor |
| `takeoffSpeedMetresPerSecond` | bounds airborne thrust (D-20) |
| `takeoffStationMetres`, `takeoffSectionIndex`, `flightHorizontalMetres` | shortcut accounting for a flight in progress |
| `jumpHoldRemainingSeconds` | the variable-jump window |
| `runTargetMetresPerSecond` | a choice the player made |
| `staminaUnits` | simulation state. Refilling it on load would make saving a way to rest |
| `flying` | powered flight |
| the whole `DistanceLedger` | lifetime statistics, each a counter nothing can rederive |
| `progression.experienceMetres` | **the** permanent value (R08) |
| `progression.eligibleRunningMetres`, `attemptExperienceMetres` | ledgers |
| `tick`, `fallCount`, `attemptNumber` | counts of things that happened |
| the floating-origin **anchor** | see §3 |

### Derived — recomputed, never saved as authority

- `progression.maxRunSpeedMetresPerSecond`. A function of experience through
  the progression curve. Section 6 forbids storing it as the source of truth,
  and the reason is concrete: M1.1 and M1.2 each replaced the curve, and a
  save that had stored the derived speed would have kept a speed the new curve
  does not grant. There is a test that proves the recomputation by restoring
  under a deliberately different curve.
- Render poses, interpolation state, camera position, chunk meshes, the
  proximity index, every cached frame and bound.

### Transient — deliberately discarded

- **Held input and pending control events.** Cleared on load (section 12): a
  key the player is not holding must not still be held after a reload.
  `jumpArmed` is written as `true` for the same reason — a `false` would
  swallow their next press.
- `paused` is always restored as `true`. Section 12 requires the simulation to
  wait for an explicit resume.
- `attemptFailed` is never written and never restored as true (see
  `ATTEMPT_LIFECYCLE.md`).

### Developer-only — excluded by stopping saving

Test worlds, speed overrides, experience grants, stamina writes and
teleportation produce states that are not the result of play. Rather than
trying to un-pick them, the session **stops saving** the moment any of them
happens (section 21). It is one-way for the session; a reload starts clean
from the last legitimate save.

---

## 3. The anchor, and why it is the subtlest field

Airborne position and velocity are expressed in **anchor-frame** coordinates:
metres relative to the start frame of the floating origin's current chunk.
They are meaningless without knowing which chunk that was.

Chunk geometry is a pure function of `(seed, chunkIndex)` (ADR-0001,
ADR-0002), so saving the anchor reconstructs the frame *exactly* rather than
approximately — which is what makes the deterministic continuation test
(§23) come out bit-identical for a mid-jump save.

**What happens without it** is worth recording, because it is not a crash. A
test asserts the failure mode: an airborne save restored with the anchor left
at chunk 0 does not diverge numerically — the airborne integrator never
touches the anchor — but the *surface search* then looks for road near chunk 0,
finds some, and lands the character there. A save taken at kilometre 300,000
resumes below kilometre 10,000. **A silent relocation**, which section 8
forbids by name. It also makes every surface query pathologically slow
(measured: seven seconds for two and a half simulated seconds), which is a
useful diagnostic if it is ever seen in the wild.

---

## 4. Module boundaries

```
SaveSchema        the contract: types, versions, units
SaveChecksum      canonical serialisation + FNV-1a
SaveSerializer    GameState <-> SaveRecord. Pure. No storage, no browser
SaveValidator     hostile-input validation; every problem, not the first
SaveCompatibility world identity verdicts and the migration chain
SaveRepository    the storage CONTRACT plus the ordering rule, and an
                  in-memory implementation that can be made to fail
IndexedDbSaveRepository
                  the browser implementation: native API, no dependency
SaveManager       when to write, in what order, and what a failure means
SessionCoordinator binds the manager to the simulation's lifecycle
SessionOwnership  one writer per profile
SaveTransfer      export and import, and the older-backup comparison
```

The split that matters is **serialisation from storage**. Everything about
*what* a save contains and *whether it is valid* is pure data manipulation,
testable in milliseconds without a browser — which is what section 5 asks for
and is why the ordering rules have 49 unit tests rather than a browser suite.

The dependency arrow runs one way: persistence depends on the simulation, and
the simulation knows nothing about saving. `SessionCoordinator` is the only
module that touches both.

---

## 5. The snapshot boundary

Section 7 forbids a save that mixes a position from one step with a velocity
from another. Two mechanisms:

1. **`snapshotState` is synchronous and frozen.** It deep-copies the
   authoritative fields at a step boundary. Nothing it returns aliases live
   state, so an asynchronous write taking 50 ms cannot observe a
   half-advanced simulation. Measured cost: **0.5 µs**, which is 0.003% of a
   60 Hz frame, once every five seconds.
2. **It is called from `afterFrame`, not from the step callback.** The
   coordinator runs after `loop.advance` has finished its fixed steps and
   before rendering. Calling it inside the step callback would place it
   between two steps, which is precisely the hazard.

The revision is *not* assigned at snapshot time. It is stamped when the write
starts, because two saves queued without awaiting would otherwise both claim
the same revision and the second would be rejected as stale — measured, with
three un-awaited saves committing only the first.

---

## 6. When saves happen

| Trigger | Behaviour |
| --- | --- |
| Autosave | every **5 seconds of simulated time**. Not wall-clock: a suspended tab advances it by nothing, because the loop discards pending time rather than catching up |
| Manual save | pause menu → Save. Awaited, and reports the committed outcome |
| Save and quit | saves, drains the queue, and only then returns to the main menu. If the save fails it says so and **keeps the session** |
| Attempt failure | a transaction, before any autosave can run (see `ATTEMPT_LIFECYCLE.md`) |
| Page hidden / `pagehide` | best-effort, and described as such |

### The rollback window

- **Ordinary operation: zero.** Save-and-quit awaits the commit.
- **Unexpected termination:** at most one autosave interval of simulated time
  plus the write in flight. Five seconds is 1.5 km at the 300 m/s ceiling and
  500 m at a typical earned 100 m/s.
- **A failed attempt that has not reached storage** is the case that matters
  more than distance, and it has its own section in `ATTEMPT_LIFECYCLE.md`.

### An import is the one write exempt from the ordering rule

`replaceProfile` writes unconditionally, inside one transaction, without the
compare-and-swap every other write goes through. That is deliberate: the
ordering rule exists to stop a *stale writer* clobbering newer state, and a
confirmed import is not a stale writer — it is the player deciding, with the
cost quantified in front of them, that the older state is the one they want.
Forging a newer revision for the imported record would have been the
alternative, and it would have made the record lie about its own history.

The exemption only holds because the import also **ends the live session**: the
game pauses, queued writes are drained, and the session stops being treated as
the current journey before the replace runs. Without that, the ending session
both out-ranks the restored record on the next autosave and keeps being
reported as the save to continue from. Both happened; see `M1_3.md` D-27.

### Why close-time persistence is not promised

`visibilitychange` to `hidden` and `pagehide` are the last reliably delivered
events, and an IndexedDB transaction is asynchronous. The browser may
terminate the process before it commits. So the page-hide save is explicitly
**best-effort**, and section 11's instruction not to claim guaranteed
close-time persistence is honoured by not claiming it.

---

## 7. Measurements

From `npm run report:persistence`:

| | |
| --- | --- |
| Save size, new pilgrimage | 1,775 bytes |
| Save size, worst case | 1,947 bytes |
| Snapshot (on the main thread) | 0.5 µs median, 1.6 µs p99 |
| Capture incl. checksum | 46.5 µs median |
| Validation | 54.4 µs median |
| Restore into live state | 1.4 µs median |
| Whole write path (in-memory) | 63 µs per save |
| Storage per profile | 1.9 kB after 500 saves |
| Recovery copies | bounded at 3 |
| Attempt-history entry | 338 bytes |

**A save does not grow with the journey.** It is a flat record of about sixty
fields; nothing in it is a list of where the player has been. That is the
property section 22 is really asking about, and it is structural rather than a
tuning choice. The only part that grows is the attempt history, at 338 bytes
per failed attempt — a thousand failures is 330 kB.

The IndexedDB transaction duration is measured in the browser instead, and
reported in `docs/milestones/M1_3.md` labelled as a browser measurement.

---

## 8. Browser storage, honestly

Section 18 asks for this to be stated without overclaiming.

- Saves live in **IndexedDB, in one browser, on one device.** Clearing site
  data, private browsing, storage eviction under pressure, or moving to
  another browser loses access to them.
- `navigator.storage.persisted()` is reported where available, and
  `persist()` can be requested from Save management. A granted request means
  the browser has agreed not to evict the data. A declined one is reported as
  declined.
- `navigator.storage.estimate()` supplies usage and quota where the browser
  reports them, and "unknown" where it does not.
- **Nothing here is permanent.** The save-management screen says so every time
  it is opened, and recommends periodic exports.

Handled failures: IndexedDB unavailable, quota exceeded, permission denied,
transaction aborted, database version conflict (another tab upgrading), and a
database that is temporarily inaccessible. Each maps to a `WriteRejection` the
UI can explain. If storage is unavailable the session falls back to an
in-memory repository and the main menu says that progress will be lost — an
unsaved session is never presented as persistent.

---

## 9. What this system does not claim

1. **Not tamper-proof.** The checksum detects corruption, not editing. A
   player who edits their own save and recomputes the checksum will be
   believed, and in a local single-player game that is their business.
2. **Not crash-proof.** Data that has not reached durable storage is lost if
   the process dies. The window is bounded and documented.
3. **Not guaranteed by the browser.** See §8.
4. **Not able to prevent rollback by file.** A player who keeps an exported
   backup can restore it, including one that predates a failed attempt.
   Section 17 is clear-eyed about this: preventing it would need an external
   authority the game does not have. What *is* guaranteed is that it never
   happens by accident — an import is never automatic, is always confirmed,
   and says plainly when the backup is older and what it costs.
5. **Not a second tab's problem.** Only one session owns writes. The
   mechanisms are in `ATTEMPT_LIFECYCLE.md` §5.
