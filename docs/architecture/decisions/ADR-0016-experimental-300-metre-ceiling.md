# ADR-0016: An experimental 300 m/s ceiling, and the ceiling as a terrain constraint

Status: **proposed** — this changes the meaning of an approved requirement and
needs the owner's approval (supersedes ADR-0015's 500 m/s)
Date: 2026-11-29
Milestone: M1.2

## Context

ADR-0015 raised the normal-gameplay ceiling to 500 m/s on the owner's report
that they had reached that speed with developer tools and found it
"reasonably controllable on straightaways". It was `proposed`, and the owner
played it and answered:

> *"Hairpin turns are virtually impossible to navigate at 500 m/s.
> Deceleration needs to be easier. A maximum running speed of 300 m/s is
> preferable."*

So 500 m/s is rejected and 300 m/s is the owner's own figure. That alone would
be a one-constant change. What makes it an ADR is what the measurement showed
about the previous one.

### The cap was silently deciding how curved the road could be

The owner's other complaint was about the road:

> *"The road appears to consist primarily of long straightaways interrupted by
> random sections of extreme turns. Snake Way should feel more naturally
> serpentine."*

`npm run report:geometry` (new in M1.2) measured the M1.1 world and found it
**86.1% effectively straight** by length, with a longest continuous straight of
**2,090 km** and **100% of its bends turning more than 90 degrees**. The
label-based terrain report had said 30.5% serpentine, and both were true: a
formation's name is not its geometry.

The cause is arithmetic. ADR-0014's adaptive steering holds lateral
acceleration constant, so the tightest radius followable at the cap is
`v^2 / budget`, and the generator builds high-speed road at three times that
for margin:

| Cap | Followable | Road built at |
| --- | --- | --- |
| 100 m/s | 69 m | 772 m |
| 500 m/s | 1,736 m | **5,208 m** |
| 300 m/s | 625 m | 1,875 m |

Road stops reading as curved above about **4,091 m** — the radius whose
deflection over a 300 m sight line is one road width. At 500 m/s, road runnable
at the cap was therefore **necessarily straight-looking**, and the only
curvature a player could see came from the tight formations, whose radii are a
few hundred metres and which turn more than 90 degrees. "Long straightaways
interrupted by random sections of extreme turns" is a precise description of
what that generator could produce.

The same relationship governs elevation: crest safety needs
`kappa_v <= g / v^2`, so a 5% grade change needs 1.1 km of run-in at 500 m/s
and 410 m at 300. Hills were impossible for the same reason curves were.

## Decision

**Set the normal-gameplay ceiling to 300 m/s, and record that the ceiling is a
world-geometry constraint and not only a player limit.**

- `PRODUCTION_MAX_RUN_SPEED_METRES_PER_SECOND = 300`, still enforced in
  `effectiveSpeedCeiling` so no progression configuration can raise it.
- The generator's `HIGH_SPEED_MINIMUM_RADIUS_METRES` and the crest-safety span
  are **derived** from the constant, so they moved with it rather than being
  retuned by hand.
- The constant's documentation now states the relationship explicitly, so the
  next person to change the cap knows they are changing the terrain.
- Progression uses the brief's revised anchors, reaching 300 m/s only at
  kilometre 1,000,000. The journey is **1,194 hours** of active travel at the
  earned maximum.
- Active braking (70 m/s², 3.2 g) is part of the same decision: the owner asked
  for easier deceleration in the same breath, and a lower cap with a stronger
  brake is what makes a visible curve a thing you can take rather than a thing
  you hit.

## Alternatives considered

| Approach | Why not |
| --- | --- |
| **Keep 500 m/s and widen the road, or open the radii further** | This is what M1.1 did implicitly and it is the thing the owner rejected twice: ADR-0012 already forbade "enormous featureless highways", and the measurement shows that is exactly what 500 m/s produces. |
| **Keep 500 m/s and accept straight road** | Contradicts the owner's direct report. The road is the game. |
| **A speed that varies with terrain** | Automatic speed limiting, which the brief forbids in two places. The player-chosen speed target already gives them that control. |
| **400 m/s, as a compromise** | The followable radius at 400 is 1,111 m and the road would be built at 3,333 m — inside the straight-looking threshold, but only just, and nobody asked for 400. 300 is the owner's figure. |
| **Raise the lateral acceleration budget instead of lowering the cap** | Would keep 500 m/s and restore curvature, at 400 m/s² (41 g) for the same radius. The budget is already 14.7 g and is itself unvalidated; this would be solving a playtest complaint by making the controls heavier in a way nobody has felt. |

## Consequences

- **A third change to the journey's scale**: 2,778 hours (M1), 781 (M1.1),
  1,194 (M1.2). Each was a by-product of changing the cap or the anchors for
  other reasons. The owner should decide whether 1,194 is the intended scale.
- **The world had to be regenerated.** Generation version 4, identity
  `a027a568c1923e4e`. No earlier save would load, which costs nothing today
  because persistence does not exist yet.
- **The terrain fix and the cap change cannot be separated.** Reverting the cap
  to 500 would re-flatten the road, because the radii are derived from it.
- Shortcuts get slightly more valuable: the break-even speed above which a jump
  is slower than running round the gap is about 240 m/s, which is now inside
  the playable range rather than halfway to the ceiling.
- 300 m/s in tight terrain still falls. The speed target remains the mechanism
  for that, and it remains the player's choice.

## Open risks

| # | Risk |
| --- | --- |
| 1 | **Unapproved.** The cap, the terrain distribution, the braking rate and the anchors are all experimental and interdependent: approving one and rejecting another may not be coherent. |
| 2 | The 4,091 m "straight-looking" threshold is a judgement about human perception, measured in metres but not validated by a human. If it is wrong, the terrain conclusions move with it. |
| 3 | 1,194 hours is 43% of the duration ADR-0012 accepted on purpose. Nobody has asked for the pilgrimage to be shorter. |
| 4 | The relationship recorded here means the cap can no longer be tuned casually. A future "let's try 400 m/s" is a world regeneration and a save invalidation. |
