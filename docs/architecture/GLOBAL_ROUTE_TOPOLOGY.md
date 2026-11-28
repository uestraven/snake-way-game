# Global Route Topology

**Milestone:** M1 (superseding the M0.2 analysis below)
**Status:** **implemented.** The architecture this document proposed in M0.2
exists, with two substantive departures from the proposal, recorded in section 0.
**Scope:** what the production route needs, what was built, and what the
measurements say.

---

## 0. M1 outcome

M0.2 proposed a route manifest plus a general spatial index, and listed six
pieces of work (section 5 below). All six are done, and two of them came out
differently from the proposal:

| M0.2 proposal | What was built | Why it changed |
| --- | --- | --- |
| manifest at a 1,000 km stride, ~31 kB | **100 km stride, 10,000 anchors** | The walk cost is dominated by chunk *generation* (0.71 ms/chunk), so a 1,000 km stride means regenerating up to 499 chunks — ~350 ms — to answer one position query, against ~35 ms at 100 km. The anchors are a rounding error next to the proximity table, so the stride was chosen for query cost rather than file size. |
| a hash grid over 500,000 chunk AABBs, shipped | **grid built offline only; a proximity TABLE ships** | The runtime never asks "what is near this arbitrary point". It asks "what else is near the chunk I am on", which is a lookup keyed by chunk index. The grid is still built, inside the builder, to *find* the pairs. |
| "classify offline, then eliminate intersections by constraining the generator" | **made intersection unrepresentable instead** | Constraining the curvature budget reduces self-intersection without eliminating it, and the M0.2 note correctly said this "needs measuring, not assuming". Measuring it showed the real cause was that nothing bounded the route's heading at all. ADR-0010's macro trunk fixes that structurally: formations turn a net zero and the trunk heading is a bounded closed form, so every cell advances along the trunk axis and distant cells are necessarily distant in space. |

Measured on the full route, with the committed manifest: see
`docs/evidence/manifest-build.txt` and `docs/evidence/route-validation.txt`.
The M0.2 figure of "~6,000 intersections" was an **extrapolation from a 1,000 km
sample** and should not be quoted as a full-route measurement; the full-route
number is in the evidence files.

The tension M0.2 identified — "reducing the curvature budget to remove
intersections also removes the natural hairpins that make shortcuts
interesting" — was resolved the way that note suggested: shortcuts are
**authored content** now, placed deliberately by shortcut-bearing formation
types, not emergent geometry. Tight formations are deliberately kept out of
jump range, which is what keeps the pilgrimage from becoming a ladder.

---

## 0.1 The M0.2 analysis, retained

Everything below is the M0.2 document, unchanged. It is kept because its
costings are what the M1 decisions were made against, and because its endpoint
investigation (section 2) is still the record of that defect.

---

## 1. Why this got harder

M0.1 found that the generated route **passes through itself** — about 6 times
per 1,000 km, roughly 6,000 times over the full route — and recorded it as a
defect to fix in M1.

M0.2 changes what "fix" means. Cross-section jumping makes *deliberate*
proximity between non-adjacent parts of the road a **gameplay feature**: the
hairpin shortcut in the jump laboratory only exists because two legs of the
same road lie 46 m apart. So the production generator can no longer simply
avoid proximity. It has to distinguish:

| | |
|---|---|
| **Unintended intersection** | two parts of the road occupy the same space. Visibly broken. Must not happen. |
| **Intentional proximity** | two parts of the road come close enough to jump between, and do not overlap. A feature. Must be placed deliberately and reproducibly. |
| **Incidental proximity** | two parts come close by accident without overlapping. Harmless but should be known about, because a player will find it and try to jump it. |

These are three different things and the generator currently produces all
three by accident and none on purpose.

---

## 2. The endpoint investigation (M0.2 §9)

The owner reported that "what appeared to be the beginning of Snake Way was
visible from the endpoint". The brief lists six candidate causes and says not
to claim one without verification. Both halves of the question were measured.

### 2.1 Where the endpoint actually is

`scripts/endpoint-investigation.ts` walks all 500,000 chunks by dead reckoning
(287 s) and records a sparse absolute-frame manifest.
Evidence: `docs/evidence/endpoint-investigation.txt`.

| | |
|---|---|
| Endpoint position | (418,760, −68,081, −656,699) m, yaw 104,902° |
| Straight line from the start | **781.8 km** |
| Tortuosity | 1,279× (1,000,000 km of road inside a 782 km straight line) |
| Bounding box | 1,563 km × 90 km × 1,602 km |
| Closest approach between the first 40 and last 40 chunks | **778.4 km** |
| Camera far plane at rest | 4,000 m |

