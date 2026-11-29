# Stamina and Flight

**Milestone:** M1.2 (sections 13 to 17)
**Status:** implemented and measured; **every value is experimental and awaits
the owner's playtest**
**Scope:** the stamina resource, powered flight, flight as fall recovery, and
why flight does not replace running.

Companion documents: `docs/evidence/flight-balance.txt` (the measurements),
`docs/evidence/flight-topology.txt` (what flight makes reachable),
`docs/milestones/M1_2.md` (acceptance and limitations).

---

## 1. Why flight exists at all

The architectural defaults in `CLAUDE.md` do not mention flight, and M0 through
M1.1 had none: Snake Way is a road, and the game is running along it. The owner
asked for it directly after playing M1.1:

> *"Goku should be able to fly. Flight should consume extreme amounts of
> stamina so that running remains the primary means of travel."*

That second sentence is the design. Flight is not a travel mechanism; it is a
tactical resource that happens to move you. The brief is explicit — "do not
introduce unlimited free flight" — and section 16 asks for the relationship to
running to be **investigated and measured** rather than asserted.

So this document's central claim is a measurement, not an intention: **flight
never beats running, at any point on the progression curve.**

---

## 2. Stamina

One resource, shared by running, jumping and flight.

| | Value | What it means |
| --- | --- | --- |
| Maximum | 100 | |
| Resting recovery | 5 /s | A full bar in 20 s of standing still |
| Walking recovery | 1 /s | A full bar in 100 s of walking |
| Running cost | 0.1 /s | A full bar lasts **16.7 minutes** of running |
| Jump cost | 2 | 50 jumps on a full bar |
| Flight activation | 10 | |
| Flight cost | 8 /s | A full bar lasts **11.3 seconds** |
| Accelerated flight | 15 /s | A full bar lasts **6.0 seconds** |

All of these are the brief's own numbers. The one value this milestone chose
rather than inherited is the flight speed ceiling, and §5 explains why.

### What the running cost actually costs

0.1 units per second against 5 per second of resting recovery gives a steady
state of **50 seconds of running per second of rest** — a 98% duty cycle, so
stamina taxes the journey by 2%. At the 300 m/s ceiling that is an effective
294 m/s.

**This is a very light constraint, and the owner should know it is light.** A
full bar covers 300 km of running at the ceiling. Whether stamina is felt as a
mechanic at all during ordinary running is question 8 in the playtest guide; if
the answer is "no", the running cost is the number to raise.

### Running out

Section 13 asks for "an appropriate reduction toward walking speed", not a
stop. The ceiling tapers over the last 10 units:

```
speed ceiling = walk + (requested - walk) * (units / 10)      units < 10
                requested                                      units >= 10
```

At zero stamina the ceiling is the walk speed exactly — never below it, because
"walking remains possible at zero stamina" is a requirement. A request already
at or below walking pace is honoured unchanged and never *raised*; the first
implementation did raise it, turning a deliberate 4 m/s into 8 m/s, and a test
caught it.

### What does not change stamina

- A paused or backgrounded simulation. Stamina moves on simulated steps only.
- A developer teleport. `devJumpToStation` does not touch it.
- Being airborne. A jump neither spends nor recovers; resting in mid-air is not
  resting.
- Flying. Section 14 forbids recovery while flying, so the bar only falls.

---

## 3. Flight, as implemented

| Input | Action |
| --- | --- |
| `F` | Activate or deactivate |
| `W` / `S` | Accelerate forward / brake to a hover |
| `A` / `D` | Steer, at 1.2 rad/s |
| `Space` | Climb, at 40 m/s |
| `Ctrl` | Descend, at 40 m/s |
| `Shift` | Accelerated flight: 120 m/s instead of 72, at nearly twice the cost |

Flight reuses the Cartesian airborne chart that M0.2 introduced for jumps
(`JUMPING_AND_AIRBORNE_PHYSICS.md`), with one difference: **the player commands
the vertical velocity and gravity is suspended.** Everything else — the swept
landing test, the floating-origin rebasing of airborne state, the cross-section
landing resolution — is the same code, which is why flight landed on the first
try across chunk boundaries and through rebases.

### What flight is not

Spelled out because the architectural defaults forbid each of them and flight
is the mechanic most likely to smuggle one in:

- **No autonomous forward movement.** Releasing `W` coasts to a hover.
- **No route following.** Steering is the player's.
- **No targeting of landing surfaces.** The character lands where it arrives.
- **No unlimited hovering.** The bar runs out in 11.3 seconds.
- **No unlimited altitude.** 600 m above the road it left, enforced on the way
  up only so a character above it can always come down.

### Taking off and landing

Activating from the ground gives a small push-off (10 m/s, a quarter of the
climb rate) so flight visibly leaves the road. Without it the character hovers
at exactly road height, which reads as standing — and worse, the M0.2 touchdown
test grounded it again in the same step, so flight could not start at all. In
powered flight a landing now requires a **strictly** descending velocity: a
character holding position a metre above the road is hovering, not touching
down.

