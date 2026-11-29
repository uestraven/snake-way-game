# Jumping and Airborne Physics

**Milestone:** M0.2, extended by M1.1 (§0) and M1.2 (§0d)
**Status:** D-17 fixed in M1.1; D-20 and D-21 fixed in M1.2; human validation
pending
**Scope:** the audit of M0's jump, the hybrid airborne representation that
replaced it, cross-section landing, and what is and is not guaranteed.

---

## 0d. M1.2: two defects the new tests found, and powered flight

### D-21: the swept landing rescued falls it should not have

The most serious defect in this milestone, and M1.1's own fix caused it.

D-17's repair added a case: "the gap is closing and the character is already
below the surface -- land, because the alternative is to keep descending
through solid road." That is correct for the situation it was written for, a
road climbing into a character by a metre or two. It had **no bound on how far
below**, and the surface search looks `max(50, landingSearchRadius)` metres in
each direction.

So a character that ran off the edge of the road, fell 99 m, and was still
laterally over the road -- which happens constantly on a winding road, because
the next arc of the S sweeps underneath -- was **landed back onto the road it
had fallen off**, from 99 m below, at 66 m/s. Measured by steering off the edge
and watching the attempt refuse to end: 40 seconds of holding a steering input
produced zero falls, with the character oscillating between grounded and 99 m
below.

That is the safety snapping section 19 forbids, and it silently weakened the
full-attempt reset rule (R07) that section 28 forbids weakening.

**The fix** bounds the case by physics: within one substep a road can only have
overtaken the character by that substep's relative vertical displacement, plus
the landing tolerance. Anything deeper is not a road arriving, it is a
character that is somewhere else. Falls now end attempts; D-17's regression
tests still pass; the collision probe still reports zero penetrations in 96
runs.

**Why nothing caught it earlier.** The collision probe's scenarios all begin
with a jump from the road, so the character is never far below road it is still
over. The e2e "steered off the road and falls" test runs at the entrance, where
the road is near-straight and a departing character leaves laterally rather
than staying over the surface. It took a winding road to expose it.

### D-20: airborne thrust had no ceiling

`airborneAccelerationMetresPerSecondSquared` (6 m/s^2) was added in M0.2 as a
limited nudge -- "it cannot create flight". It had no upper bound, and a
character that stayed airborne while holding forward accelerated indefinitely:
**263 m/s on a 30 m/s road**, by repeatedly leaving the surface, accelerating
in the air and landing again, with the ground speed inheriting the airborne
horizontal speed each time. It bypassed the speed cap and the progression curve
together, cost no stamina, and earned no experience.

The bound is `max(takeoffSpeed, runSpeed + oneFlightsThrust)`, and its shape is
what matters:

- `takeoffSpeed` honours section 9's "inherited airborne momentum" -- a
  character who loses the road at 300 m/s keeps 300;
- `runSpeed + allowance` preserves the intended single-jump nudge, so the
  measured jump ranges and the shortcut tiers derived from them are unchanged;
- and because the allowance is added to the RUN SPEED rather than to the
  takeoff speed, it reaches a fixed point after one jump instead of climbing by
  13 m/s every jump.

A ceiling of `max(takeoff, runSpeed)` alone was tried first and was too tight:
it broke a cross-section jump that legitimately needs the nudge.

### Powered flight

Flight reuses this entire chart -- the Cartesian integration, the swept landing
test, the floating-origin transform of airborne state, the cross-section
landing resolution. The only difference is that the player commands the
vertical velocity and gravity is suspended. See
`docs/design/STAMINA_AND_FLIGHT.md`.

One rule had to change for it. The M0.2 touchdown case grounds any airborne
character within the landing tolerance whose vertical velocity is non-positive,
and a hover has a vertical velocity of exactly zero -- so activating flight
from the road landed again in the same step and flight could never start. In
powered flight a landing now requires a **strictly** descending velocity.
Ballistic trajectories keep `<= 0`, because the apex of a jump has zero
velocity too and must not be read as a hover.

---

## 0. M1.1: the fall-through-road defect, and swept landing

### What was reported, and what it actually was

> *"Jumping becomes noticeably worse at high speeds. At high speeds, the
> character occasionally falls completely through the road."*

Two separate things, and only one of them was a collision defect.

### D-17: penetration of a valid road surface

**Reproduced.** `npm run report:collision` and an authored slope: at 400 m/s
on a 10% grade the character ends **276.5 m below a valid road surface** and
then falls.

