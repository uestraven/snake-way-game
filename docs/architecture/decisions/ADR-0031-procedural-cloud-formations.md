# ADR-0031: Stylised cloud formations are an isosurface over rounded density lobes

Status: proposed — research prototype, pending owner evaluation at the §12 decision gate
Date: 2026-12-01
Milestone: M1.4-D2-R

## Context

The owner rejected the E04 cloud sheets as reading flat: "flat horizontal cloud
sheets, insufficient billowing silhouettes, weak vertical volume, limited
parallax, terrain-like texture projection" (§4). ADR-0030 removed a different
defect — a clipped sky dome — which the void symptom turned out to belong to,
but the flatness complaint survived it untouched.

§5 asks for one prototype, not three, using "the simplest technically feasible
approach that creates convincing cloud silhouettes", and lists five candidate
techniques.

This ADR records what was built and why, so the decision gate has something to
evaluate against. It is `proposed`, not `accepted`: §12 forbids automatic
integration, and whether this replaces the sheets is the owner's call.

## Decision

**Cloud formations are a surface-net isosurface extracted from a sum of
compactly-supported rounded density lobes, drawn as instanced opaque geometry
with a banded stylised shader, populated from deterministic spatial cells, and
carried on a single frame matrix that absorbs floating-origin rebases.**

Five separable choices, each measured:

### 1. Isosurface over density lobes, not ellipsoid meshes

§6 forbids "visible collections of identical spheres". Separate ellipsoids are
exactly that: each keeps its own silhouette and leaves a hard crease where it
intersects its neighbour. Summing densities and extracting one surface makes
neighbouring lobes **weld** into a single organic mass with no internal
boundary. That is the difference between a cluster of balls and a cloud, and it
is the reason this technique was chosen over the cheaper one.

The falloff is `(1 - d²/r²)³`, which has compact support — exactly zero beyond
each lobe's radius. That bounds the formation, lets the extraction grid be
sized from the lobes, and makes the analytic gradient trivial, which matters
because normals come from the field rather than from the mesh.

### 2. Surface nets, not marching cubes

Both extract an isosurface. Marching cubes needs a 256-entry triangle table
that cannot be verified by reading it, and one mistranscribed entry produces
holes visible from a single angle. Surface nets needs no table: one vertex per
cell at the mean of its edge crossings, then a quad across every grid edge
whose sign changes. About sixty lines, checkable by reasoning, and smoother and
rounder at equal resolution — which is what clouds want.

Normals are the **analytic gradient of the field**, not an average of face
normals, so they are smooth everywhere and never reveal the grid.

### 3. Banded stylised shading, not scene lighting, over five tones

§6 asked for this to be evaluated. Ordinary diffuse lighting on a cloud is
wrong in a specific way: it makes one side bright and the opposite side dark,
which is how a boulder behaves. Cloud is a participating medium — bright where
light has scattered through it, which correlates with being *up*, not with
facing a lamp.

The first implementation blended smoothly between the four E04 tones and was
**measurably almost tone-free**: it rendered as uniform yellow with an
airbrushed edge, because a smooth ramp over a smooth surface gives the eye no
feature to read as form. Replaced with three quantised bands separated by
narrow (0.055) transitions. Painted cloud has a small number of flat tones with
defined edges, and that edge is what states the shape.

E04's own palette was **measured**, not invented to resemble it — decoding
`golden-cloud-ocean.png` and bucketing its opaque pixels by luminance gives
cream `#FBF6AD` (20.6%), body `#FBE75E` (55.3%), amber `#F9CC22` (22.2%) and
deep amber `#F1B112` (2.0%).

The shipped prototype draws **five** tones, using the owner's P1-review
experimental palette (`#FFFBD4`, `#FFF19B`, `#FFDD28`, `#F8C118`, `#D99B19`),
which is brighter and more saturated and adds the light-golden midtone the
review asked for. Both sets are selectable so the refinement can be *shown*
against the paler treatment rather than asserted: measured, the swap changes
38.8% of sampled pixels by a mean of 10.35 levels.

Two further terms were added in the refinement:

- **Baked ambient occlusion**, computed from the density field at build time —
  at each vertex, the fraction of the surrounding hemisphere that is still
  inside the cloud. This is what darkens the recesses where lobes weld, and
  without it a crevice renders the same tone as the open top of either lobe.
  It is remapped before use: the raw term has mean 0.007 and maximum 0.28
  because these formations are genuinely convex, so the occupied range
  0.02–0.22 is mapped onto 0–1 to make the strength parameter meaningful.
  Measured, occlusion plus variation changes 11.3% of pixels by more than
  three levels, with a worst case of 48 — local to the crevices, as intended.
- **Low-frequency variation**, value noise on a lattice whose wavelength is
  about one lobe. Deliberately coarse: anything finer reads as the grain and
  procedural patterning the review forbids.

No specular, no emissive, nothing additive: §6 forbids metallic shading and
artificial glow, and all three produce it.

### 4. Deterministic spatial cells, instanced

