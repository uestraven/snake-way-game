# Save State Contract

**Milestone:** specified in M1, extended in M1.1 and M1.2, **implemented in
M1.3**
**Status:** implemented; human validation pending
**Scope:** the authoritative shape of a save, field by field.

> **M1.3: this document is no longer a plan.** The schema is implemented in
> `src/persistence/SaveSchema.ts`, which is now the authority — the types are
> the contract and this document describes them. Where the two disagree, the
> code is right and this file is stale.
>
> What changed from the specification below, and why, is in
> `docs/architecture/PERSISTENCE.md` §2. The three additions worth knowing
> here:
>
> - **the floating-origin anchor** is part of the record. Airborne position and
>   velocity are anchor-frame, so a save without it silently relocates an
>   airborne character (`PERSISTENCE.md` §3);
> - **`attemptEpoch` and `revision`** order every write, and the epoch is what
>   makes a finalised failure final (ADR-0020);
> - **`attemptId`, `startTick`** and the attempt-history store, which the
>   journal and the failure transaction both need.
>
> The resume-state policy below said a save is always written from a safe
> grounded state. **That changed in M1.3 and the change is deliberate:** section
> 12 requires airborne, flight and falling states to be restored as they were,
> so the schema carries the full airborne chart and the restore puts the
> character back in mid-air, still descending, paused until they resume. The
> old policy would have been a safety teleport, which section 12 forbids.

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
  sectionIndex: 0;                  // see "resume state" below
  lateralMetres: number;            // signed offset from the centreline
  headingOffsetRadians: number;     // relative to the road tangent
  // Movement state is restored as REST, deliberately: see section 5.
  grounded: true;

  // ---- what survives a fall (R08) ------------------------------------
  // `experienceMetres` is AUTHORITATIVE. Everything else here is derived from
  // it and stored only so a load can verify the derivation still agrees --
  // M1.1 §10 requires authoritative experience to be kept separately from
  // derived physical attributes, and the reason is concrete: M1.1 replaced the
  // progression curve wholesale, and a save that had stored only the derived
  // speed would have silently kept a speed the new curve does not grant.
  experienceMetres: number;
  maxRunSpeedMetresPerSecond: number;   // DERIVED; recomputed on load
  eligibleRunningMetres: number;

  // ---- player settings and selections (M1.1) --------------------------
  /**
   * The selected running-speed target (§9). Zero means "use the maximum".
   * Saved because it is a choice the player made, not a derived value, and
   * losing it on every load would make the control feel broken.
   */
  runTargetMetresPerSecond: number;
  /** Player-facing steering sensitivity multiplier (§8). A setting, not state. */
  playerSteeringSensitivity: number;

  // ---- stamina and flight (M1.2 sections 13, 14, 23) ------------------
  /**
   * Stamina at the moment of writing, 0..maximum.
   *
   * Saved rather than refilled, because stamina is simulation state and a save
   * that refilled it would make saving a way to rest. The resume state is at
   * REST on the road (below), so the bar begins recovering the moment the
   * player loads -- which is the same thing that happens if they stand still,
   * and therefore not an exploit.
   */
  staminaUnits: number;
  /**
   * NOT SAVED, and the field is listed to say so: `flying`.
   *
   * A resume always lands grounded and not flying. Restoring powered flight
   * would mean restoring an airborne Cartesian position, a velocity vector and
   * a reference surface, and then hoping the character is somewhere survivable
   * -- see the resume-state discussion below. A player who saves mid-flight
   * resumes on the road, which loses them a few seconds of flight and nothing
   * else.
   */
  // flying: never written.
  /**
   * NOT SAVED either: `attemptFailed`.
   *
   * This is the field a careless resume policy would use to rescue a finalised
   * failure, so it is excluded deliberately. A save is only ever written from
   * a safe grounded state (section 5), and a finalised failure is not one: the
   * attempt has already reset to kilometre zero by the time anything could be
   * written. There is no representable save in which the flag would be true.
   */
  // attemptFailed: never written.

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

### Resume state: grounded only, and why (M1.1 §19)

M1.1 §19 asks for "valid grounded and airborne resume-state requirements" and
for fall-state persistence requirements. The answer to all three is the same,
and it is a restriction rather than a feature:

| State at save time | What is recorded |
| --- | --- |
| **grounded, on section 0** | position, lateral, heading. Resumes exactly. |
| **airborne** | **not saveable.** A save is refused while the character is off the ground. |
| **falling / mid-reset** | **not saveable.** The attempt is resolving; there is no stable position to record. |
| **on a branch section** (a palace spur, M8) | **not saveable** in M1.2. `sectionIndex` is fixed at 0 in the schema so this cannot be recorded by accident. |

Refusing rather than reconstructing is deliberate. An airborne resume would
have to restore a Cartesian position, a velocity, a reference surface height
and a frozen station, then re-derive which surfaces are nearby — and M1.1's own
collision work (defect D-17) is a demonstration that airborne state is the
fragile part of this physics. A grounded save needs one number and a chart that
is exact by construction.

The practical consequence for M1.2: **autosave on a stable grounded frame**,
not on a timer. If the player quits mid-jump, the last stable point is what
they resume from — which costs them a few seconds of road and cannot corrupt
anything.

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

> **M1.2 verdict: ready in shape, not ready in stability.** Every field the
> brief's section 23 lists is specified and every rule it asks for is decided.
> What is not settled is the WORLD: the terrain distribution, the speed
> ceiling, the progression anchors and the stamina and flight values are all
> experimental and awaiting the owner. Three of those four change the identity
> hash or the curve a save's experience maps through. Building persistence
> before the owner has played M1.2 would mean building it against a world that
> is about to move.
>
> The recommendation is therefore: **get the playtest answers first, then
> M1.3.** The contract below does not need to change for that to happen.

| Requirement | State |
| --- | --- |
| Stamina | **specified** — saved as simulation state, resumes at rest and recovers normally (M1.2 §23) |
| Powered flight state | **specified as EXCLUDED** — a resume is always grounded and not flying, so there is no airborne velocity vector to restore and no chance of resuming inside geometry |
| Finalised failure | **specified as EXCLUDED, deliberately** — `attemptFailed` is never written, and no save can be taken while it is true, so no resume policy can accidentally rescue a failed attempt (the brief's explicit warning) |
| Stable world identity | **present** — `worldIdentityHash`, asserted in tests. **Changed again in M1.2**: generation version 4, identity `a027a568c1923e4e`. No M1 or M1.1 save would load. Nothing is lost, because no saves exist yet — and M1.2 is now the last milestone where that is free, which was also said of M1.1. The terrain is still experimental, so one more invalidating change is likely before persistence lands. |
| Manifest identity | **present** — `contentHash`, verified at load |
| Deterministic reconstruction from a station alone | **present** — O(1), asserted |
| Route length fixed, so a station means the same fraction | **present** — exactly 1e9 m, asserted |
| Serialization shape | **defined here**, not implemented |
| Load/refuse/migrate behaviour | **defined here**, not implemented |
| Attempt identity | **defined here**; `attemptCount` exists in the live state, `attemptId` does not yet |
| Quest and completion placeholders | **defined here** as empty records |

Nothing in M1 or M1.1 writes or reads a save. What M1 added was the world
identity hash and the guarantee that a station alone reconstructs a location.
What M1.1 adds:

- **progression is derivable from experience alone.** The anchor curve is a
  pure function of lifetime eligible running distance, so a save needs the
  distance and nothing else; the speed is recomputed. This is what makes a
  curve change survivable: the player keeps their kilometres and gets whatever
  the current curve grants for them.
- **the resume-state restriction above**, which bounds what M1.2 has to
  implement to "grounded on section 0" and makes the rest explicitly out of
  scope rather than undefined.
- **two player selections to persist** (speed target, steering sensitivity),
  both settings rather than simulation state.

### The one thing M1.2 must not do

Autosave frequently enough to turn a fall into a reload. R07 is that falling
resets the journey to kilometre zero, and R08 is that the training survives. A
save written just before a fall, reloaded after it, converts the approved
failure rule into an inconvenience. The save point has to be coarse enough —
or explicitly not restorable mid-attempt — that the fall still costs the
journey. That is a design decision for M1.2 and it needs the owner's answer,
because it is the difference between a pilgrimage and a checkpoint race.