Ending flight restores gravity and keeps the momentum. A character that stops
flying at 40 m/s upward keeps rising for 1.8 seconds before it begins to fall,
which is correct and surprised a test.

---

## 4. Flight as fall recovery

Section 15's mechanic, and the one that makes flight worth having.

- A fall is **recoverable** until the character crosses the failure boundary,
  140 m below the surface it left.
- Flight may be activated during that fall if the bar holds the 10-unit
  activation cost.
- Recovery is **physical**: nothing restores the route position. The character
  flies back to road and lands, and its station is wherever it lands.
- Crossing the boundary **finalises** the attempt. `player.attemptFailed` is set
  and `flightAvailability` refuses every subsequent activation, so flight can
  neither reactivate nor cancel a finished failure.

### The boundary applies to flight too

A character flying 140 m below the road it left has crossed the boundary and
the attempt ends. That is a deliberate reading: flight's job is to rescue a
fall *before* the boundary, not to make the boundary conditional on how the
character got there. At the 40 m/s descent rate it is 3.5 seconds of warning,
and it keeps the boundary meaning one thing.

**This is worth the owner's attention.** It means flight cannot be used to
explore below the road, and a player who flies down to look at the clouds will
lose the attempt. If that is wrong, the alternative is a separate, deeper
boundary for powered flight — which is a design decision, not a defect.

---

## 5. Why flight does not replace running

Measured in `docs/evidence/flight-balance.txt`. A fly-and-rest cycle, with
resting recovery because that is the fastest:

| Cycle | Fly | Rest | Distance | Effective speed |
| --- | --- | --- | --- | --- |
| Cruise (72 m/s) | 11.3 s | 20 s | 810 m | **25.9 m/s** |
| Accelerated (120 m/s) | 6.0 s | 20 s | 720 m | **27.7 m/s** |

Against running, whose duty cycle is 98%:

| Lifetime running | Max run speed | Running wins by |
| --- | --- | --- |
| 0 km | 30 m/s | 1.1× |
| 100 km | 50 m/s | 1.9× |
| 25,000 km | 125 m/s | 4.7× |
| 1,000,000 km | 300 m/s | 11.3× |

Flying the whole route in cruise cycles takes about 10,700 hours against
1,194 hours of running — roughly **nine times slower**.

Two structural reasons, neither of which is a tuning choice:

1. **Flight costs 80 times as much stamina per second as running.** Its duty
   cycle is 36%; running's is 98%.
2. **Its speed ceiling is a quarter of running's.** 120 m/s against 300.

Both would have to change for flight to become the efficient option.

### The flight speed ceiling, and why it is 120 m/s

Section 14 suggests "300 m/s or lower". The measurement is the reason it is
lower: at 300 m/s a cruise cycle would be an effective 108 m/s, which beats
running until the player has earned about 110 m/s — roughly 7,000 km into the
journey. Flight would then be the *correct* way to travel for the first 0.7% of
the pilgrimage, which is exactly what section 16 asks to avoid. At 120 m/s it
never wins.

### Repeated short activations

Not an exploit, and worth checking rather than assuming: each activation costs
10 units whether or not any distance is flown, so ten activations empty the bar
having gone nowhere. There is nothing to close.

### The tightest point

**1.1× at the very start of the game.** A brand-new character with a 30 m/s
maximum runs at an effective 29.4 m/s and flies at an effective 25.9 m/s. That
is close, and it is the one place where the relationship could invert if any
number moves. If the owner wants a clear margin everywhere, the running cost or
the flight cost is where to put it.

---

## 6. What flight is for

- **Rescuing a missed jump**, which is section 15 and the reason it exists.
- **Crossing what a jump cannot.** 810 m against a jump's 191 m maximum. That
  includes the `serpentine` and `coil` formations, which are built to be out of
  jump range on purpose — 4,937 of them become crossable, bypassing a median
  1,250 m each. Measured in `docs/evidence/flight-topology.txt`; it is about
  0.8% of the route, on top of jumping's 0.9%.
- **Seeing where the road goes.** 600 m of altitude over a road that winds
  continuously is a genuinely different view of the world.

And in every one of those cases, taking the option costs more time than it
saves at speed: a 200 m crossing costs 32 units, which is 6 seconds of resting
to recover — during which a runner at the ceiling covers 1,933 m, against the
1,250 m the crossing skipped.

That is the same shape as the jump shortcuts (ADR-0015) and it is the right
shape: a tactical option, never a route optimisation.

---

## 7. Open questions for the owner

| # | Question |
| --- | --- |
| 1 | Is the running cost (0.1 /s, a 2% tax) enough for stamina to be a mechanic during ordinary running? |
| 2 | Is 11.3 seconds of flight "extreme" consumption, or should it be shorter still? |
| 3 | Should the failure boundary apply to powered flight, or should flight have a deeper one? |
| 4 | Is 120 m/s the right flight speed, given that 300 would make flight the best way to travel early on? |
| 5 | Is the 1.1× margin at the start of the game acceptable? |
| 6 | Should the palace silhouette become solid, now that flight can reach it? |

None of these can be answered from the code. All six are in the playtest guide.
