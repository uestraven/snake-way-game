# E03 — Ventral Belly Plates: Technical Asset Contract

**Status:** contract complete, ready for the art agent. No artwork produced,
no geometry changed, no assets integrated.

**Inspection basis:** read-only. Geometry and UVs measured from
`src/rendering/RoadMeshBuilder.ts`, config from `src/config/GameConfig.ts`,
rendered values sampled from a live frame (`340-e03-belly-under-raking.png`).

---

## 1. Headline for the art agent

Four things decide this asset, and three of them are counter-intuitive.

1. **The image's X axis is travel along Snake Way. Its Y axis is across the
   belly.** The supplied concepts are **rotated 90° from what the mesh needs**:
   as drawn, their plate separation lines would run *lengthwise* down the
   serpent as stripes, not across it as plates.
2. **The belly is not a flat strip with its own 0–1 mapping.** It is a slice of
   the body's continuous arc-length UV space, running V = 1.53 → 2.79. E03
   therefore **tiles in both axes at 4 m**, exactly like E02, and must be
   seamless in both.
3. **Draw the plate separation lines straight.** The mesh is a semicircular
   body; a straight constant-X line already appears to arc across it. The
   curvature in the mockup is the *mesh's* curvature. Bake it into the texture
   as well and it doubles.
4. **Author it light.** The engine already multiplies the belly by 0.68–0.71
   and gives it no direct sunlight. The concept's baked shading would apply
   the "undersides are darker" idea a second time.

Everything below is the evidence for those four, plus the exact numbers.

---

## 2. Current ventral geometry (§2)

### Implementation

`buildRoadGeometry` in `src/rendering/RoadMeshBuilder.ts` sweeps one
cross-section per longitudinal route sample. `roundedCrossSection` generates a
half-ellipse below the navigable surface, parameterised θ = 0…π, with
accumulated `arcLength` on every point.

Each quad is assigned to the **flank** group or the **ventral** group by where
its *arc midpoint* falls. No vertices are split, so the two regions share
their vertices and their UVs — this matters for §5.

### Material groups

| Index | Region | Material | Index range (chunk 0, high) |
| --- | --- | --- | --- |
| 0 | navigable surface | `road-surface`, E01, `DoubleSide` | 0 – 42,000 |
| 1 | flanks | `road-side`, E02, `FrontSide` | 42,000 – 323,352 |
| 2 | **ventral belly** | `road-underside`, **E03**, `FrontSide` | 323,352 – 407,352 |

### Dimensions

Road width is **fixed at 11 m** (`route.roadWidthMetres`; no half-width
provider is installed), so every figure below is constant along the whole
route — see "variation" at the end of this section.

| Quantity | Value |
| --- | --- |
| Road width / half-width | 11 m / 5.5 m |
| `bodyDepthFraction` | 0.5, **of full width** |
| Body depth | 0.5 × 11 = **5.5 m** (cap `bodyMaximumDepthMetres` 12 m not reached) |
| Cross-section | half-ellipse with semi-axes 5.5 m and 5.5 m — i.e. **a semicircle of radius 5.5 m** |
| Total cross-section arc | **17.276 m** (π × 5.5 = 17.279 exact; the mesh polyline is 0.02% short at the high preset) |
| `ventralArcFraction` | 0.3, centred on the lowest point |
| **Ventral arc length** | **5.183 m** |
| Ventral band subtends | 0.3 × π = 0.942 rad = **54°** |
| Ventral lateral extent | **±2.43 m** (chord 4.87 m) |
| Ventral depth below surface | **4.93 – 5.50 m** |
| Ventral quads per longitudinal row | 4 / 10 / 14 (low / medium / high) |

### Flank-to-belly transition boundary

| | arc length | V | vertex shade |
| --- | --- | --- | --- |
| Theoretical band edge | 6.046 m / 11.230 m | 1.5116 / 2.8073 | — |
| **Actual drawn edge** | 6.118 m / 11.157 m | **1.5296 / 2.7893** | **0.713 both ends** |

The drawn edge sits slightly inside the theoretical one because group
membership is decided per *quad midpoint*, so the quad straddling the boundary
goes to whichever side its centre falls on.

