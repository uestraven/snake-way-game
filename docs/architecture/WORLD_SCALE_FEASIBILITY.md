# World-Scale and Movement Feasibility

**Milestone:** M0, extended by M0.1 (§10–§13), **resolved by M1 (§0 below)**
**Status:** findings complete; **the blocked decision has been made** — see §0
**Scope:** what a literal 1,000,000 km route does to movement, geometry,
collision, the camera and the simulation.

> **Headline.** The engineering is fine. A literal 1 × 10⁹ m route is
> numerically and computationally comfortable — coordinates, collision, chunk
> generation and the 60 Hz timestep all hold up at speeds above Mach 100. The
> binding constraint is **human**: the speeds needed to finish a literal
> 1,000,000 km in a plausible number of hours make an 11 m road
> physiologically impossible to react to. That conflict cannot be resolved by
> better code. It needs a design decision, and the options are laid out in §7.
>
> **No distance multiplier has been introduced.** Simulated metres and route
> metres are 1:1 everywhere in the M0 and M0.1 code.
>
> **M1 RESOLUTION.** The decision this document was blocked on is made:
> **literal distance, a 100 m/s cap, an 11 m road everywhere, and a 2,778-hour
> journey accepted as the design.** See §0 and
> [ADR-0012](decisions/ADR-0012-literal-distance-at-a-100-metre-cap.md). The
> conflict identified below is resolved by *abandoning the premise that the
> journey must finish in a plausible number of hours*, not by changing the
> geometry or the distance mapping.
>
> **M0.1 update.** Ten speed regimes from 40 km/h to 100,000 km/h have now been
> built and exercised. The engineering half of that headline is confirmed in
> detail (§11). The human half is confirmed too, and sharpened: widening the
> road genuinely restores legibility at any speed, so the station-dependent
> geometry hypothesis is viable — but it costs the road its character, and
> three new findings complicate the picture (§12). The corrected pixel figures
> are in §10.

---

## 0. M1 resolution: the decision, and why the conflict dissolves

This document's central finding was a genuine conflict:

> the speeds needed to finish a literal 1,000,000 km in a plausible number of
> hours make an 11 m road physiologically impossible to react to.

Both halves were right. What was wrong was the unexamined premise in the
middle — **"in a plausible number of hours"**. The owner removed it:

> *"Do not prioritize conventional completion times over the pilgrimage's
> identity."*
> *"The intended experience is a long-term pilgrimage, consistent with ... Goku's
> journey taking ten months."*

With the completion time unconstrained, the conflict is not a conflict. The
speed is set by what is **playable** — 100 m/s, from the owner's direct
experience that movement becomes unpredictable above it — and the duration is
whatever follows.

| | |
| --- | --- |
| Route length | 1,000,000 km (R03, unchanged) |
| Maximum normal speed | **100 m/s** (360 km/h) |
| **Active travel time** | **10,000,000 s = 2,778 hours** |
| | ≈ 116 days continuous, or 7.6 years at an hour a day |
| Road width | **11 m throughout.** It does not widen. |
| Minimum radius for road meant to be run at the cap | **772 m** (12% of available steering authority) |
| Tightest radius anywhere | **12 m** — unfollowable above walking pace, by design |

### What this costs, stated plainly

- **No human will finish this journey before persistence exists** (M2), and
  probably not for years afterwards. Every statement about the complete journey
  is a statement about geometry and arithmetic.
- The 2,778-hour figure has been endorsed as a *direction* by the owner. It has
  not been validated as an *experience* by anyone who has played more than an
  hour.
- The ten high-speed fixtures (§11) remain real and remain useful as
  engineering evidence. They are **no longer production requirements**: M1
  section 4 says not to design the road around Mach 30–80 movement, and the
  road is not designed around it.

### What this buys

- The road stays a narrow suspended pathway, which is Snake Way's identity and
  the thing §12 found that widening destroys.
- Jumping between nearby sections is meaningful: a 60 m gap matters on an 11 m
  road and is meaningless on a 30 m one.
- Shortcuts bound the journey's length by about 1% if every one is taken, which
  against 2,778 hours is a skill expression rather than a route-planning
  optimisation.

### The high-speed regimes, reclassified

