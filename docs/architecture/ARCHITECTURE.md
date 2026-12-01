# Architecture — Dragon Ball Z: Snake Way

**Milestone:** M0, extended by M0.1. This describes what exists plus the
planned shape of what does not exist yet. Anything not yet implemented is
marked **(planned)**.

> **M0.1 supersedes parts of this document.** High-speed movement, adaptive
> substepping, the two movement models, the speed-aware camera, the corrected
> sign conventions and the accurate statement of the collision guarantees are
> in **`HIGH_SPEED_MOVEMENT.md`**. Where §6 below claims collision "cannot be
> tunnelled through at any speed", that claim was too strong and has been
> withdrawn; see `HIGH_SPEED_MOVEMENT.md` §3 for the guaranteed / tested /
> limited breakdown. §4's drift figure is corrected in
> `docs/milestones/M01.md` REV-04: the full-route drift is 131 m, not 8.7 m,
> and compensated summation is now applied.

Architecture decision records: `docs/architecture/decisions/`

- [ADR-0001](decisions/ADR-0001-arc-length-curvature-profile-generator.md) — arc-length curvature-profile generator instead of splines
- [ADR-0002](decisions/ADR-0002-fixed-arc-length-chunks.md) — fixed-arc-length chunks for O(1) seeking
- [ADR-0003](decisions/ADR-0003-chunk-relative-floating-origin.md) — chunk-relative coordinates and a floating origin
- [ADR-0004](decisions/ADR-0004-curvilinear-player-physics.md) — curvilinear player physics and collision (airborne motion superseded by ADR-0007)
- [ADR-0005](decisions/ADR-0005-fixed-timestep-discard-excess.md) — fixed timestep that discards excess time
- [ADR-0006](decisions/ADR-0006-literal-distance-no-multiplier.md) — literal distance, no multiplier (**superseded by ADR-0012**)
- [ADR-0007](decisions/ADR-0007-hybrid-airborne-cartesian-physics.md) — airborne motion in Cartesian coordinates across the whole world
- [ADR-0008](decisions/ADR-0008-cross-section-shortcut-accounting.md) — cross-section landings move route position, bypass recorded separately (**proposed**, needs owner approval)
- [ADR-0009](decisions/ADR-0009-experience-is-route-metres-while-running.md) — running experience is route metres earned while running
- [ADR-0010](decisions/ADR-0010-hierarchical-generation-and-macro-trunk.md) — three generation scales and a bounded macro trunk
- [ADR-0011](decisions/ADR-0011-route-manifest-and-proximity-table.md) — a route manifest and proximity table shipped as built data
- [ADR-0012](decisions/ADR-0012-literal-distance-at-a-100-metre-cap.md) — literal distance at a 100 m/s cap, and a 2,778-hour journey (**the cap is superseded by ADR-0016 via ADR-0015; literal distance stands**)
- [ADR-0013](decisions/ADR-0013-swept-airborne-collision.md) — swept airborne landing on the closing gap (supersedes ADR-0007's landing rule)
- [ADR-0014](decisions/ADR-0014-adaptive-steering-constant-lateral-acceleration.md) — steering at constant maximum lateral acceleration
- [ADR-0015](decisions/ADR-0015-experimental-500-metre-ceiling.md) — experimental 500 m/s ceiling (**superseded by ADR-0016**)
- [ADR-0016](decisions/ADR-0016-experimental-300-metre-ceiling.md) — experimental 300 m/s ceiling, and the ceiling as a terrain constraint (**proposed**, supersedes ADR-0015)
- [ADR-0017](decisions/ADR-0017-independent-vertical-layer.md) — elevation as an independent layer over the horizontal templates
- [ADR-0018](decisions/ADR-0018-stamina-limited-flight.md) — bounded, stamina-limited flight (**proposed**, reverses a previous exclusion)
- [ADR-0019](decisions/ADR-0019-indexeddb-native-no-dependency.md) — IndexedDB through the native API, with no dependency
- [ADR-0020](decisions/ADR-0020-epoch-ordered-writes.md) — epoch-ordered writes, and the atomic failure transaction
- [ADR-0021](decisions/ADR-0021-session-ownership.md) — session ownership through Web Locks, with the ordering rule as the guarantee
- [ADR-0022](decisions/ADR-0022-chunk-local-arc-length-uv.md) — road texture coordinates are chunk-local, and tile lengths must divide the chunk
- [ADR-0023](decisions/ADR-0023-layered-cloud-sheets.md) — the cloud ocean is layered alpha-cut sheets, not a volumetric field
- [ADR-0024](decisions/ADR-0024-gradient-sky-with-painted-band.md) — a gradient sky shader with a painted horizon band over it
- [ADR-0025](decisions/ADR-0025-multi-atlas-character-sprite.md) — the character sprite accepts several partial atlases
- [ADR-0026](decisions/ADR-0026-animation-cadence-from-simulated-time.md) — animation is paced by an anchored FPS curve and driven from simulated time, with the frame count read from atlas metadata
- [ADR-0027](decisions/ADR-0027-halo-is-baked-into-character-artwork.md) — Goku's halo is baked into the artwork and the engine draws none
- [ADR-0028](decisions/ADR-0028-airborne-state-from-vertical-velocity.md) — airborne poses are chosen by the sign of the simulation's vertical velocity, with a dead band at the apex
- [ADR-0029](decisions/ADR-0029-independent-aura-over-composited.md) — the accelerated-flight ki field is a separate quad behind the character
- [ADR-0030](decisions/ADR-0030-sky-dome-inside-the-far-plane.md) — the sky dome's radius is bounded by the camera's far plane, because `depthTest: false` does not prevent frustum clipping
- [ADR-0031](decisions/ADR-0031-procedural-cloud-formations.md) — stylised cloud formations are a surface-net isosurface over rounded density lobes; accepted and integrated as the production cloud renderer, retiring the E04 horizontal sheets

Visual rendering, the asset pipeline and the isolation guarantees that keep
graphics settings away from physics are in **`VISUAL_RENDERING.md`**.

---

## 1. Layering

```
          ┌──────────────────────────────────────────────┐
  main.ts │ boot, requestAnimationFrame, wiring          │
          └──────────────────────────────────────────────┘
                   │                          │
                   ▼                          ▼
   ┌───────────────────────────┐   ┌───────────────────────────┐
   │ SIMULATION (no Three.js)  │   │ PRESENTATION (Three.js)   │
   │ core/   GameLoop          │   │ rendering/ Renderer       │
   │         GameState         │──▶│            CameraController│
   │         InputManager      │   │            RoadMeshBuilder │
   │         Simulation        │   │            PlayerView      │
   │         Rng               │   │            DebugVisuals    │
   │ player/ PlayerController  │   │ ui/        Hud             │
   │         PlayerPhysics     │   │ devtools/  DevPanel        │
   │ world/  RouteProfile      │   └───────────────────────────┘
   │         PathGenerator     │
   │         ArcLength         │     The arrow points one way.
   │         Route             │     Nothing under SIMULATION
   │         Frames            │     imports `three` or touches
   │         FloatingOrigin    │     the DOM.
   │ config/ GameConfig        │
   └───────────────────────────┘
```

`src/devtools/PrecisionProbe.ts` and `src/devtools/RouteFeatureAnalysis.ts`
are pure and are imported by tests and by CLI tools as well as by the panel.

---

## 2. Simulation architecture

**Fixed 60 Hz timestep.** `FixedTimestepLoop.advance(frameDeltaSeconds, step)`
accumulates real frame time and calls `step(1/60)` as many times as fit, with
three hard bounds:

- at most 5 steps per rendered frame;
- accumulated time above 0.25 s is **discarded**, not simulated;
- while paused the accumulator is held at zero.

Consequences, stated plainly:

- A tab suspended for ten minutes runs 5 steps on resume, not 36,000.
- Pausing and resuming cannot convert wall-clock time into distance.
- A machine that cannot sustain 60 steps/s runs the simulation in **slow
  motion** rather than skipping ahead. That is the correct trade here —
  progress must be earned — but it means simulated time and wall time diverge.
  The HUD reports both, and the loop reports `discardedSeconds`.

**Nothing in the simulation reads wall-clock time.** `performance.now()`
appears only in `main.ts`, to measure the frame delta.

**Render interpolation.** The simulation keeps `previousPose` and
`currentPose`; the renderer blends them with the loop's leftover accumulator
as alpha. Across a coordinate rebase the two poses are in different frames, so
one step of interpolation is dropped (`refreshPoses(collapsePrevious=true)`)
rather than producing a wrong blend.

**State.** `GameState` is a plain mutable object: player state plus the
distance ledger plus attempt counters. It has no methods that know about
rendering.

---

## 3. Coordinate systems

Four distinct coordinate spaces, deliberately not interchangeable.

| #   | Space                             | Representation                                    | Range                                | Who uses it                                       |
| --- | --------------------------------- | ------------------------------------------------- | ------------------------------------ | ------------------------------------------------- |
| 1   | **Authoritative route position**  | `stationMetres`, Float64                          | 0 … 1e9                              | the journey; the only thing that defines progress |
| 2   | **Chunk-relative world position** | (`chunkIndex`, offset in chunk)                   | chunk 0 … 499,999; offset 0 … 2000 m | generation, caching, seeking                      |
| 3   | **Local simulation coordinates**  | metres relative to the anchor chunk's start frame | ±~5 km                               | geometry queries, camera maths                    |
| 4   | **Local rendering coordinates**   | the same numbers, in Three.js                     | ±~5 km                               | the GPU                                           |

Spaces 3 and 4 are numerically identical on purpose: there is no extra
transform between simulation and rendering, so there is nothing to get out of
sync.

**There is no absolute world position, and the game never needs one.** A
chunk's geometry is stored relative to its own start frame. A chunk is placed
relative to a nearby _anchor_ chunk by composing a handful of per-chunk
transforms (`Route.chunkFrameRelativeTo`), which costs O(window), never
O(chunkIndex).

**Why this matters, measured.** Float32 — what every vertex attribute, matrix
and depth value becomes on the GPU — has a spacing of **64 m** at 1e9. A
1.75 m character at the far end of Snake Way would be unable to move less than
64 m. Float64 has a spacing of **1.2e-7 m** there, which is fine. So the
authoritative value is Float64 and never reaches the GPU; what reaches the GPU
is space 3, where the largest observed coordinate is under 5 km and Float32
resolves better than 0.5 mm. Full figures: `docs/evidence/precision-report.txt`.

**Floating origin.** `FloatingOrigin` holds the anchor chunk index. When the
player's chunk changes, the anchor moves and a rebase is counted. The anchor
move **never touches `stationMetres`**, so journey progress is rebase-invariant
by construction rather than by careful bookkeeping — which is what the unit
test `rebase.test.ts` asserts bit-exactly. The renderer is handed the exact
old-frame→new-frame transform so the camera's smoothed state crosses a rebase
without a visible jump.

**Basis convention** (`src/world/Frames.ts`), right-handed, Y up, matching
Three.js rotation about +Y:

```
forwardHorizontal(yaw) = ( cos yaw, 0, -sin yaw )
lateral(yaw)           = ( sin yaw, 0,  cos yaw )   // the player's RIGHT
tangent(yaw, pitch)    = ( cos p cos y, sin p, -cos p sin y )   // always unit
```

Positive curvature is a left turn. Positive lateral offset is to the player's
right. `tangent` is constructed as a unit vector, which is what makes station
exactly arc length.

---

## 4. Distance-tracking strategy

The authoritative route position is the **arc-length coordinate of the
centreline**. It is explicitly _not_ any of the things it could have been:

- not displacement from the start point (which would make a shortcut across a
  hairpin "progress");
- not elapsed time times maximum speed;
- not accumulated movement regardless of direction;
- not a render-coordinate displacement;
- not a spline parameter without arc-length correction — the generator has no
  non-arc-length parameter to be corrected.

Per step, with `v` = signed speed along the character's facing and `h` =
heading relative to the road tangent:

```
dAlong   = v·cos(h)·dt
dLateral = v·sin(h)·dt
dStation = dAlong / (1 − lateral·curvature)      ← Frenet correction
```

- Walking backward makes `v` negative, so `dStation` is negative. ✔
- Facing exactly sideways makes `cos(h) = 0`, so `dStation` is exactly zero. ✔
- The `(1 − lateral·κ)` factor is the standard correction for the fact that a
  path offset laterally on a curve is longer or shorter than the centreline.
  Without it, walking along the inside of a curve would under-report progress.

Four ledger values are maintained separately and never conflated:
`routePositionMetres`, `furthestRoutePositionMetres`, `actualMovementMetres`,
`lifetimeRunningMetres`. See `src/core/GameState.ts` for the definitions.

The per-step path length is exactly `|v|·dt` horizontally: the Frenet
correction cancels out of the velocity magnitude, which is a pleasant
consequence of the parameterisation rather than an approximation.

**Measured limitation.** Accumulating station by repeated Float64 addition
drifts relative to compensated summation by about **0.3 parts per million** of
the distance travelled — about 8.7 m over a full 1e9 m journey. That is
invisible in play (0.0000009%) but it is real, and the mitigation (Kahan
summation on the station accumulator) is about six lines. It was deliberately
_not_ implemented in M0 to keep the step function obvious; it is recorded as
an outstanding item in `docs/milestones/M0.md`.

---

## 5. World-generation strategy

**Representation: a curvature profile, not a spline.** Curvature κ(s) and
pitch φ(s) are piecewise-linear functions of arc length. The centreline is the
solution of

```
dψ/ds = κ(s)                      (yaw; integrated EXACTLY, since κ is
                                   piecewise linear its integral is
                                   piecewise quadratic)
φ(s)  = pitch profile              (evaluated directly)
dP/ds = tangent(ψ(s), φ(s))        (integrated by composite Simpson, O(h⁴))
```

Why not Catmull-Rom, cubic Hermite, or Bezier control points — in the terms
the brief asked for:

| Criterion                  | Curvature profile                                | Spline through control points                            |
| -------------------------- | ------------------------------------------------ | -------------------------------------------------------- |
| Arc-length measurement     | exact: `s` _is_ arc length                       | needs a per-segment length LUT plus root finding         |
| Smooth tangent transitions | C¹ by construction; curvature continuous         | depends on the spline family and knot spacing            |
| Curvature constraints      | a clamp on a generated number                    | emergent; can only be checked after the fact             |
| Chunk reconstruction       | O(1) from (seed, index)                          | needs neighbouring control points and accumulated length |
| Collision generation       | half-width around the centreline, no mesh needed | same, but arc length must be recovered first             |
| Long-distance stability    | nothing accumulates over 1e9 m                   | arc length accumulates from chunk 0                      |

The cost is that absolute world _position_ is only available by dead reckoning
(integrating the tangent). That cost is acceptable precisely because of §3:
the game never needs an absolute world position. See
[ADR-0001](decisions/ADR-0001-arc-length-curvature-profile-generator.md).

**Deterministic reconstruction without regenerating predecessors.** This was
the brief's explicit question, and the answer has two parts:

1. **Fixed arc length per chunk.** Every chunk is exactly 2000 m of arc length
   _by construction_, so `chunkIndex = floor(station / 2000)` is an O(1) seek
   to any station. There is nothing to accumulate.
   ([ADR-0002](decisions/ADR-0002-fixed-arc-length-chunks.md))
2. **Stateless shared boundary values.** The curvature and pitch at the
   boundary _before_ chunk _n_ are a pure hash of (seed, _n_). Chunk *n*−1 uses
   it as its end value and chunk _n_ uses it as its start value, so the two
   agree exactly without either consulting the other. Interior keyframes come
   from an sfc32 stream seeded from (seed, _n_, purpose).

   Consequence: `route.getChunk(499_999)` on a freshly constructed `Route`
   builds exactly one chunk. The test
   `routeGeneration.test.ts › builds a far chunk having built nothing before it`
   asserts this.

**Position and heading continuity** across boundaries come from frame
composition and are exact by construction, not by blending.

**Generator constraints, enforced in code and asserted by tests:**

- minimum curve radius 95 m (a hard clamp on |κ|);
- maximum grade 10%;
- at most 3.2 radians of total yaw change per 2 km chunk, enforced by a
  deterministic binary search that shrinks the chunk's _interior_ keyframes;
- boundary curvature is capped at 25% of the interior maximum. This is not
  cosmetic: the yaw budget can only be enforced by shrinking interior
  keyframes (boundaries are shared and cannot move), so the boundary
  contribution must be below the budget on its own or the budget would be
  unsatisfiable. The consequence is that tight curves always occur in chunk
  interiors.

**Seed selection.** The default world seed was chosen by
`scripts/find-seed.ts`, which scans `snake-way-0001`, `-0002`, … in order for
the first seed whose opening 6 km contains a long straight, a left sweep, a
right sweep, a left/right alternation, a curve tighter than 220 m radius, and
a sustained elevation change. `snake-way-0003` is the first match. The same
criterion is a unit test, so the claim is checked rather than asserted.

**Chunk cost, measured** (`docs/evidence/generation-benchmark.txt`): 0.53 ms
per 2 km chunk at 2 m sampling. Chunk generation would only consume 10% of a
60 Hz frame budget at a travel speed of about 3.8 × 10⁵ m/s. **Generation is
not the bottleneck for any plausible speed.**

**(planned, M1)** Production streaming: build chunks in a worker, cache mesh
geometry, LOD by distance, larger chunks at high speed, and a landmark/event
layer keyed on station.

---

## 6. Collision strategy

Collision is evaluated in **road-relative coordinates**, not against geometry:

```
grounded  ⟺  |lateralMetres| ≤ halfWidthAtStation(stationMetres)
```

This is the single most consequential architectural choice for the
million-kilometre requirement, so it is worth being explicit about what it
buys:

- **No tunnelling at any speed.** The character's lateral offset is a state
  variable, so the surface test is an exact inequality evaluated every step.
  There is no ray to miss and no triangle to pass through. The test
  `movement.test.ts › detects leaving the road in a single step even at absurd
speed` drives the character at 2 km/s (33 m per step, three road widths) and
  the edge is still detected in the step it is crossed.
- **No collision precision loss at distance.** The inequality is evaluated on
  `lateralMetres`, a number of order 10, at _every_ station. Station magnitude
  does not enter the comparison. A collision test at 999,999 km is numerically
  identical to one at 0 km.
- **No collision mesh.** The rendered road mesh is a _consequence_ of the
  centreline, not the authority for it. The debug "collision boundary"
  visualisation draws the exact lines `|lateral| = halfWidth`, so what you see
  is what the simulation tests.

The chart has one limit, handled explicitly: the Frenet correction
`1 − lateral·κ` degenerates as `lateral` approaches `1/κ`. The implementation
clamps the factor at 0.25 and sets `stationFrozen` once the character is more
than four half-widths off the road, after which station stops changing and the
fall is purely vertical and lateral. With a 95 m minimum radius and a 5.5 m
half-width, `|lateral·κ| ≤ 0.23` at the freeze point, so the chart is always
well inside its valid range while it is in use.

Vertical contact is `heightMetres ≤ 0` with non-positive vertical speed while
over the road. Landing requires both.

**(planned)** Nothing about this needs to change for the production game. If
Princess Snake's palace or King Kai's planet need volumetric collision, that
is a separate, local system — it must not replace the road chart.

---

## 7. Input handling

`InputManager` owns key state and produces an `InputSnapshot`, a plain value.
`intentFromInput` turns that into a `MovementIntent`. The simulation reads only
the intent.

- Key bindings are by `KeyboardEvent.code`, so they are layout independent.
- Forward+backward together cancel to zero; left+right together cancel to
  zero. No "last key wins" surprises.
- `wantsRun` is `run && throttle === 1`. R05 is enforced at this boundary, in
  one place, and unit tested there.
- `blur` and `visibilitychange` call `clearHeldInputs(reason)`, which drops
  every held key. Without this the character keeps walking while the player is
  in another application. The HUD shows how many times this has fired and why.
- Pausing also clears held inputs, so resuming does not resume movement the
  player did not ask for.
- `Escape` is routed to a callback, never treated as movement.

Mouse camera control is **not** implemented in M0; the camera is fully
automatic. Pointer lock is therefore not needed, and `Escape` is only pause.

---

## 8. Rendering architecture

`Renderer` owns the `WebGLRenderer`, the scene, the lights, the cloud plane,
the chunk visuals and the player placeholder. Per frame it:

1. drains pending rebase transforms and applies them to the camera's smoothed
   state (so a rebase is invisible);
2. syncs the chunk window: creates visuals entering `[anchor−1, anchor+2]`,
   disposes those leaving, and refreshes every visual's transform from
   `Route.chunkFrameRelativeTo`;
3. interpolates the player pose between the previous and current simulation
   step;
4. places the ground-shadow disc and the cloud plane;
5. updates the camera;
6. draws.

Because step 2 recomputes transforms every frame from the current anchor, a
rebase needs no special handling in the chunk code at all.

Road geometry is built per chunk in chunk-local coordinates: a four-column
surface strip (with darkened rim columns so the edge reads without artwork)
plus two side walls, with explicit normals and vertex colours, one material.

The camera is a smoothed third-person follow camera; see §9.

**(planned, M5/M6)** Sky as an art asset, cloud layer shader, distance fog
tuned for the Other World, asset loading for the Goku character, and an
animation state machine. The integration point for production art is
`PlayerView.createPlayerView` — it returns a `Group` plus a shadow mesh, and
nothing outside it knows what is inside. Swapping a rigged model or a sprite
billboard for the primitives is a local change.

---

## 9. Camera

Third-person, behind the character, smoothed with an exponential half-life so
the smoothing rate is frame-rate independent. The look target is a point on
the route centreline _ahead_ of the player, which is what makes upcoming
curves visible without the camera influencing steering.

- The camera reads the player pose and the route. It never writes to either.
- Smoothed state crosses rebases by exact transform, not by snapping.
- Discontinuous relocations (prototype reset, developer station jump) set a
  snap flag, so the camera does not sweep across the world.

**Recorded high-speed risk.** These settings were tuned at 4–11 m/s. They are
very unlikely to be comfortable at the speeds the million-kilometre route
implies. Specifically: follow distance, look-ahead distance, FOV and far plane
all need to scale with speed, and at 10,000 m/s the look-ahead would need to be
kilometres rather than metres. Quantified in
`docs/architecture/WORLD_SCALE_FEASIBILITY.md` §5.

---

## 10. Persistence (implemented, M1.3)

Implemented. See `PERSISTENCE.md` for the full account, `SAVE_STATE_CONTRACT.md`
for the schema, `ATTEMPT_LIFECYCLE.md` for failure transactions and
`SAVE_COMPATIBILITY.md` for world identity and migration.

The shape planned here turned out to be close to right, and the four places it
was incomplete are worth recording:

- **IndexedDB, three object stores** rather than one: the current save, bounded
  recovery copies, and attempt history. The second and third were not
  anticipated and both are required (sections 15 and 20).
- **The record is the ledgers plus the player state plus the world identity**,
  and it does not contain geometry — which was right, and is why a save is
  1.9 kB and cannot go stale in a way that corrupts the world.
- **It also contains the floating-origin anchor**, which was not anticipated
  and is load-bearing. Airborne position and velocity are anchor-frame, so a
  save without the anchor silently relocates an airborne character. See
  `PERSISTENCE.md` §3.
- **Atomicity with respect to a fall** was the right thing to worry about, and
  the mechanism is stronger than "atomic writes": an `attemptEpoch` that
  increments on each finalised failure and dominates the revision ordering, so
  a stale autosave from the failed attempt is rejected whenever it arrives
  (ADR-0020).
- **No offline progression**, as planned: the record stores distances and
  ticks, and the autosave timer runs on simulated time. Timestamps are present
  but are metadata, and nothing in the restore path reads them.

## 11. Future asset integration (planned, M6)

The architecture is already arranged so that production art is a drop-in:

- `PlayerView` is the only place that knows what the character is made of.
- `RoadMeshBuilder` takes colours from config and produces plain attributes;
  swapping in textured materials means changing the material, not the mesh
  topology.
- The scene's sky and cloud layer are single objects created in one place.
- No gameplay code references a material, a texture or a mesh.

Asset requests to the art agent go in `docs/art/` as specifications with
explicit pixel dimensions, pivot points, frame counts and camera angles. The
coding agent writes the request; it does not produce the art.

---

## 12. Identified technical risks

| ID  | Risk                                                                                                                                                                                           | Severity     | Status                                               |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ | ---------------------------------------------------- |
| T1  | A literal 1e9 m route cannot be traversed in plausible time at human-scale speeds, and at the speeds required the road is not visually resolvable at reaction distance.                        | **critical** | quantified, unresolved, needs owner decision (D1–D5) |
| T2  | Camera comfort at late-game speed is unknown and the current camera will not survive it.                                                                                                       | high         | recorded, deferred to M2                             |
| T3  | The full 1,000,000 km has never been generated or traversed. Only representative stations have been tested.                                                                                    | high         | by design in M0; M7 exists for it                    |
| T4  | Naive Float64 station accumulation drifts ~0.3 ppm.                                                                                                                                            | low          | measured; cheap mitigation known, not applied        |
| T5  | Dead reckoning means absolute world position is unavailable, so any future feature that needs it (a global map, straight-line distance between distant landmarks) needs a sparse anchor table. | medium       | accepted consequence of ADR-0001                     |
| T6  | Chunk meshes are rebuilt on the main thread. Fine at 0.5 ms/chunk now; not fine with textured, LOD'd production geometry.                                                                      | medium       | M1 will move it to a worker                          |
| T7  | The production bundle is 583 kB (mostly Three.js) with no code splitting.                                                                                                                      | low          | acceptable for M0                                    |
| T8  | Headless WebGL on CI uses SwiftShader software rendering, so browser tests prove correctness, not performance.                                                                                 | low          | accepted; performance is a human-validation item     |
| T9  | The debug bridge (`window.__snakeWay`) and the developer panel must be excluded from a production build.                                                                                       | medium       | open; M0 ships them deliberately                     |
| T10 | Boundary curvature is capped, so chunk joins are always gentler than chunk interiors. A player may perceive a 2 km rhythm.                                                                     | low          | recorded; not observed in testing                    |
