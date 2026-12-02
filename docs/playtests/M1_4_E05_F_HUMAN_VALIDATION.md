# Final Sky and Horizon Refinement (M1.4-E05-F) — How to Judge It

**Recommendation: the revised violet sky, with E05 switched off.**

That is configuration **B**. The brief anticipated this outcome: *"If the
revised sky without E05 produces the strongest anime fidelity, recommend that
configuration instead."* It does, and here is why.

**The clouds are untouched.** Frozen exactly as approved, and asserted by a
test so a sky change cannot disturb them.

---

## 1. The four configurations

| Screenshot prefix | Configuration | Verdict |
| --- | --- | --- |
| `370-A-previous-sky-e05` | previous sky + E05 | the muddy horizon |
| `370-B-anime-sky-no-e05` | **revised violet sky, no E05** | **recommended** |
| `370-C-anime-sky-e05` | revised sky + E05 at full opacity | E05 dulls the new pink to grey-olive |
| `370-D-anime-sky-e05-restrained` | revised sky + E05 at 45%, 16° band | indistinguishable from B |

Each exists for six views: `-gameplay`, `-elevated`, `-horizon`, `-upward`,
`-downward`, and `-gameplay-serpentine`. Same station, same camera, same
clouds, same lighting between matched shots.

Open `370-A-...-gameplay` and `370-B-...-gameplay` side by side. That is the
refinement.

---

## 2. Recommended values

| Region | Colour | Elevation |
| --- | --- | --- |
| Upper violet | **`#AC61C5`** | 18° |
| Intermediate violet | **`#C47AD5`** | 8° |
| Lower pink-lavender | **`#E5AAE5`** | 3° |
| Luminous horizon pink | **`#F8D1DC`** | 0° |
| Golden nadir glow | `#FFE4A0` (unchanged) | below the horizon |

The colours are your provisional values, unchanged. **The elevations are the
part I had to work out**, and they are why the palette is visible at all.

The previous gradient spread two colours over 90° of elevation. The
third-person camera reveals only about **15°** — measured from the rendered
frame: the horizon sits near y=290 of 900 at a 45° vertical field of view. So
a stop placed at the zenith is never seen while running. All four stops are
now inside the band the camera actually shows, which is what §4 means by
"ensure the ordinary third-person camera actually reveals the intended violet
sky".

---

## 3. The controls

`npm run dev`, then **F1**, in the **celestial horizon (E05)** section:

| Control | Effect |
| --- | --- |
| **Sky: anime** | the recommended palette |
| **Sky: previous** | the pre-E05-F baseline, for the A/B |
| **sRGB encode: ON / off** | the M1.4-E05-R colour-space correction |
| **E05: ON / off** | the painted band — off in the recommendation |
| **25% / 50% / 75% / 100%** | E05 opacity |
| **−16° … +2°**, **ext 14° … 50°** | E05 placement and extent |
| **Restore defaults** | back to the recommendation |

```js
__snakeWay.setSkyPalette('previous')   // or 'anime'
__snakeWay.setCelestialHorizon({ enabled: true })
__snakeWay.skyPalette()                // the live stops
```

---

## 4. What to judge

1. **Does the sky resemble the anime reference?**
2. **Is the violet-to-pink gradient convincing**, or can you see banding
   between the four stops?
3. **Has the muddy horizon disappeared?**
4. **Does the sky complement the approved golden clouds?** The horizon pink
   meeting the gold is the junction to look at.
5. **Does E05 improve the environment?** My finding is no, against this
   palette. Turn it on and disagree if you see it differently — that is the
   one judgement I would most like checked, because I am recommending we not
   use artwork that was commissioned.
6. **Does it hold up during gameplay?** Run at normal and top speed, rotate
   the camera fully, and look up and down.

---

## 5. What I changed, and what I did not

**Changed:** the sky dome's gradient, from a two-stop pow() blend over the
hemisphere to a four-stop smoothstep keyed to elevation in degrees; the
palette values; E05's default to off.

**Not changed:** the procedural clouds in any respect — architecture,
archetypes, geometry, population 2.0×, footprint 1.30, spacing, elevation,
lower layer, coloration, tonal bands, occlusion, shading, distance blending,
LOD, culling, determinism. Nor the roadway fog, global lighting, E01, E02,
E03, serpent geometry, edge spikes, character artwork or camera.

---

## 6. Outstanding limitations

- **Four stops can band.** I used smoothstep between them rather than linear
  interpolation, and I see no banding at 1440×900 — but a wider gamut display
  or a different exposure might. Worth a look.
- **E05 remains unused.** The artwork is loaded, verified and reachable. If
  you want it in the composition, the honest route is a repaint against this
  palette rather than tuning what exists — its lavender rows were authored
  against the old sky.
- **The road still fades to lavender** via the scene fog, unlike the clouds
  which fade to gold. Out of scope here (§7 freezes roadway fog) and visible
  only on long sightlines, but it is the next thing I would look at.
- **Hardware performance unmeasured**, as throughout. The change is arithmetic
  in an existing full-screen shader: no geometry, no draw calls, one extra
  `asin` and two extra `smoothstep`s per sky fragment.
