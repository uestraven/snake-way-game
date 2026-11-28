# ADR-0004: Integrate the player in road-relative (curvilinear) coordinates

Status: accepted; airborne motion superseded by ADR-0007
Date: 2026-11-28
Milestone: M0

## Context

The player's state has to answer three questions every step:

1. How far along Snake Way am I? (must be arc length, must decrease when
   walking backward, must not advance when strafing)
2. Am I still on the road? (must be reliable at any speed, must have no
   invisible barrier, must work identically at 999,999 km)
3. Where do I draw the character?

A conventional Cartesian character controller answers (3) directly and (1) and
(2) badly: arc length has to be recovered by projecting onto the curve, and
"am I on the road" becomes a raycast or a mesh query that can be tunnelled
through at speed.

## Decision

The player's position is `(stationMetres, lateralMetres, heightMetres)` — a
point in the road's own curvilinear frame — not a Cartesian point. Each step:

```
dAlong   = v·cos(h)·dt
dLateral = v·sin(h)·dt
dStation = dAlong / (1 − lateral·κ)          Frenet correction
h       -= κ·dStation                        the road turned; the player didn't
grounded = |lateral| ≤ halfWidth(station)
```

where `v` is signed speed along the character's facing and `h` is heading
_relative to the road tangent_.

Cartesian position is derived for rendering only:
`P(station) + lateral·N(station) + height·up`.

## Alternatives considered

**Cartesian physics with projection onto the centreline.** The conventional
choice. Requires, every step, a nearest-point search along the centreline to
recover station — a bounded search plus refinement, whose window grows with
speed, and which becomes ill-conditioned once the character is well off the
road (the nearest point can jump across a hairpin). Rejected: more code, more
failure modes, and it makes the authoritative journey coordinate a _derived_
quantity.

**Cartesian physics with a collision mesh and raycasting.** Rejected outright:
tunnelling. At 10,000 m/s a 60 Hz step is 167 m, fifteen road widths. Swept
tests or sub-stepping would be mandatory, and both cost more than they are
worth when the exact answer is available analytically.

**Curvilinear while grounded, Cartesian once airborne, with reprojection.**
Considered and prototyped mentally. It handles a long fall more honestly, but
it needs the projection machinery anyway and introduces a state transition
right at the moment the player cares most. Rejected in favour of staying
curvilinear and freezing station once the chart stops being meaningful (below).

## Consequences

**Requirements satisfied by construction rather than by care:**

- _Walking backward reduces route position_ — `v` is signed, so `dStation` is.
- _Lateral movement creates no false forward progress_ — at `h = ±90°`,
  `cos(h) = 0` and `dStation` is **exactly** zero, not approximately.
- _The road does not steer the character_ — `h` is heading relative to the
  tangent, and the `h -= κ·dStation` term subtracts the tangent's own rotation.
  A player who holds forward through a curve without steering drifts to the
  outside edge and falls off. That is the intended behaviour.
- _No invisible barriers_ — the surface test is an inequality, not a
  constraint. Nothing pushes the character back.
- _No tunnelling at any speed_ — `movement.test.ts` drives the character at
  2,000 m/s (33 m/step) and the edge is detected in the step it is crossed.
- _Collision precision is independent of station_ — the comparison involves
  `lateralMetres` (order 10) and never the station magnitude.

**The Frenet correction is not optional.** A path offset laterally by `t` on a
curve of curvature `κ` is `(1 − tκ)` times the centreline length. Without the
factor, walking along the inside of a curve would under-report progress. With
it, the per-step path length is exactly `|v|·dt`.

**The chart has a boundary, handled explicitly.** `1 − lateral·κ` degenerates
as `lateral → 1/κ`. The implementation clamps the factor at 0.25 and sets
`stationFrozen` once `|lateral| > 4 × halfWidth`, after which station stops
changing. With a 95 m minimum radius and 5.5 m half-width, `|lateral·κ| ≤ 0.23`
at the freeze point, so the chart is always well inside its valid range while
in use.

**Negative consequences, accepted:**

- While falling well off the road, station is frozen rather than tracked. The
  character's horizontal drift during a fall is therefore not reflected in
  route position. Nothing depends on it — the attempt is over — but it is a
  deliberate inaccuracy.
- Anything that is not "on or near the road" needs a different representation.
  Princess Snake's palace and King Kai's planet will need local volumetric
  collision. That must be added alongside the road chart, not instead of it.
- Banking (roll) cannot be expressed without extending the chart. M0 has none.

## Open risks

- Jump arcs are integrated in the same curvilinear chart, so a long jump over a
  tight curve follows the road's curve slightly rather than a true parabola.
  Imperceptible at M0 speeds and jump heights; would matter if jumps became
  long.
- The `CHART_ABANDON_HALF_WIDTHS = 4` and `0.25` clamp constants are derived
  from the current minimum radius and half-width. If either config value
  changes substantially, they need rederiving. They are not currently asserted
  against the config.
