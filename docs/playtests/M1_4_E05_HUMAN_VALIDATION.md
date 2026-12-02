# The Celestial Horizon (E05) — How to Judge It

**What changed:** your painted horizon artwork is now composited into the sky
shader, low at the horizon, wrapping once around the full 360°.

**What did not change:** anything else. The procedural Golden Sea is untouched
— same archetypes, same population, same 1.30 footprint, same lower layer,
same shading, same LOD, same culling. E05 adds no geometry and no draw call.

**The decision you are making:** whether E05 earns its place. If the
environment looks better without it, the honest outcome is to keep the artwork
and leave it switched off. I have built it so that is a one-click answer.

**Time:** 10 minutes for the A/B, 20 to go through the questions.

---

## 1. The one control that matters

`npm run dev`, then **F1**. There is a new **celestial horizon (E05)**
section. The first button is the only one you need for the main judgement:

| Control | What it does |
| --- | --- |
| **E05: ON / off** | the whole band. **This is the A/B.** The texture stays loaded either way, so flipping it is instant |

Everything else is for diagnosing or re-tuning:

| Control | What it does |
| --- | --- |
| **25% / 50% / 75% / 100%** | opacity |
| **−16° / −11° / −6° / −2° / +2°** | vertical centre, as elevation. −6° is the default |
| **ext 14° … 50°** | angular height of the band. 26° is the default |
| **×1 / ×2 / ×3** | how many times the artwork wraps around the azimuth |
| **az 0 / 0.25 / 0.5** | rotates the band around the horizon |
| **Flip: ON / off** | vertical flip. ON is correct — see §6 |
| **upper / lower fade** | extra fades on top of the artwork's own. 0 by default |
| **Restore defaults** | back to the recommended configuration |

Under them is a readout showing the texture's real dimensions, colour space,
wrap modes, whether the shader is **actually compositing**, and where the band
sits in degrees. That last distinction matters: "enabled" and "compositing"
are reported separately, because the band can be configured on while no
texture has loaded, and a readout that conflated them would claim an
integration that was not happening.

Console equivalents:

```js
__snakeWay.setCelestialHorizon({ enabled: false })   // the A/B
__snakeWay.setCelestialHorizon({ centreElevationDegrees: -11, extentDegrees: 36 })
__snakeWay.setCelestialHorizon({ azimuthRepeats: 2 })
__snakeWay.celestialHorizon()                        // the full diagnostic
```

---

## 2. The recommended configuration, and why

| Parameter | Value | Reasoning |
| --- | --- | --- |
| Centre elevation | **−6°** | **Below** the eye line, not on it. The artwork's opaque core is its golden cloud bank; centred on the horizon it reads as a wall across the middle of the view, which the brief forbids by name. At −6° the gold sits at and below the eye line where the procedural ocean already is, and the lavender fade reaches up into the sky rather than across it. |
| Angular extent | **26°** | So the band spans −19° to +7°. The far procedural cloud tops subtend roughly 7° above the horizon from the running camera, so the band's upper edge meets them. Larger extents started to read as an elevated wall. |
| Azimuth repeats | **1** | As the brief instructs. 2048 px over 360° is 5.7 px per degree — soft, but it is distant atmosphere, and one repetition cannot produce a recognisable recurring motif. |
| Opacity | **1.0** | The artwork's own alpha already fades it in and out. |
| Extra fades | **0** | The painting is authoritative. Any non-zero value narrows what you painted. |

---

## 3. The A/B — do this first

Stand on a straightaway, gameplay camera, looking down the road. Flip **E05:
ON / off** a few times and watch the horizon.

What should happen: with E05 on, a golden glow appears low at the horizon,
continuous with the distant cloud tops, fading upward into the lavender. With
it off, the horizon is the shader's gradient alone and the cloud field simply
stops.

**The questions, in the order the brief asks them:**

1. **Does the cloud ocean look more expansive** with E05 on?
2. **Does the painted horizon blend with the procedural clouds**, or can you
   see where one ends and the other begins?
3. **Does the artwork look far away?** If it reads as something close that you
   could fly to, that is a failure.
4. **Is the lavender sky preserved?** Measured, the zenith changes by under 4
   units of 255 — but your eye is the authority.
