# Project Golden Sea (P1) — How to Judge It, and How to Measure It on Your Machine

**What this is:** an isolated research prototype that draws the golden cloud
ocean as real three-dimensional geometry instead of flat painted sheets. It is
developer-only, it is not integrated, and nothing in a production build
contains it.

**What I am NOT claiming:** that it looks right, or that it performs
acceptably. Both are your calls, and the performance question genuinely cannot
be answered on this machine — see §4 below.

**Time:** 10 minutes to look, 20 to measure.

---

## 1. Look at the evidence first

```
docs/evidence/screenshots/
```

| Range | What |
| --- | --- |
| 155–162 | corrected **sheet** renderer, eight views |
| 163–170 | **procedural** geometry, the same eight views |
| 171–178 | **hybrid** — procedural plus distant sheets, same eight views |
| 179 | six frames of camera motion, for parallax |
| 180–185 | shading: refined, E04-measured palette, and occlusion switched off |
| 185–x | the immediate path at seven route locations |
| 190–193 | **forced intersection** cases, cloud deck raised to road level |

The eight views are the same camera framings in every configuration, at the
same world position, so they can be compared directly: gameplay, elevated
overview, low-angle side, straight down, cloud-level, immersed inside cloud,
horizon-facing, and the rounded serpent against cloud.

---

## 2. Run it yourself

```bash
npm run dev          # http://127.0.0.1:5173
```

Press **F3** to hide the HUD for clean looking. Then open the browser console
(F12) and use these:

### Switch between the three configurations

```js
// A — procedural geometry alone, over the corrected golden atmosphere
await __snakeWay.setProceduralClouds({ enabled: true })
__snakeWay.setCloudSheetsVisible(false)

// B — hybrid: procedural geometry plus the distant E04 sheets
__snakeWay.setCloudSheetsVisible(true)

// C — back to the shipped sheet renderer
await __snakeWay.setProceduralClouds({ enabled: false })
__snakeWay.setCloudSheetsVisible(true)
```

The first `enabled: true` takes a moment: it builds eight archetype meshes,
rejects any with topology defects, and bakes their occlusion. Measured at
roughly 0.6 s, once per session.

### Compare the shading treatments

```js
// the refined treatment (default)
await __snakeWay.setProceduralClouds({ useExperimentalPalette: true, occlusionStrength: 0.3 })

// the palette measured from E04 itself, which is paler
await __snakeWay.setProceduralClouds({ useExperimentalPalette: false })

// occlusion and low-frequency variation off, to see what they contribute
await __snakeWay.setProceduralClouds({ occlusionStrength: 0, variationStrength: 0 })

// softer or harder tonal band edges
await __snakeWay.setProceduralClouds({ bandSoftness: 0.12 })   // softer
await __snakeWay.setProceduralClouds({ bandSoftness: 0.02 })   // harder
```

### Fly for as long as you like

Powered flight drains the stamina bar in about twelve seconds, which makes
evaluating a cloud ocean from the air impractical. **F1** opens the developer
panel; under the progression controls there are two new buttons:

| Button | What it does |
| --- | --- |
| **Stamina: normal / INFINITE** | holds stamina at maximum and charges nothing for running, flight or accelerated flight |
| **Refill stamina** | a one-off top-up, if you would rather keep the drain on |

Or from the console:

```js
__snakeWay.setInfiniteStamina(true)
__snakeWay.infiniteStamina()        // check which way it is set
__snakeWay.setStamina(100)          // one-off refill
```

With it on: **F** takes off from anywhere, **Space** climbs, **Ctrl** descends,
and **Shift** in flight gives you 1,000 km/h. That is the fastest the cloud
field is ever asked to repopulate, so it is also the hardest case for the
population update.

**It suspends saving for the session — in both directions.** Once a session has
had infinite stamina, its journey distance is not something play could have
produced, and switching it back off does not undo that. Use a throwaway run.
It does not make the character faster: it removes the endurance limit, not the
speed limit.

### Change the cloud field

```js
await __snakeWay.setProceduralClouds({ formationsPerCell: 4 })      // denser
await __snakeWay.setProceduralClouds({ cellRadius: 8 })             // see further
await __snakeWay.setProceduralClouds({ verticalOffsetMetres: 0 })   // deck at road level
await __snakeWay.setProceduralClouds({ maxScaleMetres: 450 })       // bigger banks
```

`verticalOffsetMetres: 0` is how you reproduce the intersection problem in §5.

---