**The vertex shade is continuous at 0.713 across the boundary.** The engine's
own depth shading does not jump there; the only discontinuity is which texture
is sampled.

### Existing placeholder

| | |
| --- | --- |
| Manifest entry | `road-underside`, `art/snake-way-underside.png`, 512×512, `technical-placeholder`, **not submitted** |
| File on disk | **does not exist** — the procedural fallback is used |
| Fallback | `createUndersideTexture` — a flat fill of `undersideColour` = `0x40334f` with 18%-opacity black speckle, 128 px |
| Its own comment | *"deep shadow, almost featureless, because nothing lights it"* |

That placeholder was authored for a flat slab underside that was never meant
to be seen. It is why the belly currently reads as a near-black void
(`340-e03-belly-under-raking.png`), and that darkness is **mostly its own
albedo, not a lighting fault** — see §6.

### Near and distant LOD

| Preset | `bodySegments` (near) | `farBodySegments` | Ventral quads/row, near |
| --- | --- | --- | --- |
| low | 8 | 4 | 4 |
| medium | 16 | 6 | 10 |
| high | 24 | 8 | 14 |

Coarsening the cross-section slightly shortens the polyline approximation of
the arc, which **moves the ventral band's V window**: the band begins at
V = 1.5095 at 8 segments and V = 1.5116 at 24. That is a 0.002-tile shift —
**8 mm of texture** — so it is visually irrelevant, but it is why no fixed
region of E03 can be designated as "the transition strip" (§5).

Longitudinal tessellation is unchanged by the belly: the ventral band uses the
same longitudinal rows as the surface and flanks.

### Variation along the route

**None at present.** Width is a constant 11 m, so depth, arc and the ventral
band are constant.

**Forward risk, stated because it is cheap to state now and expensive to
discover later:** depth is derived as `halfWidth × 2 × 0.5`, so it scales
with width. If a future milestone introduces a variable road width, the total
arc scales with it and — because V is arc divided by a *fixed* 4 m — the
ventral band's V window would **slide along the texture** rather than stay put.
E03 should therefore carry no content that depends on sitting at a particular
V.

---

## 3. The E03 UV contract (§3)

### Axis assignment

The body's vertices are emitted as:

```
u = localStationMetres / sideTileLengthMetres      // 4 m
v = crossSectionArcLength / sideTileLengthMetres   // 4 m
```

| Axis | Meaning | Divisor | Physical |
| --- | --- | --- | --- |
| **U** (image X) | **longitudinal travel along Snake Way** | 4 m | route arc length |
| **V** (image Y) | **transverse distance across the belly** | 4 m | cross-section arc length |

Both axes divide by the same 4 m, so **texels are square** — one texture unit
is 4 m in either direction. This is the same parameterisation E02 uses; the
ventral group is a *slice of the same UV space*, not a space of its own.

> **Note for the artist.** This is the opposite convention from E01, the top
> surface, where U is lateral and V is longitudinal. Do not copy E01's
> orientation.

### Is the transverse axis stretched across the band?

**No.** This is the single most important finding.

V runs **1.5296 → 2.7893** across the ventral band — a span of **1.2597 tiles**,
crossing the tile boundary at V = 2.0. The band is 5.18 m of arc sampled from a
texture that repeats every 4 m.

Consequences:

- E03 must be **seamless in V as well as U**.
- A plate cannot be authored as "one plate spans the belly". Any large-scale
  structure along V would be cut and restarted mid-belly at V = 2.0.
- Therefore: **the plate rhythm lives entirely in U. V carries only gentle,
  seamless, low-contrast shading.**

That is also physically correct. A real belly scute is broad and uniform
*across* its width; its structure is the transverse separation lines between
successive plates, and those are lines of constant U.

### Longitudinal repeat across chunks

**Continuous, no seam.** Chunk length is 2,000 m and the repeat is 4 m:
2000 / 4 = **500 whole tiles per chunk**. `validateRoadUvConfig` enforces that
the tile length divides the chunk length at construction, so this cannot
silently regress. U is computed from the chunk-local station, so chunk *N* ends
at U = 500.0 and chunk *N+1* begins at U = 0.0 — the same point in the tile.