The cause was an endpoint collision test with a velocity gate:

```
hit = findSurface(endOfSubstep)
if (hit !== null && airVelocityY <= 0) {
  if (hit.height <= tolerance && hit.height >= −(|dy| + tolerance)) land
}
```

On a climbing road the surface overtakes the character **during its ascent**.
At 400 m/s on a 10% grade the road climbs 40 m/s while the jump's 18 m/s
decays, so the character never gets more than **1.46 m** of clearance and
crosses into the road while still rising. `airVelocityY <= 0` then refuses the
landing. By the time the velocity turns negative the character is metres inside
the road, and the recovery window — `|dy| + 1.2 m`, about 1.5 m — cannot catch
it. It descends through solid road until the fall threshold resets it.

From the player's seat: you jump, and the road swallows you.

### The fix

The surface is now queried at **both ends** of every airborne substep, and the
decision is made on **the direction the gap is closing**:

| Condition | Result |
| --- | --- |
| gap closing, was above, now below | **crossing.** Solve for the fraction of the substep at which contact happened, rewind the position to it, and land there |
| gap closing, already below | **land now.** A road climbing faster than the jump produces this; the only alternative is to keep descending through road |
| gap opening | no landing. This is what the takeoff instant looks like |
| descending within the tolerance | land, as in M0.2 — a touchdown that does not cross the surface |

Two hits count as the same surface only when they share a section and are close
in station, so a character between two switchback legs cannot "cross" a surface
that is not there.

### Two wrong rules, recorded because they looked right

- **Removing the velocity gate alone** made the takeoff step land instantly:
  at takeoff the character is inside the tolerance band, so the swept test
  landed it again and the jump never happened.
- **A "has cleared the ground since takeoff" flag** fixed 400 m/s and broke
  500 m/s. There the road climbs 50 m/s against an 18 m/s jump, so the
  character is 0.44 m inside the road one step after takeoff and can never
  clear it — the flag forbade the landing and it sank through the road
  indefinitely.

### A third wrong rule, in the measurement rather than the physics

The probe itself reported a 14.3 m "recovered dip" on a vertical-stack
formation at 30 m/s — a speed where nothing of the kind should happen. It was
not a dip. The nearest-surface query had moved **1,350 m along the route**
between the two samples, onto a different deck of the stack, so the two heights
were measured against two different surfaces.

The probe now requires both samples to share a section and to be within the
landing search radius in station before it will call a sign change a crossing
— the same guard the physics applies, for the same reason. With it, the 112-run
probe reports zero penetrations and zero dips.

The surviving rule needs no state: the gap is either closing or opening.

### Why jumping "gets worse" at high speed — not a defect

Separately reproduced. On the generated route, jumps land cleanly up to
200 m/s and miss from 300 m/s upward. The probe's own surface samples show
why: the lateral offset to the road grows 0.1 m → 4.7 m and then the road is
gone.

**The road curves away during the flight.** A 2.2 s flight at 300 m/s covers
660 m, and at an 8 km radius that is 27 m of lateral deviation — five times the
road's half-width. The character flies in a straight line; the road does not.

So a high-speed jump on curved road is a near-certain fall *unless the player
steers in the air*, and air steering at 0.9 rad/s over 2.2 s is 2 radians —
ample. The owner may simply not have known the air steering was there, or that
it had to be used. That is a communication and tuning question, not a physics
one, and it is question 7 in the M1.1 playtest guide.

### What the regression tests lock in

`tests/integration/sweptCollision.test.ts`:

- no penetration at any of 4 grades × 5 speeds on authored slopes;
- no penetration at 8 speeds on straightaway and rolling terrain on the real
  route;
- a jump off a **descending** road still flies, so the fix did not make the
  character stick to geometry;
- a jump aimed off the side still falls;
- range still grows with takeoff speed.

The last two matter most. §12 is explicit: "Do not add invisible safety
mechanisms that prevent legitimate falls." A fix that made everything land
would have been worse than the defect.

---

## 1. Audit of the M0 jump

The owner reported that "jumping does not currently feel correct". That is a
report about feel, not a diagnosis, so the implementation was audited against
each question the brief asked before anything was changed.

### 1.1 What the audit found