**The literal beginning of Snake Way is 778 km from the endpoint — roughly 195
times the camera's far plane. It cannot be seen from there.** So the report is
not explained by route wrapping, and not by the start being nearby.

The same walk did find that station 978,250 km passes within **192 m** of the
endpoint region. That is real unintended proximity — but the renderer only
draws chunks in `[anchor − 1, anchor + 2]`, so a chunk 21,750 km away on the
route is never drawn. It cannot be what was seen either.

### 2.2 What is actually rendered there

`scripts/endpoint-window.ts` examines exactly the drawn window.
Evidence: `docs/evidence/endpoint-window.txt`.

| Location | Chunks drawn | Yaw drawn | Closest two strands ≥500 m apart in station |
|---|---|---|---|
| **endpoint (1,000,000 km)** | 499,998–499,999 | 366° | **222.7 m** |
| one chunk earlier | 499,997–499,999 | 506° | **42.0 m** |
| start (station 0) | 0–2 | 439° | 348.2 m |
| mid route (500,000 km) | 249,999–250,002 | 412° | 447.7 m |

**Verified cause: the road doubles back on itself inside the rendered window.**
Four kilometres of road winds through 366–506° in a space under 1.9 km across,
so two strands of Snake Way — 4 km apart along the route — lie 42–223 m apart
in space, both well inside the 4 km far plane and both drawn.

What the owner saw was **another part of Snake Way, a few kilometres earlier on
the route**, which looked like "the beginning" because there is nothing to
distinguish one stretch of placeholder road from another.

| Candidate cause from the brief | Verdict |
|---|---|
| Actual route overlap | **Not at the endpoint** (closest strands 223 m apart, no overlap). Overlap does occur elsewhere — ~6,000 times — but not here. |
| Local chunk reconstruction | Ruled out. Chunk geometry is a pure hash of (seed, index) and is byte-identical in isolation (ADR-0002, asserted). |
| Coordinate-frame inconsistency | Ruled out. Frames compose and invert to the identity within 1e-7 m (asserted), and the window analysis uses the same composition the renderer does. |
| Incorrect chunk wrapping | Ruled out. `clampChunkIndex` prevents any index past the last chunk, and the window analysis confirms only chunks 499,998–499,999 are drawn. |
| Rendering artifact | Ruled out. The two strands are genuine distinct geometry at computed positions. |
| **Unintended proximity to another route section** | **CONFIRMED** — and it is proximity to a *nearby* part of the route (4 km away along it), not a distant one. |

What is **not** verified: exactly which strand the owner looked at. The
explanation is established; the specific sighting is not reconstructible from a
verbal report.

### 2.3 A second, separate finding

Doubling back inside the render window happens at the **start** (348 m) and
**mid-route** (448 m) as well. It is not an endpoint phenomenon — it is what a
road with 366–506° of yaw per 4 km looks like everywhere. The owner happened to
notice it at the endpoint because that is where they were looking for
something.

---

## 3. What the production route needs

| Requirement | Status today |
|---|---|
| Globally coherent spatial coordinates | **absent.** Position exists only by dead reckoning (ADR-0001). |
| Deterministic route reconstruction | **present.** O(1) per chunk from (seed, index) (ADR-0002). |
| Detection of actual road intersections | **absent.** Needs absolute positions. |
| Intentional proximity between non-adjacent sections | **absent**, and now required by cross-section jumping. |
| Spatial queries for nearby road surfaces | **present only for small multi-section worlds** (`World.findSurface`, brute force + AABB). Does not scale. |
| Correct collision against multiple nearby sections | **present** in the fixtures; untested at route scale. |
| Stable route station assignment on landing | **present** (`routeStationOffsetMetres` + the landing resolution). |
| Deterministic landmark placement | **absent.** Needs absolute positions to place anything spatially. |

Five of eight need absolute positions. That is one problem, not five.

---

## 4. Recommended architecture: manifest + spatial index

### 4.1 The route manifest

A precomputed table of absolute chunk frames at a fixed stride, built once,
offline, and shipped as data.

Measured costs (`docs/evidence/route-topology.txt`,
`docs/evidence/endpoint-investigation.txt`):