### Do UVs follow physical surface distance?

**Yes, on both axes.** V is accumulated cross-section **arc length**, not a
projected height — deliberately, because on a curved body the straight-line
drop from lip to belly is shorter than the path over the shoulder, and using
the projection is what compresses a pattern around the shoulders. U is route
arc length.

### Do curvature and body depth distort the proportions?

Measured, and the answer is **no, negligibly**.

- **Horizontal curvature.** U comes from the *centreline* station, so geometry
  off the centreline is slightly stretched on the outside of a bend. The
  tightest radius anywhere on the route is **685 m** (`npm run
  report:geometry`). At the ventral band's ±2.43 m lateral extent that is
  **±0.35%**; at the body's widest point, ±0.80%.
- **Body depth.** Constant at 5.5 m (see §2). Since depth equals the
  half-width, the cross-section is a true semicircle and the arc is evenly
  distributed — there is no pinching at the shoulders to compensate for.
- **Vertical grade.** Affects the body's orientation, not its cross-section.

### Would the concept's curved separation lines over-curve? — **Yes**

This is §3's last question and the answer is unambiguous.

The mesh already supplies the curvature. A **straight** line of constant U
wraps around a 54°, 5.5 m-radius arc and, seen from any oblique angle, reads as
the arc visible in `docs/art/source/E03/rounded-underside-mockup.png`. The apparent curve in that
mockup is **projection, not drawing**.

Author the separation lines with baked curvature as well and the two compound:
the plates would read as exaggerated, double-curved, and would visibly
disagree with the silhouette at the band edges.

**Instruction: plate separation lines are straight and run top-to-bottom in
the image (constant U, full height).**

### Labelled UV diagram

```
                        E03 TEXTURE SPACE  (one tile = 4 m x 4 m)

        U = 0                                                        U = 1
        |<------------------ 4.000 m of travel ---------------------->|
   V=0  +-------------+-------------+-------------+-------------+      --+
        |             |             |             |             |        |
        |   plate 1   |   plate 2   |   plate 3   |   plate 4   |        |
        |             |             |             |             |        |
        |  <-1.000 m->|             |             |             |     4.000 m
        |             |             |             |             |      of arc
        |             |             |             |             |     across
        |             |             |             |             |     the belly
        |             |             |             |             |        |
   V=1  +-------------+-------------+-------------+-------------+      --+
         ^             ^
         |             separation line: STRAIGHT, constant U, full height
         seamless at U=0/U=1          (the mesh supplies the apparent arc)

        Seamless in V as well: V=0 must match V=1.


                WHERE THE MESH SAMPLES IT  (one cross-section)

                      road surface (E01)
        ============================================   <- navigable, 11 m
       /                                            \
      |  V=0.00  road lip, arc 0 m                    |
      |     :                                         |
      |   E02 FLANK                        E02 FLANK  |      semicircle,
      |     :                                         |      radius 5.5 m
       \  V=1.5296  arc 6.118 m  <- boundary          /       arc 17.276 m
         \      vertex shade 0.713                  /
           \                                      /
             \      >>> E03 VENTRAL BAND <<<    /          54 deg of arc
               \    V 1.5296 ... 2.7893       /            5.183 m long
                 \  = 1.2597 tiles          /              +/- 2.43 m lateral
                   \   (crosses V=2.0)    /                4.93-5.50 m deep
                     \__________________/
                        lowest point, V = 2.1595
                        arc 8.638 m, drop 5.50 m

        NOTE: V does NOT reset to 0 at the band edge. The belly is a slice
        of the body's continuous arc-length V, shared with E02.
```

---

## 4. Production texture specification (§4)

The previously proposed 512×512 is **confirmed suitable, but for a different
reason than it was originally chosen** — the old entry assumed a flat slab
underside on a 16 m tile (`undersideTileLengthMetres`), and that mapping is
**no longer used by the rounded body at all**. 512×512 is correct because it
gives exact texel parity with E02 on a 4 m tile.

