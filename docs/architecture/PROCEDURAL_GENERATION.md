# Procedural Generation

**Milestone:** M1, extended by M1.1 (§0) and M1.2 (§0b)
**Status:** implemented; generation version 4, identity `a027a568c1923e4e`
**Scope:** how Snake Way is generated at three scales, why it is addressed the
way it is, and the geometric claims the design rests on — including the ones
that turned out to be false.

---

## 0b. M1.2: why the road read as straight, and what changed

### The complaint, and the measurement that explained it

> *"Terrain variety has improved but remains insufficient. The road appears to
> consist primarily of long straightaways interrupted by random sections of
> extreme turns. Snake Way should feel more naturally serpentine. Curves do not
> need to turn 180 degrees."*

M1.1's terrain report said the route was 30.5% serpentine and met every target
in its table. Both statements were true, and the owner was right, because a
formation's NAME is not its geometry. `npm run report:geometry` is new in M1.2
and measures what the road does, length-weighted over all 1,000,000 km:

| | M1.1 | M1.2 | |
| --- | --- | --- | --- |
| Effectively straight | **86.1%** | **36.2%** | radius above 4,091 m |
| Longest continuous straight | **2,090 km** | **97 km** | |
| 99th percentile straight run | 161 km | 10 km | |
| Median bend angle | **111°** | **25°** | |
| Bends over 90° | **100%** | **5.7%** | |
| Near-180° reversals, per 1,000 km | 22.6 | 7.0 | |
| Bends per 1,000 km | 156 | 478 | |
| Median radius of curved road | 455 m | 2,988 m | |
| Kilometres turning 10° or more | 18.3% | 72.1% | |
| Curving AND graded | 11.3% | 28.9% | |

"Effectively straight" is defined as road that deflects less than one road
width (11 m) over a 300 m sight line, which is a radius of 4,091 m. That
threshold is a judgement about perception, but it is a judgement expressed in
metres, which can be argued with — unlike a formation name.

### The cause: the speed ceiling decided the curvature

This is the part worth remembering. Adaptive steering (M1.1, ADR-0014) holds
lateral acceleration constant, so the tightest radius followable at the speed
cap is

```
R_followable = v / (budget / v) = v^2 / budget
```

and the generator builds high-speed road at three times that, to leave steering
margin. Against the 4,091 m straight-looking threshold:

| Cap | Followable | Road built at | Visibly curved? |
| --- | --- | --- | --- |
| 100 m/s | 69 m | 772 m | yes |
| **500 m/s** | **1,736 m** | **5,208 m** | **no — above the threshold** |
| 300 m/s | 625 m | 1,875 m | yes |

At 500 m/s, "runnable at the cap" and "visibly curved" were **mutually
exclusive**. Every `sweeping` formation, every `rolling` bend and every
straightaway drift was above the threshold, so the only curvature a player
could see came from the tight formations — radii of a few hundred metres
turning more than 90°. Hence "long straightaways interrupted by random sections
of extreme turns": that is literally what the generator could produce.

**The owner's two requests were the same request.** "More naturally serpentine"
and "300 m/s" are the same change seen from opposite ends, and lowering the cap
is what made the terrain fix possible rather than merely desirable.

The same relationship governs elevation: the crest-safety bound is
`kappa_v <= g / v^2`, so a grade change needs 1.1 km at 500 m/s and 410 m at
300. Hills were impossible at the old ceiling for the same reason curves were.

### What changed in the generator

**A new horizontal register.** `winding` (30% of the route) is a chain of
alternating arcs with no straights between them, at radii between the
followable minimum and the straight-looking threshold, turning 20–55° per bend.
It is the middle register M1.1 did not have.

**Arcs sized to fill their cell.** `arcOfLength` solves for the angle that
makes an arc an exact length, ramps included, so a template can fill its cell
with curvature instead of leaving a remainder for `fitPlanToLength` to pour
into a straight. The first draft of `winding` left its leads flexible and the
slack inflated them to 1.8 km — straights at both ends of a formation whose
whole purpose is to wind.

**Bend angles bounded well under 90°.** Serpentine lobes went from a fixed 92°
to 55–80°, and the radius is now derived from whichever angle is chosen rather
than from a constant. Note which way that works: a GENTLER lobe needs a LARGER
radius to stay out of jump range, because it doubles back less and therefore
passes closer to itself.