| Question | Finding |
|---|---|
| How is takeoff velocity calculated? | `verticalSpeed = jumpImpulseMetresPerSecond`, a constant 8.5 m/s, independent of speed. Horizontal velocity was not touched. |
| Is forward momentum retained? | **Yes.** `speedMetresPerSecond` and `headingOffsetRadians` were left alone at takeoff, so a running jump already travelled further than a walking one. The owner's complaint was not about momentum. |
| Do the rendered and physical positions agree? | **Yes.** Both derived the Cartesian position as `centreline(station) + lateral·N + height·up` from the same state. No discrepancy. |
| Is gravity correctly applied? | **Yes**, once per substep, and the measured acceleration matches the configured value to 1e-9 (asserted in `tests/integration/jumping.test.ts`). |
| How does airborne steering behave? | Yaw rate scaled by `airSteeringFactor` (0.25) of the **grounded** rate. Because the grounded rate is itself speed-dependent, air control shrank as speed rose — at 300 m/s there was effectively none. A design weakness, not a defect. |
| Can the character land reliably? | **Yes, on the originating section.** The test `height <= 0 && verticalSpeed <= 0 && \|lateral\| <= halfWidth` is sound. |
| Does road-edge detection interfere with jumping? | **No.** The edge test only applies while grounded; the landing test correctly requires being over the road. A jump that drifts past the edge cannot land, which is correct. |
| Does the curvilinear representation restrict airborne movement to the originating section? | **Yes — confirmed.** This is the central limitation. The Frenet chart describes exactly one section and has no way to express "somewhere else", so landing anywhere but the takeoff section was not merely unimplemented, it was unrepresentable. |

### 1.2 Confirmed defects, separated from design limitations

**Confirmed defects (2):**

| ID | Defect |
|---|---|
| **D-13** | **A held Space relaunched the jump on every landing.** `intent.wantsJump` is a held-state, and the jump fired whenever it was true and the character was grounded. Holding Space produced continuous bunny-hopping with no input edge required. Not a double jump, but not intended either. |
| **D-14** | **The endpoint fixture's road extended 100 m past the authoritative endpoint.** Found while building the M0.2 endpoint fixture: `buildSection` rounds a section's length up to a whole chunk, so a 900 m authored profile produced 1000 m of road. §9 explicitly forbids road past the endpoint. Fixed by authoring the profile to an exact chunk multiple. |

**Design limitations (not defects):**

| ID | Limitation |
|---|---|
| L-J1 | Airborne motion confined to the originating section (§1.1). |
| L-J2 | Air control shrank with speed, because it was a fraction of a speed-dependent rate. |
| L-J3 | No variable jump height: holding Space did nothing. |
| L-J4 | **The jump was simply small.** 8.5 m/s against 26 m/s² gravity gives a 1.39 m apex and 0.65 s of airtime, for a 1.75 m character. That is 0.8 body heights. This is the most likely explanation for "does not feel correct", but it is a *parameter* finding, not an implementation defect, and the brief is explicit that the owner's feedback does not establish a specific defect. |

### 1.3 What changed, and why

| Change | M0 | M0.2 | Reason |
|---|---|---|---|
| Takeoff velocity | 8.5 m/s | **18 m/s** | 1.39 m apex → **7.4 m apex**, 0.65 s → 1.64 s airtime. 4.2 body heights. |
| Gravity | 26 m/s² | 22 m/s² | Slightly longer airtime without making the jump floaty. |
| Airborne representation | curvilinear, one section | **Cartesian, world-wide** | L-J1 |
| Airborne steering | 0.25 × grounded rate | **absolute 0.9 rad/s** | L-J2 |
| Variable height | none | **0.28 s hold window, 26 m/s² lift** | L-J3 |
| Jump trigger | held state | **requires a fresh press** | D-13 |
| Walking off an edge | curvilinear fall | **the same Cartesian flight model** | so a step off a high section can land on a lower one |

All of these are prototype parameters exposed in the developer panel. None are
balance decisions.

---

## 2. The hybrid representation

```
GROUNDED                             AIRBORNE
(station, lateral, height)           (position, velocity) in anchor-frame metres
on one section                       across the whole world

exact arc length                     spatially coherent
exact edge inequality                spatial surface query for landing
no tunnelling (M0.1 §3)              swept landing test, substepped
```

The transition is total: **every** way of leaving the surface — jumping,
walking off an edge — enters Cartesian flight. There is no second airborne
path to keep in sync.

### 2.1 Takeoff

