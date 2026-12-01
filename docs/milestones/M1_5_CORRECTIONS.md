# M1.5 — Serpent Edge Pre-Playtest Correction Pass

**Status: development complete. Automated validation complete. Human visual
and gameplay approval pending.**

Baseline `3c94e52`. Four bounded corrections: teeth on every graphics preset,
a continuous supporting lip, the distance-LOD limitation documented rather
than worked around, and the repeated-impact contract stated exactly and
measured.

---

## 1. Teeth on every graphics preset (§2)

`detailStrideLimit: 2 → 3`.

The limit is compared against the chunk's mesh sample stride, and low's
`nearMeshSampleStride` is 3 — so at 2 no chunk at the low preset qualified and
a low-preset player saw no serpent teeth anywhere on Snake Way. 3 admits every
preset.

| Preset | Mesh stride | Teeth before | Teeth now |
| --- | --- | --- | --- |
| low | 3 | **none** | yes |
| medium | 2 | yes | yes |
| high | 1 | yes | yes |

Simplified geometry was not needed: a tooth is already four triangles, and the
low preset's coarser stride reduces the lip proportionally without touching the
teeth, whose spacing comes from the global station and is deliberately
independent of the stride.

**Gameplay is untouched by the preset.** `withGraphicsPreset` replaces
`graphics` only; `edgeDeflection`, `character.radiusMetres` and
`route.roadWidthMetres` are asserted equal across all three presets, compared
as whole objects so a field added to one and not the other cannot slip through.
That assertion exists because the brief asks for it explicitly — graphics
settings must not alter authoritative gameplay behaviour — and because the
protection reads `character.radiusMetres` for its clearance.

Evidence: `326-m15-corrected-preset-low/medium/high`, matched against the
previous pass's `323-m15-preset-low`.

---

## 2. The continuous supporting lip (§3)

A low wedge running the full length of both edges, 0.08 m tall as specified.

### Cross-section

```
        inner ------ ramp ------> top          0.08 m rise over 0.25 m run
          |                        |            (about 18 degrees)
          |                   outer face        vertical, 0.08 m, at halfWidth
          |                        |
    roadway surface          serpent flank below
```

Two quads per longitudinal segment per edge; eight triangles a segment.

- **The ramp, not a second vertical face**, is what keeps this from reading as
  a guardrail. There is no post, no top rail, nothing overhanging the road and
  nothing to trip over. At 8 cm it is a quarter of the way to the character's
  knee.
- **The outer face is structural, not decorative.** Without it the 8 cm of
  rise would leave the top of the flank floating below the lip's outer corner
  with a sliver of sky through the gap.
- **The ramp width matches `spikeBaseWidthMetres`**, so each tooth's footprint
  sits squarely on the lip instead of straddling its inner edge. That is what
  closes the join that could open on a steep grade.

### Requirements, and how each is met

| Requirement | How |
| --- | --- |
| Pale blue-grey, consistent with the teeth and E02 | `lipShade: 0.9` modulates the E02 scale texture, exactly as the teeth's two shades do. The blue-grey is E02's; the texture stays the sole colour authority (M1.4-D1 D-30), so the lip cannot drift away from the teeth or the flank beside it. |
| Continuous along both edges | Built per edge over the chunk's own samples, every chunk, at every stride. |
| Correct through curves and elevation | Positions come from the chunk's centreline samples and the local surface normal, so it banks and grades with the road. The ramp normal is derived from its own edge vectors rather than assumed, so the shading stays correct on grade. |
| No seams at chunk boundaries | Both endpoints are forced. See below — this is the part that needed care. |
| No meaningful width reduction | The gameplay boundary is `\|lateral\| > halfWidth` and is not geometric; nothing here touches it. Geometrically the ramp occupies 0.25 m of an 11 m road as an 18° chamfer. Asserted: no lip vertex reaches further inboard than the configured ramp width. |
| Floating-origin compatible | Built in the chunk's local frame from the chunk's own samples; a rebase is absorbed by the group matrix. Asserted: at chunk 400 (800 km along) no edge vertex exceeds 10 km from the chunk origin, and the same chunk built twice is bit-identical. |
| Efficient, batched | Appended into the chunk's existing position/normal/colour/uv arrays and its existing flank material group. **Zero additional draw calls**, asserted by group count. Disposal comes free with the chunk geometry. |
| Not a collider | Nothing in `src/player/` reads any of it. Glancing Edge Deflection remains the sole edge response. |

