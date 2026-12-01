# The Serpent Edge — How to Judge It

**What changed:** Snake Way now has the anime's triangular teeth along both
outer edges, and a weak protection rule that forgives a very shallow scrape
against an edge instead of dropping you.

**What did not change:** where the edge *is*. The road is exactly as wide as it
was, the fall rule is exactly as it was, and a real steering mistake still ends
the attempt. The spikes are decoration drawn on the same boundary that was
always there — they are not obstacles and they are not individual colliders.

**Time:** 10 minutes for the look, 20 for the feel.

---

## 1. The short version

| | Before | Now |
| --- | --- | --- |
| Edge appearance | bare rim | continuous sawtooth, 0.5 m tall on a 1.0 m base |
| Added triangles | — | 4 per spike, ~2,400 across the near chunks |
| Added draw calls | — | **zero** (the spikes share the flank material) |
| Fall at 5° to the edge | fall | **held**, once |
| Fall at 5° a second time | fall | **fall** (the budget is one) |
| Fall at 15° or steeper | fall | fall |
| Fall while airborne or flying | fall | fall (unchanged, deliberately) |

The dimensions are the ones you picked from the comparison set. Note that a
1.0 m base against the 0.9 m spacing means adjacent teeth **overlap slightly**
rather than just touching — that is why the rim reads as one continuous
sawtooth instead of a row of separate spikes, which is what the reference
image shows.

---

## 2. The controls

`npm run dev`, then **F1** for the panel. There is a new **serpent edge
(spikes and glancing deflection)** section, in two rows:

| Control | What it does |
| --- | --- |
| **Spikes: ON / off** | the geometry only. Turning it off must not change how the road plays |
| **Small / Medium / Large** | 0.3 / 0.5 / 0.8 m tall. Medium is the selected production value |
| **Deflection: ON / off** | the protection only. Turning it off must not change how the road looks |
| **5° / 10° / 15° / 25°** | how shallow an impact has to be to be forgiven. 15° is the approved value |
| **Budget 1 / 2 / 3** | how many consecutive saves one contact episode gets. 1 is approved |

Under them is a readout showing the live spike count, the spent budget, and —
the useful part — **the last impact**: its measured angle, which edge, how
fast, and whether it held or fell. If you fall off and want to know why, that
line is the answer.

The two rows are deliberately independent. **Spikes off + deflection on** and
**spikes on + deflection off** are both valid, and both are worth trying once:
they are what proves the spikes are not doing the physics.

Console equivalents:

```js
__snakeWay.setSerpentEdge({ enabled: false })
__snakeWay.setSerpentEdge({ spikeHeightMetres: 0.8, spikeBaseLengthMetres: 1.6 })
__snakeWay.setEdgeDeflection({ enabled: false })
__snakeWay.setEdgeDeflection({ impactAngleThresholdDegrees: 25 })
__snakeWay.edgeDeflection()      // the full state, including the last impact
```

---

## 3. Judging the look

Walk — don't run — along a straight stretch, close to one edge, and look down
at the teeth. Then look along the rim into the distance.

1. **Do they sit ON the road?** Three rounds of this went wrong before it was
   right: first they floated 8 cm above the surface, then their bases
   overhung the edge so you could see straight into their hollow undersides,
   then every face shaded as though it were horizontal and they read as flat
   plates with a foot rather than teeth. If you see any of those again, it is
   a regression and not a taste question.
2. **Do they read as teeth, or as a strip?** At speed the rim should read as a
   serrated edge, not a grey band.
3. **Uphill and downhill.** The teeth are built on the road's own surface
   normal, so on a climb they should lean with the road rather than standing
   vertically out of it. Check a climb and a descent.
4. **Chunk seams.** Every ~200 m the road is a different mesh. A duplicated
   tooth at a seam would flicker; a missing one would leave a gap. Neither
   should be findable.
5. **In the distance.** Teeth are deliberately omitted on far chunks. You
   should not be able to see them appear — if you can spot the line where they
   switch on, say so.

---

## 4. Judging the feel

This is the part that matters, and the honest question is **does the road feel
safer than it should?** The protection is meant to forgive a twitch and
nothing else. If it feels like the road has walls, it is wrong, and I would
rather hear that than ship it.

Run at full speed along a straight and deliberately:

1. **Brush an edge at the shallowest angle you can manage.** You should stay
   on, lose a little speed, and be nudged very slightly inboard. It should
   feel like clipping a kerb, not like bouncing off a rail.
2. **Immediately brush it again without coming back toward the middle.** You
   should fall. The budget is one save per contact episode and it only resets
   when you return properly onto the road. This is what stops the edge being
   a free steering aid.
3. **Steer firmly off the edge.** You should fall, with no hesitation and no
   sense of being caught first.
4. **Hold the steering key into the edge and keep it held.** You should fall.
   If instead you find yourself scraping along the rim at speed, that is the
   failure mode I was most worried about — it would make the edge the fastest
   way to travel. Tell me if you find any version of it.
5. **Jump off the edge deliberately.** You should go off. The protection is
   grounded-only on purpose; a lip that caught a jumping player would make
   the road a pit.
6. **Fly across an edge.** Nothing should interfere.
7. **Try it on both the left and the right edge**, and once on a curve. The
   angle is measured against the local edge direction, so a curve should
   behave the same as a straight.

Then, for comparison, turn **Deflection: off** and repeat 1. You should fall.
If you cannot feel the difference between protection on and off, the mechanic
is either too weak to be worth having or something is broken — either way
that is a finding.

---

## 5. Questions I need answered

1. Do the teeth look like the reference? If not, what is wrong with them —
   size, shape, spacing, colour, or how they sit on the road?
2. Does the shallow-impact save feel fair, or does it feel like the game
   rescuing you? **15°** is the current threshold; try 5° and 25° and say
   which you want.
3. Is a budget of **one** right? Try 2 and 3. A larger budget measurably
   extends how far a deliberate edge-scraper gets (41%, 72% and 103% further
   for 1, 2 and 3 respectively) which is why 1 is the recommendation.
4. Is 0.5 m the right tooth height now you have played with it rather than
   looked at stills?
5. Did you ever fall and feel it was unfair, or survive and feel it was
   undeserved? The panel's last-impact line will tell you the angle — please
   include it.

---

## 6. What is still outstanding

Stated plainly rather than buried:

- **There is no continuous supporting lip under the teeth.** Each tooth sits
  on the road surface independently. At the selected dimensions they overlap
  enough to read as continuous, so this has not mattered — but if you look
  very closely at a steep grade you may find the join between two teeth
  slightly open. Whether to add a solid strip underneath is an open decision.
- **Performance is not validated on hardware.** The triangle and spike counts
  are exact. The frame-time figures were measured under software rendering,
  which cannot rank them. §18 of the milestone notes record both.
- **The spikes are not colliders and never will be** — that is §9 of the
  brief, not an omission. A tooth you can stand on or trip over is a
  different feature.