| Property | Specification | Why |
| --- | --- | --- |
| **Filename** | `snake-way-underside.png` | the manifest id `road-underside` already points here; do not rename |
| **Pixel dimensions** | **512 × 512** | 4 m tile at 128 px/m — exact parity with E02 |
| **Aspect ratio** | **1:1** | both axes are 4 m; a non-square image would stretch |
| **Colour space** | **sRGB**, with an embedded `iCCP` profile | loader sets `SRGBColorSpace` from the manifest |
| **Format** | **RGB, 8-bit** — no alpha | the belly is opaque; E02 is RGB; alpha would waste 25% |
| **Longitudinal repeat** | **4.000 m** | fixed by `sideTileLengthMetres`, shared with the body |
| **Transverse repeat** | **4.000 m** | same divisor; the band shows 1.26 of them |
| **Belly plates per repeat** | **4** | see below |
| **Physical plate spacing** | **1.000 m** | see below |
| **Transverse mapping** | tiling, **not** stretched to the band | §3 |
| **Seamless edges** | **all four** — U=0↔U=1 *and* V=0↔V=1 | the band crosses V=2.0 |
| **Texture filtering** | `LinearFilter` magnification, `LinearMipmapLinearFilter` minification | loader default for non-atlas textures |
| **Mipmaps** | **generated** (`generateMipmaps = true`) | automatic; requires power-of-two, which 512 is |
| **Anisotropic filtering** | requested **1 / 4 / 8** by preset, clamped to hardware | the belly is seen at a very shallow angle during a fall, the worst case for isotropic filtering |
| **Wrapping** | `RepeatWrapping` on both axes (`tiling: "repeat-both"`) | already the manifest value |
| **Target texel density** | **128 px/m** | identical to E02 |

### Plate spacing: why 1.000 m

Grounded on a measurement of E02 rather than taste. A DFT of E02's luminance
profile gives its dominant periods:

| E02 axis | Physical | Dominant period | Harmonic |
| --- | --- | --- | --- |
| image X = longitudinal | 4 m | **0.800 m** | 0.571 m |
| image Y = transverse arc | 4 m | **1.000 m** | 0.500 m (the row stagger) |

So the flank scales are roughly **0.8 m along × 1.0 m across**.

**1.000 m** for the belly plates:

- divides 4 m exactly — **4 plates per tile**, which is required for the
  seamless U edge;
- 25% broader than the flank scale's longitudinal pitch, which is the correct
  relationship — ventral scutes are broader than flank scales;
- matches the flank's *transverse* pitch exactly, so the two patterns share a
  rhythm where they meet;
- gives **128 px per plate** at 128 px/m — ample for a soft shaded band with a
  crisp separation line.

Acceptable alternatives, if the owner wants a different read — both also divide
4 m exactly, which is the only hard constraint:

| Option | Plates per tile | Character |
| --- | --- | --- |
| 0.800 m | 5 | exact pitch parity with the flank scales; busier |
| **1.000 m** | **4** | **recommended** |
| 2.000 m | 2 | bolder, more reptilian-monumental; 256 px per plate |

Do **not** choose a spacing that fails to divide 4 m. 1.5 m, for instance,
would seam visibly every 4 m along the entire million kilometres.

---

## 5. Flank-to-belly transition (§5)

### The constraint, stated precisely

The flank and ventral groups **share their vertices and their UVs**. There is
no UV discontinuity and no vertex split. The vertex shade is **continuous at
0.713**. So the transition is purely a question of whether the two *textures*
agree at the V where they meet.

They meet at **V = 1.5296 and V = 2.7893** — fractional positions **0.5296 and
0.7893** within the tile. Both are **interior to the tile, not at its edge**,
and both **shift slightly with the graphics preset** (§2, LOD).

### What that rules out

- **A dedicated transition band at the texture's V edges does not work.** The
  seam does not fall at V = 0 or V = 1; it falls at 0.53 and 0.79, and it
  moves. Any fixed strip of the image designated "the transition" would land
  in the wrong place.
- **A dedicated material boundary is not needed and would cost more than it
  buys.** It would require a third material group and splitting the shared
  vertices, for a transition the geometry currently makes seamless.

### What is required

**Closely matched edge coloration across the whole V range** — the only
robust answer, because the seam's position is not fixed.