## 3. Representative camera positions

`__snakeWay.goToLocation(id)` jumps to a route location; `inspectCharacter`
frames it. **Both suspend saving for the session — use a throwaway run.**

```js
await __snakeWay.goToLocation('straightaway')   // also: sweeping, rolling, ridge,
                                                // cloud, descending, serpentine

__snakeWay.inspectCharacter(null)                                             // gameplay
__snakeWay.inspectCharacter({ relativeDegrees: 0,  distanceMetres: 700, heightMetres: 420 })  // overview
__snakeWay.inspectCharacter({ relativeDegrees: 90, distanceMetres: 260, heightMetres: 12 })   // low angle
__snakeWay.inspectCharacter({ relativeDegrees: 0,  distanceMetres: 2,   heightMetres: 300 })  // straight down
__snakeWay.inspectCharacter({ relativeDegrees: 75, distanceMetres: 320, heightMetres: -70 })  // cloud level
__snakeWay.inspectCharacter({ relativeDegrees: 20, distanceMetres: 6,   heightMetres: -120 }) // immersed
__snakeWay.inspectCharacter({ relativeDegrees: 135,distanceMetres: 420, heightMetres: 30 })   // horizon
__snakeWay.inspectCharacter({ relativeDegrees: 100,distanceMetres: 90,  heightMetres: -26 })  // serpent body
```

### Movement speeds

The cloud field repopulates as you travel, so judge it moving, not parked.

```js
__snakeWay.setExperienceForSpeed(30)    // early-journey running
__snakeWay.setExperienceForSpeed(100)   // developed runner
__snakeWay.setExperienceForSpeed(300)   // late-journey
```

Then hold **W + Shift** to run. **F** toggles flight, **Shift** in flight
accelerates to 1,000 km/h — the fastest the field is ever asked to repopulate.

---

## 4. Measure performance on YOUR machine

**This is the measurement that matters, and I could not make it.** The browser
suite runs headless, where Chromium rasterises on the CPU with SwiftShader.
That is the worst possible case for a large opaque triangle load, so my numbers
are a floor, not a prediction.

### Check which backend you are actually using

```js
const gl = document.createElement('canvas').getContext('webgl2');
const info = gl.getExtension('WEBGL_debug_renderer_info');
console.log(gl.getParameter(info.UNMASKED_RENDERER_WEBGL));
```

If that says **SwiftShader**, **ANGLE ... SwiftShader**, or **Software**, you
are *not* hardware-accelerated and the numbers will be as bad as mine. In
Chrome, check `chrome://gpu` — "WebGL: Hardware accelerated" is what you want.

### Read the frame timing

**F2** shows the technical readout, which includes frame interval and render
time. For numbers you can write down:

```js
const v = __snakeWay.visuals();
console.log({
  frameMedian: v.frameIntervalMedianMs,
  frameP95: v.frameIntervalP95Ms,
  renderMedian: v.renderMedianMs,
  renderP95: v.renderP95Ms,
  drawCalls: v.drawCalls,
  triangles: v.triangles,
});
console.log(__snakeWay.proceduralClouds());
```

`frameIntervalMedianMs` is the number to compare. 16.7 ms is 60 Hz; the display
will cap you there, so **if a configuration reports ~16.7 ms it is keeping up**.
Anything meaningfully above that is not.

### Measure the six phases separately

They have different costs and mixing them is what made my own numbers
unusable — a rebuild stall inside a sampling window reported the same
configuration at 100 ms once and 16.7 ms another time.

**Rule: never rebuild geometry or change configuration during a sampling
window, and always warm up first.**

```js
// Phase 1 — INITIAL RESOURCE ALLOCATION. One-off, at first enable.
const t0 = performance.now();
await __snakeWay.setProceduralClouds({ enabled: true });
console.log('initial build ms', performance.now() - t0);
console.log(__snakeWay.proceduralClouds().buildMilliseconds);

// Phase 2 — CONFIGURATION REBUILD. Changing tessellation rebuilds all 8 archetypes.
const t1 = performance.now();
await __snakeWay.setProceduralClouds({ nearResolution: 30 });
console.log('rebuild ms', performance.now() - t1);
await __snakeWay.setProceduralClouds({ nearResolution: 36 });   // back to default

// Phase 3 — STEADY STATE. Warm up, then sample without touching anything.
await new Promise(r => setTimeout(r, 4000));            // warm up
await new Promise(r => setTimeout(r, 8000));            // sampling window
console.table([__snakeWay.visuals()]);

// Phase 4 — CONTINUOUS MOVEMENT. Hold W+Shift yourself for 10 s, then:
console.table([__snakeWay.visuals()]);

// Phase 5 — SPATIAL CELL POPULATION CHANGES. Travelling fast crosses cells.
__snakeWay.setExperienceForSpeed(300);
// hold W+Shift for 15 s, then read updateMilliseconds:
console.log(__snakeWay.proceduralClouds().updateMilliseconds);

// Phase 6 — FLOATING-ORIGIN REBASE. Watch for the anchor chunk changing.
setInterval(() => console.log(__snakeWay.snapshot().anchorChunkIndex), 1000);
```

