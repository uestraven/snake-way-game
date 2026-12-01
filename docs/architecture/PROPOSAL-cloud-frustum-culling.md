# Proposal: frustum culling for the procedural cloud field

Status: **proposal only — not implemented, not authorised**
Date: 2026-12-01
Milestone: M1.4-D2-R (P1), for the optimisation sequence after visual approval
Relates to: ADR-0031

---

## 1. The finding this addresses

The cloud field populates a **square window of spatial cells around the
camera** and submits every formation in it, regardless of where the camera is
looking. Measured in the engine, with a bounding-sphere frustum test that runs
every frame purely to count and acts on nothing:

| Quantity | Measured |
| --- | --- |
| Active formations (spatial population) | 507 |
| Formations inside the view frustum | 152 (30%) |
| Submitted cloud triangles | 737,456 |
| **Triangles belonging to in-frustum formations** | **219,852 (30%)** |
| **Triangles submitted but invisible** | **517,604 (70%)** |
| Draw calls | 16 |

So **70% of submitted cloud geometry is outside the frustum.** This is the
largest single saving available and it requires no change to what the player
sees.

**These remain pre-optimisation measurements: 219,852 is the triangle count
belonging to currently-visible formations, not a measured post-culling result.**
Implementing culling should approach it, but only an implementation can confirm
that.

The visible-triangle count is measured exactly rather than extrapolated, which
matters more than it first appears. An earlier version of this proposal derived
the saving from the *formation*-count fraction; that is a weak inference,
because a near formation carries 3,104 – 4,316 triangles against a far one's
~600 — a factor of six — so the triangle saving need not track the formation
saving at all. Measured across six configuration variants the visible fraction
is 25 – 35% of triangles, and in the shipped configuration it coincides with the
formation fraction at 30%. That coincidence was not predictable in advance.

---

## 2. The distinction the design rests on

Two populations, deliberately separate:

| | Active spatial population | Visible rendering population |
| --- | --- | --- |
| Determined by | world seed and cell indices | the camera frustum, this frame |
| Size | 507 (bounded by the cell window) | 125 – 152 |
| Stable under camera rotation | **yes** | no, by design |
| Affects what exists in the world | yes | **no** |

**Nothing is despawned because the camera turned away.** A formation that
leaves the frustum remains in the active population, keeps its deterministic
identity, and reappears unchanged when the camera turns back. Culling decides
only whether its instance attributes are written this frame.

This matters because the alternative — pruning the active population by view —
would make the sky a function of where the player had looked, which breaks the
determinism rule the route already follows.

---

## 3. Proposed implementation

### 3.1 Per-instance bounding-sphere culling

The existing per-frame loop already walks every placement, classifies it near
or far, and writes its instance attributes sequentially. Culling is therefore
**not a new subsystem**: it is a `continue` before the write.

```
for each placement:
    centre_anchor = fieldToAnchor * (placement.x, surfaceY + offset, placement.z)
    radius = archetypeRadius[placement.archetype] * scale * max(1, verticalScale)
    if not frustum.intersectsSphere(centre_anchor, radius):
        continue                      # not drawn; still active
    write instance attributes at the next free slot
```

The frustum is built once per frame from `projectionMatrix × matrixWorldInverse`.
Already implemented for the counter.

### 3.2 Visible-instance buffer compaction

**Already satisfied by the current structure, which is why this is cheap.**
Instances are written sequentially into fixed-capacity attribute buffers and
`geometry.instanceCount` is set to the number written. Skipping an invisible
formation therefore compacts automatically — there are no gaps and no sentinel
instances to skip on the GPU.

One addition is worth making: the buffers are currently uploaded in full every
frame via `needsUpdate`. With culling, the used range shrinks to roughly a
third, so the upload should be bounded with three.js's update-range API
(`addUpdateRange` / `clearUpdateRanges`) rather than re-uploading the whole
96-instance capacity per attribute per archetype per LOD.

### 3.3 Conservative formation bounds

