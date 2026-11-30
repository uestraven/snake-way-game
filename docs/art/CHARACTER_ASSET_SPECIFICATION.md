# Character Asset Specification

**Milestone:** M1.4-A §11
**For:** the art agent (ChatGPT)
**From:** Claude Code (engineering agent)
**Status:** A02 **delivered and integrated**, awaiting the owner's visual
approval. A03 is specified below and **not requested** until that approval.

**Amended after A02 (M1.4-C1).** Three things the first delivery taught, now
requirements rather than assumptions:

1. **State the body height explicitly, excluding the halo.** A02 was asked for
   "character height 0.72 of frame" and delivered 228 occupied pixels of which
   the halo is ~9. The engine now measures feet-to-hair-tip separately
   (218.25 px, 0.8525 of the frame) because the two are different numbers and
   only one of them is the character. Every future atlas must declare both.
2. **Bake the halo, consistently.** The engine draws no halo of its own, so an
   atlas without one would put a haloless Goku next to a haloed one.
3. **The camera's line of sight to the character is 35°, not the 15° this
   document asked for**, and a vertical billboard at that angle is
   foreshortened by 18%. Measured, not estimated. See the note below; the
   discrepancy is mine, not the art agent's.

This is the exact technical contract for Goku's sprite artwork. Everything in
it is enforced by the engine: a file that disagrees with this document is
reported as a mismatch and **not** loaded, and the engine does not resize,
recolour, pad or repaint artwork to make it fit (§16, R13).

---

## 1. The first requested package — and only this

§11 limits the first request to three items, and this is the whole request:

| # | Asset id | What it is | Status |
| --- | --- | --- | --- |
| 1 | `character-master-reference` | One master reference sheet. Never loaded by the engine. | delivered with A02 |
| 2 | `character-idle-directions` | Four static directional views, standing. | **delivered, integrated, awaiting approval** |
| 3 | `character-run-rear` | One running animation, seen from behind. | **not requested yet** |

**A note on how many directions are worth drawing.** M1.4-C1 measured how far
the angle between Goku's heading and the camera actually departs from the rear
view during play: **19.9° on the ground, 9.6° in flight, never once crossing
the 22.5° boundary at which a different view is selected.** The production
camera follows the character's heading, so the rear view is drawn essentially
always and the front view cannot be reached by playing at all. Additional
*directions* therefore buy very little; additional *animation* on the rear view
buys everything. That is why A03 is one rear-facing cycle.

**Please do not draw anything else yet.** The manifest lists four further
atlases (`character-run-directions`, `character-airborne`,
`character-flight`, `character-brake`) so the eventual shape of the work is
visible, and they are marked `missing` and unrequested on purpose: §11 forbids
commissioning hundreds of frames before this sample is integrated and
approved. The engine already renders every movement state from these three
items alone (see §6 below).

---

## 2. Geometry common to every atlas

| Property | Value | Why |
| --- | --- | --- |
| Frame size | **256 × 256 px** | The character is about 10% of a 900 px-tall frame at the default camera, so 256 px is already generous; it holds up when the camera comes close at low speed. |
| Character height in frame | **0.72** of frame height | The engine divides by this to size the quad, so the drawn character comes out exactly 1.75 m tall in world terms. |
| Feet anchor | **(0.50, 0.94)** | Fraction of the frame, measured from the **top-left**. The engine places THIS POINT on the road surface. |
| Margin | **2 px fully transparent inside every frame edge** | Stops a neighbouring frame bleeding in under texture filtering. |
| Gutters between frames | **none** | The engine computes frame offsets as exact fractions; a gutter would shift every frame. |
| Background | fully transparent | |
| Alpha | **hard edge** | The engine cuts at alpha 0.5. A soft 20-pixel feather will be clipped to a hard edge anyway, and will look chewed. |
| Baked shadow | **none** | The engine draws a separate contact shadow on the road. |
| Format | PNG, 8-bit RGBA, sRGB | |
| Camera depression | **see the note below** | This originally said 15°, which does NOT match the game camera. |

