# ADR-0001: Generate the route from an arc-length curvature profile, not a spline

Status: accepted
Date: 2026-11-28
Milestone: M0

## Context

The route must be a continuous, finite, deterministic 1,000,000 km pathway.
Three requirements pull on the curve representation at once:

1. Route position must be **arc length** along the centreline (M0-F). It must
   not be a spline parameter without arc-length correction.
2. Any station must be reachable **without reconstructing its predecessors**
   (M0-E). With 500,000 chunks, an O(n) seek is not an option.
3. The road must have a **hard minimum curve radius**, so that no generated
   stretch is impossible to navigate.

The brief named piecewise cubic splines, cubic Hermite curves, Catmull-Rom
curves, and curvature-controlled parametric segments as candidates, and
explicitly warned against choosing a representation because Three.js has a
helper for it.

## Decision

The centreline is defined by **curvature and pitch as piecewise-linear
functions of arc length**:

```
dψ/ds = κ(s)                    yaw;   κ piecewise linear  ⟹  ψ piecewise
                                       quadratic, integrated in closed form
φ(s)  = pitch profile           pitch; piecewise linear, evaluated directly
dP/ds = tangent(ψ(s), φ(s))     position; composite Simpson, O(h⁴)
```

The tangent is constructed as a unit vector, so `|dP/ds| = 1` exactly and the
independent variable _is_ arc length.

## Alternatives considered

**Catmull-Rom / cubic Hermite / cubic B-spline through generated control
points.** Rejected on all three requirements:

| Criterion                         | Curvature profile                                   | Spline through control points                                                                  |
| --------------------------------- | --------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Arc-length measurement            | exact; `s` is the parameter                         | needs a per-segment length table plus Newton inversion on every query                          |
| Smooth tangent transitions        | C¹ by construction; curvature continuous everywhere | depends on family and knot spacing; curvature generally discontinuous at knots for Catmull-Rom |
| Curvature constraints             | a clamp on a generated number                       | emergent from control-point placement; only checkable after generation                         |
| Chunk reconstruction              | O(1) from (seed, index)                             | needs neighbouring control points, and chunk start stations must be accumulated from chunk 0   |
| Collision generation              | half-width about the centreline; no mesh            | same, but arc length must be recovered first                                                   |
| Long-distance numerical stability | nothing accumulates over 1 × 10⁹ m                  | arc-length error accumulates across 500,000 chunks                                             |

**Clothoid (Euler spiral) segments.** Attractive — they _are_ linear curvature
ramps, which is what this decision implements — but their closed form needs
Fresnel integrals. Integrating the linear-curvature ramp numerically within a
chunk gives the same geometry with no special functions, so the clothoid is
effectively adopted without the Fresnel machinery.

**Circular arcs and straights joined directly.** Exact arc length and exact
positions, but curvature is discontinuous at every join, which produces a
visible kink and an instantaneous steering demand. Rejected.

**`THREE.CatmullRomCurve3`.** This is the option the brief warned about. It
would have been fastest to write and worst on every criterion above.

## Consequences

Positive:

- Station is exact arc length with no lookup table, no root finding, and no
  accumulated error over 1 × 10⁹ m.
- Minimum curve radius and maximum grade are enforced by construction.
- Curvature is continuous across chunk boundaries (see ADR-0002), so the road
  has no kinks anywhere on the route.
- The per-chunk yaw budget is directly controllable, because total heading
  change is literally the integral of a number the generator chose.
- Collision needs no geometry at all (see ADR-0004).

Negative, and accepted:

- **Absolute world position is only available by dead reckoning.** Position
  must be integrated from the tangent, so there is no closed form for "where
  is station 500,000,000 in world space". This is acceptable only because the
  game never needs an absolute world position (see ADR-0003); if a future
  feature does need one — a global map, straight-line distance between distant
  landmarks — it will need a sparse anchor table. Recorded as risk T5.
- Querying an arbitrary station requires the chunk's sample table to be built
  (0.53 ms measured), rather than evaluating a polynomial.
- Interpolating position between samples needs care. Linear interpolation at
  2 m spacing on a 95 m radius gives ~5 mm of chord error; cubic Hermite using
  the exact unit tangents gives ~1 µm, so the implementation uses Hermite.

## Open risks

- The piecewise-linear curvature profile is a design choice about what the road
  _feels_ like, not just how it is computed. Whether it produces a road that
  reads as Snake Way is a human-validation question.
- Boundary curvature has to be capped relative to the interior maximum for the
  yaw budget to be satisfiable (see ARCHITECTURE.md §5). A player may perceive
  a 2 km rhythm of "gentle joins". Not observed in testing. Risk T10.
