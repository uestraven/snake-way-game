# ADR-0010: Generate at three scales, with a bounded macro trunk

Status: accepted
Date: 2026-11-28
Milestone: M1

## Context

ADR-0001 generates the route as a curvature profile in arc length, and
ADR-0002 makes every 2 km chunk a pure function of `(worldSeed, chunkIndex)`.
Together they give exact arc length, O(1) access to any station, and
continuity without any chunk consulting its neighbour. M1 keeps all of that.

What they cannot give is structure above the chunk. Each chunk was an
independent roll, so the road had texture and no geography. The owner named
the consequence after playing M0.2:

> *"The generated pathway is too spread apart for jumping between sections to
> matter."*

That is not a tuning problem. Chunks rolled independently cannot be arranged
to fold back near themselves at a chosen distance, because nothing in the
system is aware of two places at once.

The second, older problem is worse. M0.1 found the route passes through
itself; M0.2 estimated ~6,000 times. M1's first build still did, and the
manifest found a concrete instance: cells 150 and 257, **2,140 km apart along
the road and in the same cubic metre of space**. No local rule can prevent
that, because neither formation knows the other exists.

## Decision

**Generate at three scales, each addressed by division and hashing so that
nothing accumulates, and bound the route's heading with a closed form.**

### Macro (`MacroRoute.ts`)

100 fixed regions of 10,000 km. A region is a hash of
`(worldSeed, regionIndex)` carrying a density (`open`/`mixed`/`coiled`) that
weights the formation mix, an elevation band centre, and any landmark
reservation that overlaps it.

### Meso (`Formations.ts`)

50,000 fixed formation cells of 20 km. A cell's formation is a hash of
`(worldSeed, cellIndex)` weighted by its region's density, and is expressed as
a sequence of **geometric primitives** — straights, clothoid-ramped arcs — not
as a curvature expression.

### Micro (`RouteProfile.ts`)

A chunk's keyframes are *samples of the formation's continuous functions of
global station*, at a spacing derived from the exact peak curvature in the
chunk, plus a keyframe at every breakpoint where the curvature profile changes
slope.

### The macro trunk

Two halves, and both are required:

1. **Every formation turns a net zero.** Enforced, not assumed: `withTrunkTurn`
   computes each plan's net yaw and **throws** if the correction needed exceeds
   0.08 rad.
2. **The trunk heading is a bounded closed form** — two sines with coprime
   periods (137 and 331 cells), amplitude 0.22 and 0.11 rad, so the heading
   never leaves ±0.33 rad of the trunk axis. O(1), no accumulation.

Because formations are net-zero, the heading at the start of cell *i* is
exactly `trunkHeadingRadians(i)`. Because that is bounded, every cell advances
the route monotonically along the trunk axis, so two cells far apart in route
distance are necessarily far apart in space.

**Global self-intersection stops being something to detect and becomes
something the geometry cannot express.**

## Alternatives considered

| Approach | Why not |
| --- | --- |
| **Keep flat chunk hashing, add a post-pass that relaxes intersections** | Needs absolute positions for every chunk at generation time, which is the O(index) walk the whole architecture exists to avoid. It also makes the road a function of a global solve rather than of the seed, so a chunk could no longer be built in isolation — ADR-0002 would fall. |
| **Variable-length regions and formations** | Reads more naturally: regions of 3,000 to 40,000 km, formations of 2 to 60 km. But mapping a station to a formation then requires walking the partition from zero — 50,000 steps — and arbitrary-station access is gone. Fixed cells with hashed *contents* give the variety without the accumulation: two adjacent cells of the same type read as one longer formation, and the boundary is invisible because formations are continuous across it. |
| **A space-filling curve for the macro path** | Would guarantee no self-intersection and give denser geography. But a space-filling curve's position is a function of its index, so the road's shape would have to be *solved* to connect prescribed endpoints — a boundary-value problem that fights exact arc length, which is ADR-0001's whole point. |
| **Let formations turn freely and track the heading in the manifest** | Heading would then accumulate, so the trunk could not be a closed form and a formation's heading would depend on every formation before it. Chunk-in-isolation generation would fall again. |
| **Accept self-intersection and hide it** (fog, shorter draw distance) | The brief forbids it, and rightly: the owner noticed the road doubling back on itself from 4 km away in M0.2. |

## Consequences

- Any station maps to its region, cell, formation and chunk by division and
  hashing. Nothing is generated in order to generate anything else.
- Chunk boundary continuity becomes **structural**: both sides are the same
  function at the same station and agree bit-for-bit. The M0 shared-boundary
  hashing is gone, and with it the constraint that boundaries be gentle — a
  hairpin may now sit on one.
- The yaw budget solver is gone. Formations respect their own radius limits by
  construction; the cap survives as a validator assertion.
- **Proximity becomes an input.** A formation that is meant to be jumpable
  starts from a tier's gap and derives the geometry that realises it.
- **The route no longer doubles back at the largest scale.** The "another
  strand of Snake Way visible across the gap" effect the owner saw at the
  M0.2 endpoint is gone. That was reported as a defect, so removing it is
  aligned — but long-range visual drama must now come from the formations.
- The default world seed had to be re-derived. `snake-way-0003` was chosen
  against the M0 generator for features in its first 6 km, which is now inside
  the entrance reservation and deliberately calm.
- A per-cell error in the built road's net yaw would accumulate into exactly
  the wandering this ADR removes, so the built geometry must reproduce the
  plan's turn *exactly*. It does, and it is asserted — but that is a new
  obligation this decision creates, and it was violated twice during
  implementation (see Open risks).

## Open risks

| # | Risk |
| --- | --- |
| 1 | **The exactness obligation is fragile.** Two separate implementation details broke it: keyframes sampled uniformly cut a clothoid ramp's corner and overshot a half-circle's turn by 1.1%, and an arithmetic `findSegment` that assumed uniform keyframe spacing silently evaluated the wrong segment once breakpoints were added. Both produced geometry that still *looked* right. The validator now asserts per-cell net yaw against the trunk, which is what caught them. |
| 2 | Formation cells are a fixed 20 km. A formation cannot be 7 km or 60 km long; adjacent same-type cells are the only mechanism for longer features. |
| 3 | The trunk's monotone advance makes the largest-scale shape a gently meandering line, ~188,000 km end to end. Whether that reads as Snake Way is a human-validation question, not a technical one. |
| 4 | Region density is the only macro parameter. There is no macro control of elevation trend, so height is a random walk inside a band rather than, say, descending toward King Kai's planet. |
| 5 | The trunk's two periods are chosen, not derived. Coprimality stops exact repetition; it does not guarantee the meander looks varied over 50,000 cells. |