### Why the endpoints are forced

The strip walks the chunk's samples at the mesh stride so it follows the road
exactly as the surface does. But `sampleCount - 1` is not generally a multiple
of the stride: at 1001 samples and stride 3 a plain walk stops at index 999,
**two metres short of the chunk's end**. That is a visible gap at every seam —
and a *different* gap on each side of an LOD transition, where the two chunks
were built at different strides.

So the final sample is always emitted. Chunk N's last sample and chunk N+1's
first sample are the same station on the same route, so the strips meet exactly
whatever strides they were built at. `serpentEdgeLip.test.ts` asserts this at
strides 1, 2, 3, 4, 6, 7 and 8, asserts the stride-1-against-stride-8
transition, and *demonstrates the gap the forcing prevents* so that removing
the forcing fails a test rather than quietly producing a seam.

### Developer control

A third panel row, independent of the teeth:

| Control | Effect |
| --- | --- |
| **Lip: ON / off** | the lip alone; the teeth do not move |
| **0.04 / 0.08 / 0.12 / 0.2 m** | height comparison |
| **Lip only** | teeth suppressed, lip kept — what a distant chunk shows |
| **Restore** | back to the production edge |

Evidence: `332-m15-lip-rim-off/008/020/only`,
`332-m15-lip-raking-off/008/020/only`, `331-m15-corrected-gameplay`.

---

## 3. Distance-based edge LOD (§4)

Documented, not changed. No chunk window was altered and no visible spike
distance was reduced.

| Fact | Value |
| --- | --- |
| Chunk window | 1 behind, 2 ahead (`render.chunksBehind`, `render.chunksAhead`) |
| Greatest chunk distance reachable | **2** |
| `lodDistanceChunks` | low 1, medium 2, **high 3** |
| Near mesh stride | low 3, medium 2, high 1 |
| Far mesh stride | low 8, medium 6, high 4 |
| `detailStrideLimit` (teeth omitted beyond this stride) | **3** |

**The rule.** A chunk at distance > `lodDistanceChunks` is built at the far
stride. A chunk whose stride exceeds `detailStrideLimit` emits lip but no
teeth.

**When the omission is reachable.** Only when some live chunk's distance
exceeds `lodDistanceChunks` *and* the resulting far stride exceeds 3:

- **high**: distance must exceed 3, but the window caps it at 2 — **never
  reachable**.
- **medium**: distance must exceed 2, capped at 2 — **never reachable**.
- **low**: distance must exceed 1, which happens at distance 2, and low's far
  stride of 8 exceeds 3 — **reachable today**, for the single furthest-ahead
  chunk.

So at low the furthest chunk already carries lip only, which is the behaviour
the omission was written for. At medium and high every live chunk carries
teeth.

**If the chunk window changes.** Widening `chunksAhead` past
`lodDistanceChunks` activates the omission at that preset immediately, with no
code change: chunks beyond the LOD distance switch to the far stride (6 at
medium, 4 at high), both of which exceed `detailStrideLimit` of 3, so they
would emit lip only. That is the intended behaviour and it is already covered —
`serpentEdgeGeometry.test.ts` asserts stride 8 produces zero teeth, and
`serpentEdgeLip.test.ts` asserts the lip survives a coarse stride. Nothing
needs to be revisited unless visual or hardware evidence says the near cost is
too high.

Existing regression coverage retained in full.

---

## 4. The repeated-impact contract (§5)

Stated exactly, measured, and **not changed** — because the measurement shows
it already does what the brief asks.

| Question | Answer |
| --- | --- |
| The budget | **1** deflection (`maxConsecutiveDeflections`) |
| What consumes it | One *applied impulse*. A contact held without an impulse does not consume it. |
| What replenishes it | Returning to within **60%** of the half-width (`contactResetLateralFraction: 0.6`) — inside 3.3 m of the centre on an 11 m road. |
| Replenishment basis | **Positional / contact-state.** Not time. |
| Must the player move away from the edge? | **Yes.** That is the whole discriminator. |
| How exploitation is distinguished | A player correcting a steering error crosses the reset line in the course of correcting it. A player holding the key outward never does: the deflection returns only 10% of their outward velocity inboard, far less than the 40% of the half-width the reset demands. |

