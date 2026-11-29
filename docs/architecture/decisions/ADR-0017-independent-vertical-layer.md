# ADR-0017: Elevation as an independent layer over the horizontal templates

Status: accepted
Date: 2026-11-29
Milestone: M1.2

## Context

M1.2 section 5 requires that "horizontal curvature and elevation must also vary
independently. A hilly formation may contain curves, and a winding formation
may rise or descend." Section 7 asks for rolling hills, broad ascents and
descents, shallow valleys, elevated ridges, winding uphill and downhill
sections, and occasional dips beneath the cloud surface.

The existing representation could not express any of that. Elevation was a
`grade` field on each geometric primitive, and `planGradeAt` ramped it to zero
at both ends of every primitive. Two consequences:

1. **Elevation could only change where the horizontal template had a
   boundary.** A long sweeping arc is one primitive, so it was either entirely
   graded or entirely level.
2. **Every primitive boundary was forced level**, so a hill built from two
   consecutive graded primitives had a flat spot in the middle, and the
   measured grade distribution was dominated by the ramps rather than the
   grades.

The owner's report — *"more hills and elevation changes are needed"* — was a
consequence of the representation, not of the weights.

## Decision

**Give each formation cell a vertical profile that is independent of its
horizontal primitives.**

- A profile is a list of `(station, grade)` breakpoints with linear
  interpolation, stored on the plan. Grade is therefore C0 and elevation C1,
  and the vertical curvature is piecewise constant at `dGrade / dStation`.
- The profile's character (`level`, `gentle`, `hilly`, `ridge`, `dip`) is drawn
  from a hash **independent of the horizontal category**, offset by a prime
  number of cells so the two layers' boundaries do not coincide.
- The horizontal templates no longer mention elevation at all.
- `planGradeAt` prefers the profile when one is present, and falls back to the
  per-primitive grades otherwise — which the authored test worlds and the M0.1
  speed fixtures still use.

Two constraints are enforced rather than hoped for:

- **Crest safety.** Contact needs `v^2 * kappa_v <= g`, so every grade
  transition is rate-limited to half of what the bound allows at the speed
  ceiling. `peakVerticalCurvature` lets the generator and the validator both
  check a finished profile.
- **Net zero elevation per cell**, by an exact correction after rate-limiting.
  Each cell returns to the elevation it started at, for the same reason every
  formation turns a net zero heading (ADR-0010): a cell must not need to know
  what its neighbours did.

One deliberate coupling: the `rolling` horizontal category pins its vertical
character to `hilly`. Section 5 asks for 30% "rolling, hilly sections", and
leaving that share to an independent roll would make it a matter of luck.

## Alternatives considered

| Approach | Why not |
| --- | --- |
| **Keep grade on primitives and add more primitives** | The flat-spot-at-every-boundary problem is inherent to ramping each primitive's grade to zero, and would get worse with more boundaries. |
| **A global elevation function of station** | Would break O(1) cell generation: a cell could not know its own elevation without evaluating a function with global state, or the function would have to be a closed form, which is how the macro trunk works for heading and is much harder for a profile with five characters. |
| **Let cells accumulate elevation freely** | This is what the per-primitive grades did, and it is defect D-19: the route sank 68.9 km below its start over 1,000,000 km. |
| **Sample the profile into per-primitive grades at build time** | Loses the continuity that is the whole point, and reintroduces the boundary flat spots. |

## Consequences

- **The road's absolute elevation is an O(1) query.** Because every cell is
  net-zero, the elevation at any cell boundary is the entrance's, so the
  elevation at a station is that cell's profile integrated from its own start.
  This is what makes an absolute cloud surface possible (M1.2 §8) without a
  manifest lookup.
- The route's absolute elevation stays within **−213 m to +280 m** over
  1,000,000 km, against −68.9 km before.
- Measured: median relief 44 m per 20 km cell, 95.3% of cells with 20 m or
  more, 28.9% of the route both curving and graded (was 11.3%).
- `vertical-stack` opts out, because its decks *are* its grade. It instead
  carries a measured recovery climb so that it, too, is net-zero.
- A new failure mode is possible and is guarded: a profile whose rate limiting
  clips asymmetrically leaves a residual, and 50,000 cells of residual is a
  drift. The correction is exact and the stack's residual throws above 1 m.

## Open risks

| # | Risk |
| --- | --- |
| 1 | The five characters and their weights are experimental, like everything else in M1.2. |
| 2 | The crest bound is derived for the speed ceiling. A developer experiment above the cap can still launch off a crest, which is correct but worth knowing. |
| 3 | Nothing has validated that 44 m of relief per 20 km reads as "hilly" to a human. It is 0.2% average grade over a cell and up to 5.5% locally. |
