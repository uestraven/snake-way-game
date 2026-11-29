# High-Speed Movement

**Milestone:** M0.1, extended by M1.1 (§0) and M1.2 (§0c)
**Status:** the adaptive steering model stands; the ceiling is **300 m/s,
experimental, and awaiting the owner's validation**
**Scope:** what changes about movement, collision, geometry and the camera when
the character travels between 40 km/h and 100,000 km/h.

Companion documents: `WORLD_SCALE_FEASIBILITY.md` (why these speeds are on the
table at all), `docs/milestones/M11.md` (acceptance, defects, limitations).

---

## 0c. M1.2: the ceiling came back down, and braking arrived

### What the owner said after playing M1.1

> *"Hairpin turns are virtually impossible to navigate at 500 m/s.
> Deceleration needs to be easier. A maximum running speed of 300 m/s is
> preferable."*

All three are the same complaint from different angles, and the first two
follow from the third.

### 300 m/s, and what it bought

The cap is not just a player limit: it decides how curved the road is allowed
to be, because the followable radius goes as `v^2 / budget`. See
`PROCEDURAL_GENERATION.md` §0b for the full argument -- at 500 m/s road
runnable at the cap was NECESSARILY straight-looking, and lowering the cap is
what made organic curvature possible.

Steering was recalibrated by construction rather than by hand: everything in
§0's model is derived from the cap, so changing the constant moved the whole
curve. At 300 m/s the yaw rate at the cap is 0.48 rad/s (up from 0.288),
the tightest followable radius is 625 m (down from 1,736), and the road is
built at 1,875 m -- asking for 33% of the available authority, exactly as
before.

### Active braking

Coasting decelerates at 22 m/s^2, which from 300 m/s is 13.6 s and 2,044 m.
`Ctrl` brakes at **70 m/s^2 (3.2 g)**: 4.3 s and **641 m**, a factor of 3.2.
Measured in `docs/evidence/braking.txt` at 30, 60, 100, 200 and 300 m/s.

Four cases, in priority order:

| Input | Result |
| --- | --- |
| `Ctrl` held | 70 m/s^2 toward a standstill |
| Backward held while moving forward | the same -- brake first, reverse after |
| No throttle | coast at 22 m/s^2 |
| Throttle | approach the target speed |

The second case is explicit in the brief and is not what the fourth would do on
its own: approaching the backward target from +300 m/s would sweep through zero
and reverse in one continuous motion at the coasting rate. Braking first makes
`S` mean "stop, then back up".

**A fixed rate, not a constant time.** A constant-time brake (stop in 0.7 s
from any speed) implies 429 m/s^2 at the ceiling -- 44 g, and a stop so abrupt
it reads as a teleport rather than as braking. It also makes the brake feel
different at every speed, which is precisely the thing §0's steering work
existed to eliminate. The report prints what that model would have given, so
the rejection is visible rather than asserted.

**Against the road:** slowing from 300 to 170 m/s (a comfortable speed for the
tightest radius outside the rare tight formations) takes 436 m braking against
1,389 m coasting, with 4,000 m of camera draw distance. So a curve that can be
seen can be taken.

### Hairpins

Still unfollowable at running speed, on purpose -- a 12 m radius needs 8.3
rad/s at 100 m/s against the 2.4 available. What changed is that they are now
**rare** (a quarter of the 3.3% tight category, about one formation every
2,600 km) and that there is a brake to meet one with.

---

## 0. M1.1: adaptive steering, and why the speed ceiling moved

### What the owner found

> *"The owner successfully reached speeds of approximately 500 m/s using
> developer tools. Movement at 500 m/s remained reasonably controllable on
> straightaways. Reducing steering sensitivity substantially improved
> high-speed control."*

That last sentence is the whole finding. M1 had capped normal gameplay at
100 m/s because the owner reported movement becoming unpredictable above it.
The unpredictability was not the speed; it was the **steering authority not
falling off with the speed**.

### The model, derived

M1.1 §8 offers an illustrative sensitivity curve and says explicitly not to
adopt it blindly. Working out what it means:

| Speed | Brief's sensitivity | × speed |
| --- | --- | --- |
| 100 m/s | 60% | 60 |
| 200 m/s | 30% | 60 |
| 300 m/s | 20% | 60 |
| 400 m/s | 15% | 60 |
| 500 m/s | 12% | 60 |

The product is **constant**. Sensitivity × speed is proportional to
`yaw rate × speed`, which is lateral acceleration — so the brief's curve is
*constant maximum lateral acceleration*, and at a 2.4 rad/s full authority the
constant is **144 m/s², about 14.7 g**.

That is the right invariant to hold, and it is why the curve works: a given
stick deflection swerves the character equally hard at any speed. The
character's response to the control stops depending on how fast it is going,
which is precisely what "predictable" means.

So the implemented model is:

```
sensitivity(v) = 1                                        v ≤ 30 m/s
                 linear taper 1 → 0.6                      30 < v < 100
                 lateralBudget / (v × fullAuthority)       v ≥ 100
```

The two regimes meet continuously at 100 m/s, where both give 60%. Below
30 m/s there is nothing to protect the player from. Between 30 and 100 the
taper is linear, which is what the brief's 80% at 60 m/s describes (the linear
value is 82.9%).

### A latent defect this also fixed

The M0 model computed authority as a fraction of the **configured run speed**:

```
speedFraction = |speed| / runSpeed
authority     = 1 + (authorityAtRunSpeed − 1) × speedFraction
```

So authority depended on the ratio of the current speed to the *maximum*, not
on the speed. Raising the cap from 100 to 500 m/s would have made running at
100 m/s feel 48% twitchier than before — the same road, the same speed,
different handling, purely because the player had earned a higher maximum.
Nobody had noticed because the cap had never moved. Sensitivity now depends on
the actual speed and nothing else, which is asserted directly.

### What the steering costs the road

Authority at the cap is `144 / 500 = 0.288 rad/s`, six times less than M1's
1.08 rad/s at a 100 m/s cap. The radius the character can hold follows:

| Speed | Yaw rate | Tightest radius, full stick | With a 3× margin |
| --- | --- | --- | --- |
| 30 m/s | 2.400 rad/s | 13 m | 38 m |
| 100 m/s | 1.440 rad/s | 69 m | 208 m |
| 300 m/s | 0.480 rad/s | 625 m | 1,875 m |
| **500 m/s** | **0.288 rad/s** | **1,736 m** | **5,208 m** |

That last row is the generator's `HIGH_SPEED_MINIMUM_RADIUS_METRES`. **The
steering derivation and §5's terrain requirement are the same requirement seen
from two ends**: 500 m/s is only usable on road that is nearly straight, which
is why §5 asks for 30% long straightaways.

### Measured outcome

`npm run report:performance`:

| Condition | Result |
| --- | --- |
| 500 m/s on a straightaway, 60 s | **23.2 km travelled, no falls** |
| 500 m/s in tight terrain, 60 s | **falls** |
| 100 m/s in tight terrain, 60 s | fine |

That is §7's stated intent — "fast movement on suitable stretches and slower
controlled movement on difficult stretches" — observed rather than asserted.
It is also why §9's adjustable speed target exists: without it, a player with
a 500 m/s maximum would arrive at a hairpin at 500 m/s every time.

### D-22: the flight toggle lost presses -- D-18 again, in a new control

