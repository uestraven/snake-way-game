# Environment Asset Specification

**Milestone:** M1.4-A §6, §7, §8, §15
**For:** the art agent (ChatGPT)
**From:** Claude Code (engineering agent)
**Status:** specification complete. Four of these have a **labelled technical
placeholder** in the engine today; one does not exist at all. **None is
production artwork, none is approved.**

The engine generates procedural stand-ins for the road and cloud textures so
the pipeline could be built and profiled before artwork existed. They are flat
ivory with imperceptible grain, outlined scales, and value noise — structurally
correct and completely characterless. Replacing them is what this document is
for.

Every texture below is loaded only if its manifest entry says `supplied` or
`integrated`, is checked against the dimensions here, and is **never** resized
or recoloured by the engine (§16, R13).

---

## 1. The seamless-tiling rule, which applies to all of these

Every environment texture tiles, and a tiling texture whose edges do not match
produces a seam at **every repeat**. The road surface repeats every 8 m over a
1,000,000 km route: that is 125 million repeats. A visible seam is therefore
not a small defect.

Two consequences:

- **Both axes must be seamless** unless stated otherwise. The engine verifies
  its own procedural patterns arithmetically (`PatternMath.isSeamless`); please
  verify delivered artwork by offsetting it by half and checking for a cross.
- **No large-scale structure.** One repeat will be visible dozens of times at
  once, at a shallow angle. Variation should live at high frequency. A single
  distinctive blotch becomes a wallpaper pattern.

**Power-of-two dimensions are mandatory** for tiling textures. WebGL cannot
mipmap a non-power-of-two repeating texture, and an unmipmapped road at this
camera angle shimmers violently. The engine rejects non-power-of-two tiling
assets at manifest validation.

---

## 2. `road-surface` — 1024 × 1024, PNG, sRGB, opaque

**One repeat covers 8 m along the road and the full road width (11 m).**

The pale ivory walking surface of Snake Way. This is the single largest area of
colour in the game and the player stares down the length of it for the entire
journey.

Requirements:

1. Seamless in both axes.
2. **Pale ivory overall** (`#E9D9B9` is the working reference). The road must
   still read as near-white against a lavender sky at three kilometres.
3. **No lane markings, no centre line, no directional features.** The engine
   draws a dashed centre stripe and a bright rim along each physical edge as
   *geometry*, multiplied over this texture. A painted stripe would double
   them.
4. **No strong repeating landmark**, per §1.
5. Variation at high frequency: fine stone grain, subtle tonal mottling. Think
   of a painted background's texture, not a photograph of flagstones.
6. Matte. The engine's roughness is 0.95 and there is no specular highlight to
   catch.

What this texture is for, mechanically: a flat single-colour road at a shallow
angle gives the player **no sense of speed**. That was observed in M0.2 and is
why the technical material has tonal banding at all. The artwork should carry
that job: enough surface detail to track motion against.

---

## 3. `road-scales` — 512 × 512, PNG, sRGB, opaque

**One repeat covers 4 m along the road and the full height of the slab.**

Both side walls. This is where Snake Way reads as a serpent, and it is what the
player sees across a gap, during a fall, and whenever the road curves away.

Requirements:

1. **Seamless horizontally.** Vertically the two edges differ by design: the
   top edge is the road's lip, the bottom is in deep shadow.
2. **Overlapping scales in rows offset by half a scale.** At 4 m per repeat and
   roughly 1 m per scale, that is about four scales across one repeat, in about
   four rows.
3. **Darker toward the bottom.** The lip must stay the lightest part of the
   *wall* — the lip is the edge the player must see. Note that the lip is still
   darker than the ivory road surface above it: the edge reads as the
   high-contrast line where the two meet.
4. No eyes, no face, no body segmentation. See `ART_DIRECTION.md` §6: the
   player is mid-serpent.
5. Working colours: `#B3A080` base, detail slightly darker, deep shadow toward
   `#40334F`.

The engine's procedural stand-in draws exactly this layout
(`PatternMath.scaleRow`), so the delivered artwork can be compared against it
directly for scale and alignment.

---

## 4. `road-underside` — 512 × 512, PNG, sRGB, opaque

**One repeat covers 16 m along the road and the full road width.**

