# Game Design — Dragon Ball Z: Snake Way

**Status:** M0. Approved requirements are marked **[APPROVED]**. Everything
else is a **[PROPOSED]** implementation decision from the coding agent and is
open to change by the project owner.

---

## 1. Core gameplay

**[APPROVED]** The player is Goku (R01), on Snake Way in the Other World
(R02), on a virtual pilgrimage (R11) of exactly 1,000,000 km (R03), ending at
King Kai's planet (R10).

**[APPROVED]** There is no combat system, no artificial obstacle course, and
no collectible currency. The road is the game.

**[PROPOSED]** The moment-to-moment loop is: hold forward, read the road
ahead, steer to stay on it, and decide whether to spend the risk of running.
Tension comes from a single source — the edge — and from the fact that
distance is only ever earned by holding the key.

**[PROPOSED]** The only systems that mediate between the player and the road
are movement, stamina (M3) and the camera. Nothing else should be added
between them.

---

## 2. Manual movement requirements

**[APPROVED]**

- The player must physically hold forward to move forward (R04). There is no
  auto-run, no auto-walk, no idle progression.
- The player must hold Shift _while moving forward_ to run (R05). Holding
  Shift alone must never produce movement and must never count as running.
- Steering is the player's job. The road must not steer the character and must
  not magnetically constrain it to the centreline.
- There is no automatic steering, no fast travel, no offline progression.

**[PROPOSED] (M0 prototype values, not balance)**

- Walking 4.2 m/s, running 11 m/s, backward 2.4 m/s.
- Releasing forward removes _intentional_ acceleration; residual momentum
  decays at 22 m/s², so the character coasts to a stop over a short distance
  rather than snapping.
- Steering authority falls to 45% at run speed, so committing to speed costs
  manoeuvrability. This is the central risk/reward dial.
- Backward movement reduces route position. It is not a punishment mechanic;
  it is simply what walking backwards means.

**[PROPOSED]** A jump exists only as an M0 feasibility experiment. Whether the
shipped game has a jump is an open design decision (§10).

### Braking (M1.2 §11) — **[PROPOSED]**

`Ctrl` brakes at 70 m/s² (3.2 g) against the 22 m/s² of coasting: 641 m from
the 300 m/s ceiling against 2,044 m. Holding backward while moving forward
brakes to a stop before reversing. Braking never steers and nothing brakes
automatically — there is no assistance before a curve, which would be
automatic driving by another name.

### Flight (M1.2 §§14–16) — **[PROPOSED]**, and an intentional revision

Flight was previously excluded. The owner asked for it directly after playing
M1.1: *"Goku should be able to fly. Flight should consume extreme amounts of
stamina so that running remains the primary means of travel."*

It is **bounded and stamina-limited**, never free:

- `F` to activate, costing 10 of 100 stamina, then 8 per second — 11.3 seconds
  on a full bar, with no recovery while flying;
- entirely manual: holding forward to move, `A`/`D` to steer, `Space` and
  `Ctrl` for vertical. No autonomous movement, no route following, no automatic
  landing, no unlimited hovering, no unlimited altitude (600 m);
- 120 m/s, which is 40% of the running ceiling. **Measured never to beat
  running at any point on the progression curve** — 1.1× at the start of the
  game and 11.3× at the end (`docs/evidence/flight-balance.txt`).

Its purpose is tactical: rescuing a missed jump before the failure boundary
(§4), crossing what a jump cannot, and seeing where the road goes.

### Stamina (M1.2 §13) — **[PROPOSED]**

One resource shared by running, jumping and flight. Running costs 0.1 per
second against 5 per second of resting recovery, which is a 2% tax on the
journey; flight costs 80 times as much per second. At zero stamina running
tapers to a walk rather than stopping, and walking is always possible.

See `docs/design/STAMINA_AND_FLIGHT.md`.

---

## 3. The million-kilometre journey

**[APPROVED]** 1,000,000 km is the authoritative length. It is not a figure of
speech.

**[PROPOSED]** The route is addressed by **arc length**: a single number,
`routePositionMetres`, from 0 to 1,000,000,000. All distance semantics derive
from it. See `docs/architecture/ARCHITECTURE.md` §4.

**[APPROVED — M1]** **Distance stays literal.** No multiplier, ever.

