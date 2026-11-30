# ADR-0028: Airborne poses are selected by the sign of the simulation's vertical velocity, with a dead band at the apex

Status: accepted
Date: 2026-11-30
Milestone: M1.4-C3

## Context

Until M1.4-C3 the character sprite had one airborne state. A04 and A05 split it
in two: a three-frame rising sequence and a single controlled falling pose. The
engine has to decide which one the player is in, every frame, and the decision
has to be right at the one moment it is hardest — the apex, where the character
is neither rising nor falling.

Three constraints shaped the answer. §10 forbids altering simulation velocity
to simplify animation selection. §11 forbids the transition flickering. §5
requires the ascent's final frame to be held "until physical descent begins",
which is a statement about the apex too.

A bare sign test on the vertical velocity fails at exactly the apex: the
velocity passes through zero and lingers near it for several frames while
gravity and the integrator interact, so the pose alternates visibly. Measured
with a zero tolerance against a realistic dither sequence, the state changes
more than three times in six frames.

## Decision

**Ascending above `+tolerance`, descending below `−tolerance`, and inside the
band the previous answer is held.** The tolerance is
`visual.characterSprite.apexToleranceMetresPerSecond`, 0.5 m/s, and it is
rendering-only.

The velocity is read from the simulation as
`airborneCartesian ? airVelocityY : verticalSpeedMetresPerSecond` — the same
expression `CollisionProbe` uses, so the animation and the probe cannot
disagree about which way the character is moving. Nothing writes to it.

Holding rather than defaulting is the load-bearing part, and it does two jobs
with one rule: it removes the flicker, and it produces §5's required apex
behaviour for free. The ascent is a one-shot that clamps on its final frame, so
"hold the previous answer" and "hold the tucked pose through the apex" are the
same sentence.

`chooseAirborneState` is exported separately from `chooseAnimationState`
because the apex is the one transition §11 and §16 single out, and it is far
easier to test a three-argument function across a simulated arc than to drive a
whole jump.

## Alternatives considered

**A bare sign test.** Simplest. Rejected on measurement: it flickers at the
apex, which is the one place this function is watched.

**Hysteresis on the altitude instead of the velocity.** Would also damp the
apex. Rejected because altitude does not answer the question being asked —
a character can be high and rising or high and falling, and the pose depends on
which.

**Track the peak altitude and switch when it starts decreasing.** Equivalent in
effect, but it needs state that can go stale across a reset or a rebase, and it
answers later than the velocity does.

**Derive the vertical velocity in the renderer from frame-to-frame position.**
Rejected outright: it would be a second, disagreeing source of truth for a
quantity the simulation already owns, and it would be wrong during a
floating-origin rebase.

**Clamp the simulation's velocity to zero near the apex** so the sign test is
stable. Rejected: §10 forbids altering simulation velocity to simplify
animation selection, and it would change the physics to suit the artwork.

## Consequences

- `airborne` is no longer selected by anything. It survives as a state name an
  atlas may *declare*, so a future package supplying one undirected airborne
  pose still resolves, and it sits in both airborne fallback chains.
- The fallback chains for `ascend` and `descend` put `run` **last**, after
  every airborne pose and after `idle`. §6 forbids a running animation while
  falling, and the chain is the enforcement.
- A tolerance that is too wide would hold the wrong pose into a visible fall.
  0.5 m/s is crossed in about 0.05 s at the game's gravity, which is short
  enough that the switch still reads as happening at the top of the arc.
- The dead band is observable (`animation().verticalSpeedMetresPerSecond`) and
  adjustable by a developer control, so the owner can see and challenge it.

## Open risks

- **The tolerance is unvalidated by a human.** It is measured to produce
  exactly one transition per arc; whether the switch *looks* like it happens at
  the right moment is the owner's judgement and has not been given.
- **A05 is undelivered**, so `descend` currently resolves to the ascent atlas.
  The selection logic is correct and the artwork is not there; the two should
  not be confused when reading screenshots.
- **One tolerance for every airborne situation.** A jump, a fall from the road
  and a cancelled flight all use the same band. Cancelling flight was measured
  to hand the character back to gravity still rising, which this handles
  correctly, but a future movement mode could want a different band.
