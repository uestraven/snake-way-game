# Visual Rendering

**Milestone:** M1.4-A
**Status:** development complete; human validation pending. No production
artwork exists.

How the visual layer is built, what each part costs, and the rules that keep it
from touching the game. Measurements come from
`docs/evidence/visual-cost.txt` (`npm run report:visual`) and from the browser
suite, which logs its figures per run.

---

## 1. The dependency rule, and why it is structural

```
rendering ──> core, world, player, config
    │
    └── never the other way
```

`src/rendering/` and `src/ui/` read the simulation. Nothing in `src/core/`,
`src/world/`, `src/player/` or `src/persistence/` imports `three`, imports
anything under `rendering/` or `ui/`, or reads `config.visual` or
`config.graphics`.

That is not a convention, it is a test:
`tests/integration/visualIsolation.test.ts` reads the source of those four
layers and fails on an import or a config access that crosses the line. §14
requires graphics settings not to change authoritative geometry or physics, and
this is how that requirement is enforced rather than promised.

The behavioural half of the same guarantee is in the same file: a scripted
session is run at all three presets and with every visual feature disabled, and
the twenty-eight authoritative values are compared with `toBe`. **Exactly
equal, no tolerance.**

`withGraphicsPreset` is the third layer of the same defence — it returns a
config whose `simulation`, `movement`, `route`, `character`, `progression`,
`stamina`, `flight` and `presentation` fields are the *same objects* it was
given, so a preset change cannot edit them even by accident.

---

## 2. The road (§6)

### Visual geometry is separated from collision by DETAIL, not by SHAPE

§6 asks for the visual road to be separated from authoritative collision
geometry and then, correctly, for the two to stay aligned. Those are only
compatible if the separation is about detail:

- the collision surface is the centreline sampled at `halfWidthAtStation`, and
  the mesh's surface vertices are placed on exactly that, from exactly those
  functions;
- the mesh additionally has side walls, an underside, texture coordinates,
  three materials and a level of detail. None of those exists in collision and
  none of them moves the surface.

So `sampleStride` thins the *tessellation* and never the width or the
elevation. Three tests assert the consequences directly: the mesh surface sits
on the collision surface at strides 1, 2, 4, 6 and 8 (and at stride 1 agrees to
Float32 precision); the mesh is never wider than the collision width; and the
mesh is never lifted above the centreline height.

The two tempting shortcuts §6 forbids — widening the mesh so the player cannot
see the edge, lifting it so the character stops intersecting it — are therefore
both guarded. The character is anchored by its feet instead, and the rim colour
makes the true edge legible.

### Geometry layout

Twelve vertices per tessellation row:

| Vertices | Purpose |
| --- | --- |
| 8 | the surface: outer rim, **duplicated** rim boundary, centre stripe pair, **duplicated** rim boundary, outer rim |
| 2 + 2 | the two side walls, top and bottom |
| 2 | the underside |

The rim boundaries are duplicated so the rim is a constant-coloured **band**.
Sharing the vertex — which is what M0 did — made the rim colour interpolate
linearly to the surface colour across the whole 0.9 m of rim, so the edge
marker faded out and only the outermost pixel row carried any contrast: 3% of
luminance across the edge region, measured, for the only hazard in the game.
See `M1_4_A.md` D-32.

**Winding is load-bearing.** Every triangle is wound so its geometric normal
agrees with its vertex normal attribute, and a test checks that for every
triangle in every group. It had been wrong since M0 with two consequences that
hid each other: the `DoubleSide` surface drew but was lit from below by the
hemisphere light's warm ground colour (a brown road from an ivory albedo), and
the `FrontSide` side walls were back-face culled and never drew at all. See
`M1_4_A.md` D-31.

**Vertex colours carry modulation, not colour.** The base colour lives in
exactly one place — the texture — because the material multiplies the two, and
carrying it in both turned pale ivory into mid-tan. See `M1_4_A.md` D-30.

Triangles are emitted **grouped by material**, so one geometry carries three
materials: surface (index 0), sides (1), underside (2). One mesh rather than
three matters because this geometry is rebuilt whenever a chunk enters the
window and there can be seven of them.

The underside is new in M1.4-A. Without it the slab was hollow, and from below
— exactly where the player looks during a fall and from the air during flight —
the road read as a floating paper strip.

### Arc-length UV, and the precision problem that shaped it

§6 asks for "longitudinal UV coordinates based on physical arc length" and
"continuous texture placement across chunks". The obvious implementation,
`v = absoluteStation / tileLength`, satisfies both on paper and fails in
practice because UV attributes are Float32:

| Scheme | Max V | Float32 error, in metres along the road |
| --- | --- | --- |
| absolute station, 8 m tile | 1.25e8 | **64 m** — eight whole tiles |
| chunk-local, 8 m tile | 250 | **0.12 mm** |

So **V is computed from the station local to the chunk**, and continuity across
a boundary holds if and only if the tile length divides the chunk length: chunk
N ends at an integer V, chunk N+1 starts at 0, and under `RepeatWrapping` those
sample the same texel row.

That divisibility is a real constraint on the art, so it is enforced at
construction. `validateRoadUvConfig` throws a `TileLengthError` naming a usable
divisor rather than letting a 7 m tile ship and seam every two kilometres —
500,000 times over the route, and indistinguishable from a texture defect.

V is deliberately **not** wrapped per vertex: wrapping would make the triangle
spanning a tile boundary interpolate backwards from 0.98 to 0.01 and smear the
texture across it. The sampler wraps; the attribute does not.

U is a fraction of the road's width, so a road that widens stretches its
texture laterally rather than revealing untextured space, and the two edges
always land on the same texels.

### Level of detail (§9)

Chunks beyond `lodDistanceChunks` are built with `farMeshSampleStride` instead
of `nearMeshSampleStride`, and a chunk crossing that boundary is rebuilt. §9
forbids "fake decorative roads"; a coarser tessellation of the real road, in
its true world position, with its true width and elevation, is the opposite of
a fake one.

### Measured cost

| Stride | Vertices | Triangles | Geometry bytes |
| --- | --- | --- | --- | 
| 1 | 14,014 | 20,000 | 837 kB |
| 2 | 7,014 | 10,000 | 419 kB |
| 4 | 3,514 | 5,000 | 210 kB |
| 8 | 1,764 | 2,500 | 105 kB |

| Preset | Chunks | Stride near/far | Triangles built | Geometry memory |
| --- | --- | --- | --- | --- |
| low | 4 | 3 / 8 | 22,480 | 0.92 MB |
| medium | 5 | 2 / 6 | 43,320 | 1.77 MB |
| high | 7 | 1 / 4 | 125,000 | 5.11 MB |

Measured in the browser after frustum culling, the triangles actually submitted
are **16,683 / 31,587 / 61,589**. A row costs 856 bytes against M1.3's 528 —
62% more, for the UV attribute, the underside, and the rim band.

---

## 3. The cloud ocean (§7)

§7 lists six candidate techniques and asks for one to be selected. The
evaluation:

| Technique | Verdict |
| --- | --- |
| **Layered cloud textures** | **Chosen.** Depth from parallax between sheets, bounded cost (one draw per sheet), and a sheet is trivially placeable above or below the road. |
| Camera-facing sprites | Thousands of quads for an ocean this size, and they cross the road plane at a shallow angle, producing sorting artefacts exactly where the player must see the edge. |
| Procedural density fields (volumetric) | Visually the right answer and operationally the wrong one: a raymarched field is a per-pixel loop whose cost scales with screen area, and it would be the most expensive thing in a game that must run for hours. |
| **Height-dependent fog** | **Also chosen, and already present** from M1.2. Not an alternative — it is what makes entering the layer gradual. Kept unchanged. |
| Shader-based atmospheric layers | Adopted in the small: the sheets are ordinary meshes, the sky is a shader. |
| Distance-dependent LOD | Adopted as the layer count, owned by the graphics preset. |

So: three stacked, drifting, alpha-cut sheets of seamless golden noise, plus
height fog, plus a shader sky. **Four draw calls at the medium preset.**

**Depth comes from parallax, not opacity.** Each sheet is a different scale of
a differently seeded noise and drifts at a different speed; looking down, the
player sees through the gaps in the top sheet to the ones below, and the gaps
move relative to each other. Merely making the sheets semi-transparent would
read as fog on glass. The top sheet blends normally and deeper sheets blend
additively, because golden cloud lit from above gets brighter where it is
thicker.

Drift is applied to the **texture offset**, not to the mesh — a texture offset
is in tile space, which a floating-origin rebase does not touch. The sheets
follow the camera in XZ, so the ocean has no edge, and the texture offset
compensates for that so the clouds do not slide with the player.

**The cloud surface is an absolute elevation** (−60 m), not an offset below the
road. That is what makes "Snake Way occasionally dips beneath the clouds"
representable at all; it became possible in M1.2 when every formation was made
net-zero in elevation. In practice the layer is only enterable where the road
dips below −60 m — for example station 269,500 m, where the road is at −138 m,
78 m inside the layer.

