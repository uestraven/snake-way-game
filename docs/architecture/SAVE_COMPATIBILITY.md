# Save Compatibility

**Milestone:** M1.3
**Status:** implemented; human validation pending
**Scope:** how a save is bound to its world, the three categories of update, the
migration mechanism, and what happens when a save cannot be loaded.

---

## 1. A save is a number plus an identity

The authoritative content of a save is a **station**: a number of metres along
Snake Way. That number only means a place because the road is a pure function
of its inputs:

```
road geometry = f(worldSeed, generationVersion, routeConfig)
```

`worldIdentityHash` is FNV-1a over exactly those inputs — the seed, the
generation version, the chunk length, the sample spacing, the road width and
thickness, the minimum curve radius and the maximum grade. Two builds that
agree on that hash generate the same road, so a station means the same place in
both.

The current world, verified against the repository rather than taken from a
brief:

| | |
| --- | --- |
| Generation version | **4** |
| Seed | **`snake-way-0006`** |
| World identity | **`a027a568c1923e4e`** |
| Manifest identity | **`a027a568c1923e4e`** |

### Why the manifest identity is separate, and weaker

The manifest is a **derived index**: proximity pairs and absolute-position
anchors computed *from* the geometry. A manifest mismatch with a matching world
identity means the index was rebuilt, not that the road moved — the road is
the generator's output and the generator is pinned by the world identity.

So a manifest difference is **reported and not acted on**. Treating it as fatal
would invalidate every save whenever the manifest is regenerated, which happens
for reasons that do not touch the road. A save written before the manifest
finishes loading carries an empty manifest identity, and that is treated the
same way.

---

## 2. Three categories of update

### Compatible gameplay or presentation update

New artwork, UI changes, audio, compatible movement refinements. The save
schema and the world identity are unchanged, so saves load normally.

**This is the category M2's deferred gameplay work should aim for.** Jump
height, flight controls and stamina balance are all parameters, not geometry:
changing them does not change the road, so a save keeps meaning. The one to
avoid is a change to the terrain generator, which is the third category.

### Save schema update

The schema version is bumped and a migration is registered. The mechanism:

```ts
export const MIGRATIONS: readonly Migration[] = [];   // empty at version 1
```

`migrateSaveRecord` walks the chain from the save's version to the current one,
applying each step. Three properties are deliberate:

- the **original is never mutated** — the record is cloned first;
- the **stored save is not overwritten until the migrated record has been
  validated and committed** (section 9's explicit requirement), so a migration
  that produces something invalid leaves the player's save intact;
- a **missing migration is an error, not a guess**. A version with no
  registered step is refused with a reason.

The chain is empty today and that is not a stub. Shipping the mechanism with
the first schema is the cheapest moment to get it right, and it means version 2
is a data change rather than an architecture change.

### Incompatible world-generation update

The world identity differs. The save is **refused, explained, retained, and
offered for export**:

- **not relocated.** Section 9 forbids moving the player automatically, and the
  reason is concrete: the station still exists but now names different road.
  A player who left a straightaway at kilometre 412,006 would resume into
  whatever the new generator puts there — possibly a hairpin, possibly a
  200 m drop.
- **not loaded silently.** The main menu shows the explanation instead of a
  Continue button.
- **not deleted.** The save stays in storage and Save management can export it.

The message is written for the player, not for a log:

> This save was made on a different Snake Way. The road has been regenerated
> since, so the saved position no longer describes the same place. Your save
> has been kept and can be exported.

#### The migration that is NOT implemented

A future migration could preserve permanent experience and restart the current
attempt, which would let a player keep their 412,006 km of running experience
and begin again at kilometre zero on the new road. Section 9 permits that **only
with explicit player authorisation and an implemented compatibility policy**,
and explicitly forbids performing it during M1.3. It is not implemented, and
nothing in the code approximates it.

Sketch, for whoever builds it: the experience is already the only authoritative
progression value and is already independent of geometry, so the migration is a
new save with the old `experienceMetres`, a fresh attempt at station zero, and
the new world identity. The hard part is not the code; it is the consent flow
and deciding what happens to the attempt history.

### A newer schema than this build understands

Refused rather than partially honoured. A newer save may contain fields this
build cannot see, and loading it would silently drop them on the next write.
Retained and exportable, like an incompatible world.

---

## 3. Load sequence

From `main.ts`, in order:

1. **Check storage availability.** If IndexedDB is unavailable, fall back to an
   in-memory repository and tell the player progress will not be kept
   (section 18).
2. **Read the stored record and its recovery copies.**
3. **Validate** the current record. If it fails, try each recovery copy in turn,
   newest first, and tell the player a recovery was used.
4. **Assess compatibility.** World mismatch or too-new schema → retain and
   explain. Older schema → migrate, re-validate, and use the migrated record.
5. **Summarise** in the main menu: route position, percentage of Snake Way,
   lifetime running, attempt number, last save time.
6. On Continue: **restore the state**, **restore the anchor** (without which an
   airborne save silently relocates — see `PERSISTENCE.md` §3), adopt the
   save's revision and epoch, clear held input, and **remain paused** until the
   player resumes.

If nothing is usable, the save is retained and the menu says why. Section 15:
never silently delete an unrecoverable save.

---

## 4. Adopting the save's bookkeeping

A loaded session continues the save's `revision` and `attemptEpoch` rather than
restarting them. Restarting is the defect this avoids: a fresh session writing
revision 1 against a stored revision 40 would be rejected forever, and one
writing epoch 0 against a stored epoch 3 would be a superseded-epoch write on
every autosave. There is a test.

---

## 5. Export and import compatibility

An exported file carries the full world identity, so it can be checked on
import against the running build. The checks are the same as for a stored save,
in the same order, with one difference: **an import is not subject to the
ordering rule.** It is an explicit decision by the player to replace what is
stored, possibly with something older, and the confirmation happens in the UI
rather than in the repository.

The file is **independently validatable**: the checksum is over the record's
canonical (key-sorted) form, so a third party — or a future version of this
game — can verify it without running anything. The checksum deliberately does
*not* cover the whole file, so two exports of the same save at different times
are recognisably the same save.
