# ADR-0026: Sprite animation is paced by an anchored frames-per-second curve, driven from simulated time

Status: accepted
Date: 2026-11-30
Milestone: M1.4-C2

## Context

M1.4-C2 integrated art package A03, the rear-facing running cycle. Two
questions had to be settled to play it at all, and both constrain every future
animated package.

**How fast does it play?** The run speed range in Snake Way is enormous: the
walk speed is 8 m/s and the earned ceiling is 300 m/s, a factor of 37. M1.4-A
had specified a √speed rule with a hard cap in cycles per second. That rule was
written before there was any artwork to look at, and inspecting it against the
real cycle showed the problem: it was calibrated at the slow end and produced
15.9 cycles/s at the ceiling — a quarter of a cycle per rendered frame, which
is a strobe, and the cap was the only thing standing between the player and it.
A formula that is correct at one end of a 37× range and absurd at the other is
not a formula worth keeping.

**What clock does it advance on?** The obvious implementation advances the
animation phase by the renderer's frame delta. That is wrong here in two ways
the project cares about. Pausing the game would not pause the cycle, so Goku
would keep running behind the pause menu. And a backgrounded tab would either
accumulate a huge delta on return or keep animating a simulation that is not
running — the kind of defect that only shows up as a complaint about a
character teleporting mid-stride.

A third constraint came from the delivery itself: the specification asked for
eight frames and six arrived. Any design that bakes the frame count into code
makes the *specification* authoritative over the *artwork*, which is backwards
— the artwork is the thing being approved.

## Decision

**Three rules, all of them in `src/rendering/`.**

1. **The run cadence is an anchored curve in frames per second**, not a
   formula and not cycles per second. `RUN_ANIMATION_RATE_ANCHORS` in
   `src/config/GameConfig.ts` lists (speed, FPS) pairs — 30→10, 60→12,
   100→13, 150→14, 200→15, 300→16 — interpolated linearly between anchors and
   **held flat outside them**. Frames per second rather than cycles per second
   because frames are what the artwork has and what a human can judge; a
   cycles-per-second figure means something different for a six-frame cycle
   than an eight-frame one.

2. **The animation advances on simulated time.** `Renderer` computes
   `simulatedDeltaSeconds` from the change in simulation tick multiplied by the
   fixed step, and passes that to `CharacterSprite.update`. The wall clock is
   never consulted.

3. **The frame count comes from atlas metadata, every frame, with no
   fallback.** `entry.atlas.framesPerRow`, validated at manifest load against
   the image width. No code anywhere in the character pipeline names a frame
   count.

The phase itself stays a 0..1 accumulator rather than a frame index, so a rate
change mid-cycle changes the rate and never the position.

## Alternatives considered

**Keep the √speed rule and retune its constants.** Cheaper, and it was already
tested. Rejected because the shape is the problem, not the constants: a power
law has one knee and this range needs the cadence nearly flat over the top two
thirds. Six anchors are also *inspectable* — the owner can be shown a table and
disagree with a specific row, which they cannot do with an exponent.

**Linear speed→FPS with a cap.** Simplest of all. Rejected: linear looked right
at 10 m/s and absurd at 100, which is how the √ rule got chosen in the first
place. Anchors subsume both and cost nothing extra.

**Advance on the render delta and special-case pause.** Would have worked for
pause. Rejected because it does not fix the backgrounded tab, and because every
future state that needs freezing — a cutscene, King Kai's arrival sequence,
the Princess Snake palace — would need its own special case. Driving from the
simulation makes the property structural: anything that stops the simulation
stops the animation, with no code to remember.

**Advance on wall clock and clamp the delta.** Clamping hides the symptom and
leaves the animation and the simulation on two clocks that disagree. Rejected.

**Default the frame count to the specified eight when metadata is absent.**
Rejected outright. A default here would have sampled across frame boundaries on
the real delivery and produced a subtly smeared cycle that no test would have
caught — the atlas would have looked plausible. Metadata is required and a bad
manifest is a load error.

## Consequences

- Pausing the game, in any way and for any reason, freezes the animation. No
  future pause path needs to remember to.
- A backgrounded tab accumulates no animation phase, because it accumulates no
  ticks.
- The cadence is tunable by a non-programmer reading a table of six numbers.
- Any art package may deliver any frame count, and the engine plays it. A03's
  six frames needed no code change; a future four-frame brake cycle will need
  none either.
- The *future* full-coverage run package was revised from eight frames per
  direction to six, because its rear row must be A03 or the stride jumps when
  the player turns. The delivery now constrains the specification, which is the
  intended direction.
- `walkCyclesPerSecond`, `runCyclesPerSecond` and `maximumCyclesPerSecond`
  survive in the config and still govern the non-run states and the developer
  placeholder atlas. Two pacing models coexist; that is deliberate for now and
  should collapse into one when brake, airborne and flight artwork arrives.

## Open risks

- **The anchors are unvalidated by a human.** The engine honours them, which is
  tested; whether 16 FPS at 300 m/s *feels* right is a judgement the owner has
  not yet made. The curve is the most likely thing in this ADR to change.
- **Two pacing models is one more than there should be.** If A04 and A05 arrive
  and the cycles-per-second path is still there for them, the collapse should
  happen then rather than being deferred again.
- **Simulated-time pacing couples the animation to the fixed step.** Changing
  the simulation's step rate would change every animation's apparent speed. The
  step is a settled architectural constant, but this is now one more thing that
  depends on it.