| Regime | M0.1 verdict | M1 status |
| --- | --- | --- |
| 8–60 m/s | functional and enjoyable | **production** |
| 60–100 m/s | functional, demanding | **production, and the ceiling** |
| 100–300 m/s | functional; unpredictable per the owner | **developer research only** |
| 300–1000 m/s | not reasonably playable on generated road | **developer research only** |
| above 1000 m/s | fixture-only | **developer research only** |

---

## 1. The numbers that matter

Route length: 1,000,000 km = **1 × 10⁹ m**.

### 1.1 Completion time as a function of sustained speed

Time to cover 1 × 10⁹ m of held-forward input:

| Sustained speed   | Time         | In context                                                                                         |
| ----------------- | ------------ | -------------------------------------------------------------------------------------------------- |
| 4.2 m/s (M0 walk) | 2.38 × 10⁸ s | **7.5 years**                                                                                      |
| 11 m/s (M0 run)   | 9.09 × 10⁷ s | **2.9 years**                                                                                      |
| 63 m/s            | 1.58 × 10⁷ s | **183 days** — the pace implied by the source material (Goku reaches King Kai in about six months) |
| 100 m/s           | 1.00 × 10⁷ s | 116 days                                                                                           |
| 500 m/s           | 2.00 × 10⁶ s | 23 days                                                                                            |
| 1,000 m/s         | 1.00 × 10⁶ s | 11.6 days                                                                                          |
| 5,000 m/s         | 2.00 × 10⁵ s | 55.6 hours                                                                                         |
| **10,000 m/s**    | 1.00 × 10⁵ s | **27.8 hours** (≈ Mach 29)                                                                         |
| **25,000 m/s**    | 4.00 × 10⁴ s | **11.1 hours** (≈ Mach 73)                                                                         |
| 50,000 m/s        | 2.00 × 10⁴ s | 5.6 hours                                                                                          |
| 100,000 m/s       | 1.00 × 10⁴ s | 2.8 hours                                                                                          |

Two things follow immediately.

1. **No human-scale speed is viable.** Even the canonically faithful 63 m/s is
   183 days of _continuously held input_. There is no way to read R03 plus R04
   together at human running speed and get a game.
2. **A 10–30 hour journey implies Mach 29–73.** This is not an engineering
   problem — Goku flying at Mach 30 is entirely in keeping with the source
   material — but it has consequences for everything downstream.

### 1.2 Per-step displacement at 60 Hz

| Speed       | Metres per simulation step         |
| ----------- | ---------------------------------- |
| 11 m/s      | 0.18 m                             |
| 63 m/s      | 1.06 m                             |
| 1,000 m/s   | 16.7 m                             |
| 10,000 m/s  | 167 m                              |
| 25,000 m/s  | 417 m                              |
| 100,000 m/s | 1,667 m (most of a chunk per step) |

### 1.3 Human reaction distance

At a 250 ms reaction time (optimistic for a visual-choice reaction):

| Speed       | Distance travelled while reacting |
| ----------- | --------------------------------- |
| 11 m/s      | 2.8 m                             |
| 63 m/s      | 15.9 m                            |
| 1,000 m/s   | 250 m                             |
| 10,000 m/s  | **2,500 m**                       |
| 25,000 m/s  | **6,250 m**                       |
| 100,000 m/s | **25,000 m**                      |

---

## 2. Coordinate units and displayed distance

**One simulation metre is one route metre is one displayed metre.** There is no
multiplier anywhere in the M0 code. `routePositionMetres` runs 0 → 1 × 10⁹ and
the HUD divides by 1000 to display kilometres. That is the only conversion.

Measured precision (`docs/evidence/precision-report.txt`, regenerate with
`npm run report:precision`):

| Station      | Float64 ULP  | Float32 ULP | Max local render coord | Local Float32 ULP |
| ------------ | ------------ | ----------- | ---------------------- | ----------------- |
| 0 km         | —            | —           | 1,917 m                | 1.2 × 10⁻⁴ m      |
| 100,000 km   | 1.5 × 10⁻⁸ m | **8 m**     | 2,825 m                | 2.4 × 10⁻⁴ m      |
| 500,000 km   | 6.0 × 10⁻⁸ m | **32 m**    | 4,232 m                | 4.9 × 10⁻⁴ m      |
| 999,999 km   | 1.2 × 10⁻⁷ m | **64 m**    | 916 m                  | 6.1 × 10⁻⁵ m      |
| 1,000,000 km | 1.2 × 10⁻⁷ m | **64 m**    | 916 m                  | 6.1 × 10⁻⁵ m      |