```
worldYaw  = roadYaw(station) + headingOffset
position  = centreline(station) + lateral·N(roadYaw) + height·up
velocity  = speed · forwardHorizontal(worldYaw)  +  verticalSpeed·up
```

Forward momentum is preserved by construction: the horizontal velocity **is**
the grounded speed along the grounded heading. Nothing is added for running,
which is why a running jump travels further purely because it was running —
asserted by comparing the range ratio against the speed ratio.

### 2.2 Flight

Per substep: steer the horizontal velocity (absolute rate cap), optionally
apply airborne thrust, apply the jump-hold lift if the window is still open
and the character is still rising, apply gravity, integrate, then query for a
landing surface.

**It cannot become flight.** Lift is available only during the hold window,
only while already rising, and only once per takeoff. A test holds Space
indefinitely and asserts the character lands anyway.

### 2.3 Landing

```
hit = world.findSurface(position)
land if  hit ≠ null
     and verticalVelocity ≤ 0
     and hit.height ≤ landingTolerance
     and hit.height ≥ −(|verticalStep| + landingTolerance)
```

The last clause is the swept test. It accepts a surface the feet have just
passed through within this substep, and rejects one further below than this
substep could have reached — so the character neither falls through a surface
nor snaps onto a distant one.

On landing, curvilinear state is recovered from the velocity against the
**destination** section's tangent:

```
along  = v · T(hit.yaw)
across = v · N(hit.yaw)
speed         = hypot(along, across)
headingOffset = atan2(−across, along)
```

A test lands on a section that runs the opposite way and asserts the resulting
heading offset is beyond ±π/2 — i.e. the landing was resolved against the
destination's geometry, not the origin's.

---

## 3. Cross-section landing

A world is now one or more **sections**, each a `Route` with a `baseFrame`
placing it in a shared space and a `routeStationOffsetMetres` giving its
station zero a place on the conceptual whole route.

`World.findSurface(point, anchor, options)` answers "is there road near here":

1. For each landable section, pick candidate chunks — a window around the
   anchor chunk within the anchor's own section, or (for other sections) up to
   a capped number of chunks.
2. Transform the query point into each chunk's local frame once, and reject on
   a cached axis-aligned bounding box.
3. Coarse-scan the chunk's sample table every 8th sample, then refine within
   one stride.
4. Project onto the local tangent for a sub-sample station, **rejecting any
   candidate whose station falls outside the chunk's own span** — see §5.
5. Reject if outside the lateral bounds or the vertical range.
6. Score: prefer a surface the point is above, then the smallest height
   difference.

### 3.1 Alternatives considered

| Approach | Why not |
|---|---|
| **Stay curvilinear, add a "nearby sections" list per chunk** | Landing would still have to be expressed in some chart, and a point mid-air between two sections belongs to neither. It also requires precomputed adjacency, which the generator has no way to produce (no absolute positions). |
| **Full Cartesian everywhere, derive station by projection** | Loses the two properties that make the million-kilometre route work: exact arc length and an exact edge inequality that cannot be tunnelled. Station would become a derived quantity recovered by search every step. Rejected. |
| **Raycast a collision mesh** | Reintroduces tunnelling at speed, needs mesh generation on the simulation side, and costs more than an analytic query. Rejected for the same reasons as M0. |
| **Hybrid (chosen)** | Keeps the exact chart where it is strongest (grounded, where almost all play happens) and uses Cartesian only for the brief, bounded intervals where the chart cannot express the state. |

The cost of the hybrid is that two representations must agree at the
transitions. That is mitigated by making `grounded` the single authority: if a
caller hands the physics an airborne state with no flight state, it derives
one rather than running the grounded integrator on an airborne character.

### 3.2 Floating origin during flight

While airborne, station is frozen, so the anchor cannot follow it. **M0.2
drives the anchor from the nearest surface instead.** Without that a long
flight never rebases and the local coordinates handed to the GPU grow without
bound.

A fall with no road nearby keeps its anchor, which is safe because the fall
threshold bounds how far it can get before the attempt resets.

Airborne state is transformed across a rebase: position takes the full
transform, velocity takes only the rotation (it is a direction), and the
reference surface height takes only the vertical translation (the rotation is
about Y). A test jumps across a chunk boundary and asserts the pose never
moves more than one step's worth on any step without a rebase transform.

---

## 4. Shortcut distance semantics

Six values are tracked separately. None is derived from another.