A cell's formations are a pure function of `(world seed, cellX, cellZ)`, so the
sky is a property of the world rather than of the session — the same rule the
route already follows. Cells are a square window around the camera, not a disc,
because a disc's membership changes as the camera rotates and would pop
formations in and out on a pure turn.

Eight archetype meshes are built once and drawn as instanced geometry with
per-instance offset, scale, vertical squash, yaw and tint. Instance transforms
are **separate attributes rather than three.js's `instanceMatrix`**, because a
non-uniform vertical scale needs an inverse-transpose normal correction, and
with yaw and scale as their own attributes that correction is a single divide.

### 5. One frame matrix for floating-origin rebases

Formations live in a field frame; the whole layer carries it on one Group
matrix, and a rebase composes into that frame. No formation is repositioned
individually, and nothing accumulates error. The cloud surface offset is
re-measured after a rebase rather than transformed, because re-measuring is
exact and transforming a cached scalar would drift over a million kilometres.

## Alternatives considered

**Camera-facing sprite puffs.** Cheapest, and genuinely gives volume because a
billboard always faces the viewer. Rejected as the primary form for the reason
M1.4-A already recorded: thousands of quads cross the road plane at a shallow
angle and produce sorting artefacts exactly where the player needs to read the
edge. It is also transparent geometry, so it cannot occlude itself, and
self-occlusion is most of what makes the prototype read as solid.

**Noise-displaced spheres.** Displacement roughens a silhouette it cannot
change; a displaced sphere is still a sphere. Useful on top of a good
silhouette, not instead of one.

**Ray-marched volumetrics (P2).** The visually correct answer and the wrong one
here: a per-pixel loop whose cost scales with screen area, in a game that must
run for hours. §12 defers it unless this prototype fails.

**Keeping the sheets and tuning them further.** §4 forbids it explicitly, and
M1.4-D2 already established the limit: the repeat calibration moved a
purple-gap statistic without touching flatness, because flatness is not a
parameter of a flat plane.

## Consequences

- Formations are **opaque, depth-written geometry**, so they occlude one
  another and the road. That self-occlusion is where the sense of volume comes
  from, and it is the one thing the transparent sheets structurally cannot do.
- Gaps between formations reveal the golden lower atmosphere ADR-0030 restored,
  which is what §7 asks for, and no separate yellow floor was introduced.
- Distant formations fade toward the sky's own nadir glow colour rather than
  into the scene fog. The scene fog is lavender and would turn distant golden
  cloud grey-purple — the muddiness §6 forbids. This is a prototype-local
  workaround for the fog-colour mismatch ADR-0030 flagged as an open risk.
- The prototype is developer-only and reversible: dynamic import behind
  `DEVTOOLS_ENABLED`, registered in `DEVELOPER_ONLY_MODULES`, with its shader
  strings in the forbidden list. A production build is byte-identical to
  before.

## Open risks

- **Topology: resolved, and the earlier description of it was wrong.** The
  defects the extractor produces are **non-manifold edges** — an edge shared by
  three or more triangles, where the surface touches itself — and **never open
  boundary edges**. Measured across 64 formations at both production
  resolutions, the open-edge count is zero everywhere. So there was never a
  hole to see through, and calling it a "one-quad crack" implied one.

  It is now eliminated outright rather than traded against appearance. Because
  only **eight** archetype meshes are ever built and every formation on screen
  is an instance of one, the on-screen defect count is decided entirely by
  those eight. The builder draws candidates and rejects any that extracts with
  a defect at either resolution: measured, 8/8 archetypes clean in 10 total
  attempts, with only two needing a re-roll. Reported in the developer bridge
  as `openEdges`, `nonManifoldEdges`, `degenerateTriangles`,
  `disconnectedArchetypes` and `defectiveArchetypes`, all zero.

  Crucially this does **not** thicken the welds, which the review forbids: a
  rejected candidate is replaced by a different formation from the same
  distribution, never by a smoothed version of itself. The one measurement
  that settled it: at 0.30–0.50 weld tightness the crack rate reached zero but
  the lobes lost all definition and the formations rendered as smooth beans.
- **Formations are placed without knowledge of the roadway, and this is
  unsolved.** They are pushed below the cloud surface (`verticalOffsetMetres`,
  −80 m) so their tops sit at the deck, which keeps the navigable path clear in
  every location measured, but nothing *guarantees* a formation does not
  intersect Snake Way. The review explicitly declines a global hard exclusion
  corridor, because the road is *supposed* to enter and emerge from cloud, and
  because a corridor would carve an artificial empty trench along the route.
  Four candidate architectures are recorded for later decision: placement
  constraints near the navigable surface, localised density reduction, smooth
  opacity or distance transitions near the road, and a hybrid opaque-cloud plus
  atmospheric-fog system. No corridor system is implemented.
- No surface micro-detail: the lobes are smooth, with no scalloping or
  wispiness. Convincing at gameplay distance, simple up close.
- The triangle count is high — ~700k across ~500 formations. Instancing keeps
  the draw calls at 16, but this is not yet a tuned budget.
