# ADR-0015: Experimental 500 m/s ceiling

Status: **SUPERSEDED BY ADR-0016.** The owner played it and asked for 300 m/s.
Retained because its reasoning about steering authority is still correct and is
what ADR-0016 builds on; only the number was wrong.

Was: **proposed — this ADR changes an owner-approved decision (ADR-0012's
100 m/s cap) and is not accepted until the owner validates the revised
controls**
Date: 2026-11-29
Milestone: M1.1

## Context

ADR-0012 fixed the maximum normal running speed at 100 m/s, on the owner's
report that movement became unpredictable above it, and accepted the 2,778-hour
journey that followed.

The owner then reached ~500 m/s with developer tools and reported it
"reasonably controllable on straightaways" once steering sensitivity was
reduced. M1.1 §7 asks for a 500 m/s ceiling "for evaluation" and says
explicitly: *"Do not treat this as a permanently approved final cap until the
owner validates the revised controls."*

## Decision

**`PRODUCTION_MAX_RUN_SPEED_METRES_PER_SECOND = 500`, as an experiment.**

Applied consistently to running progression, grounded movement, configuration
validation, HUD reporting and developer tools, as §7 requires. Enforced in
`effectiveSpeedCeiling`, so no progression configuration can exceed it without
the named `developerExperimentAboveCap` flag.

Three things are deliberately NOT part of this decision:

- **Airborne momentum is not capped.** §7 asks to distinguish running-speed
  limits from physically inherited momentum: a character that leaves the ground
  at 500 m/s keeps 500 m/s horizontally, and falling velocity is bounded by
  gravity and the fall threshold, not by this number.
- **The road is not widened.** It stays 11 m. §7 forbids "an excessively wide
  highway" and the geometry answer was a larger radius, not a wider road.
- **Research fixtures above 500 m/s remain**, isolated behind the developer
  flag, and impose no requirement on the production world.

## Alternatives considered

| Approach | Why not |
| --- | --- |
| **Keep 100 m/s** | Ignores direct evidence that the ceiling was a steering problem, and leaves the owner's own 500 m/s experience unexplained. |
| **Raise the cap without changing steering** | This is the configuration that produced "movement becomes unpredictable". The cap and the steering model cannot be separated. |
| **Pick an intermediate ceiling (250 m/s)** | Would need the same steering work and would answer a question the owner did not ask. 500 m/s is the speed they actually reached and judged. |
| **Make the ceiling terrain-dependent** | Automatic speed limiting, which §9 forbids: "No automatic selection of safe speeds based on road curvature." The adjustable target gives the player that choice instead. |

## Consequences

- **The journey's scale changes twice over.** The 500 m/s ceiling alone would
  take ADR-0012's 2,778 hours to 556; combined with §10's anchored progression
  curve the measured figure is **781 hours** at the earned maximum. ADR-0012
  accepted 2,778 hours as a deliberate design choice, so this is a change to
  something the owner approved on purpose and it needs their answer.
- The terrain had to be rebalanced (§5) and the high-speed radius re-derived
  (5,208 m) for the speed to be usable at all.
- 500 m/s is sustainable on about 30% of the route by design — the
  straightaways — and not on the rest.
- Jumping at high speed becomes a near-certain fall on curved road unless the
  player steers in the air, because a 2.2 s flight at 300 m/s covers 660 m and
  the road moves out from under it.
- **Shortcuts stop being shortcuts.** Flight time is a fixed 2.22 s at every
  speed, so the time a jump saves is the running time of the distance it
  bypasses minus that flight. The median shortcut bypasses 524 m, which breaks
  even at **236 m/s**: above that, jumping a gap is slower than running round
  it. Taking every shortcut on the route is a saving of 18.5 hours at 100 m/s
  and a net **loss** of 1.5 hours at 500. Measured in
  `docs/evidence/shortcut-distribution.txt`. ADR-0012 already said shortcuts
  are a skill expression rather than a route optimisation; at this ceiling they
  are not an optimisation at all, and the interface must not imply otherwise.

## Open risks

| # | Risk |
| --- | --- |
| 1 | **Unapproved.** Everything above is reversible — the cap is one constant — but the terrain distribution, the high-speed radius and the progression curve were all derived from it, so reverting the cap means revisiting all three. |
| 2 | 781 hours against ADR-0012's accepted 2,778 is a 72% reduction in the journey's length. Nobody has asked for that reduction; it is a by-product of the cap and the anchor curve, and the owner may want the anchors moved rather than the cap. |
| 3 | A 600-second run at the cap across straightaway, serpentine and tight terrain fell five times. The speed is only usable with the speed target, and the speed target is itself unvalidated. |
| 4 | Whether the route should offer gaps that are *challenging* at 500 m/s -- hundreds of metres wide, against today's 191 m maximum -- is an open design question. Nothing was widened, because range stopped being the binding constraint (aim is) and widening gaps would change geometry the owner has not approved. |
| 5 | M1.2 will tie saves to this world. A cap change afterwards does not invalidate a save by itself, but a terrain change does, and the two are linked. |
