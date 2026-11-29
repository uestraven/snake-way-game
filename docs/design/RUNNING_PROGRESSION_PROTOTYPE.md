# Running Progression — Prototype

**Milestone:** M0.2
**Status:** experimental; **not balance**, and explicitly not a decision about
the production curve, the speed cap, the stamina system or the journey duration.

This exists because of one line of playtest feedback — *"running at 60 m/s was
genuinely fun"* — and one approved requirement: **R08, running experience and
permanent physical improvements survive failed attempts.**

---

## 1. The formula

```
maxRunSpeed(xp) = min(cap, base · (1 + xp / scale) ^ exponent)
```

| Parameter | Normal | ACCELERATED (testing only) |
|---|---|---|
| `baseRunSpeedMetresPerSecond` | 30 | 30 |
| `maximumRunSpeedMetresPerSecond` (cap) | **100** (M1) | **100** (M1) |
| `experienceScaleMetres` | 200,000 (200 km) | **1,000 (1 km)** |
| `growthExponent` | 0.5 | 0.5 |
| `experienceGainMultiplier` | 1 | 1 |

The accelerated configuration differs **only** in the scale. It is labelled
`ACCELERATED (testing only)` everywhere it appears, including in the HUD.

### Why this shape

| Property | Consequence |
|---|---|
| Monotonic and continuous | Every eligible metre makes you measurably faster. There are no tiers, no thresholds and nothing to farm. |
| Diminishing returns (exponent 0.5) | Doubling the speed costs 3 scales, then 8, then 15. Early improvement is felt quickly; late improvement is earned over the long haul. |
| Multiplicative, not additive | The curve has the same *shape* at every speed, so it does not need re-tuning if the base changes. |
| Capped | A prototype safety rail, not a balance decision. |

### What the numbers mean

Normal configuration:

| Running distance | Max run speed |
|---|---|
| 0 | 30 m/s (108 km/h) |
| 200 km | 42.4 m/s |
| **600 km** | **60 m/s** — the speed the owner enjoyed |
| 2,000 km | 95 m/s |
| **~2,200 km** | **100 m/s — the cap (ADR-0012)** |
| beyond | unchanged; the curve is clamped |

### M1 update: the cap is 100 m/s and the curve is otherwise untouched

The owner's M1 feedback set the production ceiling at 100 m/s: *"movement
becomes fairly unpredictable above 100 m/s"*. M1 section 5 says to enforce the
cap **without** silently changing the curve, so the base, scale and exponent
are exactly as M0.2 proposed. The only effect is where the curve stops: at
about 2,200 km of running instead of continuing to 220,000 km.

The cap is enforced in `Progression.effectiveSpeedCeiling`, not in the config
value, so a progression configuration asking for 5,000 m/s still tops out at
100. The one documented exception is `developerExperimentAboveCap`, which only
developer-only code sets and which the production build check asserts is
absent from a shipped bundle.

**What this leaves open, and it is now more pressing:** a player reaches the
cap after roughly 2,200 km of running and then has 997,800 km with nothing
further to earn. What progression means after the cap was open question P4 in
M0.2 and still is.

Accelerated configuration (for a short playtest):

| Running distance | Max run speed | Time at the speed reached |
|---|---|---|
| 1 km | 42.4 m/s | ~30 s |
| **3 km** | **60 m/s** | **~90 s** |
| 10 km | 99.5 m/s | ~4 min |
| 100 km | 301 m/s | ~12 min |

So a human can feel the curve's shape inside a two-minute session, which is
the point of it.

---

## 2. Eligibility

> **Experience is earned per metre of ROUTE PROGRESS made while running.**

Not per metre of path travelled. That distinction is the whole of the
eligibility rule, and it was arrived at by finding a bug: an earlier version
earned experience whenever the character was running and the station had
advanced, and `cos(−π/2)` is 6.1 × 10⁻¹⁷ rather than zero, so pure sideways
movement advanced the station by a femtometre and banked **32 m of credit for
0 m of progress** (defect D-16).

Making experience route metres closes that and several other holes at once:

| Source | Earns experience? | Why |
|---|---|---|
| Grounded running that advances the route | **yes** | the intended case |
| Standing still | no | no route progress |
| Holding Shift without forward input | no | no movement at all; `wantsRun` is false without forward input (R05) |
| Walking | no | `wantsRun` is false |
| Running backward | no | route progress is negative |
| Strafing | no | route progress is ~0 |
| Paused simulation | no | no fixed steps run, so the integrator is never called |
| Browser suspension | no | the loop discards time rather than replaying it (ADR-0005) |
| Developer teleportation | no | `devJumpToStation` does not call the integrator |
| Coordinate rebasing | no | rebasing never touches any ledger |
| Falling / airborne | no | experience accrues only in the grounded integrator |
| **Distance bypassed by a shortcut** | **no** | the bypass is computed at landing; the grounded integrator is the only thing that awards experience, and it never sees it |

Each row has a test in `tests/unit/progression.test.ts` or
`tests/integration/jumping.test.ts`.