There is a second, independent gate: a **0.12 s impulse suppression** window.
Inside it a qualifying contact is still *held* — the player stays on the road —
but the inward impulse and speed penalty are not applied twice for what the
mechanism treats as one contact. §12 forbids both alternatives by name (a
temporary hole in protection; forcing a qualifying impact to become a fall),
so `held-without-impulse` is the only remaining behaviour and it is the safe
one.

**Two time-based forms were tried first and both failed**, which is why the
rule is positional: a contact-*time* budget let the scraper bounce
intermittently and reset the clock each bounce; a continuous-*clear*-time reset
produced the same exploit at a longer rhythm.

### Does it reject legitimate recovered impacts?

**No.** Scenario C below: impact, a 0.17 s inward recovery, second impact — the
second comes back `deflected`, with the full impulse and a refilled budget. No
correction is therefore proposed, as §6 instructs.

One judgement call is worth surfacing rather than burying: the reset line is at
60% of the half-width, so a *token* correction is not enough. A player who
drifts to 4 m of 5.5 m and immediately scrapes again still falls. That is
deliberate — it is what makes the rule un-exploitable — but it is a tuning
knob, and `contactResetLateralFraction` is where it lives if playtesting says
it is too strict.

---

## 5. The eight scenarios (§6)

Measured in `tests/integration/repeatedImpacts.test.ts`, which prints this
table on every run. Fixed step 1/60 s; approaches placed directly rather than
steered into, because a steering key produces whatever angle the model reaches
and that would test the steering rather than the edge.

```
budget 1, reset inside 60% of the half-width, suppression 0.12s, threshold 15deg

A. SINGLE QUALIFYING SHALLOW IMPACT
  A single qualifying impact #1        5.00deg   60.0->  53.0 m/s dt=0.000s dx=0.98m budget 0->1 supp=0.120s grounded=true  HELD deflected

B. TWO CONSECUTIVE IMPACTS, NO RECOVERY
  B no recovery #1                     5.00deg   60.0->  53.0 m/s dt=0.000s dx=0.98m budget 0->1 supp=0.120s grounded=true  HELD deflected
  B no recovery #2                     5.00deg   60.0->  59.2 m/s dt=0.033s dx=1.72m budget 1->1 supp=0.087s grounded=false fell budget-exhausted

C. IMPACT, 0.17s RECOVERY, SECOND IMPACT
  C recovered #1                       5.00deg   60.0->  53.0 m/s dt=0.000s dx=0.98m budget 0->1 supp=0.120s grounded=true  HELD deflected
  C recovered #2                       5.00deg   60.0->  53.0 m/s dt=0.183s dx=9.06m budget 0->1 supp=0.120s grounded=true  HELD deflected

C2. RECOVERY INSIDE THE SUPPRESSION WINDOW
  C2 instant #1                        5.00deg   60.0->  53.0 m/s dt=0.000s dx=0.98m budget 0->1 supp=0.120s grounded=true  HELD deflected
  C2 instant #2                        5.00deg   60.0->  58.9 m/s dt=0.033s dx=1.85m budget 0->0 supp=0.087s grounded=true  HELD held-without-impulse

D. SUSTAINED OUTWARD STEERING
  D sustained #1                       6.91deg   60.0->  52.9 m/s dt=0.000s dx=0.98m budget 0->1 supp=0.120s grounded=true  HELD deflected
  D sustained #2                      11.41deg   48.7->  47.9 m/s dt=0.100s dx=4.96m budget 1->1 supp=0.020s grounded=false fell budget-exhausted
  D sustained #3                      58.53deg   47.9->  47.9 m/s dt=4.450s dx=0.00m budget 1->1 supp=0.020s grounded=false fell angle-too-steep

E. ALTERNATING EDGES
  E right edge                         5.00deg   60.0->  53.0 m/s dt=0.000s dx=1.23m budget 0->1 supp=0.120s grounded=true  HELD deflected
  E left edge                          5.00deg   60.0->  53.0 m/s dt=0.183s dx=9.06m budget 0->1 supp=0.120s grounded=true  HELD deflected
  E right edge                         5.00deg   60.0->  53.0 m/s dt=0.183s dx=9.06m budget 0->1 supp=0.120s grounded=true  HELD deflected
  E left edge                          5.00deg   60.0->  53.0 m/s dt=0.183s dx=9.06m budget 0->1 supp=0.120s grounded=true  HELD deflected

F. SERPENTINE CURVE (station 20600 m, curvature 1.54e-3 /m)
  F curve attempt 1                    5.09deg   60.0->  53.0 m/s dt=0.000s dx=1.22m budget 0->1 supp=0.120s grounded=true  HELD deflected
  F curve attempt 2                    5.09deg   60.0->  53.0 m/s dt=0.183s dx=9.05m budget 0->1 supp=0.120s grounded=true  HELD deflected
  F curve attempt 3                    5.09deg   60.0->  53.0 m/s dt=0.183s dx=9.05m budget 0->1 supp=0.120s grounded=true  HELD deflected

G. QUALIFYING THEN STEEP
  G then steep #1                      5.00deg   60.0->  53.0 m/s dt=0.000s dx=0.98m budget 0->1 supp=0.120s grounded=true  HELD deflected
  G then steep #2                     30.00deg   60.0->  59.2 m/s dt=0.033s dx=1.72m budget 0->0 supp=0.087s grounded=false fell angle-too-steep

H. REPEATED SHALLOW IMPACTS BY SPEED
  H 30 m/s #1                          5.00deg   30.0->  26.9 m/s dt=0.000s dx=0.50m budget 0->1 supp=0.120s grounded=true  HELD deflected
  H 30 m/s #2                          5.00deg   30.0->  29.9 m/s dt=0.033s dx=0.95m budget 0->0 supp=0.087s grounded=true  HELD held-without-impulse
  H 100 m/s #1                         5.00deg  100.0->  88.9 m/s dt=0.000s dx=1.57m budget 0->1 supp=0.112s grounded=true  HELD deflected
  H 100 m/s #2                         5.00deg  100.0->  98.8 m/s dt=0.033s dx=3.12m budget 0->0 supp=0.078s grounded=true  HELD held-without-impulse
  H 300 m/s #1                         5.00deg  300.0-> 268.2 m/s dt=0.000s dx=4.60m budget 0->1 supp=0.107s grounded=true  HELD deflected
  H 300 m/s #2                         5.00deg  300.0-> 298.0 m/s dt=0.033s dx=9.43m budget 0->0 supp=0.074s grounded=true  HELD held-without-impulse
```