New in M1.4-A: before it, the slab was hollow and read as a floating paper
strip from below. The player sees this during every fall and from the air
during flight.

Requirements:

1. Seamless in both axes.
2. **Very dark and very low contrast** — it should read as shadowed mass, not
   as detail. Nothing lights it.
3. The scale pattern may continue from `road-scales`, flattened and far less
   distinct.
4. Working colour: `#40334F`.

A coarser repeat (16 m) than the sides because it is seen at an oblique angle
and at distance; fine detail there is wasted bytes.

---

## 5. `cloud-sheet` — 1024 × 1024, PNG, sRGB, **with alpha**

**One repeat covers 900 m square at the top sheet; deeper sheets scale it up by
1.6× each.**

The golden cloud ocean. Three sheets of this texture are stacked at different
scales and drift at different speeds, and the parallax between them is what
reads as volume.

**The alpha channel is the point.** Requirements, in order of importance:

1. **Roughly 35–45% of the texture must be fully transparent, in large
   connected gaps.** The gaps are what the sheets below show through. An opaque
   cloud texture makes three stacked sheets look like three floors, and the
   whole technique collapses.
2. Seamless in both axes.
3. **Soft edges on the gaps.** A hard alpha edge reads as torn paper.
4. Golden highlights on the cloud tops (`#FFE4A0`), warmer shadow in the
   hollows (`#D5A35D`). Denser cloud is brighter: the sun is above.
5. No single dominant cloud shape, per §1 — one repeat covers 900 m and will be
   on screen many times at once.

Cost note: at the **high** preset four sheets of a 1024 px texture is 21.3 MB
of texture memory (measured — `docs/evidence/visual-cost.txt` §3). That is the
figure to watch. If it proves too much the fix is the preset, not the artwork.

---

## 6. `sky-horizon-band` — 2048 × 512, PNG, sRGB, **with alpha**

**Tiles around the full 360° of azimuth. Clamped vertically.**

Composited over the gradient sky shader at the horizon only. Nothing exists for
this slot today — the sky is currently a pure gradient, which gets the colours
right and cannot have painted cloud banks.

Requirements:

1. **Seamless horizontally**: the left edge must meet the right, because it
   wraps the entire horizon.
2. **Transparent at the top, fading in toward the bottom.** The band must blend
   into the shader's gradient with no visible upper edge. The engine samples it
   over a vertical range centred on the horizon line.
3. Distant cloud banks and haze only. **No sun, no moon, no stars** — there is
   no day/night cycle (§8).
4. Warm pink at the horizon line (`#D9A7BF`), moving to gold low down
   (`#FFE4A0`).

Why a band and not a full sky: a full equirectangular sky at a quality that
holds up at this field of view would be 4096 × 2048 — about 8 MB on a bundle
currently under 1.6 MB — and it would bake in a fixed horizon height, which is
wrong because the player flies. This band is 1/16 the pixels, tiles, and leaves
the zenith to the shader.

---

## 7. `ui-journey-frame` — not requested

Listed in the manifest for completeness and marked `missing`. §13 forbids
producing final UI artwork in M1.4-A, and the HUD's own layout has to be
approved before its frame is drawn. Do not draw this yet.

---

## 8. Delivery

```
public/assets/art/snake-way-surface.png
public/assets/art/snake-way-scales.png
public/assets/art/snake-way-underside.png
public/assets/art/golden-cloud-sheet.png
public/assets/art/sky-horizon-band.png
```

Then set that asset's `integrationStatus` to `"supplied"` in
`public/assets/production-assets.json`.

Partial delivery is fine and expected: the engine installs each slot
independently and keeps its technical placeholder for the others. A surface
without scales will render correctly.

## 9. How to see it in place

```bash
npm run dev          # http://127.0.0.1:5173
```

Then, in the game: `F2` shows the technical readout, including a
`production assets` row with the manifest's status counts and a `graphics` row
with texture memory. `F4` cycles the graphics preset. `F3` hides the HUD so the
scene can be judged on its own.

The UV test pattern — a labelled checkerboard that makes texture orientation,
aspect and tiling phase visible — can be switched on from the developer
console: `window.__snakeWay.setRoadTestPattern(true)`. It is the quickest way
to see whether a delivered texture's orientation matches what the engine
expects.