### The camera angle, measured rather than assumed

This specification asked A02 for frames drawn at a **15°** depression. The
gameplay camera's geometry, computed from its configuration and then checked
against a screenshot:

| | |
| --- | --- |
| Camera position, above the character | **39.1°** |
| **Line of sight to the character's mid-height** | **35.1°** |
| View axis depression (it aims at a look-ahead point, which flattens it) | 17.3° |
| Vertical foreshortening of a vertical billboard at 35.1° | **cos = 0.818** |

So two separate things follow, and they are easy to conflate:

1. **The drawn perspective is for a shallower view than the scene has.** Goku
   is drawn as though seen from 15° above and the scene is seen from 35°.
2. **He is foreshortened by 18%**, because Y-axis billboarding keeps the quad
   vertical while the camera looks down at it. Measured on screenshot 61: he is
   **133 px** tall on a 900 px viewport where an unforeshortened object of his
   world height at that distance would be **155 px**.

Neither is resolved here, because resolving them is the owner's call between:
change the production camera (a gameplay decision), raise `quadHeightScale` to
about 1.2 to cancel the foreshortening (a one-line visual change), draw future
artwork at the steeper angle (which would then not match A02), or accept it.

**A03 should not be drawn until that is decided**, because a run cycle drawn at
the wrong angle is eight frames of rework rather than one.

**The feet anchor is the single most important number here.** Get it wrong and
the character hovers above the road or sinks into it — a defect subtle enough
to survive review and obvious enough to ruin the game. If a pose genuinely
needs the feet elsewhere in the frame (a jump, a flight pose), keep the anchor
at (0.50, 0.94) anyway: it is the character's reference point, not a contact
point, and every atlas must share it so switching between them does not make
the character jump.

## 3. Direction convention

This is the part most likely to be misread, so it is stated three ways.

- **0° is the character seen from directly BEHIND** — the back of the head. It
  is the dominant view and the frame that must be perfect.
- **Positive angles turn the character to its own LEFT.** So +45° shows the
  character having turned left away from the camera: you see its back and a
  little of its right side.
- 180° is the character seen from the FRONT, face toward the camera.

In engine terms, under the frame convention in `src/world/Frames.ts`,
increasing yaw is a left turn, and the sprite angle is the signed angle from
the camera's view direction to the character's facing.

`character-idle-directions` supplies, **in this row order, top to bottom**:

| Row | Angle | View |
| --- | --- | --- |
| 0 | 0° | from behind |
| 1 | +45° | three-quarter rear, turned to its left |
| 2 | −45° | three-quarter rear, turned to its right |
| 3 | 180° | from the front |

With only four views the worst-case direction error is **67.5°** (halfway
between +45° and 180°). That will look wrong when the player is running
sideways to the camera, and it is meant to: the sample exists so the owner can
judge how coarse four views feel before eight or sixteen are commissioned. The
HUD reports the error in degrees and flags it as COARSE above 24°.

## 4. Atlas layouts

### `character-idle-directions` — 256 × 1024

One column, four rows. Frames stacked vertically in the row order above.

```
+--------+
|   0°   |  row 0
+--------+
|  +45°  |  row 1
+--------+
|  -45°  |  row 2
+--------+
|  180°  |  row 3
+--------+
```

### `character-run-rear` — 2048 × 256

One row, eight frames left to right, one full stride cycle.

```
+-----+-----+-----+-----+-----+-----+-----+-----+
|  0  |  1  |  2  |  3  |  4  |  5  |  6  |  7  |
+-----+-----+-----+-----+-----+-----+-----+-----+
```

Requirements specific to the run cycle:

- **A full cycle: two footfalls, not one.** Frame 7 must lead cleanly back into
  frame 0.
- **Vertical bob under 4% of frame height.** The engine plays this faster as
  the player speeds up (capped — see §5), and a pronounced bob that was
  charming at 10 m/s reads as limping at 100.