### What the table says

**A** — one shallow impact is held and costs ~12% of speed.

**B** — a second impact with no recovery falls. This is the exploit gate.

**C** — a second impact *after* a real recovery is fully protected,
impulse included. **This is the requirement §5 was most concerned about, and
it is met.**

**C2** — a recovery compressed inside the 0.12 s suppression window still
*holds* the player; it just does not charge the impulse twice. Grounded stays
true. Added because the first version of scenario C recovered in a single step
and reported `held-without-impulse`, which looked like a failure and was
correct behaviour measured unrealistically.

**D** — the discriminator working. The first contact is held; the second, at
11.41° — *a qualifying shallow angle* — is refused as `budget-exhausted`
because the player never came back inboard. The player then leaves the road.
Sustained outward steering cannot be ridden, and the peak speed never exceeds
the entry speed.

**E** — alternating edges are each fully protected, because crossing an 11 m
road to reach the other edge necessarily passes inside the reset line. That
falls out of a positional rule rather than needing a special case.

**F** — on a 1.54e-3 /m curve the measured angle is 5.09° rather than 5.00°,
because the heading is re-corrected by local curvature every step and the
angle reported is the angle at the moment of crossing, which is what §7.1
defines. Well inside the threshold; all three attempts held.

**G** — a full budget does not buy a steep departure. The angle is checked
before the budget, which is also why the reported reason is the useful one.

**H** — 30, 100 and 300 m/s all behave identically. Momentum retention is
88–90% of the entry speed on the impulse contact, which is the configured 90%
of the tangential component.

### Legitimate recovery versus sustained exploitation

The two are distinguished by one number, and the table shows it directly:
**scenario C's second impact travelled 9.06 m between contacts and came back
inboard; scenario D's second impact travelled 4.96 m and never did.** C is
protected, D is not. The angle was shallower in D's second contact than the
threshold — so it is not the angle that separates them, it is the recovery.

---

## 6. Preserved behaviour (§7)

Re-asserted, not assumed. All still pass:

| Behaviour | Where asserted |
| --- | --- |
| Protection strictly below 15° | §17 matrix rows at 5°, 14° |
| Unprotected at exactly 15° and above | §17 rows at 15°, 16°, 30°, 45° |
| Swept crossing detection | per-substep evaluation; 300 m/s row |
| High-speed correctness | H, and §17 at 300 m/s |
| Left and right edges | E, and §17's left-edge row |
| Momentum preservation | H: 88–90% retained |
| No vertical impulse | the response writes lateral, speed and heading only; `heightMetres` untouched |
| Airborne, flight, falling, restart | `edgeDeflection.test.ts` §10.2–§10.7 |
| Corrected impact diagnostics | `edgeDeflectionDiagnostics.test.ts` |

General acceleration, steering, jumping, flight and maximum speed are
unchanged — no file under `src/player/` other than `EdgeDeflection.ts` was
touched, and that change was the `disabled` ordering in the previous pass.

---

## 7. Incremental geometry cost (§10)

Measured as pairs taken seconds apart at the same station, with only one
variable changing. All counts are exact; **no frame-time figure here should be
read as a performance result** — see below.

### The teeth

| | teeth off | teeth on |
| --- | --- | --- |
| Scene triangles | 679,818 | 766,930 |
| Teeth | 0 | 17,778 |
| Tooth triangles | 0 | 71,112 |
| Tooth vertices | 0 | 213,336 |
| **Draw calls added** | — | **0** |

### The supporting lip

| | lip off | lip on |
| --- | --- | --- |
| Scene triangles submitted | 1,034,930 | 1,066,930 |
| Lip triangles built | 0 | **50,000** |
| Lip segments | 0 | 6,250 |
| Chunks carrying lip | 0 / 7 | **7 / 7** |
| **Draw calls** | **31** | **31** |

Two honest notes on that table:

- **Draw calls are identical at 31.** That is the assertion §3 asked for,
  measured rather than argued: the lip appended into the chunk's existing
  flank material group, so it is free in submission terms.
- **The scene-triangle delta (+32,000) is smaller than the lip's built count
  (50,000)** because frustum culling does not submit every chunk's geometry
  every frame. The built figure is the memory cost; the submitted figure is
  the per-frame cost. Both are given rather than picking whichever looked
  better.

### By preset

| Preset | Teeth | Tooth triangles | Lip triangles | Detailed chunks |
| --- | --- | --- | --- | --- |
| low | 13,334 | 53,336 | 9,016 | 3 / 4 |
| medium | 17,778 | 71,112 | 17,336 | 4 / 5 |
| high | 26,666 | 106,664 | 50,000 | 6 / 7 |

The lip scales with the mesh stride, which is the intended coupling: a chunk
coarse enough to drop its teeth also carries a coarser lip. Note `3/4` at low —
that is the distance-based omission actually engaging, for the furthest chunk,
exactly as §3 above predicts.

### Hardware performance: still unknown

| | spikes off | spikes on |
| --- | --- | --- |
| Mean frame interval | 615.45 ms | 638.58 ms |

**This is not a performance result and must not be read as one.** 615 ms per
frame is software rasterisation (SwiftShader) in a headless container. A 23 ms
difference inside a 615 ms frame attributes nothing — and the same measurement
on the previous run gave 33 ms and 42 ms for the same geometry, which is the
clearest possible demonstration that the instrument cannot rank these.

The hardware uncertainty recorded in the previous pass is retained in full.
AC23 remains **BLOCKED**.

---

## 8. Verification

| Check | Result |
| --- | --- |
| `npm test` (unit + integration) | **792 passed**, 46 files |
| Baseline preserved | 766 before, 792 now — 26 added, none removed |
| Typecheck | clean |
| Lint | clean |
| Format | clean |
| `npm run build` | clean |
| `npm run check:production` | **PASSED** — no developer symbols |
| Browser suite, §16 / §17 / §18 | all passing |

### New coverage, against §8's list