| Value | Meaning |
|---|---|
| `routePositionMetres` | position on the conceptual whole route: `section offset + station` |
| `actualMovementMetres` | physical path length travelled, including the flight arc |
| `lifetimeRunningMetres` | physical path length while in the running state |
| `eligibleRunningMetres` / experience | **route** metres earned while running (see below) |
| `bypassedForwardMetres` | route distance skipped rather than travelled |
| `bypassedBackwardMetres` | route distance given up by landing earlier |
| `crossSectionJumps`, `failedJumps`, `successfulLandings` | counters |

On landing:

```
routeDelta = (offset(land) + station(land)) − (offset(takeoff) + station(takeoff))
if routeDelta > 0:  bypassed += max(0, routeDelta − flightHorizontalMetres)
if routeDelta < 0:  bypassedBackward += −routeDelta
```

A jump straight along the road flies about as far as it advances, so it
bypasses ≈ 0. Cutting a hairpin advances far more than it flies, and that
difference is the bypass. **Bypassed distance is never added to
`actualMovementMetres` and never earns experience**, because experience is
accumulated only in the grounded integrator and the bypass is computed only at
landing.

**This is a prototype policy.** Permitting a landing to move route position at
all is a proposed revision to the previous prohibition on shortcuts, and it
requires owner approval. The policy is isolated in one function (`land`) so it
can be changed to any of: forbid (reset on cross-section landing), allow
without route credit, or allow with credit (current).

---

## 5. Defects found while building this

| ID | Defect | How found |
|---|---|---|
| **D-13** | A held Space relaunched the jump on landing. | the audit |
| **D-14** | The endpoint fixture's road ran 100 m past the authoritative endpoint. | a test asserting the endpoint is exactly 1,000,000 km |
| **D-15** | **The surface query could claim a landing outside the chunk's own extent.** A chunk whose bounding box was within the search margin would clamp an out-of-range station to its own end and report a hit there. A character landing 13 m past a chunk boundary was snapped **13 m backwards** onto the previous chunk's final sample. Fixed by rejecting candidates whose projected station falls outside the chunk's span; the correct neighbour then reports it. | a test asserting the render pose never jumps without a rebase |
| **D-16** | **Experience could be earned by strafing.** Eligibility was "running and the station advanced", and `cos(−π/2)` is 6.1e-17 rather than 0, so pure sideways movement advanced the station by a femtometre and banked the full path length as experience — 32 m of credit for 0 m of progress. Fixed by making experience **route metres**, not path metres. | a test asserting strafing earns nothing |

D-15 and D-16 were both found by tests written before the behaviour was
believed correct, and neither would have been visible in play.

---

## 6. What is guaranteed, tested, and not

### Guaranteed

- Grounded motion retains every M0/M0.1 guarantee: exact arc length, exact
  edge inequality, substepped so it cannot be skipped, collision precision
  independent of station.
- Forward momentum at takeoff is exact (the horizontal velocity *is* the
  grounded speed).
- Gravity is exact: measured acceleration matches configuration to 1e-9.
- Airborne steering changes the heading at exactly the configured rate, and
  not at all when no steering is held.
- A surface query can never report a landing outside the reporting chunk's own
  station span (D-15).

### Empirically tested

- Same-section landing, parallel-section landing, landing on a section 18 m
  below, landing on a section running the opposite way.
- A gap that cannot be crossed produces a fall and a reset.
- Landing surface detection at 300 m/s with no penetration.
- A rebase in mid-flight preserves position and velocity.
- Experience survives a fall; the per-attempt counter does not.
- The endpoint terminates and route position never exceeds 1,000,000 km.

### Not guaranteed

| # | Limitation |
|---|---|
| J-1 | `findSurface` is a bounded brute-force search with AABB rejection. It is adequate for a handful of short sections and **will not scale** to the production route; that needs a manifest plus a spatial index (`GLOBAL_ROUTE_TOPOLOGY.md`). |
| J-2 | Only the anchor section's chunk window plus a capped number of chunks from other sections are searched. A section longer than that cap would have landings missed beyond it. |
| J-3 | The landing search is horizontal-radius based. A section directly below but outside the radius is not found. |
| J-4 | No banking: the chart has no roll term, so a landing on a banked road is not modelled. |
| J-5 | Airborne thrust (`airborneAccelerationMetresPerSecondSquared`) lets a player extend a jump by holding forward. Whether that is desirable is an open design question; it is 6 m/s² and configurable. |
| J-6 | Nobody has played any of this. Every parameter is a hypothesis. |
