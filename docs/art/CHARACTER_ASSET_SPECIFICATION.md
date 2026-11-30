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

**A03 was drawn before that was decided.** It was delivered at the same drawn
perspective as A02, so the two cut together and the mismatch is unchanged
rather than compounded — but the rework risk this paragraph warned about is now
real: if the owner moves the production camera, both packages are affected, not
one. Settle the camera before A04.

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

### `character-run-rear` — 1536 × 256, as delivered

**This supersedes the eight-frame request.** A03 was delivered as **six**
frames and six is what the engine plays. The frame count is read from the
manifest, never assumed, so the delivery decided the number rather than this
document — see M1.4-C2.

One row, six frames left to right, one full stride cycle.

```
+-----+-----+-----+-----+-----+-----+
|  0  |  1  |  2  |  3  |  4  |  5  |
+-----+-----+-----+-----+-----+-----+
```

Requirements specific to the run cycle:

- **A full cycle: two footfalls, not one.** The last frame must lead cleanly
  back into frame 0. As delivered, frames 1 and 4 (0-indexed) are the contact
  frames and the other four are airborne — measured, and visible in
  screenshot 119.
- **Vertical bob under 4% of frame height.** The engine plays this faster as
  the player speeds up (capped — see §5), and a pronounced bob that was
  charming at 10 m/s reads as limping at 100. A03 measures 7 px of bob on a
  256 px frame, which is 2.7%.
- The cycle duration the manifest records is **0.48 s** (six frames at 80 ms).
  The engine treats that as the delivered cadence and scales from the curve in
  §5, which is anchored independently of it.
- **Do not reposition frames individually.** Every frame shares A02's ground
  reference, which is what keeps the character the same size standing and
  running. Re-anchoring each frame to its own lowest opaque pixel would delete
  the airborne phase and make the run slide along the ground.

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
`DEFAULT_VISUAL_CONFIG.characterSprite`.

**The run cadence is specified in frames per second, not cycles per second**,
and it is an anchored curve rather than a formula (`RUN_ANIMATION_RATE_ANCHORS`
in `src/config/GameConfig.ts`). M1.4-C2 replaced the earlier √speed rule,
because a formula that is right at one end of a 10× speed range is wrong at the
other, and a hand-placed curve can be judged at every speed the game actually
reaches:

| Speed | Frames per second |
| --- | --- |
| 30 m/s | 10 |
| 60 m/s | 12 |
| 100 m/s | 13 |
| 150 m/s | 14 |
| 200 m/s | 15 |
| **300 m/s** | **16, and this is the ceiling** |

Below 30 m/s and above 300 m/s the end anchors are held; between anchors the
rate is linearly interpolated. At six frames per cycle, 16 FPS is 2.67
cycles/s.

The bound is a requirement (§12: playback "must not scale without bound with
physical velocity"). A 10× change in speed buys 1.6× the cadence, so the limbs
never strobe — the curve is deliberately very flat, because at 300 m/s the
character is only a few dozen pixels tall and leg cadence is not what sells the
speed; the road rushing past is.

Other states are fixed: idle, airborne and flight play at 0.5 cycles/s.

## 6. What the engine does with an incomplete delivery

This is why the three-item package is sufficient. Each movement state resolves
along a fallback chain until it finds an atlas that has it:

With A02 and A03 both installed — the state of the game today:

| State | Falls back to | Actually draws | Honest? |
| --- | --- | --- | --- |
| `idle` | idle → run → walk | A02 idle, correct direction | yes |
| `walk` | walk → run → idle | **A03 run cycle** | no: walking plays a run |
| `run` | run → walk → idle | A03 run cycle | yes |
| `brake` | brake → run → walk → idle | **A03 run cycle** | no: braking plays a run |
| `airborne` | airborne → flight → run → idle | **A03 run cycle** | no: jumping plays a run |
| `flight` | flight → airborne → run → idle | **A03 run cycle** | no: flying plays a run |
| `land` | land → idle → run | A02 idle | acceptable |

Four of the seven states are substitutions, and the substitution is now an
*animated* run rather than a static pose — which is more noticeable, not less:
a jumping Goku visibly pedals. This is the cost of a six-frame delivery and it
is recorded rather than hidden. A04 (brake) and A05 (airborne/flight) are what
close it.

Direction is then chosen from the directions **that atlas** supplies, so
running while facing sideways draws the rear run and reports the error. Every
substitution is reported in the HUD; none is hidden.

## 7. Halo and shadow

- **Contact shadow:** drawn by the engine as a separate ellipse on the road
  surface. Do not bake one into the frames.
- **Halo / aura: baked, by decision.** This originally asked for no baked
  aura. A02 and A03 were both delivered with the halo painted in, and that is
  now the convention rather than a deviation: the halo moves and deforms with
  the head in a way a separate billboard cannot, and in A03 it bobs with the
  stride. Every atlas sets `haloBaked: true` in the manifest, and the engine
  **draws no halo of its own** when any installed atlas reports a baked one —
  a test asserts that, because two halos over one head is the defect this
  guards against.
- Consequence for future packages: an atlas delivered **without** a baked halo
  would put a haloless Goku next to a haloed one the moment the state changed.
  Keep baking it, consistently, and keep reporting it in the manifest.
- Consequence for measurement: the halo is **not body**. The scale reference is
  soles-to-hair-tip, excluding it. Counting the halo inflates the measured
  height by about 4% and would draw the character short.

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