**Fog, measured:** the far plane ramps from 3,600 m in clear air down over 90 m
of depth, and is floored at **140 m**. The floor is the requirement: the road is
11 m wide and the camera sits 8 m behind and 6 m above, so 140 m of visibility
still shows the road ahead and both of its edges. A fog that closed further
would be a blindfold rather than weather.

**Texture memory:** 0.33 MB at low, 4.00 MB at medium, **21.33 MB at high**.
The high figure is the one to watch; if it proves too much the fix is the
preset, not the artwork.

Nothing here can affect gameplay: `CloudLayers` imports no simulation type, has
no collision, and takes numbers rather than state. The failure boundary is
`fallResetHeightMetres`, measured from the surface the character left.

---

## 4. The sky (§8)

§8 asks whether a shader, a painted texture or a combination is right. The
answer is **both, in layers**:

- A **gradient shader** is the base: lavender zenith, warm pink horizon, and a
  golden band low down where the cloud ocean throws light back up. Costs
  nothing to download, is sharp at every field of view, and responds to
  altitude.
- A **painted horizon band** is requested from the art agent as an *overlay*:
  2048 × 512, tiling around the azimuth, transparent at the top. A gradient
  cannot have painted cloud banks, and those are what would make the sky look
  like Dragon Ball Z rather than like a gradient.

A full equirectangular sky was rejected: at a quality that holds up at this
field of view it would be 4096 × 2048 — about 8 MB against a bundle under
1.6 MB — and it bakes in a fixed horizon height, which is wrong because the
player flies. The band is 1/16 the pixels and leaves the zenith to the shader.

The overlay slot exists and is **empty**. There is no procedural stand-in for
it: inventing a painted horizon would be exactly the substitution §15 forbids.

### Rebase stability

Two independent reasons the sky cannot move when the world origin does:

1. its position is set to the camera's position every frame, so it has no world
   position of its own;
2. the shader colours each fragment by its direction from the dome's centre,
   normalised — and a direction is unchanged by any translation.

The browser test asserts the invariant as a number: the distance between the
dome's centre and the camera must be zero on every frame, including the frames
a rebase lands on. A world-positioned sky would read 2,000 m there.

The dome is drawn first with `depthTest: false` and `renderOrder: -1000`, which
is cheaper and more reliable than trying to keep a 9 km sphere inside a far
plane that the speed-aware camera moves between 4 km and tens of kilometres.

---

## 5. The character (§10)

A Y-axis-billboarded quad carrying a frame from a directional atlas, anchored
by its feet, with its contact shadow drawn separately. Full billboarding is
wrong here — it would make the character appear to roll when the camera rises
over a crest.

### Several atlases, not one

The shape of this was decided by §11's first requested package: four static
directional views plus **one** rear-facing running animation. A single
rectangular (states × directions) atlas cannot express that without asking for
twelve frames nobody drew. So the sprite accepts a *list* of atlases, each
covering the states and directions it actually contains, and resolution happens
in two steps:

1. find an atlas that has the state, walking a fallback chain
   (`brake → run → walk → idle`, `flight → airborne → run → idle`, …);
2. pick the nearest direction **that atlas** supplies.

Running while facing sideways therefore draws the rear run and reports a 45°
direction error, rather than sampling an empty cell. Every substitution is
reported in the HUD; none is hidden.

One atlas per state also matches how artwork arrives: a run cycle can be
integrated while a flight pose is still being drawn.

### The feet anchor

Each quad's geometry is translated so its pivot is the anchor point the
manifest declares. The engine places the pivot on the surface and the artwork
decides where in the frame the feet are. A sprite positioned by its centre
appears to sink or hover the moment the art's proportions change, and the error
is subtle enough to survive review — so it is tested, to one micrometre.

### Playback, bounded — and paced by an anchored curve

**Superseded in M1.4-C2; see ADR-0026.** The run cadence is now a table of six
(speed, frames-per-second) anchors rather than a formula: 30 m/s → 10 FPS
rising to 300 m/s → 16 FPS, interpolated between and held flat outside. A 10×
change in speed buys 1.6× the cadence, which is §12's bound expressed as a
ceiling anchor rather than a separate cap.

Frames per second, not cycles per second, because frames are what the artwork
has: a cycles-per-second figure means something different for a six-frame cycle
than an eight-frame one, and A03 arrived with six where eight were specified.
The frame count is read from atlas metadata every frame and is named nowhere in
the code.

**The phase advances on simulated time, not the wall clock.** `Renderer` derives
`simulatedDeltaSeconds` from the change in simulation tick. This is why pausing
the game freezes the animation and a backgrounded tab accumulates no phase —
structurally, with no special case in either path.