E02's measured values at exactly the two V positions where they meet:

| Position | Measured E02 colour | Luminance |
| --- | --- | --- |
| whole tile mean | `#9eaab6` (158, 170, 182) | 168.1 |
| **V frac 0.5296** (lower boundary) | **`#a2adba`** (162, 173, 186) | **172.0** |
| **V frac 0.7893** (upper boundary) | **`#a1acb9`** (161, 172, 185) | **170.6** |

Helpfully, **E02 is nearly uniform in V** — 172.0 versus 170.6 at the two
boundaries, a 1.4-unit difference. So there is a single target rather than two.

**Requirement: E03's mean colour, measured across its full V range, must sit
within about ±6 luminance units of `#a2adba` (lum 171), with hue in the same
blue-grey family.** Satisfy that and the material change is invisible wherever
the boundary falls, at any preset, now or after a width change.

For reference, the supplied concept is currently **outside** that window:

| Asset | Mean | Luminance | vs. target |
| --- | --- | --- | --- |
| E02 (target) | `#a2adba` | 171 | — |
| `docs/art/source/E03/belly-plates-repeat-concept.png` | `#879eb4` | 153.9 | **−17, and more saturated** |
| `docs/art/source/E03/belly-plates-concept.png` | `#8ea4b9` | 160.3 | **−11** |

The concept needs lifting by roughly 10–17 luminance units and desaturating
slightly to meet the flank. That is a small adjustment and it is the
difference between an invisible transition and an obvious one.

---

## 6. Lighting considerations (§6)

**Yes, there is a real risk of excessive darkening, and the concept as supplied
would compound it.** Global lighting is unchanged, as instructed.

### What is certain, measured or read from source

| Fact | Value | Source |
| --- | --- | --- |
| Vertex shade multiplied into E03 | **0.680 – 0.713** | measured from the colour attribute |
| Vertex shade on the flank (E02) | 0.713 – 1.000 | same |
| Sun | `DirectionalLight(0xfff3dc, 1.5)` at **(220, 400, −160)** — *above* | `Renderer.ts` |
| **Direct sun reaching the belly** | **none.** A downward normal has N·L ≤ 0 | geometry of the above |
| Belly's only light | hemisphere **ground** term (`0xd9d3c6` at 1.7) + `AmbientLight(0xffffff, 0.3)` | `Renderer.ts` |
| Rendered belly vs flank, live frame | **lum 54.8 vs 105.3 — ratio 0.52** | sampled from `340-e03-belly-under-raking.png` |
| Placeholder albedo | `0x40334f`, lum 58 — **0.35× E02's 168** | `GameConfig.ts`, `TexturePatterns.ts` |

### Reading those honestly

The belly currently renders near-black, but **most of that is the
placeholder's own colour, not the lighting.** The placeholder is a flat
`0x40334f` fill whose own comment says it is "deep shadow, almost featureless,
because nothing lights it" — it was authored for a slab underside nobody was
meant to see. Replacing it with a texture at E02's brightness will lighten the
underside substantially, and the owner should expect that.

I am **not** quoting a precise lighting-attenuation factor. Comparing sRGB
byte luminances across surfaces with different normals conflates gamma with
illumination, and my modelled estimate disagreed with the measured 0.52 ratio
by about 2× — which is a reason to report the measurement and the certain
multipliers rather than a number I cannot stand behind.

### The requirement

The engine already does the "undersides are darker" work twice over: a
**0.68–0.71 albedo multiplier** and **no sun**. The concept's soft baked
shading and darker separation bands would apply the same idea a third time.

1. **Author E03's plate mid-tone at or slightly above E02's mean — luminance
   168–175, around `#9eaab6` to `#a6b2be`.** Do not pre-darken it for being
   an underside.
2. **Keep the separation bands shallow: no darker than ~0.85× the plate
   mid-tone** (so ≥ lum 145 if the mid-tone is 171). The concept's bands reach
   lum 76, which after a 0.68 multiplier and no sun would read as black
   grooves.
3. **Avoid baked directional shading** — no implied highlight or occlusion
   gradient across the plate. The hemisphere term and the vertex shade already
   vary with depth; a baked gradient would fight them and would be wrong
   whenever the body is banked.
