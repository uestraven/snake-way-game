# ADR-0008: Cross-section landings move route position, and the bypass is recorded separately

Status: **proposed — this ADR changes the meaning of an owner-approved
architectural default and is not accepted until the project owner approves it**
Date: 2026-11-28
Milestone: M0.2

## Context

An owner-established architectural default says: **no fast travel, no
distance-protecting checkpoints.** The reading carried through M0 and M0.1 was
stronger than the literal words — that the player traverses every metre of the
route, so no mechanism may advance route position without the player having
physically covered that distance.

ADR-0007 makes cross-section landing possible. The owner's playtest asked for
it directly: *"jumping between cross-sections of Snake Way could add an
enjoyable element of risk."* The jump laboratory's hairpin is the concrete
case: two legs of the same road lie 46 m apart, and jumping the gap skips 66 m
of road that running the bend would have covered.

That forces a decision that cannot be deferred, because the code has to do
*something* on landing. Three answers are available and they are materially
different games.

## Decision

**A landing is allowed to change route position, and the distance skipped is
recorded as `bypassedForwardMetres` / `bypassedBackwardMetres`, which are never
converted into travelled distance and never earn experience.**

On landing:

```
routeDelta = (offset(land) + station(land)) − (offset(takeoff) + station(takeoff))
if routeDelta > 0:  bypassedForward  += max(0, routeDelta − flightHorizontalMetres)
if routeDelta < 0:  bypassedBackward += −routeDelta
```

Six quantities are tracked and **none is derived from another**:
`routePositionMetres`, `actualMovementMetres`, `lifetimeRunningMetres`,
`eligibleRunningMetres` (experience), `bypassedForwardMetres`,
`bypassedBackwardMetres`, plus the counters `crossSectionJumps`, `failedJumps`,
`successfulLandings`.

Two invariants hold by construction, not by convention:

- **Bypassed distance is never added to `actualMovementMetres`.** That counter
  only ever increases by metres of physical path integrated by the mover.
- **Bypassed distance never earns experience.** Experience accrues only inside
  the grounded integrator; the bypass is computed only in `land()`, which the
  grounded integrator never sees (see ADR-0009).

A jump straight along the road flies about as far as it advances, so it
bypasses ≈ 0. Only genuine corner-cutting produces a bypass.

The policy is isolated in one function (`land`) specifically so the owner's
answer can be implemented by changing that function and nothing else.

## Alternatives considered

| Option | What it means | Why not chosen now |
| --- | --- | --- |
| **Forbid it** — a cross-section landing resets the attempt | Preserves the strict reading of "no fast travel" absolutely. Jumping between sections becomes purely a way to die. | Makes the owner's own suggestion pointless: a mechanic whose only outcome is failure is not "an enjoyable element of risk". |
| **Allow the jump, award no route credit** — land successfully, but route position stays where it was at takeoff | Keeps the million-kilometre count literally honest while letting the jump exist as movement and spectacle. | Produces a visible contradiction: the character is standing on a part of the road that the route position says they have not reached. Camera, HUD and the next step would all disagree with the geometry. |
| **Allow it with credit (chosen)** | Route position follows the geometry; the skipped distance is recorded and quarantined. | Chosen because it is the only option where position and geometry agree. It is also the only one that weakens the pilgrimage, which is why it is **proposed**, not accepted. |

A fourth option — allow credit but *subtract* the bypass from route position —
was rejected as the worst of both: the character would be standing somewhere
the route position denies, *and* the player would be punished for a successful
jump.

## Consequences

- The million-kilometre requirement (R03) is unchanged as an *authoritative
  route length*, and route position still cannot exceed it. What changes is
  that **a completed journey no longer implies 1,000,000 km of physical
  movement.** `actualMovementMetres` and `bypassedForwardMetres` together are
  what make that distinction auditable, which is why they are separate
  counters.
- A "pilgrimage" in which corners can be cut is a different experience from
  one in which they cannot. This is the substantive design question, and it is
  the owner's to answer (question 10 in `M02_HUMAN_VALIDATION.md`).
- Landing on an *earlier* part of the route reduces route position. That is
  recorded under `bypassedBackwardMetres` and is a loss, not a gain.
- Shortcuts cannot be farmed for progression: no path through the code converts
  a bypass into experience.
- If the owner forbids shortcuts, ADR-0007 is still needed — walking off a high
  section onto a lower one uses the same flight model — but `land()` would
  reset instead of crediting.

## Open risks

| # | Risk |
| --- | --- |
| 1 | **Unapproved.** Everything above is reversible, but the longer the prototype runs with credit enabled, the more of the surrounding design quietly assumes it. |
| 2 | Shortcuts are currently *emergent* — they exist wherever the generator happens to coil the road close to itself. That makes them unbalanceable and unreproducible across seeds. `GLOBAL_ROUTE_TOPOLOGY.md` §4.3 proposes authoring them instead, which pulls against reducing the curvature budget to remove self-intersection. |
| 3 | With a route that passes through itself ~6,000 times, the *scale* of available shortcutting on the production route is unknown. It could be metres; it could be thousands of kilometres. It cannot be measured without the route manifest. |
| 4 | No decision has been made about whether a shortcut should be visible to the player as a shortcut, or whether discovering one should feel like cheating. |
