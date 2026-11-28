# ADR-0009: Running experience is route metres earned while running

Status: accepted
Date: 2026-11-28
Milestone: M0.2

## Context

R08 is approved: *running experience and permanent physical improvements
survive failed attempts.* M0 and M0.1 recorded distance but had nothing that
*earned* anything, so the rule had never been given a unit.

M0.2 adds a prototype progression curve
(`maxRunSpeed(xp) = min(cap, base · (1 + xp/scale)^exponent)`). The curve's
parameters are explicitly not being decided here — they are a hypothesis in
`RUNNING_PROGRESSION_PROTOTYPE.md`. What *does* have to be decided, because
every later balance decision rests on it, is **what quantity the curve consumes.**

Three candidates were live:

1. **Path length while running** — metres physically travelled.
2. **Time spent running** — seconds.
3. **Route progress while running** — metres of arc length gained along Snake Way.

The choice was forced by a defect rather than settled by argument. An early
implementation used (1), gated on "running and the station advanced". Pure
sideways movement advances the station by `cos(−π/2)` metres — which is
6.1 × 10⁻¹⁷, not zero — so strafing against a wall of nothing banked **32 m of
credit for 0 m of progress** (defect D-16). Any formulation that gates on a
near-zero float and then awards a different quantity has this hole.

## Decision

**Experience is the route-progress delta, in metres, accumulated by the
grounded integrator on steps where the player holds forward, holds run, and
route progress is positive.**

```ts
const eligible =
  intent.throttle > 0 && intent.wantsRun && appliedStationDelta > 0
    ? appliedStationDelta
    : 0;
```

The quantity awarded *is* the quantity tested, so there is no gap between the
gate and the grant. Consequences fall out rather than needing separate rules:

| Source | Earns? | Why |
| --- | --- | --- |
| Grounded running that advances the route | **yes** | the intended case |
| Standing still | no | no route progress |
| Holding Shift with no forward input | no | `wantsRun` is false without forward input (R05) |
| Walking | no | `wantsRun` is false |
| Running backward | no | route progress is negative |
| Strafing | no | route progress is ~0, and ~0 metres is what is awarded |
| Paused | no | no fixed steps run, so the integrator is never called |
| Browser suspension | no | the loop discards time rather than replaying it (ADR-0005) |
| Developer teleportation | no | `devJumpToStation` does not call the integrator |
| Coordinate rebasing | no | rebasing touches no ledger |
| Falling / airborne | no | experience accrues only in the grounded integrator |
| Distance bypassed by a shortcut | no | computed in `land()`, which never awards (ADR-0008) |

`lifetimeRunningMetres` separately records *path* length while running, so both
figures stay visible and neither has to serve two purposes.

Running the outside of a curve covers more path for less route, and is rewarded
for the route it actually earns.

## Alternatives considered

| Candidate | Why not |
| --- | --- |
| **Path length while running** | The D-16 hole is the symptom; the cause is that path length and route progress diverge, so any gate on one awarding the other is exploitable. It also rewards weaving down the road, which is the opposite of the careful navigation the design asks for. |
| **Time spent running** | Decouples reward from the journey entirely — running in place against a hairpin's inside edge would train as fast as crossing a continent. It also makes faster running *less* efficient per metre, which inverts the intent. |
| **Route progress regardless of running** | Would make walking and running equivalent trainers, which contradicts R05's distinction and removes the risk that makes running meaningful. (Whether walking should earn a *reduced* rate is still open — P5.) |

## Consequences

- Experience is denominated in the same unit as the journey itself, so "how far
  must I run to double my speed" is answerable in kilometres and directly
  comparable to the 1,000,000 km route.
- Running is the only thing that earns experience, and running is what gets the
  player killed. That tension is the intended shape of R08.
- `experienceMetres`, `maxRunSpeedMetresPerSecond` and `eligibleRunningMetres`
  survive a fall; `attemptExperienceMetres` does not. `applyPrototypeReset`
  clears only the per-attempt counter.
- Because progression derives the run speed, it must be possible to turn off —
  the M0.1 speed fixtures need a fixed target speed. `PROGRESSION_DISABLED`
  does that, and a manual speed selection disables progression for the same
  reason.
- No persistence. Everything is cleared by a page refresh; production
  persistence is M4.

## Open risks

| # | Risk |
| --- | --- |
| 1 | The curve's shape, scale, exponent and cap are all unvalidated guesses. Nothing in this ADR defends them, and `RUNNING_PROGRESSION_PROTOTYPE.md` lists eight open design decisions (P1–P8). |
| 2 | Route metres as the unit assumes route progress is always measured correctly. It depends on the Frenet arc-length factor, which was wrong twice in M0.1 (REV-01). It now has regression tests, but the dependency is real. |
| 3 | If shortcuts are approved (ADR-0008), a player can advance the route without earning, so route position and experience diverge. That is intended, but it means neither figure alone describes a player's state. |
| 4 | Nobody has played the curve. Every number is a hypothesis awaiting the owner's answers. |
