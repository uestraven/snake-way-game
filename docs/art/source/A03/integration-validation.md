# A03 integration validation

**Written by the coding agent, not the art agent.** A02's
`technical-validation.md` is the art agent's own record of how that delivery was
produced. This document is the *receiving* end: what the engine measured in the
delivered file, and what it decided on the basis of those measurements. It
makes no claim about how the artwork was made.

**Delivery:** `character-run-rear.png`, the rear-facing running cycle.
**Integrated in:** M1.4-C2. **Artwork modified:** none — the file in
`public/assets/art/` is byte-identical to the delivery preserved here.

## File

| | |
| --- | --- |
| Dimensions | **1536 × 256** |
| Format | PNG, 8 bit, colour type 6 (**RGBA**) |
| Colour profile | **`iCCP` chunk present** (embedded sRGB) |
| Size | 196,412 bytes |
| Chunk inventory | `IHDR`, `iCCP`, `IDAT`, `IEND` |

Six 256 × 256 frames in one horizontal row, playback order left to right.
1536 / 6 = 256 exactly, which is what the manifest loader validates — a
non-integral division is a load error, not a warning, because the failure mode
is sampling across a frame boundary and producing a subtly smeared cycle that
looks plausible.

## Per-frame measurements

Alpha threshold 8/255. Bounds are frame-local. `sha256` is over the frame's
decoded RGBA pixels.

| Frame | sha256 (12) | Occupied top | **Foot bottom** | Left | Right | Centre |
| --- | --- | --- | --- | --- | --- | --- |
| 0 | `f17f285ee95e` | 11 | 238 | 83 | 172 | 127.5 |
| 1 | `fe9f93f838dc` | 15 | **241** | 85 | 171 | 128.0 |
| 2 | `4806aa112349` | 10 | 237 | 84 | 172 | 128.0 |
| 3 | `ee8660dca0d5` | 11 | 238 | 80 | 176 | 128.0 |
| 4 | `d0329c430b33` | 17 | **241** | 82 | 174 | 128.0 |
| 5 | `f34138016f80` | 12 | 237 | 85 | 172 | 128.5 |

**All six digests differ.** No frame is a duplicate of another, so nothing was
padded out to reach a count.

**Every centre is within 0.5 px of 128**, so the cycle does not slide
horizontally within its cells.

## What the engine concluded from those numbers

**Six frames, from metadata.** The specification asked for eight. The engine
reads `framesPerRow` from the manifest and names no frame count anywhere in the
character pipeline, so six is simply what plays. No frame was duplicated and no
in-between was generated. The *specification* was then corrected to match the
delivery, and the future full-coverage package was revised from eight frames
per direction to six so its rear row can be this cycle. See ADR-0026.

**Frames 1 and 4 are the contact frames; the other four are airborne.** The
foot bottom sits at y = 241 on those two — A02's ground reference — and at
237–238 on the rest, up to 4 px higher, which at the drawn scale is **3.6 cm**.

This was the one measurement that looked like a defect. It is not. The obvious
"fix" — re-anchoring each frame to its own lowest opaque pixel — would delete
the airborne phase of the stride and make the character slide along the road
instead of striding over it. The brief forbade it, correctly. **All six frames
share A02's ground reference and none was repositioned.**

Four airborne frames of six makes this a *bounding* gait rather than a jogging
one. That is an artistic property of the delivery, recorded here for the owner
rather than altered.

**The occupied top varies by 7 px (10–17) and that is the halo, not the head.**
The halo is baked in and bobs with the stride. Body height was therefore
measured soles-to-hair-tip, excluding it: 212–215 px, mean **213.17**, against
A02's **218.25**.

**A03 is scaled by A02's fraction (0.8525), not its own.** The run consequently
draws at 97.7% of the idle height — a real 4 cm difference caused by the
running pose being more crouched than the standing one. Normalising each atlas
to its own measurement would have made Goku grow 2% every time he started
moving, which is the defect this avoids.

## Limitations of this validation

- These are **geometric and file-format** measurements. Nothing here judges
  whether the artwork is good, on-model, or the right gait. That is the owner's
  call and it has not been made.
- The alpha threshold of 8/255 is a convention shared with A02's validation so
  the two sets of numbers are comparable. A different threshold moves the
  bounds by a pixel or two.
- Body height excluding the halo is measured by a different method from the
  occupied bounds above (hair-tip detection rather than first non-transparent
  row), which is why the two tables do not arithmetically agree. Mixing the two
  methods is the error that produced an incorrect 0.8623 figure during
  M1.4-C1; the manifest's 0.8525 is the corrected one.
- The preview GIFs in this directory are the art agent's, on a neutral
  background, and are not the production rendering. Screenshots 100–120 and
  `docs/evidence/recordings/m14c2-goku-running.webm` are what the game actually
  draws.