Running the outside of a curve covers more path for less route, and is
rewarded for the route it actually earns. `lifetimeRunningMetres` separately
records path length while running, so both figures remain visible.

---

## 3. What survives a fall

| Value | Survives | Notes |
|---|---|---|
| `experienceMetres` | **yes** | R08 |
| `maxRunSpeedMetresPerSecond` | **yes** | derived from experience, so it follows |
| `eligibleRunningMetres` | **yes** | lifetime figure |
| `attemptExperienceMetres` | no | per-attempt counter, reset by a fall |
| `routePositionMetres` | no | resets to zero (R07) |
| `furthestRoutePositionMetres` | yes | unchanged from M0 |

A fall therefore costs the journey and keeps the training. That is the shape
R08 asks for, and it is what makes running a risk worth taking: running is the
only thing that earns experience, and running is what gets you killed.

**No persistence.** Refreshing the page clears everything. Production
persistence is M4 and is explicitly not implemented here.

---

## 4. Configuration and controls

`GameConfig.progression`, with three presets in the developer panel:

- **normal** — the hypothesis above
- **ACCELERATED (testing)** — 200× faster, for playtesting
- **disabled** — the configured `movement.runSpeedMetresPerSecond` is used
  directly, which is what the M0.1 speed fixtures need

Also in the panel: clear experience, and grant exactly the experience needed to
reach 60 / 150 / 600 m/s (so retention across a fall can be tested without a
long run first).

Selecting a manual speed **disables** progression, because otherwise the curve
would immediately override the chosen value. The panel says so.

---

## 5. Open design decisions

| # | Decision | Needed from the owner |
|---|---|---|
| P1 | Is continuous improvement the right shape, or should there be visible milestones? | Direction after playing |
| P2 | Is 30 m/s the right starting speed? The owner said the old 11 m/s was too slow and 60 m/s was fun; 30 is a guess at the midpoint. | A number |
| P3 | What should the production scale be? 600 km to double is a guess with no journey-duration decision behind it. | Follows from the completion-time decision (still open from M0.1) |
| P4 | **The cap is now decided at 100 m/s (ADR-0012).** What replaces progression after it is reached, at ~2,200 km of 1,000,000 km, is not. | Direction |
| P5 | Should experience come only from running, or also from walking at a lower rate? | Direction |
| P6 | Should falling cost *any* experience? Currently it costs none. | Direction |
| P7 | What else should experience buy — acceleration, braking, air control, jump height? Currently only top speed. | Direction |
| P8 | Should the shortcut bypass policy interact with experience at all? Currently it cannot. | Follows from the shortcut decision |

**None of these is being decided in M0.2.**

---

## 6. M1 experience audit (section 13)

M1 section 13 asks whether experience-as-route-metres creates unintended
advantages on the inside or outside of curves, and compares five quantities.
This is that audit. **No change to the formula is recommended.**

### The five quantities, measured on the generated route

| Quantity | What it is | Earns experience? |
| --- | --- | --- |
| **Route metres** | arc length gained along the centreline | **yes — this IS the experience** |
| **Actual physical metres** | path length travelled, `actualMovementMetres` | no, tracked separately |
| Forward movement | the component along the road tangent | indirectly: it is what produces route progress |
| Lateral movement | the component across the road | no — route progress is ~0 (defect D-16) |
| Backward movement | negative route progress | no — the eligibility test requires a positive delta |

### The inside line

Running the inside of a curve covers **less path for the same route
progress**. The Frenet factor is `1 + lateral·curvature`, which is below one on
the inside, so a metre of running buys more than a metre of route. At the
tightest road the generator emits (a 12 m radius hairpin) with the character
hugging the inside edge, the factor would be `1 − 5.5/12 = 0.54`, so route
progress is 1.84× the path travelled — and the clamp `max(0.25, ...)` bounds
the extreme case at 4×.

**This is correct and it is not an exploit.** Three reasons:

1. It is what running is. The inside of a bend is shorter; a runner who takes
   it arrives sooner having run less. Charging the player for the longer line
   would be the strange choice.
2. **It is bounded by the route.** Experience *is* route progress, and route
   progress over the whole journey is exactly 1,000,000 km. No line through the
   geometry produces more experience than the route is long. There is no
   configuration of running that farms unboundedly, because there is nothing to
   farm — the quantity is the journey itself.
3. The advantage is available only where the road is tight, and tight road is
   where the player is slowest and most likely to fall. The inside line of a
   12 m hairpin is a 6.5 m radius path that cannot be run at all (it needs
   4.6 rad/s at 30 m/s against ~1.9 available). The cheapest experience is on
   road that is hardest to take cheaply.

### Re-running the same stretch

A player can run a stretch forward, walk back, and run it again, earning route
metres each time. This is possible and it is **strictly worse than continuing
forward**: the return trip earns nothing, so farming yields ~0.5 experience per
metre travelled against 1.0 for simply going on. Nothing needs to prevent it,
because nothing recommends it.

