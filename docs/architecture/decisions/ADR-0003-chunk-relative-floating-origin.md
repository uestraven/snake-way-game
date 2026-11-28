# ADR-0003: Chunk-relative coordinates with a floating origin; no absolute world position

Status: accepted
Date: 2026-11-28
Milestone: M0

## Context

The route is 1 × 10⁹ m long. Everything that reaches the GPU — vertex
attributes, matrices, depth — becomes Float32, whose spacing at 1 × 10⁹ is
**64 m** (measured; see `docs/evidence/precision-report.txt`). A 1.75 m
character at the far end of Snake Way would be unable to move less than 64 m,
and its mesh would collapse.

Float64 (a JavaScript `number`) has a spacing of 1.2 × 10⁻⁷ m at the same
magnitude, which is fine.

So the authoritative coordinate and the rendered coordinate cannot be the same
number.

## Decision

Four distinct coordinate spaces, and **no absolute world position anywhere**.

| Space                         | Representation                                        | Range                            |
| ----------------------------- | ----------------------------------------------------- | -------------------------------- |
| Authoritative route position  | `stationMetres`, Float64                              | 0 … 1 × 10⁹                      |
| Chunk-relative world position | (chunk index, offset within chunk)                    | chunk 0…499,999; offset 0…2000 m |
| Local simulation coordinates  | metres relative to the **anchor chunk's start frame** | ±~5 km                           |
| Local rendering coordinates   | the same numbers, handed to Three.js                  | ±~5 km                           |

- A chunk's sample table stores positions relative to **its own** start frame,
  so a chunk at station 999,998,000 has the same coordinate magnitudes as a
  chunk at station 0.
- A chunk is placed relative to a nearby **anchor** chunk by composing the
  per-chunk end-frame deltas outward from the anchor
  (`Route.chunkFrameRelativeTo`). Cost is O(window size), never O(chunk index).
- `FloatingOrigin` holds the anchor chunk index. When the player's chunk
  changes, the anchor moves and a rebase is counted.
- **The rebase never touches `stationMetres`.** Journey progress is
  rebase-invariant by construction, not by bookkeeping.
- The renderer is handed the exact old-anchor→new-anchor transform, so
  smoothed quantities (the camera) cross a rebase without a visible jump.

A frame is `{x, y, z, yawRadians}` — SE(2) × ℝ. Pitch is deliberately _not_
carried, because the route's pitch is a function of global station and is
therefore continuous across boundaries for free. Roll is always zero.

## Alternatives considered

**One enormous world-coordinate space in Float64, converted to Float32 at
draw time.** Fails: the conversion is the problem. 1 × 10⁹ cannot be
represented in Float32 at character scale, so the subtraction has to happen in
Float64 _before_ the GPU sees it — which is what this ADR does, just organised
around chunks instead of an ad-hoc camera-relative offset.

**Camera-relative rebasing (translate the whole scene so the camera is at the
origin).** The classic floating-origin pattern, and workable. Rejected because
it rebases continuously (every frame) rather than discretely (every 2 km), it
needs every object's position rewritten each frame, and it still needs an
absolute Float64 world position to subtract from — which ADR-0001 cannot
cheaply provide.

**A sparse table of absolute chunk frames (every 1000th chunk).** Would
restore absolute world position. Rejected for M0: it needs 500 chunks built per
anchor and solves a problem nothing currently has. Kept as the mitigation for
risk T5.

**Storing station in two Float64s (double-double) for extra precision.**
Unnecessary: 0.12 µm at the far end is nine orders of magnitude finer than
anything that matters.

## Consequences

- Measured: the largest rendered coordinate across all five probe stations is
  4,232 m, where Float32 resolves 0.49 mm. Character-scale movement works
  identically at 0 km and at 999,999 km.
- Rebases happen once per 2 km of travel — roughly every 3 minutes at walking
  speed, every 0.2 s at late-game speed. They are cheap: a handful of frame
  compositions plus one mesh create/dispose.
- `rebase.test.ts` asserts bit-exact equality of route position, actual
  movement, lifetime running distance and furthest position between a run that
  rebases and an otherwise identical run whose anchor is pinned.
- Interpolation across a rebase is dropped for one step rather than blended
  wrongly (the two poses are in different frames). One step at 60 Hz.
- There is no absolute world position. Any future feature needing one must add
  the anchor table. Risk T5.

## Open risks

- The render window is ±1/+2 chunks, which at 2 km chunks gives about 4–6 km of
  visible road. §5 of the world-scale document shows late-game play needs
  7.5–25 km, which means a wider window and therefore more chunks between the
  anchor and the window edge. The frame-composition walk grows linearly with
  that, which is fine, but the Float64 dead-reckoning error also grows with it.
  Not measured beyond the current window.
