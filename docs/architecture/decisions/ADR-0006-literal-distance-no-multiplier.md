# ADR-0006: Keep route distance literal (1 simulated metre = 1 route metre)

Status: superseded by ADR-0012
Date: 2026-11-28
Milestone: M0

> **Superseded.** The owner approved the literal 1:1 mapping and REJECTED the
> recommendation below (Mach 30–70 late game, curve radii in hundreds of
> kilometres, road widening to 20–30 m). See
> [ADR-0012](ADR-0012-literal-distance-at-a-100-metre-cap.md), which records
> the approved decision: literal distance, a 100 m/s cap, an 11 m road
> throughout, and a 2,778-hour journey accepted as the design. This document
> is kept for the reasoning and the alternatives it rules out.
>
> This ADR records what M0 **implemented** (a strict 1:1 mapping) and what the
> coding agent **recommended** for the production game.

## Context

R03: Snake Way has a total authoritative length of exactly 1,000,000 km.
R04: the player must physically hold forward to move forward.

Taken together with human reaction limits, these conflict. Quantified in full
in `docs/architecture/WORLD_SCALE_FEASIBILITY.md`; the short version:

- At 11 m/s the journey is **2.9 years** of held input. At the source
  material's implied ~63 m/s it is **183 days**.
- Finishing in 11–28 hours requires sustained speeds of **10,000–25,000 m/s**
  (≈ Mach 29–73).
- At 10,000 m/s, with a 250 ms reaction time, the player must react to road
  2,500 m ahead. An 11 m road at 2,500 m subtends **0.25°** — about **8 pixels**
  at 1920 px across a 62° field of view. At 25,000 m/s it is 3 pixels.

Meanwhile the engineering is comfortable at those speeds: Float64 station
resolves to 0.12 µm at the far end; collision is an exact inequality with no
tunnelling at 2,000 m/s; the 60 Hz timestep introduces ~2.4 cm of lateral
discretisation error on a minimum-radius curve _at every speed tested_; and
chunk generation sustains ~380,000 m/s.

So the problem is not the distance. It is the combination of that distance with
a fixed-width, fixed-curvature road.

## Decision (as implemented in M0)

**1 simulated metre = 1 route metre = 1 displayed metre.** There is no
multiplier anywhere in the code. `routePositionMetres` runs 0 → 1 × 10⁹, and
the only conversion applied is dividing by 1000 to display kilometres.

## Recommendation (for owner approval)

Keep the literal mapping, and resolve the conflict in the geometry and the
speed curve:

1. Permanent improvement (R08) raises the character's **maximum** speed over
   the journey, reaching roughly 10,000–25,000 m/s by the end.
2. The generator's **minimum curve radius becomes a function of station** —
   tight and winding for the first thousands of kilometres, opening into arcs
   of hundreds or thousands of kilometres by the end. (`minimumCurveRadiusMetres`
   is already consulted per chunk, so this is a small change.)
3. Road width increases moderately, from 11 m to perhaps 20–30 m.

The player therefore never faces "tight road" and "high speed" at the same
time. And because R07 returns a maxed-out player to kilometre zero on the
tight early road, the player's improvement raises the _ceiling_ while the
road decides where the ceiling is usable — making "learning where you can let
go" the game's actual skill rather than "hold W for 28 hours".

What the owner is being asked to accept: **late-game speeds around Mach 30–70,
curves measured in hundreds of kilometres near the end, and 11–28 hours of
held-forward input to finish.**

## Alternatives considered

**Distance multiplier (scaled representation).** `dStation = K × dAlong / …`,
one multiplication in one place.

- _What is scaled:_ the counter, not the road. With K = 100 the player
  physically traverses 10,000 km of generated road while the HUD reads
  1,000,000 km.
- _How movement earns route progress:_ each metre the character physically
  moves advances route position by K metres.
- _Does it change the meaning of R03:_ **yes, materially.** "The player
  genuinely traverses one million kilometres of Snake Way" becomes a displayed
  figure rather than a travelled one.
- _Consequences for collision and visuals:_ none. The geometry is real at 1:1;
  only the counter is scaled. **This is precisely why it is dangerous** — it is
  invisible to a playtester and detectable only by reading the source.
- _Trade-off:_ keeps human-scale speeds, a readable road, a simple camera, and
  a sane completion time, at the cost of the one thing the project is about.
- **Not implemented. Requires explicit owner approval.**

**Canonical speed cap (~63 m/s, 183 days).** Maximum faithfulness, not a
shippable game under R04.

**Scale the world and the character together** (1 unit = 10 m). Does nothing:
every ratio is unchanged.

## Consequences

Of the decision as implemented:

- M0's numbers are honest. Every distance in the HUD, the tests and the reports
  is a real simulated distance.
- The world-scale conflict is visible and quantified rather than papered over.
- Nothing in M0 depends on the recommendation, so rejecting it costs no code.

Of adopting the recommendation (if approved):

- The camera and render-distance work in `WORLD_SCALE_FEASIBILITY.md` §5
  becomes mandatory, not optional, for M2.
- The generator needs a station-dependent curvature budget — a change to
  `RouteConfig` consumption and therefore a `WORLD_GENERATION_VERSION` bump.
- Deceleration must scale with maximum speed (fixed 22 m/s² gives a 2,273 km
  braking distance at 10,000 m/s). Even scaled, "brake before the curve" is not
  a tactic available at endgame speed.

## Open risks

- No human has played above 11 m/s. The entire recommendation rests on
  arithmetic, not on experience.
- The 250 ms reaction figure is a textbook value, not a measurement of this
  game's players. A factor of two either way moves the required radii by a
  factor of four.
- **The complete 1,000,000 km route has never been generated or traversed.**
  Five representative stations were probed. Nothing here should be read as
  validating the full world; that is M7.
