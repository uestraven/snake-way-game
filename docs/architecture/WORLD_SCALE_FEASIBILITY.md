# World-Scale and Movement Feasibility

**Milestone:** M0
**Status:** findings complete; **one decision is blocked on the project owner**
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
> metres are 1:1 everywhere in the M0 code.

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
