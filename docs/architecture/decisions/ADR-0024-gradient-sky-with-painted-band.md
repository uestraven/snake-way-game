# ADR-0024: The sky is a gradient shader with a painted horizon band over it

Status: accepted
Date: 2026-11-30
Milestone: M1.4-A

## Context

M1.4-A section 8 asks for an atmospheric sky with a lavender upper sky, a warm
pink horizon and golden light reflected from the cloud ocean; asks for the
choice between "a sky shader, painted sky texture or combined approach" to be
evaluated; and requires the sky to be "stable during floating-origin
rebasing". It forbids a day/night cycle.

The sky occupies roughly the upper half of every frame for the entire journey,
so it has to be both cheap and worth looking at for hundreds of hours.

## Decision

**Both, in layers.**

- A **gradient shader** on a camera-centred dome is the base: lavender at the
  zenith, warm pink at the horizon, and a golden band low down where the cloud
  ocean throws light back up. Authored in code, costs nothing to download,
  sharp at every field of view.
- A **painted horizon band** is requested from the art agent as a transparent
  overlay: 2048 × 512, tiling around the azimuth, fading in toward the bottom.
  It supplies the distant cloud banks a gradient cannot have.

The overlay slot exists in `SkyDome` and is **empty** until the art agent
delivers. There is deliberately no procedural stand-in for it: an invented
painted horizon would be exactly the substitution section 15 forbids.

Rebase stability is guaranteed twice over, and either alone would be enough:

1. the dome's position is set to the camera's position every frame, so it has
   no world position to be translated;
2. the shader colours each fragment by its normalised direction from the dome's
   centre, and a direction is invariant under translation.

The dome is drawn first with `depthTest: false` and `renderOrder: -1000`, which
is cheaper and more reliable than keeping a 9 km sphere inside a far plane that
the speed-aware camera moves between 4 km and tens of kilometres.

## Alternatives considered

| Alternative | Why not |
| --- | --- |
| **A full painted equirectangular sky** | At a quality that holds up at a 55° vertical field of view it is 4096 × 2048 — about 8 MB against a bundle currently under 1.6 MB. Worse, it bakes in a fixed horizon height, which is wrong because the player flies, and it cannot respond to being inside the cloud layer. |
| **The gradient shader alone** | What exists today, and it is not enough on its own: a gradient cannot have painted cloud banks or any horizon character, and "looks like a gradient" is not the Dragon Ball Z look. Keeping it as the base is what makes the band small. |
| **A cube map** | Six faces instead of one band, the same baked-horizon problem, and no horizontal tiling, so the whole 360° has to be drawn rather than one repeat. |
| **Vertex-coloured dome, no shader** | Cheapest of all, and the banding is visible: a smooth gradient across 24 × 16 segments interpolates linearly per face and shows facets in a large flat area of colour. |
| **Positioning the dome in world space and moving it on rebase** | Works, and makes the sky's correctness depend on remembering to transform it in a code path that runs rarely. The camera-centred version cannot be got wrong. |

## Consequences

- The sky costs one draw call, 768 triangles and no texture memory until the
  band arrives; the band will add 4 MB.
- The browser test asserts the invariant as a number — the dome-to-camera
  distance must be zero on every frame, including the frames a rebase lands on
  — rather than comparing pixels. A pixel comparison was the first version and
  was the wrong instrument: the sky is a vertical gradient, so a legitimate
  change in camera pitch shifts the sampled band and a byte-identical
  assertion would fail for a reason unrelated to the origin.
- The sky fades out as the cloud fog closes in, or the dome's clear lavender
  would show through fog that is meant to be opaque.
- No day/night cycle, as required. The shader has no time input at all, so one
  could not be added by accident.

## Open risks

- The golden horizon glow is a `smoothstep` with two hand-chosen constants
  (`horizonExponent`, `glowSpread`). They look right to me and are subject to
  the owner's visual approval; they are config, not code.
- A painted band tiling around the azimuth will repeat 1 to 4 times depending
  on how the art agent scales it. If the repeat is visible when the camera
  spins, the fix is a wider band, not a change here.