| Required | Where |
| --- | --- |
| Edge visibility across all graphics presets | `serpentEdgeLip.test.ts` — teeth and lip asserted at low, medium and high mesh strides; `serpentEdge.spec.ts` §16.4 asserts it in the browser and captures it |
| Continuous lip geometry | `serpentEdgeLip.test.ts` — strip exists, 8 triangles a segment, scales with height, switchable without touching the teeth, no added draw call |
| Chunk-boundary continuity | `serpentEdgeLip.test.ts` — endpoints at strides 1–8, stride-1-against-stride-8 transition, and the gap a non-forced walk would leave; `serpentEdgeStability.test.ts` — **world-space** coincidence through real chunk frames, under 1 mm |
| Floating-origin stability | `serpentEdgeStability.test.ts` — no edge vertex beyond 10 km of its chunk origin at 800 km along; same chunk built twice is bit-identical |
| Graphics-preset independence of gameplay | `serpentEdgeLip.test.ts` — `edgeDeflection` compared as a whole object across all three presets, plus character radius and road width |
| Repeated-impact and recovery | `repeatedImpacts.test.ts` — 11 tests, scenarios A–H plus C2 |
| Resource disposal | `serpentEdgeStability.test.ts` — same attribute set and group count with and without the edge, index growth exactly 3 per reported triangle, no second buffer |

### Two test defects found and fixed during this pass

Recorded because both produced plausible-looking wrong numbers rather than
obvious failures:

1. **Incoming speed captured before the scenario re-placed the character**, so
   an ordinary momentum loss read as the mechanic *adding* speed.
2. **The §18 lip measurement slept for a fixed two seconds** after an edge
   change. `setSerpentEdge` invalidates every chunk, and at ~600 ms a frame the
   sample landed mid-rebuild with **zero chunks present** — reporting 0 lip
   triangles with the lip switched on. It now waits on the actual chunk count,
   and both branches assert the rebuild completed, because a zero-chunk reading
   satisfied the lip-off case and told you nothing.

---

## 9. Evidence index (§10)

| Screenshot | Shows |
| --- | --- |
| `326-m15-corrected-preset-low` | **the §2 correction** — teeth and lip at Low, against `323-m15-preset-low` which had neither |
| `326-m15-corrected-preset-medium/high` | the same preset set, re-captured |
| `332-m15-lip-rim-off` | teeth with no lip: the valleys run down to the roadway |
| `332-m15-lip-rim-008` | the specified 0.08 m: a continuous band joins the tooth bases |
| `332-m15-lip-rim-020` | 0.2 m, for comparison — clearly visible as a band |
| `332-m15-lip-rim-only` | lip with the teeth suppressed: what a distant chunk draws |
| `332-m15-lip-raking-*` | the same four, at a raking angle along the rim |
| `320-m15-location-*`, `321-m15-chunk-boundary` | re-captured with the lip present |

### An evidence defect worth recording

The first lip comparison pair (`327-m15-lip-off` / `328-m15-lip-008`, since
deleted along with the capture code that produced them) was
**unusable and I nearly filed it**: the two images are pixel-identical. The
camera pose looked across the road, where the far rim is ~25 m away and 8 cm
is subpixel, and the near rim was out of frame. A comparison that cannot show
the thing being compared is not evidence.

The replacement stands the character on the rim and shoots from two poses, and
**logs the live tooth and lip counts for every frame** so an image cannot
disagree with the geometry it claims to show. That immediately caught a second
defect: `detailStrideLimit: 0` from the "lip only" row was leaking into the
next pose's whole set, so four frames labelled teeth-plus-lip were in fact
lip-only. Every row now sets the field explicitly and asserts that the frame
matches its own filename.

---

## 10. Acceptance criteria, as amended

Only rows that changed are listed; the rest stand as recorded in `M1_5.md`.

| AC | Criterion | Was | Now | Evidence |
| --- | --- | --- | --- | --- |
| AC02 | Appearance matches the anime reference | PENDING HUMAN | **PENDING HUMAN** | lip added; still the owner's call |
| AC10 | Level of detail omits distant spikes | PARTIAL | **PASS** | the rule works and is now *reachable* at low (3/4 detailed chunks measured); unreachable at medium and high is a documented window limitation, §3 |
| AC23 | Performance acceptable | BLOCKED | **BLOCKED** | counts exact; three runs of the same geometry gave 23, 33 and 42 ms deltas inside a 615 ms frame |
| AC24 | Teeth present on every graphics preset | — | **PASS** | §1; `serpentEdgeLip.test.ts`; `326-*` |
| AC25 | Continuous supporting lip | — | **PASS** | §2; `serpentEdgeLip.test.ts`; `332-*` |
| AC26 | Lip adds no draw call | — | **PASS** | 31 draw calls with and without |
| AC27 | No seam at a chunk boundary | — | **PASS** | world-space coincidence under 1 mm across a stride-1/stride-8 transition |
| AC28 | Floating-origin stable | — | **PASS** | `serpentEdgeStability.test.ts` |
| AC29 | Graphics preset cannot change gameplay | — | **PASS** | `edgeDeflection` identical across presets, compared whole |
| AC30 | Legitimate recovered impact stays protected | — | **PASS** | scenario C |
| AC31 | Sustained outward steering cannot be exploited | — | **PASS** | scenario D |