The earlier √speed rule survives for the non-run states and the developer
placeholder atlas. Non-locomotion states use a fixed slow rate, because a
flight pose that flickered faster the quicker you flew would read as a
malfunction. Two pacing models coexisting is deliberate but temporary; it
should collapse when brake, airborne and flight artwork arrives.

### Until artwork exists, this draws nothing

With no atlases the sprite refuses to become visible and the primitive
placeholder in `PlayerView.ts` keeps rendering. A developer-only labelled
atlas (`src/devtools/SampleAtlas.ts`, every frame stamped PLACEHOLDER) goes
through the *production* path, so the pipeline is proved end to end before any
artwork is commissioned. It is in `DEVELOPER_ONLY_MODULES` and six of its
strings are in the production build's forbidden list.

---

## 6. Movement effects (§12)

Three, each independently switchable, and all rendering-only — the module
imports no simulation type and is given numbers:

- **peripheral wind streaks**, parented to the camera so they live in view
  space, fading in from 60 m/s and capped at 0.55 opacity;
- **a flight trail**, a short ribbon behind the character, cleared on a rebase
  because it holds anchor-frame points;
- **a brake marker**, a flat pulse under the feet while actively braking — the
  visual half of the answer M1.2's physics gave to "deceleration is hard to
  judge".

Deliberately absent: motion blur and camera shake. §4 rules both out, and in a
game whose only hazard is an edge the player has to see, anything that smears
or shakes the image is itself a hazard. The streaks occupy an annulus and never
the centre of the screen for the same reason.

---

## 7. The asset pipeline (§15, §16)

Every production texture enters through `AssetLoader`, and the rules are the
same for all of them:

1. **Only what the manifest says is loadable gets loaded.** `missing` and
   `technical-placeholder` are not fetched. A file dropped into
   `public/assets/` without a manifest entry is deliberately ignored.
2. **The delivered file is validated against its specification**, and a
   mismatch is a *reported failure*, not a correction. The engine does not
   resize, recolour, pad or repaint artwork (R13, §16).
3. **A failure is never fatal and never silent.** The renderer keeps its
   technical placeholder, the HUD reports the count, and the reason is recorded
   with the asset id.

`integrationStatus` and `approvalStatus` are separate axes, because artwork can
be integrated and unapproved (during review) or approved and not yet integrated
(right after the owner says yes). Collapsing them would make one of those
states unrepresentable.

Two reporting defects were found and fixed during this milestone; both are in
`M1_4_A.md` §5a.

---

## 8. Graphics presets (§14)

| | low | medium | high |
| --- | --- | --- | --- |
| Cloud sheets | 1 | 3 | 4 |
| Cloud texture | 256 px | 512 px | 1024 px |
| Chunks behind/ahead | 1 / 2 | 1 / 3 | 2 / 4 |
| Stride near/far | 3 / 8 | 2 / 6 | 1 / 4 |
| LOD distance | 1 chunk | 2 chunks | 3 chunks |
| Max pixel ratio | 1 | 1.5 | 2 |
| Antialias | off | on | on |
| Sky dome | off | on | on |
| Effects | off | on | on |

Provisional, and labelled as such: they exist so cost can be measured across a
range, not because the range has been validated on a range of machines. **One
machine has run them.** Medium is the default; choosing automatically from the
hardware would mean guessing from a renderer string.

`F4` cycles them in-game.

---

## 9. What the frame-time figures mean

Measured on this development machine, headless Chromium, medium preset:

| | |
| --- | --- |
| Simulation step, median | **4.9 µs** (0.029% of a 16.7 ms frame) |
| Simulation step, p95 | 11.2 µs |
| Render submission, median | 0.50 ms |
| Render submission, p95 | 0.90 ms |
| Draw calls | 20 |
| Triangles submitted | 31,587 |
| Geometries / textures | 12 / 7 |

**An important caveat, stated because the number is otherwise misleading:**
`renderer.render()` returns once draw commands are *submitted*, not once the
GPU has finished them. The render figures above are therefore CPU cost. The
bridge also records the wall-clock interval between frames, which includes GPU
work and compositing; where the two disagree, the GPU is the bottleneck and the
render figure is the one to distrust. Headless software rendering is also far
slower than a real GPU, so the browser suite's assertions are generous sanity
bounds — they catch a pathology (a per-frame rebuild, a texture regenerated
every frame) rather than enforcing a performance target.

The one unambiguous conclusion: the simulation is a rounding error in the frame
budget. Essentially the whole frame is available to the renderer, which is what
made a rendering milestone safe to attempt.
