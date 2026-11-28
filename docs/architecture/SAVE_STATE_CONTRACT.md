# Save State Contract

**Milestone:** M1 (definition only — **the persistence system is not
implemented**, and M1 section 17 says not to implement it)
**Status:** contract defined; implementation is the next milestone
**Purpose:** so that when persistence is built, a save written today still
means what it said, and a save that cannot be trusted is detected rather than
loaded.

The owner's M1 feedback is the reason this exists at all: *"persistent saving
is necessary so the player can return to the pilgrimage over an extended
period."* A 1,000,000 km journey at 100 m/s is about **2,778 hours of active
travel**. Nobody plays that in one sitting, so the save is not a convenience
feature — it is the only way the journey can happen.

---

## 1. The one thing that must not happen

> **A save must never silently load into a materially different world.**

A save records a route position. A route position is only meaningful relative
to a particular generated road. If the generator changes and the save does not
know, the player is placed at "kilometre 412,336" on a road where kilometre
412,336 is somewhere else — possibly in mid-air, possibly inside a hairpin they
cannot survive, possibly 40 km from the formation they remember.

That failure is silent by nature, which is what makes it serious. The contract
below is built around detecting it.

---

## 2. World identity

```
worldIdentityHash(worldSeed, generationVersion, routeConfig)
```

A 64-bit hash of **the inputs that determine the geometry**, not of the
generated output:

| Input | Why it is in the hash |
| --- | --- |
| `worldSeed` | different seed, different road |
| `WORLD_GENERATION_VERSION` | bumped whenever the generator's output changes for a given seed |
| `chunkLengthMetres` | the station-to-chunk mapping, and therefore every formation cell boundary |
| `sampleSpacingMetres` | the collision sample table |
| `roadWidthMetres` | half-width bounds, and every shortcut gap derived from it |
| `roadThicknessMetres` | overpass clearance |
| `minimumCurveRadiusMetres` | reservation radii |
| `maximumGrade` | elevation profiles |

Deliberately **not** a hash of the manifest file's bytes. Anchor positions in
the manifest carry accumulated floating-point error, so a harmless change to
the integrator — a different summation order, a compiler difference — would
change every byte and invalidate every save without the geometry having moved.
Hashing the inputs means the identity changes exactly when the road does.

The current identity is printed by `npm run validate:route` and shown in the
developer panel.

---

## 3. The save record

Field names are the contract. Units are in the names, per the project's
conventions.

```ts
interface SaveStateV1 {
  // ---- identity and compatibility ------------------------------------
  saveSchemaVersion: 1;
  worldGenerationVersion: number;   // WORLD_GENERATION_VERSION at write time
  worldSeed: string;
  worldIdentityHash: string;        // section 2
  routeManifestIdentity: string;    // the manifest's contentHash
  writtenAtIso: string;             // for the player's benefit, not for logic

  // ---- where the player is -------------------------------------------
  attemptId: string;                // identifies the current attempt
  routePositionMetres: number;      // authoritative, Float64, 0..1e9
  lateralMetres: number;            // signed offset from the centreline
  headingOffsetRadians: number;     // relative to the road tangent
  // Movement state is restored as REST, deliberately: see section 5.
  grounded: true;

  // ---- what survives a fall (R08) ------------------------------------
  experienceMetres: number;
  maxRunSpeedMetresPerSecond: number;   // derived, stored for verification
  eligibleRunningMetres: number;

  // ---- lifetime statistics -------------------------------------------
  furthestRoutePositionMetres: number;
  actualMovementMetres: number;
  lifetimeRunningMetres: number;
  fallCount: number;
  attemptCount: number;

  // ---- shortcut statistics (ADR-0008) --------------------------------
  bypassedForwardMetres: number;
  bypassedBackwardMetres: number;
  crossSectionJumps: number;
  failedJumps: number;
  successfulLandings: number;

  // ---- placeholders, so later milestones do not need a schema bump ---
  questState: Record<string, never>;      // M8, Princess Snake
  completionState: Record<string, never>; // M9, King Kai's planet
}
```

### Why movement state is not saved

`speedMetresPerSecond`, `verticalSpeedMetresPerSecond` and the whole airborne
block are **absent on purpose**. A save taken mid-flight would restore a
character in mid-air over geometry that has to be re-queried, and a save taken
at 100 m/s would restore a player instantly moving at 100 m/s into a corner
they have not seen yet. Loading places the character at rest, grounded, on the
centreline side they were on. The journey position is preserved exactly; the
momentum is not, and losing it costs the player a few seconds of acceleration.

This also removes a whole class of exploit: a save cannot be used to carry
velocity, and reloading cannot be used to undo a fall mid-flight, because a
fall resets before any save point is reachable.

---

## 4. How a position reconstructs the same physical location

A route position is restored as follows, and every step is already implemented
and tested:

1. `chunkIndex = floor(routePositionMetres / chunkLengthMetres)` — O(1)
   (ADR-0002).
2. The chunk's geometry is regenerated from `(worldSeed, chunkIndex)` — a pure
   function, byte-identical to any previous generation of the same chunk
   (asserted in `tests/unit/routeGeneration.test.ts`).
3. The formation and region come from the same station by division
   (`Formations.formationForStation`), so the surrounding road is the same road.
4. The floating origin is anchored on that chunk, and the player's local
   position follows from `(station, lateral, height)` — the curvilinear chart
   (ADR-0004).
5. The proximity table supplies the non-adjacent road near that chunk, so
   cross-section collision is identical to the pre-save session.

What this does **not** depend on: any accumulated state, any absolute
position, any previously visited chunk, or the order in which anything was
generated. That is the property ADR-0001 and ADR-0002 bought, and it is what
makes a save a single number plus its identity.

---

## 5. Load behaviour

| Condition | Behaviour |
| --- | --- |
| identity matches | load normally |
| `saveSchemaVersion` newer than this build understands | refuse, explain, do not modify the save |
| `worldIdentityHash` differs | **refuse to load silently.** Offer the player an explicit choice (see below) |
| `routeManifestIdentity` differs but world identity matches | load, and disable cross-section collision until a matching manifest is present. The road is the same; only the proximity table is unverified |
| `routePositionMetres` outside `[0, 1e9]` | clamp, and record that it was clamped |
| any numeric field NaN or missing | refuse, rather than guessing a zero |

### When the world identity differs

Three options, and the player picks:

1. **Keep the save, do not load.** Default. The save is left untouched so an
   older build can still read it.
2. **Restart the journey, keep the training.** `routePositionMetres` goes to
   zero, `experienceMetres` and the lifetime statistics are preserved. This is
   exactly the R07/R08 split that a fall already performs, which is why it is
   the natural answer: the journey is invalidated, the training is not.
3. **Keep the position anyway.** Explicitly marked unsafe, offered only because
   a player 400,000 km in will want it. The save is flagged as migrated and the
   HUD says so.

Option 2 is the recommended default once persistence exists, and it is
recommended precisely because it reuses a rule the player already understands.

---

## 6. Preserving saves across a generator revision

This is the hard part and it is not solved; it is scoped. Three strategies, in
increasing order of cost:

| Strategy | What it preserves | Cost |
| --- | --- | --- |
| **Identity-only** (M2) | nothing across a revision; detects the mismatch and offers the three options above | none beyond the hash |
| **Fraction-preserving migration** | the player's *proportion* of the journey, mapped onto the new route: `newPosition = oldPosition` works already, because the route length is fixed at exactly 1,000,000 km and the station-to-chunk mapping is fixed by `chunkLengthMetres`. What changes is the *shape* at that station | low, but the player arrives somewhere unfamiliar |
| **Generation-version pinning** | the exact road, by keeping old generator versions in the build and generating the player's world with the version their save names | high: every generator version must be kept working forever, and the manifest for each must ship |

**Recommendation for M2:** identity-only detection plus the three-option
prompt, and a commitment to bumping `WORLD_GENERATION_VERSION` as rarely as
possible once the first public build exists. Fraction-preserving migration is
cheap to add later and does not need to be decided now.

The thing to avoid is the fourth strategy, which is what happens by default if
nobody decides: loading the save anyway and hoping. The identity hash exists so
that this cannot happen by accident.

---

## 7. What is deliberately not in the contract

- **No save of the generated geometry.** The road is a function of the seed;
  storing it would be both enormous and a second source of truth.
- **No save slots, autosave cadence, cloud sync, or save file format.** Those
  are M2 implementation decisions, not contract.
- **No compression or encoding choice.** The record above is a shape, not a
  file format.
- **No anti-tamper.** Single-player; a player editing their own save is their
  business. The identity hash is a correctness check, not a security measure,
  and FNV-1a is chosen accordingly.

---

## 8. Readiness assessment

| Requirement | State |
| --- | --- |
| Stable world identity | **present** — `worldIdentityHash`, asserted in tests |
| Manifest identity | **present** — `contentHash`, verified at load |
| Deterministic reconstruction from a station alone | **present** — O(1), asserted |
| Route length fixed, so a station means the same fraction | **present** — exactly 1e9 m, asserted |
| Serialization shape | **defined here**, not implemented |
| Load/refuse/migrate behaviour | **defined here**, not implemented |
| Attempt identity | **defined here**; `attemptCount` exists in the live state, `attemptId` does not yet |
| Quest and completion placeholders | **defined here** as empty records |

Nothing in M1 writes or reads a save. The two things M1 adds that persistence
needed are the world identity hash and the guarantee that a station alone is
enough to reconstruct a location — and both are tested.