**[EXPERIMENTAL — M1.1]** The maximum normal running speed is **500 m/s**, up
from M1's 100, after the owner reached that speed with developer tools and
found it controllable once steering sensitivity fell off with speed
([ADR-0015](../architecture/decisions/ADR-0015-experimental-500-metre-ceiling.md),
`proposed`). With M1.1's anchored progression curve that makes the journey
**781 hours** of active travel at the earned maximum, against M1's 2,778 — a
large change to a figure M1 accepted deliberately, and one the owner needs to
rule on.

The M1 text follows, because its reasoning about literal distance is unchanged:
the journey was **2,778 hours of active travel** at 100 m/s.
The owner's decision, recorded in
[ADR-0012](../architecture/decisions/ADR-0012-literal-distance-at-a-100-metre-cap.md),
and the duration is the intended design rather than a problem to be engineered
away: *"Do not prioritize conventional completion times over the pilgrimage's
identity."*

The road therefore stays **11 m wide everywhere** and is calibrated to 100 m/s
(minimum 772 m radius where it is meant to be run at the cap, down to 12 m in
hairpins that must be walked or jumped). It does not widen and the later
portions are not straighter.

**The analysis below is retained as the record of the conflict this resolved.**
It was quantified in `docs/architecture/WORLD_SCALE_FEASIBILITY.md`, and what
turned out to be wrong was not either half of it but the unexamined premise in
the middle — "in a plausible number of play-hours".

- At the prototype's 11 m/s, the journey takes **2.9 years** of continuously
  held input.
