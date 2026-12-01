# Golden Sea Density — How to Judge It

**What changed:** you said the procedural clouds look almost perfect but there
are not enough of them. This milestone did two things: made the clouds cost
about a quarter of what they did, and then spent that headroom on filling the
ocean.

**What did not change:** the clouds themselves. Same eight archetypes, same
silhouettes, same five-tone palette, same occlusion, same shading. If they look
different in any way other than *there being more of them*, that is a defect
and I want to know.

**The approved P1 configuration is still one button away** — see §2.

**Time:** 10 minutes to judge density, 20 to go through the questions.

---

## 1. The short version

| | P1, as you playtested it | Recommended now |
| --- | --- | --- |
| Cloud coverage, downward landscape view | **27.7%** | **~97%** |
| Active formations | 507 | ~1,690 |
| Cloud triangles submitted | 758,816 | ~523,000 |

More than three times the cloud, for **a third fewer triangles**. The saving
comes from frustum culling; the coverage comes from a second, lower layer of
cloud that fills the valleys between the tops.

---

## 2. Switching configurations

`npm run dev`, then **F1** for the panel. There is a new **golden sea (cloud
research)** section:

| Control | What it does |
| --- | --- |
| **Restore approved P1** | exactly the configuration you playtested — sparse, culling off |
| **1x / 1.5x / 2x / 2.5x / 3x** | upper-layer population multiplier |
| **Lower 0 / 1 / 2 / 3** | the valley-filling lower layer, per cell |
| **Footprint 1.0 / 1.15 / 1.3** | formation size, without changing the count |
| **Cells 300 / 360 / 440 m** | formation spacing |
| **Lower at −330 / −230 / −150 m** | how deep the lower layer sits |
| **Culling: ON / off** | the optimisation. Should be invisible — see §4 |
| **Coverage view: ON / off** | paints cloud geometry magenta, for measuring |
| **LOD 700 / 1400 / 2600 m** | where formations drop to the simpler mesh |

Console equivalents:

```js
await __snakeWay.restoreP1Baseline()                                  // approved P1
await __snakeWay.setProceduralClouds({ populationMultiplier: 2.5 })
await __snakeWay.setProceduralClouds({ lowerFormationsPerCell: 3 })
await __snakeWay.setProceduralClouds({ footprintScale: 1.3 })
await __snakeWay.setProceduralClouds({ cullingEnabled: false })
await __snakeWay.setProceduralClouds({ coverageVisualisation: true })
__snakeWay.proceduralClouds()                                          // all the numbers
```

**Fly around freely:** F1 → **Stamina: INFINITE**, then **F** to fly, **Space**
up, **Ctrl** down, **Shift** for 1,000 km/h. Developer controls suspend saving —
use a throwaway run.

---

## 3. The comparison I would look at first

```
docs/evidence/screenshots/
```

| Range | What |
| --- | --- |
| 200–220 | each density configuration: downward, overview, gameplay |
| 230–238 | the recommended configuration, all nine views |
| 239–244 | the recommended configuration in motion |

The density series uses identical cameras, lighting, palette and road location,
so they can be flipped through directly.

**The honest caveat about the numbers:** coverage is measured by painting the
cloud geometry magenta and counting it, because the sky beneath Snake Way is
*also* golden — counting golden pixels would have scored the empty atmosphere as
cloud. So the percentages mean cloud geometry specifically. They are a
diagnostic, not a verdict; yours is the verdict.

---

## 4. Please check that culling is invisible

This is the one change that could have altered the picture without anyone
intending it. Culling stops drawing formations that are outside the view, which
should be undetectable.

```js
await __snakeWay.setProceduralClouds({ cullingEnabled: false })
// look around, then
await __snakeWay.setProceduralClouds({ cullingEnabled: true })
```

Measured, the rendered frame changes **0.000%** of sampled pixels when culling
is switched on, and a test asserts it stays under 0.1%. But if you ever catch a
cloud bank vanishing at the edge of the screen as you turn, that is a culling
bound that is too tight and I want to hear about it immediately — it is the
failure mode this design is most exposed to.

---

## 5. The ten questions

| # | Question | What I measured, for context |
| --- | --- | --- |
| 1 | Does the cloud ocean cover the entire landscape beneath Snake Way? | ~97% of the downward view is cloud geometry |
| 2 | Are there still large regions of exposed golden atmosphere? | largest single uncovered patch is under 2% of the view |
| 3 | Do the clouds retain the approved P1 appearance? | nothing about the archetypes or shading changed; compare 230 against the P1 shots |
| 4 | Does the denser field feel expansive? | — your judgement entirely |
| 5 | Do the clouds overlap naturally? | the lower layer uses an independent random stream, so it cannot line up with the upper |
| 6 | Does it still convey three-dimensional depth? | coverage by distance band is reported, so the far field is not carrying it alone |
| 7 | Is repetition visible? | 8 archetypes, random yaw, scale and tint; no two formations share a position |
| 8 | Does the horizon appear continuously cloud-covered? | overview coverage ~83%, the remainder being legitimate sky |
| 9 | Is Snake Way sufficiently readable? | 0.0% cloud over the immediate centreline at all seven locations |
| 10 | Does performance remain comfortable? | **cannot be answered here** — see §6 |

If the answer to 1 is still no, the levers in order of effect are **Lower 3**,
then **Footprint 1.3**, then **2.5x**. Population alone is the weakest of the
three: tripling it without a lower layer only reached 58% coverage.

---

## 6. Performance — still your measurement to make

The test environment renders on the CPU (SwiftShader), which is the worst case
for this kind of geometry and produces frame times that cannot even be ranked
consistently against each other. Nothing here is a prediction for your machine.

What *is* backend-independent: the recommended configuration submits **fewer
triangles than the sparse P1 field you already played**, and visibility
determination costs under a millisecond.

To measure properly:

```js
const gl = document.createElement('canvas').getContext('webgl2');
const dbg = gl.getExtension('WEBGL_debug_renderer_info');
console.log(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL));   // want: not SwiftShader
```

Then for each configuration: warm up for a few seconds, hold W+Shift for ten,
and read `__snakeWay.visuals().frameIntervalMedianMs`. 16.7 ms means you are
keeping up at 60 Hz. **Do not change any setting during a sampling window** —
changing tessellation rebuilds the meshes and a rebuild stall inside the window
is what wrecked the previous milestone's numbers.

Record:

| Configuration | frame median | p95 | draws | submitted triangles |
| --- | --- | --- | --- | --- |
| Approved P1, culling off | | | | |
| Approved P1, culling on | | | | |
| Recommended | | | | |
| 3x + lower 3 | | | | |

---

## 7. What I know is still unsolved

1. **Hardware performance unvalidated.** The blocking question.
2. **Cloud–road intersection remains architecturally possible.** No case was
   produced at the old density or the new one, so it stays a risk rather than an
   observed defect. There is still no exclusion corridor, deliberately.
3. **The scene fog is still lavender** while the sky is warm. P1 fades its own
   geometry to the sky's golden nadir to work around it, but the underlying
   mismatch is a pre-existing renderer defect and is the reason an immersed view
   through the *sheets* measures 95.8% purple.
4. **The clouds remain smooth.** No scalloping or wisps — convincing at
   gameplay distance, simple close up.
5. **Not integrated.** This is still the developer-only prototype behind a
   dynamic import; a production build contains none of it.

---

## 8. What I need from you

**Which density**, and whether the clouds still look like the ones you approved.
If yes to both, the next step is production integration — which needs its own
authorisation, and which I have not started.

Nothing here is approved or integrated, and I am not claiming the performance is
acceptable.
