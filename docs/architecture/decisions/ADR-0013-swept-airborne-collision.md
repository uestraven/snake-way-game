# ADR-0013: Resolve airborne landing by a swept test on the closing gap

Status: accepted (supersedes ADR-0007's landing rule)
Date: 2026-11-29
Milestone: M1.1

## Context

ADR-0007 moved airborne motion into Cartesian coordinates and resolved landing
with an endpoint test:

```
hit = findSurface(end of substep)
if (hit !== null && airVelocityY <= 0 && hit.height within a window) land
```

The owner reported that "at high speeds, the character occasionally falls
completely through the road". It was reproduced: at 400 m/s on a 10% grade the
character ends **276.5 m below a valid road surface** and then falls.

The cause is the combination of the endpoint test and the velocity gate. On a
climbing road the surface overtakes the character *during its ascent* — at
400 m/s a 10% grade climbs 40 m/s while an 18 m/s jump decays, so the character
never gets more than 1.46 m of clearance and crosses into the road while still
rising. `airVelocityY <= 0` refuses the landing. By the time the velocity turns
negative the character is metres inside the road and the recovery window
(`|dy| + 1.2 m`) cannot catch it.

M1.1 §12 anticipates exactly this: "Do not assume endpoint-only collision
checks are sufficient."

## Decision

**Query the surface at both ends of every airborne substep, and decide on the
direction the gap to the road is closing.**

- **Crossing** (gap closing, was above, now below): solve for the fraction of
  the substep at which contact occurred, rewind the position to that point, and
  land there. Contact is a property of the trajectory, not of the sample.
- **Already inside and still sinking**: land immediately. The only alternative
  is to continue descending through solid road.
- **Gap opening**: no landing. This is what the instant of takeoff looks like.
- **Descending within the landing tolerance**: land, as in ADR-0007 — a
  touchdown that does not cross the surface.

The sign of the character's vertical velocity does not appear. A road rising
into a climbing character is a landing.

Two hits count as the same surface only when they share a section and are close
in station, so a character flying between two switchback legs cannot "cross" a
surface that is not there.

## Alternatives considered

| Approach | Why not |
| --- | --- |
| **Widen the recovery window** (`|dy| + k` for larger k) | Treats the symptom. The character was 17 m inside the road by the time the gate opened; any window wide enough to catch that would also snap the character onto surfaces it was nowhere near. |
| **Remove the velocity gate, keep the endpoint test** | Tried. The takeoff step then lands instantly: at takeoff the character is inside the tolerance band, so the test lands it again and the jump never happens. |
| **Track "has cleared the ground since takeoff"** | Tried. Fixes 400 m/s and breaks 500 m/s, where the road climbs 50 m/s against an 18 m/s jump — the character is 0.44 m inside the road one step after takeoff, can never clear it, and the flag forbids the landing it needs. |
| **More substeps** | The substep budget already bounds displacement to 1.5 m. The failure is not resolution: the character crosses the surface cleanly and the test refuses to notice. |
| **Raycast a collision mesh** | Rejected in M0 and still rejected: mesh generation on the simulation side, and it reintroduces tunnelling at speed. |

## Consequences

- A character cannot end up inside the road on any grade at any speed the game
  allows. Asserted across 4 grades × 5 speeds on authored slopes and 8 speeds
  on two terrain categories of the real route.
- **Legitimate falls still happen.** A jump aimed off the road still falls, and
  a jump off a descending road still flies. §12 forbids "invisible safety
  mechanisms that prevent legitimate falls", and a fix that landed everything
  would have been worse than the defect; both are asserted.
- The landing position is the contact point, not the substep's end, so a
  landing no longer displaces the character by up to one substep of travel.
- **Two surface queries per airborne substep instead of one.** At 500 m/s with
  six substeps that is twelve queries per step rather than six. Measured cost
  is 0.03% of the 60 Hz budget, so this is affordable — but airborne cost is
  now the dominant collision cost and anything that makes `findSurface` slower
  hits it twice.
- A character may now land while moving upward, which is visible: a jump into a
  rising road ends sooner than the ballistic arc would suggest. That is
  correct, and the alternative was falling through.

## Open risks

| # | Risk |
| --- | --- |
| 1 | The crossing test interpolates the position **linearly** across the substep. The real trajectory is parabolic, so the contact point is slightly off — bounded by the substep's own curvature, which at 1.5 m of displacement is millimetres, but it is an approximation. |
| 2 | "Same surface" is judged by section and station proximity. Two genuinely different pieces of road at the same station on the same section — which the generator does not currently produce — would be compared as one. |
| 3 | The gap-closing rule depends on `findSurface` returning the *same* surface at both ends of a substep. Where two surfaces are equally close, the scoring could alternate between them and suppress a crossing. Not observed; not impossible. |
| 4 | Nobody has played it. The probe is thorough and synthetic. |
