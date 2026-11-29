# ADR-0018: Bounded, stamina-limited flight

Status: **proposed** — flight reverses a previous exclusion and its parameters
need the owner's approval
Date: 2026-11-29
Milestone: M1.2

## Context

`CLAUDE.md`'s architectural defaults do not include flight, and M0 through M1.1
had none: Snake Way is a road and the game is running along it. The owner asked
for it after playing M1.1:

> *"Goku should be able to fly. Flight should consume extreme amounts of
> stamina so that running remains the primary means of travel."*

The brief makes the reversal explicit — "Flight is an intentional revision to
the previous exclusion of unrestricted flight. Implement bounded,
stamina-limited flight only. Do not introduce unlimited free flight" — and
section 16 asks for the relationship to running to be investigated and
measured rather than asserted.

The risk is specific and worth naming: a game whose central activity is a
1,000,000 km run is destroyed if flying is a better way to cover ground.

## Decision

**Implement powered flight as a manually controlled, stamina-limited extension
of the existing airborne chart, with a speed ceiling chosen from measurement.**

- Flight reuses the Cartesian airborne representation (ADR-0005), the swept
  landing test (ADR-0013), the floating-origin transform of airborne state and
  the cross-section landing resolution. The only difference is that the player
  commands the vertical velocity and gravity is suspended.
- Entirely manual: held forward to move, `A`/`D` to steer, `Space` and `Ctrl`
  for vertical. No autonomous movement, no route following, no automatic
  landing-site selection, no altitude hold.
- Bounded on every axis: 11.3 seconds per full stamina bar, no recovery while
  flying, 600 m of altitude above the road, and a horizontal ceiling of
  **120 m/s** — 40% of the running cap.
- Flight earns no running experience and is accounted for in its own ledger,
  so the claim is checkable rather than merely true.
- The failure boundary applies while flying.

### Why 120 m/s and not the brief's suggested 300

Measured. A fly-and-rest cycle at 300 m/s would be an effective 108 m/s, which
beats running until the player has earned about 110 m/s — roughly 7,000 km into
the journey. Flight would then be the *correct* way to travel for the first
0.7% of the pilgrimage, which is what section 16 asks to avoid. At 120 m/s a
cycle is an effective 25.9 m/s and never wins:

| Lifetime running | Max run speed | Running wins by |
| --- | --- | --- |
| 0 km | 30 m/s | 1.1× |
| 25,000 km | 125 m/s | 4.7× |
| 1,000,000 km | 300 m/s | 11.3× |

## Alternatives considered

| Approach | Why not |
| --- | --- |
| **Free flight** | Forbidden by the brief, and it would end the game: the road becomes optional. |
| **Flight as a separate movement mode with its own physics** | A second airborne integrator to keep correct, and the first one took three defects (D-17, D-20, D-21) to get right. Flight as a flag on the existing chart inherited all of that work, which is why it landed correctly across chunk boundaries and rebases on the first attempt. |
| **Flight with a cooldown instead of a stamina cost** | A cooldown is a timer the player waits out; stamina is a resource they manage, and it is shared with running and jumping, which is what makes the three trade against each other. |
| **No speed ceiling, bounded only by stamina** | 11.3 seconds at any speed is a range proportional to that speed, and a fast enough flight would cross anything. The ceiling is what keeps the reachable envelope bounded, which §18's topology analysis depends on. |
| **Let flight recover stamina slowly** | Forbidden by section 14, and it would turn flight into sustained travel. |

## Consequences

- **A new class of shortcut exists.** `serpentine` and `coil` formations are
  built so their passes exceed any jump's reach; flight's 810 m range crosses
  them. 4,937 formations, median bypass 1,250 m, about 0.8% of the route on top
  of jumping's 0.9%. Each crossing costs 32 units — 6 seconds of resting, during
  which a runner covers 1,933 m — so taking one is a net loss above about
  200 m/s. The same shape as the jump shortcuts, deliberately.
- **The proximity table no longer covers the player's reachable envelope.** It
  stores pairs within 320 m, chosen for jumping; flight ranges 810 m. The
  topology report says so plainly rather than reporting a zero it cannot
  justify. Widening the search radius is a 15-minute rebuild and a much larger
  table, and is the right thing to do once flight is approved.
- **The palace silhouette became reachable** — 170 m to the side and 34 m below
  the road. It has no collision, so there is nothing to land on. M8's problem.
- One existing rule had to change: a landing in powered flight requires a
  strictly descending velocity, because a hover has exactly zero and the M0.2
  touchdown case grounded it instantly.
- Stamina is now load-bearing for running too, which means the running cost
  (0.1/s) is a balance number nobody has validated. Measured, it taxes the
  journey by 2%.

## Open risks

| # | Risk |
| --- | --- |
| 1 | **Unapproved, and it is a change to what the game IS.** A pilgrimage where you can fly is a different proposition from one where you cannot, however bounded the flying is. |
| 2 | The margin over running is 1.1× at the start of the game. One number moving the wrong way inverts it exactly where a new player would notice. |
| 3 | The failure boundary applying to flight means a player who flies down to look at the clouds loses their attempt. Defensible, and possibly not what the owner wants. |
| 4 | None of the stamina or flight values has been played. Section 13 and section 14 both say not to finalise them without playtesting, and they are not finalised. |
| 5 | Flight makes the reachable envelope four times a jump's, and the full topology consequence is measured only for the formation classes whose geometry is known in closed form. A general answer needs a wider proximity scan. |