- The intended cycle duration is **0.55 s** at the walk speed. The engine
  scales from there and the manifest records it.

### Row indexing, for reference

The engine computes a frame's position as:

```
rows    = states.length * directionDegrees.length
row     = stateIndex * directionDegrees.length + directionIndex
u offset = frame / framesPerRow
v offset = 1 - (row + 1) / rows        // row 0 is the TOP of the image
```

## 5. Animation playback

The engine owns timing; the artwork owns poses. Rates are in
`DEFAULT_VISUAL_CONFIG.characterSprite`:

| | |
| --- | --- |
| Walk | 1.8 cycles/s at the walk speed, scaling with √speed |
| Run | 2.6 cycles/s at the walk speed, scaling with √speed |
| **Hard cap** | **4.0 cycles/s** |
| Idle, airborne, flight | 0.5 cycles/s, fixed |

The cap is a requirement (§12: playback "must not scale without bound with
physical velocity"). At the 300 m/s ceiling an uncapped square-root rate would
be 15.9 cycles/s — a quarter of a cycle per rendered frame, which is a strobe,
and on a journey of hundreds of hours it is a headache. Square-root rather than
linear scaling because linear looked right at 10 m/s and absurd at 100.

## 6. What the engine does with an incomplete delivery

This is why the three-item package is sufficient. Each movement state resolves
along a fallback chain until it finds an atlas that has it:

| State | Falls back to | With the sample, draws |
| --- | --- | --- |
| `idle` | idle → run → walk | idle |
| `walk` | walk → run → idle | run |
| `run` | run → walk → idle | run |
| `brake` | brake → run → walk → idle | run |
| `airborne` | airborne → flight → run → idle | run |
| `flight` | flight → airborne → run → idle | run |
| `land` | land → idle → run | idle |

Direction is then chosen from the directions **that atlas** supplies, so
running while facing sideways draws the rear run and reports the error. Every
substitution is reported in the HUD; none is hidden.

## 7. Halo and shadow

- **Contact shadow:** drawn by the engine as a separate ellipse on the road
  surface. Do not bake one into the frames.
- **Halo / aura:** the engine has a configurable halo slot
  (`effects.haloEnabled`, currently **off**). Do not draw an aura into the
  character frames — it would be baked into every pose and could not be turned
  off, and it would fight the alpha cut. If an aura is wanted it will be
  requested as its own additive asset.

## 8. File naming and delivery

```
public/assets/art/goku-master-reference.png
public/assets/art/goku-idle-directions.png
public/assets/art/goku-run-rear.png
```

Then, in `public/assets/production-assets.json`, change that asset's
`integrationStatus` from `"missing"` to `"supplied"`. The engine fetches only
assets marked `supplied` or `integrated` (§15), so a file dropped in without
the manifest change is deliberately ignored, and a manifest entry without a
file is reported as `fetch-failed` rather than crashing.

## 9. Acceptance criteria

The engine checks, and will refuse the file if any fails:

1. Dimensions exactly as specified. No rescaling is performed.
2. PNG with an alpha channel.
3. Frame dimensions divide the image exactly.
4. The manifest entry carries animation metadata and a feet anchor.

A human has to check the rest:

5. 0° is genuinely the rear view, and +45° turns to the character's **left**.
6. The run cycle loops without a snap.
7. Both atlases place the feet at the same point, so idle and run are
   interchangeable without the character changing height.
8. The character is recognisably Goku in the Saiyan Saga, in the approved
   palette, and reads correctly at about 10% of frame height.

## 10. The integration loop

1. Artwork delivered and the manifest updated to `supplied`.
2. The engine loads and validates it; failures are reported with the asset id.
3. Screenshots captured (`npm run test:e2e`, the evidence spec).
4. Issues raised as a correction request. **The engine does not fix artwork.**
5. The owner approves; the manifest moves to `integrated` / `approved`.
