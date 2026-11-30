# ADR-0022: Road texture coordinates are chunk-local, and tile lengths must divide the chunk

Status: accepted
Date: 2026-11-30
Milestone: M1.4-A

## Context

M1.4-A section 6 asks the road mesh to support "longitudinal UV coordinates
based on physical arc length" and "continuous texture placement across chunks".

The obvious implementation satisfies both on paper:

```
v = absoluteStationMetres / tileLengthMetres
```

It is continuous by construction — there is only one coordinate system — and it
is exactly proportional to arc length.

It also fails, badly, in the regime this game spends its life in. UV attributes
are Float32. At the far end of a 1,000,000 km route with an 8 m tile, V would
be 1.25e8, where one Float32 ULP is 8 — a whole tile. The texture would
quantise into immovable blocks, and it would begin to do so long before the
end: the error is one tile at 1e9 m, a tenth of a tile at 1e8 m, and already a
visible fraction of a texel within the first few thousand kilometres.

This is the same class of problem the project solved for positions in M0 with
the floating origin, and the same reasoning applies: the fix is not more
precision, it is a smaller number.

## Decision

**V is computed from the station local to the chunk**, so it never exceeds
`chunkLength / tileLength` — 250 for the shipping numbers.

**A tile length must divide the chunk length exactly.** Continuity across a
boundary then holds because chunk N ends at an integer V, chunk N+1 begins at
V = 0, and under `RepeatWrapping` an integer V and zero sample the same texel
row.

That divisibility is a real constraint on the artwork, not an implementation
detail, so it is **enforced at construction**: `validateRoadUvConfig` throws a
`TileLengthError` naming a usable divisor. The renderer calls it in its
constructor and again whenever the road config changes.

V is **not** wrapped per vertex. Wrapping would make the triangle spanning a
tile boundary interpolate backwards from 0.98 to 0.01 and smear the entire
texture across it. The sampler wraps; the attribute does not.

U is a fraction of the road's full width rather than a fixed metres-per-repeat,
so a road that widens stretches its texture laterally and the two physical
edges always land on the same texels.

## Alternatives considered

| Alternative | Why not |
| --- | --- |
| **V from the absolute station** | The precision failure above. Measured in `docs/evidence/visual-cost.txt` §4: 64 m of error at the end of the route against 0.12 mm for the chunk-local scheme — seven orders of magnitude. |
| **V from the absolute station, as Float64 in a shader uniform** | Vertex attributes cannot be Float64 in WebGL2. Splitting the station into high and low Float32 parts and reconstructing in the shader works, is what the floating origin does for positions, and is far more machinery than this problem needs: the chunk-local scheme is exact. |
| **Wrap V into [0, 1) per vertex** | Smears one triangle per tile. At 8 m tiles that is one ruined triangle every 8 m for a million kilometres. |
| **Allow any tile length and accept the seam** | A seam every 2 km, 500,000 times. Worse, it would be indistinguishable from a texture defect, so the art agent would be asked to fix something that was never their fault. |
| **Snap arbitrary tile lengths to the nearest divisor silently** | Changes the artwork's declared scale without saying so. An asset specification that quietly means something else is worse than one that is rejected. |

## Consequences

- Tile lengths are drawn from the divisors of 2,000 m. The shipping values are
  8 m (surface), 4 m (sides) and 16 m (underside), all of which also keep the
  tonal banding in phase.
- Texture coordinates are accurate to 0.12 mm anywhere on the route — about
  1/250 of a texel at 256 px — and that figure is independent of how far the
  player has travelled.
- The asset specifications can quote exact metres-per-repeat, because the
  engine cannot silently rescale them.
- If the chunk length ever changes, every tile length must be revisited. The
  validator will say so loudly rather than letting it seam.

## Open risks

- **Non-uniform road width** stretches the surface texture laterally where the
  road widens. The current route varies width slowly and the effect has not
  been visible in any screenshot, but a future formation with a rapid width
  change would show it. The alternative — fixed metres-per-repeat across the
  width — breaks the symmetry of a centred design, which is worse for a road
  with a centre stripe.
- The scheme assumes the texture tiles. A non-tiling decal along the road
  (a marker, a station number) would need its own UV channel.
