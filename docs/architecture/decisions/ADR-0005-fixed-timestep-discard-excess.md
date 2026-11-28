# ADR-0005: Fixed 60 Hz timestep that discards excess accumulated time

Status: accepted
Date: 2026-11-28
Milestone: M0

## Context

The brief requires that tab suspension not cause uncontrolled catch-up, that
pausing prevent progression, that resuming not apply elapsed wall-clock time as
movement, and that journey progress never be calculated from elapsed
wall-clock time. There is also an owner-established "no offline progression"
default.

Those requirements point at a specific choice: when the simulation has fallen
behind real time, what happens to the missing time?

## Decision

A fixed 60 Hz accumulator with three hard bounds:

1. At most **5 fixed steps** run per rendered frame.
2. Accumulated time above **0.25 s** is **discarded**, not simulated. The
   discarded total is tracked and surfaced in the HUD.
3. While paused the accumulator is **held at zero**, so paused wall-clock time
   cannot be banked.

`step` is always invoked with `1/60`, never with the frame delta. Nothing in
the simulation layer calls `performance.now()`; it appears only in `main.ts`,
to measure the frame delta. Rendering interpolates between the previous and
current step using the leftover accumulator as alpha.

A `visibilitychange` back to visible calls `discardPendingTime()` explicitly,
and `blur`/`visibilitychange` both clear held inputs.

## Alternatives considered

**Simulate all accumulated time (unbounded catch-up).** The standard
"fix your timestep" advice for simulations that must stay in sync with real
time. Rejected: a tab backgrounded for ten minutes would run 36,000 steps on
resume, which both hangs the page and converts ten minutes of not playing into
ten minutes of distance. That is offline progression by accident.

**Variable timestep (integrate with the frame delta).** Rejected: makes
movement frame-rate dependent, makes the simulation non-reproducible, and makes
the determinism tests meaningless.

**Clamp the frame delta but carry the remainder forward.** Rejected: a machine
that cannot keep up accumulates a permanently growing debt, so it falls further
behind every frame and never recovers. The implementation explicitly drops the
remainder when the per-frame step budget is exhausted.

**Pause by zeroing the input instead of stopping the loop.** Rejected: the
simulation would still tick, so anything time-based (later: stamina recovery)
would advance while paused.

## Consequences

- A suspended tab runs 5 steps on resume, not thousands.
- Pausing and resuming cannot produce distance. Asserted by the test
  `movement.test.ts › prevents progression while paused and does not bank elapsed time`,
  and by the browser test.
- Identical step counts for a steady 60 fps frame schedule and a 30 fps one.
  Asserted by `fixedTimestep.test.ts`.
- **A machine that cannot sustain 60 steps/s runs the simulation in slow
  motion** rather than skipping ahead. This is the deliberate trade: progress
  must be earned, so losing simulated time is better than gifting distance.
  The consequence is that simulated time and wall-clock time diverge, and a
  slow machine makes the journey take longer in wall-clock terms while taking
  the same amount of held-forward input. The HUD reports both the step count
  and `discardedSeconds` so this is visible rather than mysterious.
- 5 steps/frame means the loop can sustain real time down to 12 fps before it
  starts dropping simulated time.

## Open risks

- 0.25 s and 5 steps/frame were chosen, not derived from measurement on target
  hardware. They have not been validated against a real low-end machine.
- Slow-motion-under-load is the right trade for a game about earning distance,
  but it has never been experienced by a human. If it feels like input lag
  rather than slow motion, it will need revisiting — possibly by lowering the
  simulation rate under sustained load rather than dropping time.
- No mechanism detects sustained slow motion and tells the player. A player on
  a slow machine would simply find the game sluggish and not know why.