5. **Can you see a vertical seam** anywhere as you turn?
6. **Does it stay convincing while you move?** (§5 below.)
7. **Does it improve the anime fidelity?**
8. **Is the environment better with it on?** This is the question. A "no" is a
   perfectly good answer and costs nothing to act on.

---

## 4. Looking in every direction

Turn the camera all the way around, slowly, at the gameplay camera height.

- **Seam.** The one place a seam could appear is where the azimuth wraps. The
  texture is seamless to within 4–5 units of 255 in colour and **exactly zero**
  in alpha, so any seam you see would be a filtering artefact rather than the
  artwork. I swept 24 headings and measured the band's luminance at each; look
  for a hard vertical edge rather than gradual variation.
- **Repetition.** At ×1 there is nothing to repeat. If you try ×2 or ×3, watch
  for the same cloud shape appearing twice in one view — that is the thing to
  avoid.
- **Straight up.** The lavender zenith should be exactly as it was.
- **Straight down.** The golden nadir should be exactly as it was. Measured,
  the downward view changes by **0.00** luminance.

---

## 5. During movement

- **Running, then at top speed.** The band must not slide or swim. It is
  sampled by *view direction*, so it is mathematically incapable of
  translating with you — but look anyway, because "mathematically incapable"
  is a claim about my code and not about what you see.
- **Uphill and downhill.** The band is placed by elevation angle relative to
  the camera, so cresting a hill will move it in the frame. Judge whether that
  reads as natural or as the horizon sliding.
- **Flying above the cloud ocean.** From high up, the band stays at the same
  angular position. Does that still look right, or does it want to be lower?
  (If it wants altitude-dependent placement, say so — the brief anticipated
  that and I have not implemented it, because a fixed angular horizon looked
  correct at every elevation I tested.)
- **Flying beneath the roadway.** Looking up from below the clouds.
- **Long runs.** The floating origin rebases every so often. The band is
  direction-based so a rebase cannot move it; I measured it across a forced
  rebase and it returned identical to within 2 luminance units.

---

## 6. One thing I got wrong, in case it matters to you

The artwork's vertical orientation depends on a chain three conventions deep —
the raster, the decoder's `flipY`, and the shader's own V mapping. I worked out
which way up it should go, implemented that, **and the render showed the
opposite**: my reasoning put the golden core high in the sky as a muddy brown
band.

So the default (`flipVertical: true`) was chosen from a screenshot, not from
the reasoning, and the flip is a developer control rather than a constant.
`350-e05-flip-off.png` and `350-e05-flip-on.png` are the two frames if you
want to see the difference. The last time this project reasoned about that
chain instead of looking, Goku shipped upside down.

---

## 7. What is still unknown

- **Hardware performance.** E05 adds **zero draw calls and zero geometry** —
  it is one extra texture sample inside a shader that already runs full-screen.
  Texture memory is 4.00 MiB for the base level, 5.33 MiB with mipmaps. But
  frame timings here are software-rasterised and cannot rank anything, and I am
  not going to claim otherwise. Please note your frame rate with E05 on and
  off, at all three presets.
- **Whether a fixed angular horizon is right at every altitude** (§5).
- **Whether ×1 is sharp enough.** 5.7 px per degree is soft. If the band looks
  blurry rather than distant, ×2 doubles the detail at the cost of a possible
  repeat.

---

## 8. A bundle finding, unrelated to how it looks

While measuring E05's cost I found that the four reference previews — and
three E03 concept images I had added myself in the previous task, plus your
`anime reference image.jpg` — were being **shipped in the production bundle**.
`public/` is copied verbatim into `dist/`, so anything dropped next to the
production textures ships. That was 3.0 MB of reference material in a bundle
otherwise around 1.6 MB of code.

All of it has moved to `docs/art/source/`, so **the reference image is now at
`docs/art/source/reference/anime reference image.jpg`** — worth knowing, since
you have referred to it by its old path. Nothing loaded any of these files, so
nothing broke.

`npm run check:production` now fails if a `-preview`, `-concept`, `-mockup` or
`reference` image reappears in the bundle. Net effect including E05's own
0.52 MB: the bundle's art folder went from **6.6 MB to 3.6 MB**.