The counter currently uses `scale × 1.6`, a constant chosen from the local mesh
extents. For culling this must become **a measured per-archetype bound**:
compute each archetype's true bounding radius from its lobes at build time
(`max(|centre| + radius)` over its lobes), store it, and scale it per instance.

The bound must be an **upper** bound, with a small margin. A tight or
underestimated radius is the failure mode that matters: it culls a formation
that is partially on screen, and the player sees a cloud bank vanish at the
screen edge. An over-estimate merely draws something invisible, which is the
cost being optimised away and not a correctness problem.

### 3.4 Large formations crossing the frustum boundary

`Frustum.intersectsSphere` is conservative in the right direction: it returns
true whenever any part of the sphere is inside, so a 340 m bank straddling the
screen edge is drawn. This is exactly why a sphere test is proposed rather than
a centre-point test, which would pop large formations in and out as their
centres crossed the plane.

The near plane deserves a note: the camera's near plane is 0.2 m and the
camera can be *inside* a formation (the immersed view). A sphere containing the
camera intersects every plane, so it is drawn — correct behaviour, and not a
special case.

### 3.5 Floating-origin compatibility

The frustum is built in **anchor-frame** coordinates from the live camera
matrices, and formation centres are transformed from field space to anchor
space by the accumulated field frame — the same single frame matrix that
absorbs each rebase. So culling is automatically rebase-correct: a rebase
changes the field frame, the transform picks it up on the next frame, and no
per-formation state has to be fixed up.

No cached world positions, so nothing to invalidate.

---

## 4. Costs

| | Estimate | Basis |
| --- | --- | --- |
| CPU visibility determination | **well under 0.1 ms** | 507 sphere-vs-6-plane tests ≈ 3,000 float ops. The current population update, which already includes these tests for counting plus all the attribute writes, measures **0.1 ms**. |
| Buffer update cost | **reduced** | Roughly a third as many instance writes; bounded upload ranges reduce it further. |
| GPU submission saving | **63 – 75% of cloud triangles**, exact figure in the handoff | Measured in-frustum fraction and visible-triangle count. |
| Draw calls | unchanged at ≤ 16, possibly fewer | An archetype with no visible instances is already skipped. |
| Risk of visible change | **none intended** | Only off-screen geometry is skipped. |

---

## 5. Spatially partitioned instanced batches

Listed in the brief for evaluation. **Recommended as a later step, conditional
on measurement, not as part of the first change.**

The idea is to group instances by spatial cell into separate batches so whole
cells can be rejected with one test instead of per-formation tests. The
argument against doing it first:

- Per-formation culling is already ~0.1 ms of CPU, so there is no CPU problem
  to solve.
- It would multiply draw calls — currently 16 — by the number of occupied
  cells, trading a measured non-problem for a real one.
- A cheaper version of the same benefit is available without batching: test the
  **cell** bounds first, and skip all of its formations when the cell is
  outside. The cell window is 13×13, so that is 169 cheap tests that can
  eliminate most of the 507 before any per-formation work.

So: **hierarchical cell-then-formation rejection, inside the existing batches.**
Same benefit, no draw-call cost.

---

## 6. What this proposal explicitly does not do

- Does not alter deterministic cloud placement.
- Does not despawn formations when the camera turns away.
- Does not reduce cloud coverage, archetype quality, formation density or
  tessellation. The current artistic result is the baseline and is preserved
  exactly.
- Does not change the shader, the palette, the occlusion or the geometry.
- Does not introduce cloud collision.

---

## 7. Sequence

Per the brief, after human visual approval:

1. **Frustum culling** (this proposal) — hierarchical cell-then-sphere, measured
   per-archetype bounds, bounded buffer uploads.
2. **Spatial instance batching** — only if 1 leaves a measured CPU problem,
   which is not expected.
3. **Projected-size-based LOD** — replace the distance threshold with projected
   screen size, with hysteresis to prevent switching oscillation.
4. **Further geometry simplification** — only if 1–3 are insufficient on real
   hardware.

Each step should be re-measured on hardware-accelerated hardware before the
next is begun, since the software rasteriser in the test environment cannot
attribute rendering cost (see the P1 handoff, §3).