The one case where it is rational is a player who cannot pass a formation
safely and would rather train on road they have already survived. That trades
time for safety, and time is the resource the pilgrimage is about. It is a
design feature of a 2,778-hour journey, not a leak.

### What remains forbidden

Unchanged from ADR-0009 and asserted by tests: no experience from coordinate
rebasing, shortcut credit, falling, developer teleportation, pausing, browser
suspension, standing, strafing, walking, or running backward. M1's developer
navigation (`devJumpToStation`, the formation jump buttons) does not call the
integrator, so section 18's requirement that developer navigation not affect
lifetime statistics holds by construction.

---

## 7. M1.1: the anchored curve (section 10)

### Why the M1 curve was replaced

M1's power curve reached its 100 m/s cap after about **2,200 km of a
1,000,000 km journey**. The owner's assessment is correct and blunt: *"This is
too early for a game containing one million kilometers of road."* 99.8% of the
pilgrimage had nothing further to earn.

### The curve

The brief supplies eleven anchors, and they are the specification:

| Lifetime running distance | Maximum running speed |
| ---: | ---: |
| 0 km | 30 m/s |
| 100 km | 50 m/s |
| 1,000 km | 75 m/s |
| 5,000 km | 100 m/s |
| 25,000 km | 150 m/s |
| 50,000 km | 200 m/s |
| 100,000 km | 250 m/s |
| 250,000 km | 350 m/s |
| 500,000 km | 425 m/s |
| 750,000 km | 475 m/s |
| 1,000,000 km | 500 m/s |

Interpolation is **piecewise linear in distance**, monotonic and continuous,
with slope changes only at the anchors — which is what an anchor is. The curve
passes through every anchor exactly, asserted.

### The log-interpolation mistake

The first implementation interpolated linearly in `log(1 + distance)`,
reasoning that anchors spanning three orders of magnitude needed log spacing to
keep improvement perceptible at every scale. That reasoning is sound in the
middle of the range and catastrophic at the start: **`log1p` has infinite slope
at zero**, so the 0–100 km interval delivered most of its 30 → 50 m/s gain
almost immediately. Measured: **120 metres of running granted 38.1 m/s**.

It was caught by a test that had nothing to do with progression — one
asserting that a jump's horizontal velocity equals the grounded speed at
takeoff. The target speed had moved underneath it between steps.

The anchors are already spaced logarithmically, so piecewise-linear
interpolation between them keeps improvement perceptible without the
pathology.

### Estimated journey duration

Travel time depends on the speed actually held, which depends on terrain, so
these are bounds rather than predictions:

| Assumption | Active travel time |
| --- | --- |
| **Always at the earned maximum, M1.2's anchors** | **1,194 hours** |
| Always at the earned maximum, M1.1's anchors | 781 hours |
| Always at 100 m/s (M1's cap) | 2,778 hours |
| Always at 300 m/s (M1.2's cap, only earned at the very end) | 926 hours |
| Always at the initial 30 m/s | 9,259 hours |

Computed, not estimated: `npm run report:progression` integrates `dd / v(d)`
over the curve and prints its own convergence check. An earlier draft of this
table guessed "about 1,500 hours", which was wrong by nearly a factor of two.

The scale has now moved three times: M1's 2,778 hours (accepted as a
deliberate design choice in ADR-0012), M1.1's 781, and M1.2's **1,194**. The
movement is a by-product rather than a decision — each milestone changed the
cap or the anchors for other reasons and the duration followed. M1.2's figure
is 43% of M1's.

Six assumptions make 1,194 hours a FLOOR rather than a prediction, and
`npm run report:progression` prints all of them next to the number:

- the player runs continuously, holding forward and Shift, for the whole
  journey;
- they always run at their current maximum — and the speed target exists
  precisely because they should not: the measured result of taking tight
  terrain at the ceiling is a fall;
- no falls. R07 resets to kilometre zero, so one fall at kilometre 900,000
  costs more than this entire estimate;
- no shortcuts, which bypass 0.9% by jumping and 0.8% more by flight, and
  which cost more time than they save above about 240 m/s anyway;
- no flight, which is nine times slower over a journey;
- experience accrues at one unit per eligible grounded running metre, with no
  multiplier.

**This is the number to look at if 1,194 hours is not the intended scale.** The
anchors are a single table in `GameConfig.ts`.

### What is still open

| # | Decision | Needed |
| --- | --- | --- |
| P9 | Is the anchored curve's shape right? It is the brief's proposal, measured and implemented, not a validated balance. | Direction after playing |
| P10 | Experience is earned per route metre while running, so a player who takes shortcuts earns less. Deliberate (ADR-0009), but the interaction with the speed cap has not been examined. | Direction |
| P12 | Stamina now bounds the run speed as well: at zero it tapers to a walk. With the brief's 0.1/s running cost that is 16.7 minutes of running, a 2% tax on the journey. Whether progression and stamina should interact more than that is open. | Direction after playing |
| P11 | What progression means once the cap is reached at the route's end — i.e. nothing after the last anchor. | Direction |
