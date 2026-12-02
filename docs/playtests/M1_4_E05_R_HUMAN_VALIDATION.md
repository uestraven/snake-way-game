# Background Composition Correction (M1.4-E05-R) — How to Judge It

**The headline: E05 was not the problem.** The sky dome's shader was missing
its output colour-space conversion, which darkened its mid-tones by about
2.3×. E05's visible rows are mid-tones, so the painting rendered as a muddy
olive-brown band. One line of shader fixed it.

**Time:** 5 minutes for the A/B, 15 for the questions.

---

## 1. The comparison, in four screenshots

| Screenshot | What it is |
| --- | --- |
| `362-a-old-sky-no-e05` | before, E05 off |
| `362-b-old-sky-with-e05` | **before, E05 on — the muddy band you rejected** |
| `362-c-encoded-sky-no-e05` | corrected sky, E05 off |
| `362-d-encoded-sky-with-e05` | **corrected sky + E05 — the recommendation** |

Open `b` and `d` side by side. That is the whole correction.

---

## 2. The controls

`npm run dev`, then **F1**.

| Control | What it does |
| --- | --- |
| **celestial horizon (E05)** section, `E05: ON / off` | the painted band |
| Console: `__snakeWay.setSkyEncodeOutput(false)` | reverts the colour-space fix, to see the old muddy sky |
| Console: `__snakeWay.setSkyEncodeOutput(true)` | the correction |

Both are one call, so you can flip between all four states live.

---

## 3. What to judge

1. **Does Snake Way feel suspended over a continuous cloud ocean?**
2. **Is the horizon bright and heavenly rather than muddy?** This is the
   question the correction was aimed at.
3. **Is the lavender confined to the sky**, not showing as emptiness beneath
   the clouds?
4. **Do the clouds feel volumetric** rather than like pasted planes?
5. **Do near clouds support the composition** or crowd the road? I have **not**
   changed the cloud field — if they still read as walls, that is a separate
   correction and I would rather do it deliberately than bundle it in here.
6. **Does it hold up in motion?** Run at normal and top speed, look ahead,
   slightly down, and at the horizon.

---

## 4. What I changed, and what I did not

**Changed — one thing:** the sky dome fragment shader now converts its output
from linear to sRGB (`visual.sky.encodeOutputColourSpace`, default on).

**Not changed:** the procedural cloud system, its population, footprint, lower
layer, shading, LOD or culling. The E05 artwork. The sky's configured colours.
The road, the serpent body, the spikes, or any gameplay.

I deliberately did not touch the cloud field, the near-cloud heights, or the
road's lavender fog, because fixing the colour space addressed the horizon
directly and the remaining items should be judged against the corrected
baseline rather than changed at the same time.

---

## 5. What remains imperfect

- **The cloud ocean still occludes about 70% of the E05 band.** Measured:
  E05's contribution peaks at screen y=270 and is zero by y=420. The painting
  was composed for an unobstructed 26° horizon; only its top ~7° is visible.
  It now looks right because the visible part renders at its authored
  brightness, but most of the artwork is behind cloud. Not a defect — worth
  knowing before commissioning more horizon art.
- **Near-cloud dominance is unaddressed** (§4 above).
- **The road still fades to lavender** via the scene fog (`0xa88bc0`, far
  3600 m), unlike the clouds which fade to gold. Visible only on long straight
  sightlines. A candidate for the next pass.
- **Hardware performance unmeasured**, as before. The correction adds one
  `pow()` per sky fragment and no geometry or draw calls.
