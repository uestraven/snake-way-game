# ADR-0007: Integrate airborne motion in Cartesian coordinates

Status: accepted (supersedes ADR-0004 for airborne motion only)
Date: 2026-11-28
Milestone: M0.2

## Context

ADR-0004 integrates the player in road-relative (curvilinear) coordinates:
`(station, lateral, height)` against exactly one `Route`. That chart is the
reason the million-kilometre route works — station is exact arc length, and the
edge test is an exact inequality on `lateral` that cannot be tunnelled.

It has one property that M0.2 could not live with. **The chart describes one
section and has no way to express "somewhere else."** Airborne motion was
therefore confined to the section the jump started from. Landing on a different
piece of road was not unimplemented, it was *unrepresentable*.

The owner's playtest asked for exactly that: "jumping between cross-sections of
Snake Way could add an enjoyable element of risk." A hairpin shortcut only
exists if the character can leave one leg of the road and arrive on another.

Secondary pressure from the same audit: air steering was expressed as a
fraction of the grounded yaw rate, which is itself speed-dependent, so air
control vanished at speed (limitation L-J2); and there was no way to express a
ballistic arc that passes over empty space between two sections.

## Decision

**Grounded motion stays curvilinear exactly as ADR-0004 specifies. Airborne
motion is integrated in Cartesian anchor-frame metres across the whole world.**

- `PlayerState` carries both representations. `grounded` is the single
  authority over which one is live; if a caller supplies an airborne state with
  no flight state, the physics derives one rather than running the grounded
  integrator on an airborne character.
- Takeoff converts exactly once:
  `velocity = speed · forwardHorizontal(roadYaw + headingOffset) + verticalSpeed · up`.
  Forward momentum is preserved by construction — the horizontal velocity *is*
  the grounded speed along the grounded heading.
- **Every** way of leaving the surface enters the same flight model: jumping,
  and walking off an edge. There is no second airborne code path to keep in
  sync.
- Landing resolves curvilinear state against the **destination** section's
  tangent, not the origin's, and uses a swept test bounded by the substep's own
  vertical displacement so the character can neither fall through a surface nor
  snap onto a distant one.
- Air steering becomes an absolute rate (`airborneSteeringRadiansPerSecond`),
  not a fraction of a speed-dependent rate.
- While airborne, station is frozen, so the floating origin cannot follow it.
  The anchor is driven from the nearest surface instead. Airborne state is
  transformed across a rebase: position takes the full transform, velocity only
  the rotation, the reference surface height only the vertical translation.

A world is now one or more **sections**, each a `Route` plus a `baseFrame`
placing it in shared space and a `routeStationOffsetMetres` giving its station
zero a position on the conceptual whole route. `World.findSurface` answers "is
there road near this point" by AABB rejection, a coarse scan and a refine.

## Alternatives considered

| Approach | Why not |
| --- | --- |
| Stay curvilinear, add a per-chunk "nearby sections" list | A point mid-air between two sections belongs to neither chart, so the state is still unrepresentable. Also needs precomputed adjacency, which the generator cannot produce without absolute positions. |
| Full Cartesian everywhere, derive station by projection | Loses both properties that make the million-kilometre route work: exact arc length and an untunnellable edge inequality. Station becomes a quantity recovered by search every step. Rejected. |
| Raycast against a collision mesh | Reintroduces tunnelling at speed, needs mesh generation on the simulation side, and costs more than an analytic query. Rejected for the same reasons as in M0. |
| Keep the M0 jump and decline cross-section jumping | Declines owner-requested feasibility work without establishing whether it is feasible, which is the opposite of a feasibility milestone's job. |

## Consequences

- Cross-section landing is possible, and with it shortcuts — which is a design
  change requiring approval, recorded separately in ADR-0008.
- Two representations must agree at the transitions. Mitigated by making
  `grounded` the single authority and by having one flight path, not two.
- Airborne collision is a **spatial query**, so it inherits the query's
  limitations rather than the chart's guarantees. Grounded collision remains
  exact; airborne landing is empirically tested, not proven (limitations J-1 to
  J-4 in `JUMPING_AND_AIRBORNE_PHYSICS.md`).
- `World.findSurface` is a bounded brute-force search. It is adequate for a
  handful of short sections and **will not scale** to the production route.
  That is the single largest piece of debt this ADR creates; it needs the route
  manifest plus a spatial index described in `GLOBAL_ROUTE_TOPOLOGY.md`.
- The anchor can now be driven by something other than station, which is a new
  coupling between the floating origin (ADR-0003) and the surface query.

## Open risks

| # | Risk |
| --- | --- |
| 1 | The surface query is the only thing standing between a jump and an incorrect landing, and it is not exact. D-15 — a landing claimed 13 m outside a chunk's own extent — was found by a test, not by inspection, which suggests more of the same class exists. |
| 2 | Nothing here is validated at route scale. The fixtures are seven short sections; the production route is 500,000 chunks. |
| 3 | Airborne thrust lets a player extend a jump by holding forward. Whether that is desirable is undecided (J-5). |
| 4 | Dead reckoning still provides no absolute positions, so "nearby" can only be answered within an authored multi-section world, never for the generated route. |
