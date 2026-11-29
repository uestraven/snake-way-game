# ADR-0012: Literal distance at a 100 m/s cap, and a 2,778-hour journey

Status: accepted; **the 100 m/s cap is superseded by ADR-0015** (experimental
500 m/s). The literal-distance decision stands. (supersedes ADR-0006)
Date: 2026-11-28
Milestone: M1

## Context

ADR-0006 was `proposed` and asked the owner to accept two things together:

1. **the literal mapping** — 1 simulated metre = 1 route metre, no multiplier;
2. **a recommendation for how to make it playable** — late-game speeds of
   10,000–25,000 m/s (Mach 30–70), a minimum curve radius that opens to
   hundreds of kilometres near the end, and road widening from 11 m to 20–30 m.

The owner played M0.2 and answered both, differently:

> *"Movement becomes fairly unpredictable above 100 m/s. A maximum running
> speed of 100 m/s is acceptable."*

and, in the M1 brief:

> *"Do not design the production road around Mach 30–80 movement."*
> *"Do not turn the later portions into enormous featureless highways."*
> *"Do not prioritize conventional completion times over the pilgrimage's
> identity."*

So the literal mapping is **approved** and the mechanism ADR-0006 proposed for
coping with it is **rejected**. That is a different decision, not an amendment
to the old one, which is why this ADR supersedes rather than edits.

## Decision

**Keep distance literal, cap normal gameplay at 100 m/s, and accept the
journey duration that follows.**

- 1 simulated metre = 1 route metre = 1 displayed metre. No multiplier
  anywhere, as in M0.
- `PRODUCTION_MAX_RUN_SPEED_METRES_PER_SECOND = 100`, enforced in
  `effectiveSpeedCeiling` rather than declared in a config, so no progression
  configuration can raise it. The only way past it is the explicit
  `developerExperimentAboveCap` flag, which only developer code sets and which
  the production build check asserts is absent.
- **1,000,000 km at 100 m/s is 10,000,000 seconds — about 2,778 hours of
  active travel.** Roughly 116 days of continuous running, or an hour a day for
  seven and a half years.
- The road's geometry is calibrated to 100 m/s and stays a **narrow suspended
  pathway at 11 m throughout**. It does not widen, and the later portions are
  not straighter than the earlier ones.
- The M0.1 high-speed research fixtures (to 27,778 m/s) remain available as
  isolated developer experiments and impose no requirement on the production
  world.

### The duration is the design

This is the part worth stating plainly, because it is the part that looks like
a mistake and is not. The owner's framing:

> *"The intended experience is a long-term pilgrimage, consistent with the
> owner's reference to Goku's journey taking ten months."*

In the source material the journey takes months of in-world time. 2,778 hours
is not a number to be engineered away; it is the point, and persistence (M2) is
what makes it reachable rather than theoretical. A player returns to the road
over months, and the road is still there, at the kilometre they left it.

Scaling the speed to compress the duration would deliver "Snake Way, finished
in a weekend", which is a different game.

## Alternatives considered

| Approach | Why not |
| --- | --- |
| **ADR-0006's recommendation: Mach 30–70 late game, radii in hundreds of km, 20–30 m road** | Rejected by the owner on direct evidence: above 100 m/s the movement is unpredictable, and the geometry it needs destroys Snake Way's visual identity — a road with a 200 km radius is a straight line, and a 30 m road is not a narrow pathway above the clouds. It also finished the journey in 11–28 hours, which optimises exactly the thing the owner said not to optimise. |
| **A distance multiplier** (1 simulated metre = N route metres) | Never implemented and still rejected. It makes the displayed kilometre count a lie, and R03's "exactly 1,000,000 kilometres" becomes a label rather than a fact. |
| **A shorter route** | Contradicts R03, which is owner-approved and unchanged. |
| **Offline or idle progression** | Explicitly forbidden by the architectural defaults, and it would make the pilgrimage something that happens without the player. |
| **Keep 100 m/s but widen the road late** | The owner forbade it, and the geometry calibration shows it is unnecessary: a 772 m radius is comfortably followable at 100 m/s on an 11 m road with 88% of the steering authority unused. |

## Consequences

- **A completed journey is a multi-year commitment at a casual cadence.** No
  human has traversed it and none will before persistence exists. Any claim
  about the full journey remains a claim about geometry and arithmetic, never
  about play.
- Progression's ceiling moves from 1,000 m/s to 100 m/s. The curve itself is
  unchanged (base 30 m/s, 200 km scale, exponent 0.5), so it now meets the cap
  at about 2,000 km of running instead of continuing to 220,000 km. M1 section 5
  says to enforce the cap without otherwise changing the curve, and final
  progression timing is deferred.
- The road can be narrow and demanding everywhere, which is what makes the
  jumping mechanic meaningful: a shortcut across a 60 m gap matters on an 11 m
  road and is meaningless on a 30 m one.
- Shortcuts (ADR-0008) now have a clear purpose beyond novelty: they are the
  only mechanism that shortens the journey at all, and the measured total is
  about 1% of the route if every one is taken. That is a rounding error against
  2,778 hours, which is the right magnitude — they are a skill expression, not
  a route-planning optimisation.
- Nothing in the code refers to 27,778 m/s except developer-only modules.

## Open risks

| # | Risk |
| --- | --- |
| 1 | **2,778 hours has never been validated as desirable by anyone who has played more than an hour.** The owner has endorsed the direction, not the duration as experienced. |
| 2 | The journey's length makes any balance error enormously expensive to discover: a progression curve that is slightly wrong costs hundreds of hours to notice. |
| 3 | Without persistence the cap makes the game *less* finishable than ADR-0006's proposal would have. M2 is therefore not optional; it is the milestone that makes M1's decision coherent. |
| 4 | A player who reaches the 100 m/s cap after ~2,000 km of running has 998,000 km left with no further improvement to earn. What progression means after the cap is an open design question (it was P4 in M0.2 and still is). |
| 5 | The source material's "ten months" is in-world time, not play time. Treating it as a design target is an interpretation, and the owner's interpretation — but it is an interpretation. |