### Record these fields, for each phase and configuration

```js
const v = __snakeWay.visuals();
const c = __snakeWay.proceduralClouds();
const gl = document.createElement('canvas').getContext('webgl2');
const dbg = gl.getExtension('WEBGL_debug_renderer_info');
console.table([{
  backend: gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL),
  browser: navigator.userAgent,
  resolution: `${document.querySelector('canvas').width}x${document.querySelector('canvas').height}`,
  devicePixelRatio: window.devicePixelRatio,
  visibleFormations: c?.visibleFormationCount,
  submittedFormations: c?.formationCount,
  visibleTriangles: c?.visibleTriangles,
  submittedCloudTriangles: c?.triangles,
  sceneTriangles: v.triangles,
  drawCalls: v.drawCalls,
  cpuSubmitMedianMs: v.renderMedianMs,
  frameMedianMs: v.frameIntervalMedianMs,
  frameP95Ms: v.frameIntervalP95Ms,
  geometryKB: Math.round((c?.geometryBytes ?? 0) / 1024),
  textures: v.textures, geometries: v.geometries, programs: v.programs,
}]);
```

**GPU timing**, where your browser exposes it: check for
`EXT_disjoint_timer_query_webgl2` in `gl.getSupportedExtensions()`. Chrome
usually withholds it from page content; if it is absent, the frame interval is
the best available signal and should be read as such.

**Repeat each matched run at least three times** and keep all three. If the
spread between repeats is wider than the difference between configurations, the
measurement is not resolving the thing you are trying to measure — which is
exactly the state my software-rendered numbers were in.

### The comparison worth recording

For each of the three configurations, hold W+Shift for ten seconds and then
read the numbers:

| Configuration | frame median | frame p95 | draws | triangles |
| --- | --- | --- | --- | --- |
| sheets | | | | |
| procedural | | | | |
| hybrid | | | | |

If procedural holds ~16.7 ms on your hardware, the cost question is settled in
its favour and the remaining questions are purely artistic. If it does not,
§4 of my handoff has a costed optimisation path that has deliberately not been
built yet.

---

## 5. The two things I know are unsolved

### Roadway intersection

Nothing in the placement knows where Snake Way is. The deck is pushed 80 m
below the cloud surface so formations' tops sit at the surface, which keeps the
walkable path clear everywhere I measured — but it is not a guarantee.

Reproduce it:

```js
await __snakeWay.setProceduralClouds({ verticalOffsetMetres: 0 })
```

Screenshots 190–193 show this at four deck depths. I did **not** build an
exclusion corridor, because you ruled it out and you were right to: the road is
supposed to enter and emerge from cloud, and a corridor would carve a visible
empty trench along the entire route.

### Performance headroom is real but unbuilt

The field populates a square window around the camera and nothing is
frustum-culled, so most formations submitted are behind or beside you. The
measured in-frustum fraction is in the handoff. That is the single largest
available saving and it is not implemented, because you asked for the evidence
before the optimisation.

---

## 6. Questions I need answered

| # | Question |
| --- | --- |
| 1 | **Artistic quality** — do these read as Dragon Ball Z golden clouds? |
| 2 | **Volume** — does the cloud ocean read as three-dimensional now? |
| 3 | **Coloration** — refined palette, or the paler E04-measured one? Compare 180 against 182. |
| 4 | **Atmospheric depth** — do the gaps reveal golden atmosphere convincingly? |
| 5 | **In motion** — does it hold up moving, not just in stills? |
| 6 | **Performance on your hardware** — the table in §4. |
| 7 | **Sheets, procedural, or hybrid** — is there still a role for distant sheets? |
| 8 | Should I proceed to the optimisation path, or is P1 rejected? |

Nothing here is approved, integrated, or claimed to be production-ready.