Read this as two findings:

- **Float64 is comfortable for the whole route.** 0.12 µm of resolution at the
  far end, against a 1.75 m character. Nothing about the authoritative
  coordinate is marginal.
- **Float32 fails hard, exactly as predicted.** 64 m of resolution at 1 × 10⁹ m
  means a character at the end of Snake Way could not move less than 64 m and
  its mesh would collapse. This is why the station value never reaches the GPU
  and why the floating origin exists. After rebasing, the worst rendered
  coordinate seen was 4.2 km, where Float32 resolves 0.5 mm.

Step-accumulation drift (naive Float64 addition versus compensated summation,
at run speed, 60 Hz, starting at 999,999 km):

| Duration  | Steps       | Drift        |
| --------- | ----------- | ------------ |
| 1 hour    | 216,000     | 1.2 × 10⁻² m |
| 24 hours  | 5,184,000   | 2.9 × 10⁻¹ m |
| 720 hours | 155,520,000 | 8.7 m        |

That is 0.3 parts per million — about 8.7 m of error across a 1,000,000,000 m
journey. Invisible in play; real, and recorded as an outstanding item. The fix
(Kahan summation on the station accumulator) is roughly six lines and was
deliberately not applied in M0.

---

## 3. Character size, road width and turn radius

Current prototype: character 1.75 m tall, 0.70 m wide; road 11 m wide
(half-width 5.5 m); minimum curve radius 95 m.

**How far can a player drift while reacting?** For a curve of radius _R_, the
lateral offset accumulated over an arc length _L_ is approximately *L*²/2*R*.
Requiring that drift to stay inside half the road width gives a minimum
navigable radius:

```
R_min  ≥  L² / roadWidth,      L = speed × reactionTime
```

| Speed       | Reaction arc | **Minimum navigable radius** (11 m road) |
| ----------- | ------------ | ---------------------------------------- |
| 11 m/s      | 2.8 m        | 0.7 m                                    |
| 63 m/s      | 15.9 m       | 23 m                                     |
| 1,000 m/s   | 250 m        | 5.7 km                                   |
| 10,000 m/s  | 2,500 m      | **568 km**                               |
| 25,000 m/s  | 6,250 m      | **3,551 km**                             |
| 100,000 m/s | 25,000 m     | **56,818 km**                            |

**And how visible is the road at that distance?** An 11 m road at the reaction
distance, in degrees of visual angle, and in pixels at 1920 px wide. The camera
uses a 55° **vertical** field of view, which at 16:9 is about 78° horizontal, so
1920 px spans 78° — roughly **24.6 px per degree**.

| Speed       | Angular width | Pixels      |
| ----------- | ------------- | ----------- |
| 63 m/s      | 39.6°         | ~975 px     |
| 1,000 m/s   | 2.52°         | ~62 px      |
| 10,000 m/s  | **0.252°**    | **~6 px**   |
| 25,000 m/s  | **0.101°**    | **~2.5 px** |
| 100,000 m/s | **0.025°**    | **<1 px**   |

**This is the core finding of M0.** At 10,000 m/s the road the player must
steer along is six pixels wide at the moment they need to decide. At
25,000 m/s it is two and a half. Widening the road to 40 m only multiplies
those numbers by 3.6 (to ~22 px and ~9 px) and makes the early game a motorway
rather than a tightrope.

Note the shape of it: there is no speed at which both "the route is literally
1,000,000 km" and "the player reacts to a human-scale road" hold, unless the
road's curvature is allowed to depend on where you are on it.

---

## 4. Braking distance

At the prototype's 22 m/s² deceleration:

| Speed      | Braking distance |
| ---------- | ---------------- |
| 11 m/s     | 2.8 m            |
| 63 m/s     | 91 m             |
| 1,000 m/s  | 22.7 km          |
| 10,000 m/s | **2,273 km**     |