Found by a browser test, and it is the same defect as D-18 in the control M1.2
added. `setInput` latched the speed-target delta (D-18's fix) and left
`flightToggles` on the movement intent, which every frame overwrites. So a
press that landed on a frame too short to run a fixed step was dropped -- and
under software rendering, where frames are long and simulated time is
discarded, that is the common case. `F` simply did not take off in the browser
while all fourteen unit tests passed, because a unit test sets input and steps
immediately and never opens the gap.

The rule is worth stating as a rule, because writing it as a comment in M1.1
was not enough to stop me violating it in M1.2:

> **Held input is state and may be overwritten each frame. A control event is
> a count and must be accumulated until a fixed step consumes it.**

Any future control that is a press rather than a hold -- a toggle, a notch, a
one-shot action -- belongs in the simulation's pending-event accumulator, not
on the intent. There are now regression tests for both the no-step case and
the several-steps-in-one-frame case; the latter matters independently, because
three steps consuming the same toggle would charge three activation costs and
leave flight OFF, odd/even flipping having cancelled it.

### D-18: the speed target lost presses, and sometimes doubled them

Found by this milestone's own browser tests, in §9's new control.

`Simulation.setInput` stored the target delta on the movement intent. The
intent is overwritten every frame, but the number of FIXED STEPS a frame runs
is zero, one or several -- so a notch pressed during a frame too short to run a
step was dropped, and one pressed during a frame that ran two steps was applied
twice. Under software rendering, where frames are long and simulated time is
discarded, 14 presses produced 8 notches.

The fix is a one-line distinction that is worth stating as a rule: **held input
is state and may be overwritten each frame; a control event is a count and must
be accumulated until a step consumes it.** The simulation now accumulates the
delta and consumes it in exactly one step. `tests/unit/adaptiveSteering.test.ts`
asserts all three cases -- no step, several steps, two frames with no step
between them.

### What is NOT settled

- **500 m/s is experimental.** It requires the owner's validation of the
  revised controls. It is not an approved cap.
- A 600-second run at the cap crossing straightaway → serpentine → tight
  terrain **fell five times**. The speed is sustainable on the terrain it is
  for and not on the rest, and no amount of steering tuning changes that —
  it is the geometry.
- The sensitivity curve's taper below 100 m/s is linear because the brief's
  numbers suggest it, not because anything derives it. 14.7 g is likewise a
  number read out of the brief's table rather than chosen from a principle.

---

## 1. Movement models

M0's movement model was a constant acceleration, a constant deceleration and a
constant yaw rate. All three fail at extreme speed in different ways. M0.1 adds
a second model for each and keeps the first, so the two can be compared from
the developer panel. **The M0 models remain the defaults on the real route, so
M0 behaviour is unchanged.**

### 1.1 Speed transitions

| Model | Rates | Braking distance | Status |
|---|---|---|---|
| `fixedRate` (M0) | fixed m/s² | `v² / 2a` — **quadratic** | default on the real route |
| `constantTime` (M0.1) | `runSpeed / time` | `v · T / 2` — **linear** | used by every fixture |

Under `fixedRate` at 22 m/s², stopping from 27,778 m/s needs **17,500 km** of
road. That is not a control scheme; it is a fact about the model. Under
`constantTime` with a 0.7 s braking time the same stop needs **9.7 km**, and
crucially the stopping *time* is the same at every speed, so the player can
learn one number instead of ten.

**These are physical abstractions, stated plainly.** `constantTime` braking at
27,778 m/s implies a deceleration of about 39,700 m/s², roughly 4,000 g. It is
not biomechanics and makes no attempt to be. The goal is responsive,
understandable Dragon Ball movement.

What is preserved exactly:

- Releasing forward removes intentional acceleration and begins a predictable
  decay to a stop. No input, no movement.
- Releasing Shift while still holding forward decays toward walking speed,
  using the braking rate because the target is lower in magnitude. Asserted in
  `tests/integration/highSpeed.test.ts`.
- **No automatic braking before curves.** Asserted: holding forward and run
  through a fixture's tight curve loses no speed at all.

### 1.2 Steering

| Model | Yaw rate | Status |
|---|---|---|
| `fixedAuthority` (M0) | `rate · lerp(1, authorityAtRunSpeed, v/runSpeed)` | default on the real route |
| `lateralAcceleration` (M0.1) | `min(rate, lateralLimit / v)` | used by every fixture |

The second model has a property worth stating, because it is the one piece of
good news in the whole speed problem:

> The lateral acceleration needed to correct half a road width within one
> reaction time is `roadWidth / reactionTime²`, which **does not depend on
> speed at all.**

So the steering limit can be derived from the road rather than guessed. The
fixtures set `lateralLimit = 2 · roadWidth / reactionTime²`, and the
consequence is an exact identity:

```
available yaw rate   = 2·w / (t² · v)
yaw rate required to
follow the tightest   = v / R_min  =  v·w / (v·t)²  =  w / (t² · v)
curve

ratio = exactly 2, at every speed, for every preset
```

Every fixture therefore gives the player exactly twice the turning authority
the road demands. That is a design decision expressed as a constant, not an
emergent accident, and it is why the fixtures are comparable to each other.

---

## 2. Substepping

### Why

At 27,778 m/s a 60 Hz step covers **463 m**. The road is 97 m wide. A single
step therefore moves the character nearly five road widths, which breaks two
things at once:

1. The surface test `|lateral| ≤ halfWidth` is only evaluated at step
   endpoints, so an excursion out and back inside one step is invisible.
2. The Frenet factor `1 + lateral·κ` is only meaningful while
   `|lateral·κ| ≪ 1`. At `lateral = 463 m` and `κ = 1/95` the factor is
   **−3.87** — negative — and before M0.1 that drove **route position
   backwards while the player held forward**.

### How

`stepPlayer` splits each fixed step into substeps so that no substep moves
further than `min(maxSubstepDisplacementMetres, halfWidth / 2)`:

```
peakSpeed = max(|speed|, |targetSpeed|, |verticalSpeed|)
substeps  = clamp(ceil(peakSpeed · dt / budget), 1, maxSubstepsPerStep)
```

The vertical speed is included so a fast descent cannot skip the landing
window. The jump impulse fires only on the first substep, because it is an
impulse and not a rate; accelerations and yaw rates are linear, so applying
them n times with `dt/n` is identical to applying them once with `dt`.

### Cost, measured

| Fixture | m per fixed step | substeps (balanced preset) |
|---|---|---|
| F01 40 km/h | 0.2 | **1** |
| F02 100 km/h | 0.5 | **1** |
| F03 500 km/h | 2.3 | 4 |
| F05 2,500 km/h | 11.6 | 17 |
| F07 10,000 km/h | 46.3 | 68 |
| F08–F10 | 116 – 463 | 77 |

**At walking and prototype running speed the substep count is exactly 1**, so
M0 behaviour is bit-for-bit unchanged — asserted in
`tests/unit/collisionGuarantees.test.ts`. At the top fixture it is 77 substeps,
i.e. 4,620 integration steps per second, each a handful of arithmetic
operations and two route queries. It does not register in the frame budget.

---

## 3. Collision: what is guaranteed, what is tested, what is not

M0 claimed the curvilinear inequality "cannot be tunnelled through at any
speed". **That claim was too strong and is withdrawn.** The accurate version
has three tiers.

### 3.1 Guaranteed

> If the half-width is constant or **linear** over a substep, and the lateral
> offset moves linearly over that substep, then `|lateral| − halfWidth`
> attains its maximum at an endpoint of the substep. Endpoints are exactly
> where the test is evaluated, so no crossing can be skipped.

This is a property of absolute values of linear functions, and it is
property-tested over 20,000 random endpoint pairs in
`tests/unit/collisionGuarantees.test.ts`. Substepping is what keeps the premise
true: it bounds the per-substep lateral motion to a fraction of the half-width.

The guarantee has two further consequences that *are* unconditional:

- **Collision precision is independent of station.** The comparison involves
  `lateralMetres`, a number of order 10, and never the station magnitude. A
  collision test at 999,999 km is numerically identical to one at 0 km.
- **There is no collision mesh to miss.** The rendered road is a consequence of
  the centreline, not the authority for it.

### 3.2 Empirically tested, not proved

| Case | Evidence |
|---|---|
| Edge detection at every fixture speed, 11.1 → 27,778 m/s | detection occurs in the analytically correct fixed step |
| Leaving and re-entering within one fixed step | 2,000 m/s with a 10° offset on a 2.5 m half-width road: detected |
| Landing under fast descent | dropped from 2 m at −900 m/s: lands, does not pass through |
| Linearly narrowing road | half-width shrinking 0.25 m/m: crossing detected at 120 m, within 1 m of the analytic answer |
| Chunk-boundary transitions at speed | every fixture crosses boundaries with zero airborne steps under a competent controller |
| Curvature and elevation changes | the fixtures contain both; route progress stays monotonic and finite |
| Outside-of-curve arc length | a path 5 m outside a 95 m curve earns 0.95× the centreline's route progress, matching `1/(1+t/R)` |

These are tested at specific values. They are not general proofs.

### 3.3 Known limitations

| # | Limitation |
|---|---|
| C-1 | **A half-width that varies non-linearly on a scale finer than one substep can hide a crossing.** Demonstrated with a 0.02 m notch in a 40 m road: the character walks over the gap. The fix is a constraint on the GENERATOR — the half-width profile must be piecewise linear at a resolution no finer than the substep budget — not on the integrator. Asserted as a limitation so it cannot be forgotten. |
| C-2 | **The substep ceiling bounds how fast a landing can be caught.** At 10⁶ m/s the ceiling (64 by default, 256 for fixtures) still leaves hundreds of metres per substep, so a 1 m landing window is unresolvable. Far outside anything the game needs, but real. |
| C-3 | Station freezes once the character is more than four half-widths off the road, so horizontal drift during a long fall is not reflected in route position. Deliberate (ADR-0004). |
| C-4 | Nothing has been verified against a *banked* road. The curvilinear chart has no roll term. |

---

## 4. Geometry derivation

Nothing is scaled by a single global factor, because the quantities do not
scale together. Everything is derived from the one invariant — a 0.25 s
reaction time — and each consequence has a different exponent:

| Quantity | Formula | Scaling in speed |
|---|---|---|
| reaction distance | `v · t` | linear |
| road width | `max(floor, v·t·θ_min)` | constant, then linear |
| minimum curve radius | `(v·t)² / w` | **quadratic** |
| lateral acceleration limit | `2w / t²` | **independent of speed** |
| stopping distance | `v · T / 2` | linear |
| metres per 60 Hz step | `v / 60` | linear |
| substeps per step | `v / (60 · budget)` | linear |

Three presets vary the floor width and the minimum visual angle the road must
subtend at the reaction distance:

| Preset | Floor width | Minimum visual angle | Radius multiplier |
|---|---|---|---|
| Narrow and demanding | 7 m | 0.3° | 0.8 |
| Balanced | 11 m | 0.8° | 1.0 |
| Broad and forgiving | 20 m | 2.0° | 1.6 |

### 4.1 The balanced preset, in metres

Full table for all three presets: `docs/evidence/fixture-geometry.txt`
(regenerate with `npm run report:fixtures`).

| Fix | Speed | Road width | React. dist. | Road at that range | R_min | Tight curve | Lateral accel | Stop | Max yaw |
|---|---|---|---|---|---|---|---|---|---|
| F01 | 40 km/h = 11.1 m/s | 11.0 m | 2.8 m | 126° / 3112 px | 60 m | 32° | 0.21 g | 3.9 m | 2.40 rad/s |
| F02 | 100 km/h = 27.8 m/s | 11.0 m | 6.9 m | 77° / 1889 px | 60 m | 80° | 1.3 g | 9.7 m | 2.40 rad/s |
| F03 | 500 km/h = 138.9 m/s | 11.0 m | 34.7 m | 18.0° / 443 px | 110 m | 218° | 18 g | 48.6 m | 2.40 rad/s |
| F04 | 1,000 km/h = 277.8 m/s | 11.0 m | 69.4 m | 9.1° / 223 px | 438 m | 109° | 18 g | 97 m | 1.27 rad/s |
| F05 | 2,500 km/h = 694.4 m/s | 11.0 m | 173.6 m | 3.6° / 89 px | 2.74 km | 44° | 18 g | 243 m | 0.51 rad/s |
| F06 | 5,000 km/h = 1,389 m/s | 11.0 m | 347.2 m | 1.8° / 45 px | 11.0 km | 22° | 18 g | 486 m | 0.25 rad/s |
| F07 | 10,000 km/h = 2,778 m/s | 11.0 m | 694.4 m | **0.91° / 22 px** | 43.8 km | 11° | 18 g | 972 m | 0.127 rad/s |
| F08 | 25,000 km/h = 6,944 m/s | 24.2 m | 1,736 m | **0.80° / 20 px** | 124 km | 9.6° | 40 g | 2.43 km | 0.112 rad/s |
| F09 | 50,000 km/h = 13,889 m/s | 48.5 m | 3,472 m | **0.80° / 20 px** | 249 km | 9.6° | 79 g | 4.86 km | 0.112 rad/s |
| F10 | 100,000 km/h = 27,778 m/s | 97.0 m | 6,944 m | **0.80° / 20 px** | 497 km | 9.6° | 158 g | 9.72 km | 0.112 rad/s |

Pixels are at 1920 px across the camera's ~78° horizontal field of view.

### 4.2 What this table says

1. **Widening the road genuinely works.** Above F07 the preset's width floor is
   replaced by the visual-angle rule, and the road holds a constant ~20 px at
   the reaction distance all the way to Mach 80. The station-dependent-width
   hypothesis is therefore *viable* — the geometry can be made legible at any
   speed by making the road wider.
2. **F07 is the pinch point of a fixed-width road.** At 10,000 km/h an 11 m
   road is 22 px wide when the player must act. Below that, width is not the
   binding constraint; above it, the road must grow.
3. **20 px is still thin.** The visual-angle rule keeps the road from
   vanishing, but 20 px out of 1920 is about 1% of the screen. Whether that is
   enough is a human question, which is why the presets exist and why F07–F10
   are the fixtures that matter most in validation.
4. **Stopping distance becomes the dominant hazard.** At F10 the character
   needs 9.7 km to stop and can only turn at 6.4°/s. "Brake before the curve"
   is unavailable; the only tactic is "do not be going this fast here".
5. **Curves become almost imperceptible as curves.** The tight curve at F10 has
   a 497 km radius and turns 9.6° over 83 km of road. At human scale it is a
   straight line.
6. **Past about F08 the road stops reading as a road.** This came out of
   reviewing the generated screenshots rather than the arithmetic. On the broad
   preset at F10 the road is 242 m wide with a 318 km minimum radius and a far
   plane of 139 km; the cloud layer sits 5.8 km below and is outside the view
   entirely. The result (`docs/evidence/screenshots/16-fixture-F10-broad-preset.png`)
   is a featureless brown plane filling the lower half of the screen. **Snake
   Way stops looking like a suspended pathway above an ocean of golden clouds
   and starts looking like a desert.** No edge is visible, because at 242 m
   wide and 139 km of view distance the edges are off-screen.

   The balanced preset at the same speed
   (`15-fixture-F10-100000kmh.png`, 97 m road) looks **the same**: the
   difference between 97 m and 242 m is invisible when the view distance is
   139 km. So this is not an argument against the broad preset specifically —
   it is a property of the regime. Past roughly F08, no road width preserves
   the game's visual identity, because the camera has to see so far that the
   road's edges leave the frame entirely. That is a threat to what the game
   *is*, not merely to how legible it is, and it is independent of the pixel
   metric that says these regimes are fine.

### 4.3 Fixture layout

Every fixture is the same sequence, sized in *seconds at the target speed*, so
all ten take about 26.5 s to traverse:

| Segment | Duration |
|---|---|
| safe spawn pad (straight) | 1.5 s |
| acceleration straightaway | 6 s |
| sweeping curve (4 × R_min) | 5 s |
| recovery straight | 2.5 s |
| tight curve (R_min) | 3 s |
| gradual elevation change (6% grade) | 4 s |
| final straight | 4 s |

Lengths therefore run from 0.5 km (F01) to 740 km (F10). Chunk length and
sample spacing scale with the fixture so each has a sane number of chunks
(2–37) with ~400–500 samples each.

Fixtures are authored, not procedural: `src/world/AuthoredProfile.ts` converts
a segment list into a curvature/pitch profile and slices it into the same
`ChunkProfile` the procedural generator produces. A fixture therefore exercises
exactly the same integration, chunking, caching, frame composition, floating
origin and collision code as the real route. **They are not canonical portions
of Snake Way** and are reachable only from the developer panel.

---

## 5. Camera

The speed-aware camera (`camera.speedAware`) derives follow distance, follow
height, field of view, look-ahead, far plane and smoothing half-life from the
current speed, interpolated in **log space** because the range spans four
orders of magnitude. With the flag off, the M0 camera is unchanged — asserted.

| Setting | Slow (≤12 m/s) | Fast (reference speed) |
|---|---|---|
| follow distance | 8 m | × 3 |
| follow height | 6.5 m | × 2.6 |
| vertical field of view | 55° | 34° |
| look-ahead | 30 m | `v · 0.25 s · 8`, capped at 120 km |
| far plane | 4 km | `lookAhead × 2.5` |
| smoothing half-life | 0.12 s | 0.05 s |

Two choices are deliberately counter-intuitive:

- **The field of view narrows, not widens.** At F10 the road subtends 0.8° at
  the reaction distance, so pixels-per-degree is the scarce resource. Narrowing
  from 55° to 34° vertical buys about 1.6× the pixels across the road. The cost
  is a weaker sense of speed, which is a genuine trade and is why it is a
  preset rather than a constant.
- **Follow distance grows only sub-linearly** (×3 across a 2,500× speed
  range). Look-ahead must reach kilometres; the camera must not, or the
  character becomes a few pixels tall.

Supporting changes:

- `logarithmicDepthBuffer` is enabled. At F10 the far plane is 139 km with a
  near plane under 2 m — a 10⁵ depth range that a linear 24-bit buffer cannot
  resolve.
- The look target's vertical offsets scale with the follow height, so a 97 m
  wide road does not get a 1.2 m aim point.
- Fog near/far and the cloud-layer depth scale with the fixture, so a 97 m road
  does not appear to float just above the clouds.

**The camera still cannot steer the character.** `manualSteering.test.ts` runs
two identical simulations, one with a real `CameraController` driven between
every step, and asserts the states stay bit-identical.

**Unresolved camera risks** are listed in `docs/milestones/M01.md`. The
headline one: nobody has looked at F07–F10 for more than a few seconds.

---

## 6. Simulation validation results

`tests/integration/highSpeed.test.ts`, 120 assertions across all ten regimes.
Per regime, over 8 simulated seconds with a centre-seeking controller:

| Property | Result |
|---|---|
| Non-finite state (NaN/Infinity) in station, lateral, speed or render pose | none, any regime |
| Reaches target speed within 2% | yes, all ten |
| Route position ever runs backward | never, any regime |
| Per-step route progress within the kinematic bound `v/60 × 1.01` | yes, all ten |
| Distance ≈ speed × elapsed (less the acceleration ramp) | yes, all ten |
| Airborne steps with a competent controller | zero, all ten |
| Rebase count equals chunk boundaries crossed | exact, all ten |
| Local render coordinates bounded by the render window | yes, all ten |
| Chunk cache never exceeds its configured size | yes, all ten |
| Substeps within the ceiling | yes, all ten |
| Edge detection when steering off deliberately | yes, all ten |

Frame schedules, on F07 (10,000 km/h):

| Schedule | Behaviour |
|---|---|
| steady 60 fps | baseline |
| steady 30 fps | same distance, no non-finite state |
| intermittent 220 ms frames | **fewer** steps and **less** distance than the baseline |

That last row is the important one. A stuttering schedule exceeds the
five-steps-per-frame budget, so the loop **discards simulated time** rather
than inventing distance. Distance always comes from simulated steps, never from
wall-clock time, and the failure direction is "you covered less ground", never
"you were given ground". No offline or background movement is possible.

Generation throughput (`docs/evidence/fixture-geometry.txt`): the worst case is
F10 at 0.33 ms per chunk and 1.39 new chunks per second of travel — about
**0.46 ms of generation per second of play**, under 0.05% of a frame budget.
Chunk generation is not the bottleneck at any speed.

---

## 7. Defects found during the pre-implementation review

| ID | Defect | Severity | Found by |
|---|---|---|---|
| D-08 | **The character's rendered facing was mirrored relative to its motion.** The lateral velocity was `+sin(headingOffset)` and steering right *increased* the offset. The two errors cancelled for the motion (D moved you right) but not for the facing: increasing yaw rotates the forward vector away from the road's right in this frame convention, so the character faced left while moving right. | high — visible, and it would have broken every future animation and the sprite direction selection | writing the REV-01 world-heading test, then confirming the Frenet decomposition numerically |
| D-09 | **The Frenet arc-length correction had the wrong sign.** `1 − lateral·κ` instead of `1 + lateral·κ`. Because `dN/ds = +κT` under this frame convention, being on the *outside* of a curve must make your path longer than the centreline; M0 made it shorter. Hugging the outside of a 95 m curve over-reported route progress by up to 5.8%. | medium — a correctness error in the authoritative journey measurement | deriving the departure point in closed form and finding it did not match |
| D-10 | **At extreme speed the inverted factor went negative and drove route position backwards while the player held forward.** `1 − 463 × (1/95) = −3.87`. | high at fixture speeds, unreachable at M0 speeds | the F10 regime test |
| D-11 | **The full-route accumulation drift was misreported** as 8.7 m; it is 131 m realistic / 299 m worst case. See §REV-04 in `docs/milestones/M01.md`. | low in gameplay, high in documentation integrity | reconciling the two M0 figures |
| D-12 | **Developer tools shipped in the production bundle** (M0 limitation L-08). | medium | writing the production-build check |

All five are fixed. D-08 and D-09 have dedicated regression tests that assert
the *geometric* relationships rather than the implementation, so they cannot
silently return.

---

## 8. Regimes that are technically functional but not reasonably playable

This is the judgement the brief asks for explicitly. **It is engineering
judgement from the numbers, not a playtest finding** — no human has driven any
of these, which is precisely what M0.1 validation is for.

| Fixture | Technically functional | Engineering judgement on playability |
|---|---|---|
| F01 40 km/h | yes | **Playable.** This is roughly M0's regime. |
| F02 100 km/h | yes | **Playable.** Road is 1889 px at the reaction distance. |
| F03 500 km/h | yes | **Probably playable.** 443 px, 49 m stopping distance, full yaw authority. |
| F04 1,000 km/h | yes | **Probably playable.** 223 px, 97 m stopping distance. |
| F05 2,500 km/h | yes | **Marginal.** 89 px; a 2.7 km minimum radius means curves are gentle, but a 243 m stopping distance is already beyond the reaction distance. |
| F06 5,000 km/h | yes | **Doubtful.** 45 px. The road is a thin line at the moment of decision. |
| F07 10,000 km/h | yes | **Not reasonably playable on an 11 m road.** 22 px, 972 m stopping distance, 0.127 rad/s yaw. This is the regime that forces the road to widen. |
| F08 25,000 km/h | yes | **Not playable without further help.** Width grows to 24 m to hold 20 px, but the stopping distance is 2.4 km and the yaw rate 6.4°/s. Any error is unrecoverable within the reaction distance. |
| F09 50,000 km/h | yes | **Not playable.** 48.5 m road, 4.9 km stopping distance. |
| F10 100,000 km/h | yes, including 77 substeps and a 139 km far plane | **Not playable; it is the stress experiment the brief labels it.** 97 m road at 20 px, 9.7 km to stop, 9.6° of turn spread over 83 km. The simulation is perfectly well behaved. The human is the part that fails. |

**The engineering conclusion:** the simulation is sound from 40 km/h to
100,000 km/h — no tunnelling, no precision loss, no non-finite state, no
generation bottleneck, 60 Hz sufficient throughout. The ceiling on playable
speed is set by human reaction time and screen resolution, and the only lever
that moves it is road width. Which regimes actually *feel* right is the
question only the project owner can answer.
