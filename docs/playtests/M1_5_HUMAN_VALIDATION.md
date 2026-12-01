# The Serpent Edge — How to Judge It

**What changed:** Snake Way now has the anime's triangular teeth along both
outer edges, sitting on a low continuous lip, plus a deliberately weak rule
that forgives a very shallow scrape against an edge.

**What did not change:** where the edge *is*. The road is exactly as wide as it
was, the fall rule is exactly as it was, and a real steering mistake still ends
the attempt. None of it is a collider.

**Since the last pass:** the teeth now appear on **all three graphics
presets** (they were missing entirely on Low), and the **continuous supporting
lip** you asked for is in at 0.08 m.

**Time:** 10 minutes for the look, 25 for the feel. §5 and §6 are the ones I
most want you to be hard on.

---

## 1. The short version

| | Before | Now |
| --- | --- | --- |
| Edge appearance | bare rim | continuous sawtooth on an 8 cm lip |
| Tooth size | — | 0.5 m tall, 1.0 m base, 0.9 m spacing (your choice) |
| Teeth on Low preset | **none at all** | yes |
| Added draw calls | — | **zero** |
| Fall at 5° to the edge | fall | **held**, once |
| Fall at 5° again, without recovering | fall | **fall** |
| Fall at 5° again, after recovering | fall | **held** |
| Fall at 15° or steeper | fall | fall |
| Fall while airborne or flying | fall | fall (unchanged, deliberately) |

---

## 2. The controls

`npm run dev`, then **F1**. The **serpent edge (spikes and glancing
deflection)** section has three rows:

| Control | What it does |
| --- | --- |
| **Spikes: ON / off** | teeth only. Must not change how the road plays |
| **Small / Medium / Large** | 0.3 / 0.5 / 0.8 m. Medium is your selected value |
| **Lip: ON / off** | the lip only. The teeth do not move |
| **0.04 / 0.08 / 0.12 / 0.2 m** | lip height. 0.08 is the value you specified |
| **Lip only** | teeth suppressed, lip kept — what a distant chunk shows |
| **Restore** | back to the production edge |
| **Deflection: ON / off** | the protection only |
| **5° / 10° / 15° / 25°** | threshold. 15° is the approved value |
| **Budget 1 / 2 / 3** | consecutive saves per contact episode. 1 is approved |

The readout underneath shows live spike and lip counts, the spent budget, the
suppression timer, and **the last impact**: measured angle, which edge, speed,
reason, held or fell, and how many ticks ago. If you fall and want to know
why, that line is the answer.

Console equivalents:

```js
__snakeWay.setSerpentEdge({ lipEnabled: false })
__snakeWay.setSerpentEdge({ lipHeightMetres: 0.2 })
__snakeWay.setSerpentEdge({ detailStrideLimit: 0 })   // lip only
__snakeWay.setEdgeDeflection({ impactAngleThresholdDegrees: 25 })
__snakeWay.edgeDeflection()                            // full state + last impact
__snakeWay.renderer.edgeSpikeStats                     // counts
```

---

## 3. Spike size and anime fidelity

Walk — don't run — close to one edge and look down at the teeth, then look
along the rim into the distance.

1. **Do they read as teeth, or as a strip?** At speed the rim should read as a
   serrated edge.
2. **Is 0.5 m still right** now you have played with it rather than looked at
   stills? Try Small and Large.
3. **Do they sit ON the road?** Three separate defects were fixed here —
   floating 8 cm clear, overhanging the edge so you saw their hollow
   undersides, and shading as flat plates rather than teeth. If any of those
   reappear it is a regression, not a taste question.
4. **Uphill and downhill.** The teeth are built on the road's own surface
   normal, so on a climb they should lean with the road. Check both.

---

## 4. The continuous supporting lip

This is new. Get close to the rim — 8 cm is not judgeable from the running
camera. Use **Lip: off / on** and flip between them.

1. **Does it connect the teeth, or does it look like a kerb?** The intent is
   that the rim reads as one piece of serpent, with the teeth growing out of
   it. If it reads as a separate strip laid on top, say so.
2. **Does it look like a guardrail?** It must not. There is no post, no top
   rail and nothing overhanging the road — but 0.08 m was an experimental
   number and you are the judge. Try 0.04, 0.12 and 0.2 m and tell me which.
3. **Does the colour match the teeth and the flank?** It is the same E02 scale
   texture at a slightly different brightness, so it should. If it reads as a
   different material, that is a defect.
4. **Chunk seams.** Every 2 km the road is a different mesh. A gap in the lip
   at a seam would be a thin dark line across the rim. There should be none —
   and this is the one place I would most expect a defect, so please look.
5. **Through curves and over crests.** The lip should hug the edge, not cut
   the corner.
6. **"Lip only"** shows the rim with the teeth suppressed, which is what a
   distant chunk draws. Does the edge still read as Snake Way without teeth?

