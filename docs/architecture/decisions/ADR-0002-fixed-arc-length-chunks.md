# ADR-0002: Fixed-arc-length chunks with stateless shared boundaries

Status: accepted
Date: 2026-11-28
Milestone: M0

## Context

The brief asks explicitly: _document how deterministic reconstruction will work
without requiring regeneration of every preceding chunk._

The route has 500,000 chunks. Any approach where chunk _n_'s start station, or
curvature, or pitch depends on having built chunks 0…*n*−1 makes seeking to the
far end O(n), makes a save file's meaning depend on generation history, and
makes the precision experiments at 500,000 km impossible to run.

## Decision

Two complementary rules.

**1. Every chunk is exactly `chunkLengthMetres` (2000 m) of arc length, by
construction.** Chunk length is not a consequence of the geometry; the geometry
is generated _within_ a fixed arc-length span. Therefore

```
chunkIndex          = floor(station / 2000)
localStationMetres  = station − chunkIndex × 2000
```

is an O(1) seek to any station on the route, with nothing accumulated.

**2. Values shared between adjacent chunks are stateless hashes of the chunk
index.** The curvature and pitch at the boundary _before_ chunk _n_ are
`hash(seed, n, purpose)`. Chunk *n*−1 reads it as its end keyframe; chunk _n_
reads it as its start keyframe. Both get the same bits without either knowing
the other exists. Interior keyframes come from an sfc32 stream seeded from
`(seed, n, purpose)`.

Position and heading continuity are separate and come from frame composition
(ADR-0003), which is exact.

## Alternatives considered

**Variable-length chunks (e.g. "one chunk per road feature").** More natural
for authoring, but then chunk start stations must be summed from chunk 0.
Rejected.

**A precomputed table of chunk start stations and frames.** 500,000 entries ×
~40 bytes is 20 MB, would have to be generated once (500,000 × 0.53 ms ≈
4.4 minutes), shipped or cached, and invalidated on every generator change.
Rejected for M0; noted as the mitigation if absolute world position is ever
needed (risk T5).

**Blending overlapping chunks to hide seams.** Rejected: it makes a chunk's
geometry depend on its neighbours, which is exactly what this ADR exists to
avoid, and it only hides discontinuities instead of not having them.

**Carrying generator state forward across chunks (a chained PRNG).** The
obvious approach, and the reason the brief asked the question. Rejected: it
makes chunk _n_ require chunks 0…*n*−1.

## Consequences

- `new Route(seed).getChunk(499_999)` builds exactly one chunk. Asserted by
  `routeGeneration.test.ts › builds a far chunk having built nothing before it`.
- A chunk built in isolation is byte-identical to the same chunk built after
  its neighbours. Asserted by the adjacent test.
- The resident set is bounded by the cache (16 chunks, well under 1 MB)
  regardless of distance travelled.
- Chunk length must be an exact multiple of the sample spacing. The builder
  throws otherwise rather than silently producing a short chunk.
- Changing `chunkLengthMetres` changes all geometry for a given seed, so it is
  part of what `WORLD_GENERATION_VERSION` guards.
- The road's largest-scale structure has a 2 km period, because that is where
  the shared boundary values sit. See ADR-0001's open risks.

## Open risks

- 2000 m was chosen, not derived. It balances mesh size, cache count, rebase
  frequency (one per 2 km) and build cost (0.53 ms). At late-game speeds a
  player crosses a chunk every 0.2 s, so M1 may want larger chunks at speed —
  which would be a generation-version change, not a free tuning knob.