Fixed deceleration clearly cannot survive. If deceleration instead scales so
that stopping always takes a fixed 1 s, braking distance becomes v/2 metres —
5 km at 10,000 m/s, with a deceleration of 1,000 g. That is fine for Goku and
fine for the simulation, but it means **"stop before the curve" is not a
tactic available to the player at endgame speed.** The only available tactic is
"do not be going that fast here", which is an argument for the design in §7
Option A.

---

## 5. Camera visibility and rendering distance

To anticipate rather than merely react, a player needs roughly 3–10× the
reaction distance visible:

| Speed      | Reaction distance | Useful view distance |
| ---------- | ----------------- | -------------------- |
| 63 m/s     | 16 m              | 50–160 m             |
| 1,000 m/s  | 250 m             | 0.8–2.5 km           |
| 10,000 m/s | 2,500 m           | **7.5–25 km**        |

The current camera (7.5 m behind, 3.4 m up, 62° FOV, 9 m look-ahead, 4 km far
plane) is tuned for 4–11 m/s and will not survive any of this. Specifically:

- **Look-ahead** must become a function of speed and reach kilometres.
- **Far plane** must reach tens of kilometres. With a 0.2 m near plane that is
  a depth ratio of 1.25 × 10⁵, which will z-fight on a 24-bit depth buffer.
  Mitigations: raise the near plane, enable Three.js
  `logarithmicDepthBuffer`, or render in two depth ranges. Not attempted in
  M0.
- **Fog and LOD** become load-bearing rather than cosmetic: 25 km of visible
  road at 2 m sampling is 12,500 samples of centreline to draw.
- **Follow distance and FOV** must scale, which changes the character's
  on-screen size and therefore the feel of the whole game.

Recorded as risk T2. These are M2 problems, but they are _consequences of the
world-scale decision_, so the decision should be made before M2 starts.

---

## 6. What the engineering comfortably supports

It is worth separating the genuinely hard problem (§3) from the problems that
turned out not to be problems.

**Simulation timestep: fine at any speed.** Because the centreline is
integrated in curvilinear coordinates, the discretisation error from taking
large steps along a curve is *L*²/2*R*, and _R_ must already scale as *L*² for
the road to be navigable (§3). The two cancel: at every speed from 11 m/s to
100,000 m/s, the lateral error introduced by one 60 Hz step on a
minimum-radius curve is about **2.4 cm** against a 5.5 m half-width. 60 Hz
needs no sub-stepping.

**Collision: exact at any speed.** The surface test is
`|lateralMetres| ≤ halfWidth`, an inequality on a state variable of order 10,
evaluated every step. There is no ray to miss. The test
`movement.test.ts › detects leaving the road in a single step even at absurd
speed` drives the character at 2,000 m/s — 33 m per step, three road widths —
and the edge is caught in the step it is crossed. There is no tunnelling to
engineer around, at any speed.

**Collision precision: independent of station.** The comparison never involves
the station magnitude, so a collision test at 999,999 km is numerically
identical to one at 0 km. Lateral resolution in the local render frame is
6 × 10⁻⁵ m.

**Chunk generation: not the bottleneck.**
(`docs/evidence/generation-benchmark.txt`)

| Chunk length | Sampling | ms/chunk | Speed at which generation uses 10% of a 60 Hz frame |
| ------------ | -------- | -------- | --------------------------------------------------- |
| 500 m        | 2 m      | 0.13     | 3.8 × 10⁵ m/s                                       |
| **2,000 m**  | **2 m**  | **0.53** | **3.8 × 10⁵ m/s**                                   |
| 8,000 m      | 2 m      | 2.10     | 3.8 × 10⁵ m/s                                       |

