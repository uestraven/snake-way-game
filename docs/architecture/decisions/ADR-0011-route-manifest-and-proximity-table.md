# ADR-0011: Ship a route manifest and a proximity table as built data

Status: accepted
Date: 2026-11-28
Milestone: M1

## Context

ADR-0001 leaves absolute world position available only by dead reckoning —
walking the chunks from zero. Through M0.2 that cost nothing, because nothing
needed absolute position: chunks are drawn relative to a nearby anchor and the
authoritative journey coordinate is station.

M1 needs it for five things (section 6), and they are all the same missing
fact:

1. detecting whether the road passes through itself;
2. placing landmarks spatially;
3. answering "what road is near this point" for road that is far away along the
   route;
4. validating the whole route offline;
5. giving a save a stable identity.

M0.2's `GLOBAL_ROUTE_TOPOLOGY.md` proposed a manifest plus a general spatial
index over per-chunk bounding boxes, and estimated 31 kB for the manifest at a
1,000 km anchor stride. M1 section 6 says not to treat that estimate as
binding, and it turned out not to be.

## Decision

**Precompute two artifacts offline, as pure functions of
`(worldSeed, generationVersion, routeConfig)`, and ship them as committed
data.**

### The manifest

Absolute frames for every 50th chunk — 10,000 anchors at a 100 km stride.
Position for any chunk is the nearest anchor plus at most 49 chunk
compositions, so reconstruction is O(stride) rather than O(index).

The stride is a measured trade-off, not the M0.2 estimate. 100 km was chosen
over 1,000 km because the walk cost is dominated by chunk *generation*
(0.71 ms/chunk), so a 1,000 km stride would mean regenerating up to 499 chunks
— about 350 ms — to answer one position query, against 35 ms at 100 km. The
anchors themselves are 10,000 × 4 numbers, which is a rounding error next to
the proximity table.

### The proximity table

Every pair of road samples at least 300 m apart along the route whose edges
come within the search radius, classified into five categories:
`intersection`, `overpass`, `intentional`, `reachable`, `incidental`.

**Only pairs the runtime or the validator can act on are stored:**

- `incidental` pairs are counted and reported but not stored. They outnumber
  everything else 27 to 1; storing them is a 70 MB file describing road too far
  apart to jump between or collide with.
- `intentional` and `reachable` pairs are stored **only if their route
  separation exceeds the collision search window** (±2 chunks, so 4 km).
  `findSurface` already searches those chunks, and a switchback's legs are
  ~850 m apart along the route, so the overwhelming majority of intentional
  shortcuts need no table entry at all.
- `intersection` and `overpass` pairs are always stored, because they are
  diagnostics rather than collision data.

### No general spatial index ships

The grid over per-chunk bounding boxes is still built — offline, inside the
builder, to *find* the pairs. It does not ship, because the runtime never asks
"what is near this arbitrary point". It asks "what else is near the chunk I am
on", which is a lookup keyed by chunk index. That distinction is what takes the
runtime artifact from megabytes to a manageable file.

### Identity, not content, is hashed

`worldIdentityHash` hashes the *inputs* that determine the geometry — seed,
generation version, and the route parameters the generator reads. Deliberately
not the manifest's bytes: anchor positions carry accumulated floating-point
error, so a harmless change to the integrator would change every byte and
invalidate every save without the geometry having moved.

## Alternatives considered

| Approach | Why not |
| --- | --- |
| **Compute absolute position at runtime by walking from zero** | 350 s for the full route, measured. Not a runtime option at any stride. |
| **Ship the full hash grid over 500,000 chunk AABBs** | Answers a question the runtime never asks, and costs megabytes to do it. |
| **Compute proximity at runtime from nearby chunks only** | Cannot work by construction: proximity between road 20,000 km apart along the route is invisible to any local search, and that is exactly the case the table exists for. |
| **Store the manifest as a binary blob** | Smaller and faster to parse, but opaque to review and diff. JSON was chosen while the format is still changing; a binary encoding is a later optimisation that changes nothing architecturally. |
| **Generate the manifest at install time rather than committing it** | 16.5 minutes of CPU on every clone, and a manifest that might differ between machines. Committing it makes it reviewable and identical for everyone. |
| **Hash the manifest's bytes for identity** | Invalidates every save on any floating-point change, including ones that do not move the road. |

## Consequences

- Absolute position is available at O(50) chunk compositions, which makes
  offline validation, intersection detection and landmark placement all
  tractable.
- Cross-section collision on the generated route works: `World` consults a
  chunk → foreign chunks index built from the table, so a reachable piece of
  road does not disappear because its station is far away.
- The manifest is **the largest single artifact the game ships**, and it is
  loaded through a dynamic import so it is a separate chunk rather than
  bundle weight. The game is playable before it arrives; what it adds is
  collision against distant-by-station road, which a player cannot reach in
  the first seconds of a session.
- A missing manifest is a legitimate state: a fresh clone that has not run
  `npm run build:manifest` plays, with no cross-section collision on the
  generated route, and the HUD says so.
- A **mismatched** manifest contributes no collision geometry at all. Using its
  pairs would place landing surfaces where this build has no road.
- `WORLD_GENERATION_VERSION` now invalidates the manifest as well as saves.
  Every generator change costs a 16.5-minute rebuild.
- The table is a *second representation* of facts the generator already
  determines. It can drift from the geometry, and the only thing that stops it
  is rebuilding it — which is why the identity check is mandatory rather than
  advisory.

## Open risks

| # | Risk |
| --- | --- |
| 1 | **Intersection counts are sampled, not proved.** The narrow phase is coarse-then-fine (every 50th sample, then every 2nd within ±120 m), so a pair that approaches twice inside one chunk pair could have its second approach missed. "Zero intersections" means none found at that resolution. |
| 2 | Narrow-phase gaps are measured in a frame composed locally between the two chunks, so they do not inherit the accumulated bias of the global walk. The *broad* phase uses absolute positions, where metres of error are irrelevant — but a pathological case where accumulated bias moves a pair out of the broad phase entirely would go undetected. |
| 3 | The 300 m route-separation threshold is a judgement. Below it, continuous road would report as approaching itself; above it, a genuine tight self-intersection inside 300 m of route would be missed. The tightest turn the generator emits is 38 m long, so the margin is wide — but it is a margin, not a proof. |
| 4 | The table's size scales with how many shortcuts the generator places. A future generator that placed ten times as many would need the storage rule revisited rather than the file simply growing. |
| 5 | Nothing verifies at runtime that a stored pair's geometry is still where the table says. The identity hash makes the whole table trustworthy or not; there is no per-pair check. |