| Anchor stride | Entries | Size (x, y, z, yaw as Float64) | Worst-case walk from an anchor |
|---|---|---|---|
| every 100 chunks (200 km) | 5,000 | 156 kB | 61 ms |
| **every 500 chunks (1,000 km)** | **1,000** | **31 kB** | **303 ms** |
| every 2,000 chunks (4,000 km) | 250 | 8 kB | 1.2 s |

**Build cost: one walk of all 500,000 chunks — 287 s measured, once, offline.**
The manifest for the default seed is already generated as a by-product of the
endpoint investigation.

This buys absolute position for any chunk at O(stride) rather than O(index),
and makes the remaining five requirements tractable. 31 kB is not a meaningful
download.

Caveats that must be documented alongside it:

- The manifest is **seed- and generation-version-specific**. Bumping
  `WORLD_GENERATION_VERSION` invalidates it.
- Absolute positions come from composing 500,000 frames. Each composition is
  exact in Float64 to ~1e-13 relative, but each chunk's geometry is itself
  integrated numerically, so a systematic per-chunk heading bias accumulates.
  The figures in §2.1 should be read as accurate to a few percent, not to the
  metre. **Quantifying that bias is required work before the manifest is used
  for collision**, as opposed to for diagnostics.

### 4.2 The spatial index

Over per-chunk axis-aligned bounding boxes in absolute space:

- A uniform grid at ~2 km cells over a 1,563 × 1,602 km extent is 780 × 800 ≈
  624,000 cells — too sparse to be worth it, since only 500,000 chunks exist.
- A **hash grid** keyed on quantised (x, z) with the chunk's y range stored per
  entry fits the data shape: the route is a 1-dimensional object sprawling
  through 3 dimensions, so occupancy is extremely sparse.
- Build cost is one pass over the manifest plus per-chunk AABBs, which the
  topology script already computes.

With that index, `World.findSurface` becomes a cell lookup plus a handful of
chunk tests, instead of the bounded brute force it is today (limitation J-1).

### 4.3 Distinguishing the three kinds of proximity

Proposed, not implemented:

1. **Classify offline.** With the manifest and index, compute every pair of
   non-adjacent chunks whose AABBs are within a threshold, then measure the
   true centreline separation. Partition by separation:
   - `< roadWidth` → **unintended intersection.** Must be eliminated.
   - `roadWidth … maxJumpRange` → **jumpable proximity.**
   - `> maxJumpRange` → incidental.
2. **Eliminate intersections by constraining the generator**, not by
   post-processing geometry. The curvature budget per chunk
   (`MAX_YAW_CHANGE_PER_CHUNK_RADIANS = 3.2`) is what makes the road coil
   tightly enough to hit itself: 366–506° per 4 km. Reducing it, or making it
   station-dependent (which the M0.1 world-scale recommendation already
   proposes for other reasons), directly reduces self-intersection. This needs
   measuring, not assuming.
3. **Place intentional proximity deliberately.** Rather than hoping the
   generator produces jumpable gaps, author them: a *shortcut descriptor*
   keyed on station (deterministic from the seed) that the generator honours
   by shaping the road, in the same way the fixtures are authored today
   (`AuthoredProfile`). That makes shortcuts reproducible, testable and
   balanced, instead of emergent.

**Note the tension**, which the owner should see: reducing the curvature budget
to remove intersections also removes the natural hairpins that make shortcuts
interesting. Those two goals pull against each other, and (3) is the way to
have both — but it means shortcuts become authored content rather than
emergent geometry.

---

## 5. Revised M1 recommendation

| Order | Work | Why first |
|---|---|---|
| 1 | Measure dead-reckoning bias over the full walk | everything else depends on the manifest's accuracy |
| 2 | Build the manifest + hash grid; commit the manifest as data | unblocks the other five requirements |
| 3 | Classify all non-adjacent proximity for the default seed | turns "~6,000 intersections" into an actual list |
| 4 | Constrain the generator until the unintended-intersection count is zero | the road must not pass through itself |
| 5 | Decide whether shortcuts are authored or emergent | blocks the shortcut policy, which blocks the distance semantics |
| 6 | Replace `World.findSurface`'s brute force with the index | J-1 |

Steps 1–4 are not optional for M1: a route that passes through itself ~6,000
times is not shippable, and it cannot even be *detected* without step 2.

**Not implemented in M0.2**, per the brief: no production manifest is wired
into the game, no spatial index exists, and the generator is unchanged apart
from the two sign fixes carried over from M0.1.