**No two consecutive straightaway stretches.** A stretch fixes a category for
four cells (80 km) and nothing stopped several adjacent stretches rolling
`straightaway`; the measured consequence was 2,090 km of continuous straight on
the M1.1 world and 481 km on M1.2's first draft. The lookback is exactly one
stretch and costs one extra hash, so cell generation stays O(1).

**Elevation became its own layer.** `VerticalProfiles.ts` gives each cell a
grade profile of breakpoints interpolated linearly, chosen from a hash that is
INDEPENDENT of the horizontal category, which is what section 5 means by
requiring the two to vary independently. Grade used to be a property of each
primitive, so the road could only change height where the horizontal template
happened to have a boundary, and `planGradeAt` ramped every primitive's grade
to zero at both ends — a hill built from two graded primitives had a flat spot
in the middle.

The one deliberate coupling: the `rolling` category pins its vertical character
to `hilly`. Section 5 asks for 30% "rolling, hilly sections", and leaving that
share to an independent roll would make it a matter of luck.

### Measured distribution

| Category | Measured | Target |
| --- | --- | --- |
| Long straightaways | 14.6% | 15% |
| Gently winding | 29.6% | 30% |
| Rolling and hilly | 30.6% | 30% |
| Pronounced serpentine | 20.3% | 20% |
| Tight and exceptional | 4.9% | 5% |

Elevation: median relief 44 m per 20 km cell, 95.3% of cells with 20 m or more,
total climb 5,819 km over the route, maximum grade 8.5%.

### D-19: the route sank 68.9 km

Found by the new elevation measurement, and present since M1.

Every formation is net-zero in HEADING by construction (ADR-0010) and none was
net-zero in ELEVATION. `vertical-stack` formations descend by design — their
decks are their grade — and nothing climbed back, so about 800 of them over the
route accumulated into the road ending **68.9 km below its starting
elevation**, with a low point 17.5 km down. The previous reports measured
chunk-local elevation only, which is why it had never been seen.

Two fixes, both measured rather than reasoned:

- a **recovery climb** after each stack, sized from the elevation the finished
  plan actually delivers (not from the grade its primitives declare, which
  differ by a ramp's worth each), with a loud throw if the residual exceeds 1 m;
- an **exact net-zero correction** on every vertical profile: a window-shaped
  bump whose integral cancels the profile's residual. A metre per cell does not
  sound like much and it is 50,000 cells.

The route now stays within **−213 m to +280 m** over 1,000,000 km.

That property is what makes an absolute cloud surface possible at all (§8 of
the brief), and it makes the road's absolute elevation an O(1) query: a cell's
profile integrated from its own start, because every cell boundary is at the
entrance's elevation.

### What did not change

The architecture. Cells are still 20 km, chunks still 2 km, geometry is still a
pure hash of (seed, index), the macro trunk is still a bounded closed form, and
every formation still turns a net zero. The generation version is 4 and the
seed is unchanged; the identity is `a027a568c1923e4e` and the route still
passes 21 of 21 validation checks with zero intersections.

## 0. M1.1: terrain balance

### What the owner asked for

> *"Snake Way needs a better balance between straightaways, slightly hilly
> stretches and serpentine formations."*

M1 had eight formation types but no notion of terrain *character*, so the mix
was whatever the type weights produced. M1.1 adds two layers above the
formation and one new formation type.

### Categories

A **category** is what the road does — the radius it holds, the grade it
carries, whether it folds back. §5 is explicit that a formation must not be
called a straightaway "merely because its net heading change is zero", and
that matters here: every formation is net-zero by construction (ADR-0010), so
net heading change would classify the entire route as straight.

| Category | Formation types | Target | Measured |
| --- | --- | --- | --- |
| straightaway | `straightaway`, `reserved` | 30% | **29.8%** |
| rolling | `rolling` | 25% | **25.9%** |
| serpentine | `sweeping`, `serpentine` | 30% | **30.5%** |
| tight | `coil`, `hairpins`, `coil-gate` | 10% | **9.3%** |
| exceptional | `vertical-stack` | 5% | **4.5%** |

Measured over all 50,000 cells by `npm run report:terrain`. Within one point
of every target.

### Stretches: the rhythm layer

§5 asks for "coherent stretches with natural transitions" and says not to
alternate terrain every few seconds. A **stretch** is four consecutive cells
(80 km) sharing a *category*, while the formation *type* still varies within
it — so the road's character persists long enough to settle into and the
detail still changes.

Four fixed cells rather than a hashed variable length, for the reason cells are
fixed (ADR-0010): a variable partition would have to be walked from zero.
Coherence longer than one stretch comes free, because adjacent stretches often
roll the same category — the measured median run is 4 cells, the 90th
percentile 8 to 12, and the longest 36 cells (720 km).

Category transitions come **every 111 km**: 3.7 minutes at 500 m/s, 18.6
minutes at 100 m/s.

### The `rolling` formation, and the crest constraint

§5 forbids "abrupt launch ramps ... or unintended airborne states". The binding
quantity is not the grade but the **rate of change of grade**. A crest throws
the character off the road when the road falls away faster than gravity holds
it down:

```
v² × κ_vertical ≤ g
```

At the 500 m/s cap with g = 22 m/s², that needs a vertical radius of at least
`v²/g = 11,364 m`. Since `planGradeAt` ramps a grade over 60 m, a grade *step*
of `dg` has a vertical curvature near `dg/60`, so the step would have to stay
under `60 × 22 / 250,000 = 0.0053` — far too small to build a hill from.

So rolling terrain uses **long** grade primitives rather than small steps: a
2,600 m segment changing by 4% has a vertical radius of about 50 km, which is
comfortably safe at any speed the game allows. The hill length is therefore
load-bearing, and it is a `fixedStraight` — leaving it flexible let
`fitPlanToLength` shrink a 2,600 m hill to 948 m to make the cell fit, which
sharpens precisely the crest the formation exists to keep gentle.

### Geometry recalibrated for the cap

`HIGH_SPEED_MINIMUM_RADIUS_METRES` went from **772 m to 5,208 m**, derived from
the adaptive steering authority at 500 m/s (0.288 rad/s) demanding a third of
it. 72.3% of formations are at or above that radius.

The sweeping formation's angle is now **derived from its radius** rather than
hashed independently: at a 5,208 m minimum, a 1.5 rad sweep is 7.8 km of arc,
and two of them came to 26.6 km inside a 20 km cell. `fitPlanToLength` threw,
which is what it is for.

### Measured distribution, before and after

| | M1 | M1.1 |
| --- | --- | --- |
| straightaway cells | 23.2% | 29.7% |
| rolling | — (did not exist) | 25.9% |
| sweeping + serpentine | 43.3% | 30.5% |
| coil + hairpins + coil-gate | 27.7% | 9.3% |
| vertical-stack | 5.8% | 4.5% |

The route is markedly more open, which is what a 500 m/s ceiling requires and
what the owner asked for.

---

## 1. What M1 changed, and why

M0 generated each 2 km chunk from hashes of `(worldSeed, chunkIndex)`. Boundary
curvature and pitch were hashed identically by both neighbours, so continuity
held without either chunk consulting the other, and any chunk could be built in
O(1) without building its predecessors. All of that still holds.

What it could not do was produce **structure above the chunk**. Every chunk was
an independent roll of the dice, so the road had texture but no geography: no
regions, no formations, no intent. The owner's playtest named the consequence
exactly:

> *"The generated pathway is too spread apart for jumping between sections to
> matter."*

That is not a tuning problem. Chunks rolled independently cannot be arranged to
fold back near themselves at a chosen distance, because nothing in the system
is aware of two places at once.

M1 keeps the chunk representation and replaces the source of its values.

---

## 2. Three scales

### Macro — `src/world/MacroRoute.ts`

The route is divided into **100 fixed regions of 10,000 km**. A region is a
hash of `(worldSeed, regionIndex)` and carries:

- a **density**: `open`, `mixed` or `coiled`, which weights the formation mix;
- an **elevation band** centre, so the road drifts within ±3 km rather than
  wandering without bound;
- (by station) any **landmark reservation** that overlaps it.

Region 0 is forced to `mixed`, so the start of the journey is representative
rather than whatever the hash rolled.

The macro scale also owns the **trunk heading** (section 4), which is the
mechanism that makes global self-intersection unrepresentable.

### Meso — `src/world/Formations.ts`

The route is divided into **50,000 fixed formation cells of 20 km**. A cell's
formation is a hash of `(worldSeed, cellIndex)` weighted by its region's
density. Eight types:

| Type | Character | Jumpable? |
| --- | --- | --- |
| `straightaway` | a very long radius drift and back; long isolated road | no |
| `sweeping` | two opposed sweeps at ≥ 772 m radius, runnable at the 100 m/s cap | no |
| `serpentine` | many alternating lobes at ≥ 348 m radius; demanding to run | no, by construction |
| `coil` | a wide fold: 5–9 parallel legs 230–400 m apart | no, by construction |
| `coil-gate` | three parallel legs at a tier gap | **yes**, 2 opportunities |
| `hairpins` | a switchback of 3–5 legs at a tier gap | **yes**, 2–4 opportunities |
| `vertical-stack` | 2–3 decks 18–40 m apart vertically | **yes**, downward only |
| `reserved` | near-straight; where handcrafted content attaches | no |

### Micro — `src/world/RouteProfile.ts`

A chunk's curvature and pitch keyframes are **samples of the formation's
continuous functions of global station**. Three consequences:

1. **Boundary continuity is structural.** Chunk *i*'s last keyframe and chunk
   *i+1*'s first keyframe are the same function evaluated at the same station,
   so they agree bit-for-bit. The M0 shared-boundary hashing is gone, and with
   it the M0 constraint that chunk boundaries had to be gentle — a hairpin may
   now sit on one.
2. **The yaw budget solver is gone.** M0 binary-searched a shrink factor on
   interior keyframes to enforce a per-chunk yaw cap. Formations respect their
   own radius limits by construction, so there is nothing to solve. The cap
   survives as a validator assertion rather than a correction.
3. **Sample spacing is derived from the exact peak curvature in the chunk**
   (`Formations.peakCurvatureBetween`), not probed. See section 6.

O(1) is preserved throughout: station → region, station → cell, and cell →
formation are all division and hashing. No chunk, cell or region is generated
in order to generate another.

---

## 3. Formations are sequences of primitives

`src/world/FormationPlan.ts` defines a formation as a list of:

- `straight(length, grade)` — flexible by default;
- `fixedStraight(length, grade)` — length is load-bearing, never rescaled;
- `filler(grade)` — a zero-length flexible straight that absorbs the cell's
  spare length, placed where slack is geometrically safe;
- `arc(radius, angle, grade)` — turns **exactly** `angle`, with a clothoid ramp
  at each end for curvature continuity. Its length is `R·|angle| + ramp`.

### Why primitives rather than a curvature formula

The first M1 build defined each formation as a closed-form curvature function
of the cell-local station. Two bugs fell straight out, and they were the same
mistake — specifying curvature and hoping the shape came out right:

- a hairpin's turn was given a third of each repeat's **length**, but a
  half-circle of radius R is exactly `πR` metres long. At R = 22 m the template
  handed the turn 2,267 m and it turned **103 radians instead of π**;
- a serpentine's curvature amplitude `1/R` was paired with an unrelated
  wavelength. The yaw amplitude of a sinusoidal curvature is `(1/R)·(λ/π)`, so
  three lobes over 20 km turned **11 radians per half-lobe** instead of one.

Road geometry has been specified the other way round since railways: tangents,
circular arcs, and transition spirals between them. A primitive that says "turn
π radians at radius R" is `πR` metres long whatever R is, so a hairpin cannot
silently become a coil.

`fitPlanToLength` scales flexible straights to make a plan exactly one cell
long, and **throws** if the curved primitives alone already exceed the cell. An
earlier version returned the oversized plan, which silently broke the cell
addressing: a formation longer than its cell gets evaluated past its end, the
next cell starts regardless, and curvature jumps from mid-arc to zero at the
boundary — a kink, in the one place the architecture promises there are none.

---

## 4. The macro trunk, and why global self-intersection is now unrepresentable

M0.1 found that the generated route **passes through itself**, and M0.2
estimated about 6,000 times over the full length. The first M1 build still did:
the manifest build found an intersection between cells 150 and 257, **2,140 km
apart along the road and in the same cubic metre of space**. No local template
can prevent that, because neither formation knows the other exists.

The fix has two halves and needs both:

1. **Every formation turns a net zero.** Hairpins and serpentine lobes come in
   even counts that cancel; a sweeping curve's second sweep exactly undoes its
   first; a coil's legs cancel pairwise. So a formation changes where the road
   *is* without changing where it is *going*. This is enforced, not assumed:
   `withTrunkTurn` computes each plan's net yaw and **throws** if the
   correction needed exceeds 0.08 rad.
2. **The trunk heading is a bounded closed form.** Because formations are
   net-zero, the heading at the start of cell *i* is exactly
   `trunkHeadingRadians(i)` — two sines with coprime periods (137 and 331
   cells), bounded to ±0.33 rad. O(1), no accumulation.

With the heading never leaving ±0.33 rad of the trunk axis, every cell advances
the route monotonically along that axis, so two cells far apart in route
distance are necessarily far apart in space.

**The cost, stated plainly:** the route no longer doubles back at the largest
scale, so the "another strand of Snake Way visible across the gap" effect the
owner saw at the M0.2 endpoint is gone. That was reported as a defect, so
removing it is aligned with the feedback — but long-range visual drama now has
to come from the formations rather than from accidental neighbours.

---

## 5. Intentional proximity

Proximity is an **input** to the geometry, not a measurement taken afterwards.

For a shortcut-bearing formation the generator starts from a shortcut tier's
gap, derives the radius whose half-circle turn offsets the road by
`gap + roadWidth`, and builds from that. The gap the formation promises is the
gap the geometry has, and `tests/unit/formations.test.ts` asserts the two agree
to within 0.1 m.

Tightness and jumpability are **separate properties**, and separating them was
the single most important constraint discovered during M1. The first version
gave every fold a jumpable gap, and the arithmetic is brutal: a 20 km coil of
13 turns with a jumpable gap between every pass is not a shortcut, it is a
**12-rung ladder that skips 86% of the formation**. A route made of those is
precisely the "sequence of trivial shortcuts" M1 section 10 forbids.

So `coil` and `serpentine` are tight and deliberately out of range — the
serpentine's radius floor of 348 m is *derived* from that requirement
(`2R(1 − cos(θ/2)) − width > 200 m` at θ = 1.6 rad), not chosen for looks.

### Three geometric claims that were wrong

Each of these was believed, implemented, and then measured:

| Claim | Why it is false | How it was found |
| --- | --- | --- |
| "A full circle returns to its start, so a straight of `g` before the next circle offsets that pass by `g`." | True of the displacement, false of the result: two circles of radius R whose centres are `g` apart **intersect** whenever `g < 2R`. At R = 223 m with g = 280 m they cross twice per turn. | 257 coil-on-coil approaches inside jump range in the first 8,000 km |
| "An Archimedean spiral's passes are `2πb` apart, so a spiral coil is safe." | The passes are. The **approach** is not: a 3-turn coil reaches a 1.4 km radius, so its outer pass sweeps across everything within 2.8 km of its start, including the straight the road arrived on. Shortening that straight does not help — the cell's spare length has to go somewhere. | a 3.4 m approach between the leading straight and the third turn, found by integrating the plan directly |
| "Turning the same way each time steps the road monotonically sideways." | The travel direction reverses between legs, so a left turn steps one way and the next left turn steps back. Legs one and three coincide. | measured both ways: alternating puts 5 legs at lateral 0, −303, −606, −908, −1211 m with a 303 m closest approach; same-direction puts them at 0, −303, 0, −303, 0 and approaches to **0.1 m** |

The surviving construction is the **boustrophedon**: alternating half-circles
with fixed-length legs, centred in the cell by fillers at both ends. It is the
one shape whose separation is both guaranteed and insensitive to the ramp
geometry, and all three jumpable formations now use it.

Legs are a **fixed** length for a reason too: leaving them flexible let them
absorb the cell's spare length and grow to 4 km, at which point the switchback
reached back across the cell boundary and collided with its neighbour.

---

## 6. Two sampling traps

### The curvature probe

`generateChunkProfile` needs a sample spacing fine enough to resolve the
curvature present. It used to probe curvature at 17 points across the chunk —
every 125 m. The tightest features are 42–95 m long, so **the probe missed
them entirely**, reported a peak of zero, and the chunk was then sampled at the
100 m spacing used for straight road. A 95 m turn was smeared across one
segment and the road barely turned: a switchback whose legs should have been
36 m apart came out **4 m apart**, which the validator reported as a
self-intersection.

The fix is to stop sampling: `planPeakCurvatureBetween` reads the primitives
and returns the exact peak, which costs a loop over a handful of entries.

### The lateral offset of a turn

A 180° turn of radius R offsets the road by 2R **only if it is a pure circular
arc**. With clothoid ramps the shape differs and so does the offset: at R = 12 m
with the ramp capped at a third of the arc, a turn that should have offset 24 m
offset **5.8 m** — so a "switchback with a 13 m gap" had its legs overlapping
by 5 m.

Two changes: the ramp is now capped at an eighth of the arc rather than a
third, and the offset is **measured** (`primitiveLateralOffsetMetres`) with the
radius solved by bisection against the wanted offset. Anything that promises a
gap measures it.

---

## 7. Geometry calibrated to 100 m/s

To follow curvature `k` at speed `v` the character must sustain a yaw rate of
`v·k`. The available rate is
`steeringRadiansPerSecond · (1 + (authorityAtRunSpeed − 1)·v/runSpeed)`, which
at the cap is `2.4 × 0.45 = 1.08 rad/s`.

| | Radius | Yaw rate needed at 100 m/s | Share of authority |
| --- | --- | --- | --- |
| tightest followable at the cap, stick fully over | 93 m | 1.08 rad/s | 100% |
| **high-speed road** (`sweeping`, `straightaway`) | **772 m** | 0.13 rad/s | **12%** |
| tight formations (`serpentine`, `coil`) | 150–600 m | 0.17–0.67 rad/s | 15–62% |
| hairpin floor | **12 m** | 8.3 rad/s | **impossible** |

The 12 m floor is set by the beginner shortcut tier, not by taste: two parallel
legs a beginner-tier 15 m apart are 26 m apart centre to centre, which is a
half-circle of radius 13 m. At 12 m the road needs 0.67 rad/s at walking speed
(comfortable), 2.5 rad/s at 30 m/s (against ~1.9 available — not followable),
and 8.3 at the cap. So the tightest road **must be walked, or jumped across**.
That is M1 section 8's "players should occasionally need to release Shift and
slow down", made structural.

It is fair because every tight formation has a lead-in straight and a curvature
ramp, braking from the cap takes 0.7 s (about 35 m), and the camera draws 4 km
ahead. The road visibly stops being straight long before it turns hard.

---

## 8. What is generated versus what is reserved

Three spans are **reserved**, meaning the generator is forbidden from putting a
formation there and emits near-straight road instead:

| Reservation | Span | Why |
| --- | --- | --- |
| `entrance` | 0–20 km | where a new player learns to walk, run and steer; it must not open onto a hairpin |
| `princess-snake` | 400,000–400,040 km | a branch needs a straight, level main pathway so the branch point is visible and the return lands on the same station |
| `endpoint` | 999,980–1,000,000 km | the final approach must terminate cleanly with clear space for King Kai's planet and the final jump |

The validator asserts that reserved spans generate as `reserved` and that
nothing outside a reservation does.

A consequence worth noting: the default world seed had to be **re-derived**.
`snake-way-0003` was selected against the M0 generator for the features in its
first 6 km, which is now inside the entrance reservation and deliberately calm.
The search window moved to the 60 km after the entrance and
`snake-way-0001` satisfies it — 9.5 km of straight, 22 curve alternations, a
36.9 m hairpin and a 4.9% grade.

---

## 9. Known limitations

| # | Limitation |
| --- | --- |
| G-1 | Absolute position is still dead reckoning. The manifest makes it available at O(stride); nothing makes it available in closed form. |
| G-2 | Intersection counts are **sampled**, not proved. The narrow phase is coarse-then-fine, and a pair that approaches twice inside one chunk pair could have its second approach missed. Zero intersections means none found at the stated resolution. |
| G-3 | Formation cells are a fixed 20 km. Two adjacent cells of the same type read as one longer formation, which is the intended mitigation, but a formation cannot be 7 km or 60 km long. |
| G-4 | The trunk's monotone advance means the route's largest-scale shape is a gently meandering line. Whether that reads as Snake Way is a human-validation question. |
| G-5 | `vertical-stack` is the only formation whose shortcut is one-way, and nothing in the code enforces the asymmetry — it follows from the measured 13.4 m jump apex against an 18 m minimum deck separation. If the jump impulse rises, stacks become two-way without anything failing. |
| G-6 | Region density is the only macro parameter. There is no macro control over elevation *trend*, so the road's height is a random walk inside its band rather than, say, descending toward the endpoint. |
| G-7 | Nobody has played any of it. |