Generation cost per metre of road is essentially constant, so the sustainable
speed is ~380,000 m/s — four times the fastest speed in any table above. (The
_mesh_ build, not measured here, will be the real cost once geometry is
textured and LOD'd; that is risk T6.)

**Memory: never holds the route.** 500,000 chunks exist logically; 16 are
cached. A chunk at 2 m sampling is about 48 kB of Float64 arrays, so the
resident set is under 1 MB regardless of how far the player has travelled.

**Seeking: O(1).** `getChunk(499_999)` on a fresh `Route` builds exactly one
chunk. No predecessor is touched.

---

## 7. Options, compared explicitly

The brief requires that any proposed scaled representation be compared against
literal physical-scale movement, and that nothing be introduced silently. Here
are the four real options.

### Option A — Literal scale, speed progression, station-dependent curvature **(recommended)**

- 1 simulated metre = 1 route metre. **R03 keeps its literal meaning.**
- Permanent improvement (R08) raises the character's _maximum_ speed over the
  journey, reaching roughly 10,000–25,000 m/s by the end.
- The generator's minimum curve radius becomes a function of station: tight
  and winding in the first thousands of kilometres, opening into arcs of
  hundreds or thousands of kilometres by the end. This is a small change —
  `minimumCurveRadiusMetres` is already consulted per chunk — and it is
  faithful: Snake Way as a winding ribbon near Enma Daiō's palace that
  straightens into an endless highway as it crosses the Other World.
- Road width increases moderately (11 m → perhaps 20–30 m).

**Why this resolves §3 rather than dodging it:** the conflict was between
"tight road" and "high speed", and the player never has to face both at once.
Early route, slow player, tight geometry. Late route, fast player, vast
geometry.

**And it makes R04/R05/R08 better rather than worse.** After a fall (R07) a
maxed-out player is back at kilometre zero on the tight early road with the
ability to go far faster than that road allows. Running there is suicide. The
player's permanent improvement raises the _ceiling_; the road decides where
the ceiling is usable. "Learning where you can let go" becomes the game's
actual skill, which is a better pilgrimage than "hold W for 28 hours".

- **Completion time:** roughly 11–28 hours of held input, depending on the
  speed curve.
- **Collision:** unchanged, exact.
- **Visual movement:** genuinely Mach 30+ at the end. The player really is
  crossing a thousand kilometres every two minutes.
- **Costs:** the owner must accept Mach-30 late-game speed; the camera and
  render-distance work in §5 becomes mandatory; a curvature-by-station
  generator needs designing; a 28-hour game is a long game.

### Option B — Literal scale, canonical speed cap (~63 m/s)

- Maximum faithfulness: matches the source material's six months.
- **Completion time: 183 days of continuously held input.** Not a shippable
  game under R04. Listed for completeness and as the honest baseline against
  which Option A's speeds should be judged.

### Option C — Distance multiplier (scaled representation)

Exactly what is being scaled, stated precisely:

- The character physically moves `1 m`; the route counter advances `K` metres.
- With K = 100: the player physically traverses 10,000 km of generated road
  while the HUD reads 1,000,000 km. At 11 m/s that is 25 days; at 100 m/s,
  2.8 days.
- **How movement earns route progress:** `dStation = K × dAlong / (1 − lat·κ)`.
  One multiplication, one place in `PlayerPhysics`.
- **Does it change the meaning of R03?** **Yes, materially.** The road the
  player traverses would be 1/K of a million kilometres. "The player genuinely
  traverses one million kilometres of Snake Way" becomes false in the literal
  sense; it becomes a displayed figure rather than a travelled one.
- **Collision and visuals:** unaffected. The geometry is real at 1:1; only the
  counter is scaled. Nothing looks wrong, which is precisely why this option is
  dangerous — it is invisible to a playtester and detectable only by reading
  the code.
- **Trade-off:** keeps human-scale speeds, keeps the road readable, keeps the
  camera simple, and finishes in a sane time. It buys all of that with the one
  thing the project is about.
- **Requires explicit project-owner approval.** It has not been implemented.

### Option D — Scale the world and the character together

Define 1 unit = 10 m, character 0.175 units. **This does nothing.** Every ratio
in §1–§5 is unchanged; only the numbers printed in the debug HUD move. Listed
so it is not mistaken for a solution.

---

## 8. Recommendation

**Option A.** Keep the distance literal. Resolve the speed/readability
conflict in the geometry and the speed curve, where it belongs, rather than in
the distance counter, where it would quietly void the premise.

What the owner is being asked to accept, in one sentence: _late-game Goku
travels at roughly Mach 30–70, the road near King Kai's planet has curves
measured in hundreds of kilometres, and the whole journey takes somewhere
between 11 and 28 hours of actually holding the key down._

If that is unacceptable, Option C is the only alternative that produces a
shippable game, and it should be chosen deliberately and documented, not
arrived at by drift.

**Intended completion time is deliberately not being finalised in M0.** §1.1
is the input to that decision, not the decision.

---

## 9. What this document does _not_ establish

- **It does not establish that the complete million-kilometre world works.**
  Five representative stations were probed and a few kilometres were actually
  traversed. The full route has never been generated or walked. M7 exists for
  that, and nothing here should be read as a substitute.
- It does not establish that any speed above 11 m/s is playable. No speed above
  11 m/s has been played by a human.
- It does not establish camera comfort at any speed. That is a human-validation
  item.
- The reaction-time figure (250 ms) is a textbook value, not a measurement of
  this game's players.

---

# M0.1 addendum

Everything above is the M0 analysis and is preserved unchanged except for the
corrected field-of-view arithmetic already applied in §3. The sections below
report what building the ten speed regimes actually established.

---

## 10. Corrected and extended figures

The M0 tables are expressed in metres per second. The M0.1 fixtures are
specified in kilometres per hour, which is what the brief asked for. The two
are consistent; this is the same analysis in the other unit, with the
measured road width added.

Time to traverse 1,000,000 km at a **sustained** speed:

| Sustained speed | Completion time |
|---|---|
| 40 km/h | 25,000 h = 2.85 years |
| 100 km/h | 10,000 h = 417 days |
| 500 km/h | 2,000 h = 83 days |
| 1,000 km/h | 1,000 h = 42 days |
| 2,500 km/h | 400 h = 17 days |
| 5,000 km/h | 200 h = 8.3 days |
| 10,000 km/h | 100 h = 4.2 days |
| 25,000 km/h | **40 h** |
| 50,000 km/h | **20 h** |
| 100,000 km/h | **10 h** |

**These are floors, not estimates.** They assume the top speed is held for the
entire route. Under the recommended design the early route is tight and cannot
be run at top speed at all, so real completion times are longer — by how much
depends on the speed curve, which is still undecided.

Road legibility at the reaction distance, with the width derived to hold a
0.8° visual angle (the balanced preset), at 1920 px across the camera's ~78°
horizontal field of view:

| Speed | Reaction distance | Road width | Angle | Pixels |
|---|---|---|---|---|
| 500 km/h | 34.7 m | 11.0 m | 18.0° | 443 |
| 1,000 km/h | 69.4 m | 11.0 m | 9.1° | 223 |
| 2,500 km/h | 173.6 m | 11.0 m | 3.6° | 89 |
| 5,000 km/h | 347.2 m | 11.0 m | 1.8° | 45 |
| 10,000 km/h | 694.4 m | 11.0 m | 0.91° | **22** |
| 25,000 km/h | 1,736 m | 24.2 m | 0.80° | **20** |
| 50,000 km/h | 3,472 m | 48.5 m | 0.80° | **20** |
| 100,000 km/h | 6,944 m | 97.0 m | 0.80° | **20** |

---

## 11. What M0.1 confirmed about the engineering

All of this is measured, not argued. Full detail:
`docs/architecture/HIGH_SPEED_MOVEMENT.md`.

- **60 Hz is sufficient at every speed tested**, up to 27,778 m/s, with
  adaptive substepping (1 substep at walking speed, 77 at Mach 80).
- **No tunnelling, no precision loss, no non-finite state** in any of the ten
  regimes. Route position never runs backward; per-step progress always within
  the kinematic bound.
- **Collision precision is independent of station**, so the far end of the
  route is numerically identical to the start.
- **Chunk generation costs 0.46 ms per second of play at the top speed** —
  under 0.05% of a frame budget. Streaming is a non-issue.
- **Memory is bounded by the chunk cache** regardless of speed or distance.
- **Discarded simulation time never becomes distance.** A stuttering frame
  schedule covers *less* ground, never more.
- **Widening the road restores legibility at any speed.** The visual-angle rule
  holds the road at a constant ~20 px to Mach 80. The station-dependent-width
  hypothesis works.
- **The steering model can be derived rather than guessed.** The lateral
  acceleration needed to correct half a road width within one reaction time is
  `roadWidth / reactionTime²`, independent of speed, which yields exactly 2×
  the turning authority the tightest curve demands, at every speed.

The engineering question "can the simulation run at these speeds" is answered:
**yes, comfortably.**

---

## 12. Three new findings that complicate the recommendation

### 12.1 The road loses its character before it loses its legibility

Widening the road keeps it visible, but §4.2 of the high-speed document shows
what the geometry becomes: at 100,000 km/h the *tightest* curve on the road has
a 497 km radius and turns 9.6° over 83 km. At human scale that is a straight
line, 97 m wide. Snake Way at the end of the journey would be an almost
perfectly straight 97 m highway.

That is not a bug and it is not avoidable: it follows from `R_min = (v·t)²/w`.
It is a statement about what the end of the pilgrimage would *look* like, and
the owner should decide whether that is acceptable before M1 commits the
generator to it.

### 12.2 Braking stops being a tactic

Even under the constant-time braking model, stopping distance is
`speed × brakingTime / 2`:

| Speed | Stopping distance | Reaction distance |
|---|---|---|
| 1,000 km/h | 97 m | 69 m |
| 10,000 km/h | 972 m | 694 m |
| 100,000 km/h | 9.7 km | 6.9 km |

Above about 1,000 km/h the stopping distance exceeds the reaction distance, so
by the time a player can see a reason to stop, stopping is no longer possible
within that distance. The only available tactic becomes *not being that fast
here*, which is exactly the shape the recommended design relies on — but it
means late-game play is about speed *selection*, not speed *control*.

### 12.3 The generated route passes through itself

This one is new, unrelated to speed, and the most serious thing M0.1 found.

Walking the first 4,000 km of the route by dead reckoning
(`docs/evidence/route-topology.txt`) and testing every non-adjacent chunk pair:

| | |
|---|---|
| Chunks walked | 2,000 of 500,000 (0.4% of the route) |
| Spatial extent | 137 km × 3 km × 61 km bounding box |
| Tortuosity | 31.6× (4,000 km of road inside a 127 km straight line) |
| Total winding | 624 full turns |
| Non-adjacent chunk pairs whose centrelines pass within one road width | **24** |
| Closest approach | **2.6 m**, between stations 2,630 km and 2,684 km |
| Rate | **6 self-intersections per 1,000 km** |

Extrapolated across the full route that is roughly **6,000 places where Snake
Way passes through itself.** The generator has no global spatial awareness —
by design (ADR-0001 chose dead reckoning precisely because absolute position
was not needed) — so nothing prevents it.

The faster the endgame, the *worse* this gets: higher speed means larger
radii, which means the road sprawls over a far larger volume, but it also means
far more total road inside that volume. This interacts directly with the
world-scale decision and is why it is reported here rather than only in the
topology section.

---

## 13. Does the recommendation change?

**No. Option A still stands, with two additions.**

Keep the distance literal. Resolve the speed/legibility conflict in the
geometry and the speed curve: permanent improvement raises the maximum speed,
the minimum curve radius becomes a function of station, and the road width
becomes a function of station alongside it (M0.1 added the width rule; M0 only
proposed the radius rule).

Two things the owner is now also being asked to accept:

1. **The end of Snake Way will look like a near-straight, very wide highway.**
   That is forced by the arithmetic, not a stylistic choice (§12.1).
2. **Route topology needs solving before M1 finalises the generator.** A
   route manifest plus a spatial index is cheap — 8–156 kB of data and a
   one-time 5-minute offline walk — but the *generator* has to be changed to
   use it, and that is M1 scope, not a later fix. See
   `docs/milestones/M01.md` REV-03.

Still deliberately not decided in M0.1: the intended completion time, and
therefore the speed curve. §10 is the input to that decision.

**Still true, and still the most important sentence in this document:** the
complete 1,000,000 km route has never been generated or traversed. M0.1 walked
4,000 km of it by dead reckoning and drove 26-second fixtures. That is more
evidence than M0 had, and it is still not the world.