- At the canonical pace implied by the source material (Goku reaches King
  Kai's planet in about six months), the average speed is **~63 m/s**, giving
  about **184 days**.
- Finishing in a plausible number of play-hours requires late-game speeds in
  the **10,000–25,000 m/s** range, which is roughly Mach 30–75.
- At those speeds a human cannot react to an 11 m wide road, because the road
  only subtends a fraction of a degree at the distance the player would need
  to see it.

The coding agent's M0 recommendation — keep the distance literal, and resolve
the tension with late-game speeds of 10,000–25,000 m/s plus a widening road —
was **half accepted and half rejected**. The literal mapping stands; the
mechanism does not. No distance multiplier has been introduced, and none will
be introduced silently.

---

## 4. Falling and complete attempt reset

**[APPROVED]**

- Snake Way has physical edges and the player can fall from them (R06).
- There are no invisible barriers along the edges.
- Falling resets the player's journey position to kilometre zero (R07). There
  are no distance-protecting checkpoints.

**[PROPOSED]**

- Leaving the surface is a pure consequence of lateral position: the character
  is grounded while its offset from the centreline is within the road's
  half-width, and airborne otherwise. There is no edge-grab, no ledge
  forgiveness and no coyote time. (Whether a small amount of edge forgiveness
  improves or ruins the experience is an open question for playtesting.)
- After a fall the player is returned to station zero, facing down the road,
  at rest.
- The fall itself is survivable-looking rather than gory: the character drops
  toward the cloud layer and the attempt ends.

**[PROPOSED]** The _emotional_ design intent is that a fall is devastating but
never total: see §5.

---

## 5. Permanent running progression

**[APPROVED]** Running experience and permanent physical improvements survive
failed attempts (R08).

**[PROPOSED]** The ledger that survives a fall is:

| Quantity                      | Survives a fall  | Meaning                          |
| ----------------------------- | ---------------- | -------------------------------- |
| `routePositionMetres`         | no — resets to 0 | where you are now                |
| `furthestRoutePositionMetres` | yes              | the furthest you have ever been  |
| `actualMovementMetres`        | yes              | every metre your legs have moved |
| `lifetimeRunningMetres`       | yes              | every metre moved while running  |

**[PROPOSED]** `lifetimeRunningMetres` is the intended input to permanent
physical improvement: the character gets faster and more enduring because it
has _run_, which is both faithful to the source material and gives running the
risk/reward shape it needs. Walking is safe but earns nothing permanent;
running risks the attempt and is the only thing that makes you stronger.

**[PROPOSED]** Improvements must be monotonic and never reset. The design
intent is that a player who has fallen a hundred times is measurably and
visibly faster than a player on their first attempt.

Nothing beyond accumulating the ledger is implemented in M0. The stamina
system, the improvement curve and persistence are M3 and M4.

---

## 6. Procedural world design

**[IMPLEMENTED — M1]** The world is generated at three scales — 100 regions of
10,000 km, 50,000 formation cells of 20 km, and per-chunk micro geometry — with
proximity between non-adjacent road placed **deliberately** rather than
emerging by accident. See `docs/architecture/PROCEDURAL_GENERATION.md` and
[ADR-0010](../architecture/decisions/ADR-0010-hierarchical-generation-and-macro-trunk.md).


**[APPROVED]** Deterministic procedural generation from one universal world
seed. Road geometry is identical across attempts.

**[PROPOSED]**

- The route is generated from a **curvature profile**: curvature and pitch as
  piecewise-linear functions of arc length. Straights, sweeping curves, tight
  curves and elevation changes are all expressions of the same profile.
- The route is divided into fixed-arc-length chunks (2 km). Chunk _n_ is
  generated from a hash of (seed, _n_) alone, so any point on the route can be
  reconstructed without touching any other chunk.
- The road has a hard minimum curve radius, so no part of the route is
  geometrically impossible to navigate.
- Curvature is continuous everywhere, including across chunk boundaries, so
  the road never has a visible kink.

**[PROPOSED] Open design question.** Snake Way should feel _authored_ at the
scale of hours even though it is generated. Candidate directions: a
station-dependent character (tight and winding early, vast and sweeping late —
which also happens to solve a world-scale problem, see §3), named landmarks at
memorable stations, and rare one-off geometry events. None of this is decided.

---

## 7. Princess Snake

**[APPROVED]** Princess Snake is an **entirely optional** side quest (R09).

**[PROPOSED]**

- Optional means optional: a player can complete the entire journey without
  ever knowing she exists, and the route does not force a decision.
- Thematically she is the temptation to _stop_. The pilgrimage's central
  virtue is continuing; she is the game's argument against it.
- Taking her detour must never be mechanically mandatory and must never be the
  fastest route.

Nothing about Princess Snake is implemented. M8.

---

## 8. King Kai's planet

**[APPROVED]** King Kai's planet is the final destination (R10). The route is
finite and the ending is definitive.

**[PROPOSED]**

- Arrival happens at exactly station 1,000,000,000 m. The route clamps there;
  it does not wrap and it does not continue.
- The last stretch should be visible from a long way out, so that the end is
  something the player watches approach.
- Completion is a one-time, permanent, irreversible state.

Nothing is implemented. M9.

---

## 8a. Persistence (M1.3) — **[IMPLEMENTED]**

A pilgrimage of 1,000,000 km takes about 1,194 hours of active travel at the
measured progression curve. Persistence is what makes it attemptable, and it is
deliberately **not** a safety net:

- saving records consequences and never softens them;
- a finalised failure is final — reloading does not undo a fall (R07);
- permanent running experience survives every failure (R08) and every reload;
- nothing advances while the game is closed. No offline movement, no offline
  stamina recovery, no timestamps that could become distance.

One pilgrimage per browser profile, in IndexedDB, with export and import as the
backup mechanism. A save is 1.9 kB and does not grow with the journey.

The one path that can roll progress back is an **explicitly imported older
backup**, which takes two confirmations and states in kilometres what it costs.
Preventing it would need an authority a local single-player game does not have,
and pretending otherwise would be dishonest; what is guaranteed is that it can
never happen by accident.

See `docs/architecture/PERSISTENCE.md`.

---

## 9. Scope exclusions

Not in the game at all (owner-established): conventional combat, artificial
obstacles, collectible currencies, automatic movement, offline progression,
fast travel, distance-protecting checkpoints, invisible barriers, automatic
steering, multiplayer, leaderboards, monetisation.

Not in M0 (deferred to their milestones): the complete route, production chunk
streaming, the stamina system, persistence, save import/export, attempt
history, Princess Snake, King Kai's planet, production artwork and animation,
music, final menus, the final HUD, public deployment.

---

## 10. Outstanding design decisions

Each of these is unresolved and needs the project owner.

| #   | Decision                                                             | Why it matters                                                    | Owner input needed                                             |
| --- | -------------------------------------------------------------------- | ----------------------------------------------------------------- | -------------------------------------------------------------- |
| ~~D1~~ | ~~Intended real-world completion time~~ | **RESOLVED (M1):** not a target. 2,778 hours follows from literal distance at 100 m/s and is accepted as the design (ADR-0012). | — |
| ~~D2~~ | ~~Whether late-game speeds may reach ~10,000+ m/s~~ | **RESOLVED (M1): no.** 100 m/s is the ceiling for normal gameplay; higher speeds are developer research only. | — |
| ~~D3~~ | ~~Whether a distance abstraction is acceptable~~ | **RESOLVED (M1): no.** 1 simulated metre = 1 route metre, enforced. | — |
| ~~D4~~ | ~~Road width~~ | **RESOLVED (M1):** 11 m everywhere; it does not vary along the route. | — |
| ~~D5~~ | ~~Whether curvature may vary by station~~ | **RESOLVED (M1):** curvature varies by FORMATION, not by station. Tight and open road are mixed throughout rather than tight-early and open-late. | — |
| ~~D13~~ | ~~What progression means after the cap is reached at ~2,200 km~~ | **ADDRESSED (M1.1):** the anchored curve spreads improvement across the whole route, reaching the cap only at the end. What happens *after* the final anchor is still open (P11). | — |
| ~~D16~~ | ~~Is 500 m/s the right ceiling?~~ | **ANSWERED by the owner (M1.2): no, 300 m/s.** Which turned out to decide how curved the road could be as well -- see `PROCEDURAL_GENERATION.md` §0b. The journey is now 1,194 hours, and whether THAT is the right scale is still open. | Scale still open |
| D17 | Is 14.7 g the right lateral-acceleration budget for steering? | Sets how heavy the controls feel at every speed above 100 m/s | A direction after playing |
| D19 | Is the stamina running cost (0.1/s, a 2% tax on the journey) enough for stamina to be a mechanic at all while running? | A full bar is 16.7 minutes of running; the duty cycle is 98%. Raising it is the single number that would make stamina felt | A direction after playing |
| D20 | Should the irreversible failure boundary apply while flying under power? | It does now: flying 140 m below the road you left ends the attempt, so flight cannot be used to explore below the road. The alternative is a separate, deeper boundary for flight | A decision after playing |
| D21 | Is 120 m/s the right flight speed? | At the brief's suggested 300 m/s, flight would be the fastest way to travel for the first 7,000 km, which section 16 forbids. 120 never beats running, but the margin at the very start is only 1.1x | A direction after playing |
| D22 | Should the palace silhouette become solid, now that flight can reach it? | It stands 170 m to the side of the road and 34 m below, which is inside one bar of flight. It currently has no collision | M8, but worth knowing now |
| D18 | Should the route offer gaps that are challenging at 500 m/s? | At the new ceiling the usable jump range is 673 m against a widest built gap of 191 m, so range no longer limits anything; and because flight time is fixed at 2.22 s, a shortcut is SLOWER than running round it above 236 m/s. Shortcuts remain a skill expression but are no longer a time saving | A direction after playing |
| D14 | Whether ~1.7% of the route being bypassable by shortcuts is the right magnitude | Jumping bypasses 0.9%; flight adds about 0.8% by crossing the serpentines and coils that were deliberately out of jump range. Both cost more time than they save above about 240 m/s | A direction, after playing |
| D15 | Whether the macro trunk's bounded heading is acceptable aesthetically | The route no longer doubles back at the largest scale, which removed a visual effect the owner had noticed | Direction, after playing |
| D6  | Whether edge forgiveness (coyote time) is permitted                  | Affects whether R07 feels fair or cruel                           | Approve or reject in principle                                 |
| D7  | Whether the game has a jump                                          | Changes level grammar and the failure model                       | Keep, cut, or defer to playtesting                             |
| D8  | Whether stamina is a resource bar or an improvement curve            | M3's whole shape                                                  | Direction                                                      |
| D9  | What `lifetimeRunningMetres` actually buys                           | The permanence promise in R08                                     | Direction                                                      |
| D10 | Character rendering approach                                         | Art pipeline and all of M6                                        | Choose from `docs/art/CHARACTER_RENDERING_FEASIBILITY.md`      |
| D11 | Whether falling has any visual/audio consequence beyond the reset    | Tone                                                              | Direction                                                      |
| D12 | How the player learns Princess Snake exists                          | Optionality (R09)                                                 | Direction                                                      |