---

## 5. Edge visibility on all graphics presets

Cycle the preset (the panel's graphics control, or `setGraphicsPreset`).

1. **Low, Medium, High — are teeth and lip present on all three?** They are
   supposed to be now. Low previously had none at all.
2. **Does the edge look recognisably the same on Low?** Coarser is expected;
   absent is not.
3. **Most importantly: does the ROAD play the same on each preset?** Scrape an
   edge at a shallow angle on Low and on High. The outcome must be identical —
   graphics settings must not change whether you survive. If you can find a
   case where they do, that is the most serious bug you could report.

---

## 6. The feel — the part that matters

The honest question is **does the road feel safer than it should?** The
protection is meant to forgive a twitch and nothing else. If it feels like the
road has walls, it is wrong, and I would rather hear that than ship it.

### 6a. Low speed, shallow angle

Walk, then jog, along close to an edge and brush it at the shallowest angle
you can manage. You should stay on, lose about a tenth of your speed, and be
nudged very slightly inboard. It should feel like clipping a kerb, not like
bouncing off a rail.

### 6b. High speed, shallow angle

The same at full running speed, and again at top speed. It should behave
identically — measured, it does: 30, 100 and 300 m/s all retain 88–90% of
speed and all stay grounded.

### 6c. Steep departures

Steer firmly off the edge. You should fall, with no hesitation and no sense of
being caught first. Try it at a range of angles and find where it starts
saving you — it should be somewhere just under 15°, and the panel will tell
you the exact angle of your last impact.

### 6d. Repeated legitimate steering mistakes

**This is the behaviour I most want your verdict on.** Brush an edge, then
steer properly back toward the middle of the road, then make another shallow
mistake. **Both should be forgiven.** Measured, they are: the budget refills
when you come back within 3.3 m of the centre of the 11 m road.

Then try it with only a *token* correction — drift a metre inboard and
immediately scrape again. **That one falls.** Does that feel fair, or does it
feel like the game splitting hairs? The threshold is a tuning knob and I will
change it if your answer is "too strict".

### 6e. Sustained outward steering

Hold the steering key into the edge and keep it held. **You should fall** —
after one save, about 5 m further on. If instead you find yourself scraping
along the rim at speed, that is the failure mode I was most worried about: it
would make the edge the fastest way to travel. Tell me if you find any version
of it, on either edge, on a straight or a curve.

### 6f. The controls

- Jump off an edge deliberately — you should go off. The protection is
  grounded-only; a lip that caught a jumper would make the road a pit.
- Fly across an edge — nothing should interfere.
- Turn **Deflection: off** and repeat 6a. You should fall. If you cannot feel
  the difference between on and off, the mechanic is either too weak to be
  worth having or something is broken.
- Turn **Spikes: off** but leave Deflection on, and scrape an edge. It should
  behave exactly as with the teeth visible — proof the teeth are decoration.

---

## 7. Overall difficulty and enjoyment

The questions I actually need answered:

1. Does Snake Way feel **more or less dangerous** than before? "Less" is only
   acceptable if it is a small amount.
2. Did you ever fall and feel it was unfair? Please include the panel's
   last-impact angle.
3. Did you ever survive and feel it was undeserved? Same.
4. Is a budget of **one** right? Try 2 and 3. Measured, a larger budget gets a
   deliberate edge-scraper 41% / 72% / 103% further for 1 / 2 / 3, which is
   why 1 is the recommendation.
5. Is 15° right? Try 5° and 25°.
6. Does the lip improve the look, and at what height?

---

## 8. Hardware rendering performance

**I cannot answer this and have not tried to.** Every frame-time figure in the
notes was measured under software rasterisation at ~613 ms per frame, where a
42 ms difference attributes nothing. Treat all of it as unranked.

What is exact: the teeth add 26,666 spikes and 106,664 triangles at High, the
lip adds its own continuous strip, and **both together add zero draw calls**.

On your machine, please note:

1. Frame rate running at top speed on High, with and without **Spikes** and
   with and without **Lip**.
2. Whether the rim shimmers or crawls at distance while running — the teeth
   are small geometry at a shallow viewing angle, which is the worst case for
   aliasing.
3. Whether chunk loading hitches more than before. The teeth and lip are built
   during chunk generation, on the main thread.
4. Low and Medium for comparison.

---

## 9. What is still outstanding

- **Hardware performance** (§8) — genuinely unknown.
- **The distance-based tooth omission never engages at Medium or High.** The
  chunk window is 2 ahead while the LOD distance is 3 at High, so the
  optimisation is unreachable. Nothing is broken and nothing was changed to
  force it; documented in the milestone notes. At Low the furthest chunk
  already carries lip only.
- **The teeth are not colliders and never will be.** A tooth you can stand on
  or trip over is a different feature.
- **Scene fog is still lavender** — inherited from ADR-0030, not introduced
  here.