**Development complete. Automated validation complete. Human visual and
gameplay approval pending.** Only the project owner may resolve that.

---

## 11. Remaining limitations

1. **Hardware performance is unmeasured** (AC23). The only instrument
   available cannot rank a 23–42 ms delta inside a 615 ms software-rasterised
   frame. §8 of the validation guide asks the owner for the four readings that
   would settle it.
2. **The distance-based tooth omission is unreachable at medium and high.**
   Documented in §3, deliberately not worked around — the brief forbids
   changing the chunk window to activate an optimisation.
3. **0.08 m is an experimental lip height**, as stated in the brief. 0.04,
   0.12 and 0.2 m are one click away and captured for comparison.
4. **The reset threshold is a judgement call.** 60% of the half-width means a
   token correction is not enough to refill the budget. That is what makes the
   rule un-exploitable, but whether it is too strict is a playtest question;
   `contactResetLateralFraction` is the knob.
5. **Scene fog is still lavender** — ADR-0030's open risk, inherited.
6. **The teeth and lip are not colliders and are not intended to become
   colliders** (§9 of the original brief).


---

## 12. Defect: the right-hand edge's teeth were inside-out

Reported by the owner after the correction pass: *"it seems like you used the
approved spikes on the left side but the right side still has the L-shaped
spikes."*

Correct, and the cause was a single wrong assumption in the tooth builder.

The face loop swapped its winding when `side > 0`, with the comment *"the
order flips per side because the lateral axis flips with it."* That is false.
`corners` is built from fixed plus-or-minus multiples of the local forward and
lateral axes; **only the base centre moves with the side.** So the corner
ordering is identical on both edges, and the swap did not correct anything —
it inverted every normal on the right-hand edge.

Measured, before the fix, as the dot product of each face normal against the
direction from the spike's axis to that face:

| | face 0 | face 1 | face 2 | face 3 |
| --- | --- | --- | --- | --- |
| left edge (`side -1`) | +0.632 | +0.959 | +0.632 | +0.959 |
| right edge (`side +1`) | **−0.632** | **−0.959** | **−0.632** | **−0.959** |

An exact negation: every face on the right edge pointed inward.

**Why it looked like the old L-shape specifically.** The flank material is
`FrontSide`, so a triangle whose normal points inward is back-face culled.
The right edge's outer faces were therefore not drawn at all, and the camera
saw straight through each hollow tooth to the lit interior of its far faces.
Inside-out teeth read as flat plates with a foot — which is exactly the
appearance the per-face normals were introduced to fix on the left edge.

**The fix.** The outward direction is now *measured* rather than assumed —
from the spike's own axis to the midpoint of the base edge each face stands on
— and the winding and the normal are flipped **together** to agree with it. A
normal corrected without its winding would shade correctly and still be
culled; a winding corrected without its normal would draw and still be lit
from inside.

This is also robust in a way the old code was not. The local frame is
**left-handed** in `(forward, lateral, up)` — at yaw 0, pitch 0 the cross
product `forward × lateral` is `−up` — and assuming otherwise is precisely
what produced the defect. Deriving the orientation from a measurement means
it is correct on either edge, on grade, on bank, and whatever handedness a
future frame change introduces.

**Regression coverage.** `serpentEdgeGeometry.test.ts` now asserts that every
face of every spike on both edges has a normal pointing away from the spike,
across a whole chunk. Nothing that already existed could have caught this:
apex height, triangle count and vertex count were all correct throughout. The
only thing distinguishing a tooth from an inside-out tooth is the direction of
its normals, so that is now what is tested.

Evidence: `333-m15-edge-right`, `333-m15-edge-left` — both edges from a metre
away, reading identically as solid pyramids with distinct per-face shading.

Test count 793 → 794.