4. **Keep total contrast low.** E02's own range is lum 90–204 across the whole
   tile; E03 should be narrower than that, not wider.

### The lever, flagged not pulled

If after playtesting the belly still reads too dark with a correctly-authored
E03, the right adjustment is **`presentation.sideWallBaseShade`** (currently
0.68), not a brighter texture and not a lighting change. Raising it lightens
the whole lower body consistently. That is an owner decision and out of scope
here.

---

## 7. Specification to hand to the art agent

> **E03 — Snake Way ventral belly plates**
>
> `snake-way-underside.png` — **512 × 512**, 8-bit **RGB** PNG, **sRGB** with
> an embedded profile, no alpha.
>
> **One tile is 4.000 m × 4.000 m of serpent belly** (128 px/m).
>
> - **Image X = travel along Snake Way. Image Y = across the belly.**
>   This is the opposite of the top-surface texture. The supplied concepts are
>   rotated 90° from this and must be re-oriented.
> - **Four transverse belly plates per tile, 1.000 m apart**, their separation
>   lines **straight, vertical in the image, full height**.
> - **Do not draw curved separation lines.** The body is a semicircle of
>   radius 5.5 m and the belly spans 54° of it; a straight line already reads
>   as the arc seen in the mockup. Baked curvature would double it.
> - **Seamless on all four edges.** X=0 must meet X=1 *and* Y=0 must meet
>   Y=1. The vertical seam matters as much as the horizontal one: the mesh
>   samples Y from 1.53 to 2.79 and crosses a tile boundary mid-belly.
> - **Y carries no large-scale structure** — only gentle, seamless,
>   low-contrast shading. Anything large along Y is cut and restarted
>   mid-belly. The plate rhythm lives entirely in X.
> - **Mid-tone: luminance 168–175, around `#9eaab6`–`#a6b2be`**, blue-grey, to
>   match the flank texture it meets (`#a2adba`, lum 171). Match this closely:
>   the two textures share vertices and UVs, so any mismatch shows as a seam.
> - **Separation bands no darker than 0.85× the mid-tone** (≥ lum 145).
> - **No baked directional shading, highlights or occlusion.** The engine
>   already multiplies the belly by 0.68–0.71 and gives it no direct sunlight;
>   painted shading would be applied on top of that and would be wrong when
>   the body banks.
> - Keep the total range inside luminance 140–200 — narrower than the flank
>   texture's 90–204.
> - Hand-painted cel character to match E01 and E02. No photographic texture,
>   no normal or roughness map (the material is `MeshStandardMaterial` with a
>   colour map only, roughness 1, metalness 0).

---

## 8. Handoff summary

| Item | Where |
| --- | --- |
| Geometry findings | §2 |
| Labelled UV diagram | §3 |
| Production texture specification | §4 |
| Recommended plate spacing | §4 — **1.000 m, 4 per tile**, measured against E02 |
| Seamless repetition requirements | §3, §4 — **all four edges**, 4 m both axes |
| Flank-to-belly transition | §5 — matched coloration to `#a2adba`; no extra material, no edge band |
| Lighting considerations | §6 — author light; 0.68–0.71 multiplier and no sun |
| Art-agent specification | §7 |
| Evidence | `340-e03-belly-under.png`, `340-e03-belly-under-raking.png` |

### Open points for the owner

1. **Plate spacing** — 1.000 m recommended; 0.800 m and 2.000 m are the
   viable alternatives. Anything not dividing 4 m is unavailable.
2. **The concepts must be re-oriented 90°** and lifted 10–17 luminance units
   to meet the flank. Worth confirming before the art agent spends effort.
3. **`sideWallBaseShade` (0.68)** is the lever if the belly still reads too
   dark with a correct E03. Not changed here.
4. **`undersideTileLengthMetres` (16 m) and `undersideWidthRepeats` are now
   dead config** — the rounded body ignores them entirely. Harmless, but
   misleading to anyone reading the config; worth removing in a future tidy.

Nothing in this document changes geometry, gameplay, world generation, the
approved assets or the lighting. No artwork was produced or modified.
