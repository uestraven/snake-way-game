# M0.1 High-Speed Validation Guide

**For the project owner.** No source reading required. Budget about 45 minutes
if you try every fixture, or 20 minutes if you follow the short path in §4.

The question M0.1 exists to answer is not "does it work". It works. The
question is **at what speed does this stop being a game and start being a
slide show you cannot steer** — and that is a question only you can answer.

---

## 1. Launch

```bash
cd snake-way
npm install        # only if you have not already
npm run dev        # then open http://127.0.0.1:5173/
```

Click once on the page so the browser gives it keyboard focus.

Controls: `W`/`↑` forward · `S`/`↓` back · `A`/`D` steer · `Shift` run ·
`Space` jump · `Esc` pause · **`F1` developer tools**.

You start on the **real route** — the same 1,000,000 km Snake Way as M0. Walk
around for a minute first, so you have M0 fresh for comparison. Two things
changed on the real route and both are bug fixes:

- The character now **faces the direction it is travelling**. In M0 it faced
  the mirror image. Press `D` and watch the blue heading plate: it should point
  the way you are going.
- Hugging the outside of a tight curve no longer over-reports your progress.

---

## 2. The speed fixtures

Press **`F1`**. Under **"speed fixtures"** there are three preset buttons and
ten fixture buttons.

A fixture is **not part of Snake Way.** It is a short authored test track — a
spawn pad, an acceleration straight, a sweeping curve, a tighter curve, a
climb, and a final straight — built to be traversed in about 26 seconds at
that fixture's target speed. Selecting one replaces the road and the whole
movement and camera configuration, and resets the attempt. It is a laboratory,
not travel.

The three presets change the road geometry:

| Preset | What it does |
|---|---|
| **Narrow and demanding** | Narrowest road the speed allows, tightest curves |
| **Balanced** | The default. Start here |
| **Broad and forgiving** | Widest road, gentlest curves |

Switching preset while a fixture is loaded rebuilds it immediately, so you can
A/B the same speed on three different roads.

The panel prints the exact geometry of whatever you loaded: road width,
reaction distance, how many pixels wide the road is at that distance, minimum
curve radius, stopping distance, and the turn rate available to you. Those
numbers are the engineering case; your job is to say whether they match what
you feel.

### The ten fixtures

| | Speed | Our engineering guess, for you to confirm or contradict |
|---|---|---|
| **F01** | 40 km/h | Playable — roughly M0's regime |
| **F02** | 100 km/h | Playable |
| **F03** | 500 km/h | Probably playable |
| **F04** | 1,000 km/h | Probably playable |
| **F05** | 2,500 km/h | Marginal |
| **F06** | 5,000 km/h | Doubtful |
| **F07** | 10,000 km/h | We think **not playable** on an 11 m road |
| **F08** | 25,000 km/h | We think **not playable** |
| **F09** | 50,000 km/h | We think **not playable** |
| **F10** | 100,000 km/h | Stress experiment. We expect this to be absurd |

**Please disagree with us where you disagree.** These are predictions from
arithmetic, and the whole point of this session is that arithmetic cannot
answer the question.

---

## 3. Other developer controls

Also on the F1 panel:

- **Speed-aware camera: ON/OFF** — the camera's distance, height, field of
  view and look-ahead scale with speed. Turn it off at a high fixture to see
  why it exists.
- **Speed model: constantTime / fixedRate** — how braking works. `fixedRate`
  is M0's model; at F07 it needs about 200 km to stop. Try it once at F05 to
  feel the difference, then leave it on `constantTime`.
- **Steering model: lateralAcceleration / fixedAuthority** — `fixedAuthority`
  is M0's. At high speed it lets you turn far harder than the road's curves
  require, which feels wrong in the opposite direction.
- **Sprite experiment: OFF → 8 → 16 → 32 dirs** — replaces the capsule with a
  billboarded sprite carrying a debug atlas (coloured blocks and direction
  labels, deliberately not artwork). See §6.
- **Route centreline / Collision boundary** — the yellow line is the exact
  centre; the green lines are the exact positions at which you stop being on
  the road.
- **Return to the real route** — back to Snake Way.

The HUD's new rows: speed in m/s *and* km/h with the target, road width,
curvature and local radius, estimated stopping distance, camera look-ahead and
visible road distance, local coordinate precision, chunk load status, substep
count, and which fixture is selected.

---

## 4. The short path, if you only have 20 minutes

1. Real route, one minute. Confirm the character faces where it moves.
2. **F02** (100 km/h), balanced. Get a feel for the fixture layout.
3. **F04** (1,000 km/h), balanced. Does this still feel like running?
4. **F05** (2,500 km/h), balanced, then narrow, then broad. **This is the most
   informative single comparison in the session** — it is the speed where we
   think it starts to break, and the three presets show whether road width
   fixes it.
5. **F07** (10,000 km/h), balanced. Our predicted failure point.
6. **F10** (100,000 km/h), broad. See what Mach 80 is like.
7. Sprite experiment at 8 and then 16 directions, on F02 where you can see the
   character clearly.

---

## 5. What to try on each fixture

Each fixture has the same layout, so you can compare directly:

1. **Spawn and accelerate.** Hold `W` + `Shift` down the opening straight.
   Does reaching speed feel powerful or just like a number changing?
2. **The sweeping curve.** Can you see it coming? Do you have time to set up?
3. **The recovery straight.** Can you get back to the centre?
4. **The tight curve.** This is the hard one. Can you take it at full speed, or
   do you need to brake? Can you tell *in advance* that you need to brake?
5. **The climb.** Does the elevation change read, or does it just feel odd?
6. **Deliberately fall off.** Hold `D` until you leave the edge. Did you see
   the edge coming? Does the fall read as your mistake?
7. **Test braking.** At full speed, release everything. Note where you stop
   relative to where you decided to stop.

---

## 6. The sprite experiment

Load **F02** (so the character is clearly visible) and cycle the sprite button
through 8 → 16 → 32 directions. You will see coloured blocks with a direction
index and an arrow, not Goku. That is deliberate — it is a measuring
instrument.

What to watch while steering gently left and right:

- **At 8 directions:** does the character's facing visibly snap between
  positions as you steer? We expect yes, and we expect it to be annoying.
- **At 16:** still noticeable?
- **At 32:** smooth?

This matters because 16 directions means **384 production frames** and 32
means **768**. The HUD shows the live quantisation step in degrees.

**What we need from you: the lowest direction count at which the stepping stops
bothering you.** Everything about the art budget follows from that number.

---

## 7. Feedback table — please fill one row per fixture you try

Copy this and fill in whatever you have opinions about. Blanks are fine.
"Didn't try" is useful information.

| Fixture | Preset(s) tried | Powerful? | Curves visible early enough? | Braking predictable? | Steering OK? | Edges visible? | Camera comfortable? | Falls feel fair? | Enjoyable? | Notes |
|---|---|---|---|---|---|---|---|---|---|---|
| F01 40 km/h | | | | | | | | | | |
| F02 100 km/h | | | | | | | | | | |
| F03 500 km/h | | | | | | | | | | |
| F04 1,000 km/h | | | | | | | | | | |
| F05 2,500 km/h | | | | | | | | | | |
| F06 5,000 km/h | | | | | | | | | | |
| F07 10,000 km/h | | | | | | | | | | |
| F08 25,000 km/h | | | | | | | | | | |
| F09 50,000 km/h | | | | | | | | | | |
| F10 100,000 km/h | | | | | | | | | | |

Preset preference, if you have one:

| Speed band | Preferred preset | Preferred road width if neither fits |
|---|---|---|
| up to 1,000 km/h | | |
| 1,000 – 10,000 km/h | | |
| above 10,000 km/h | | |

---

## 8. The twelve questions

These are the questions from the brief. Please answer the ones you have a view
on; one line each is plenty.

1. **Is ordinary movement satisfying?** (The real route, walking and running.)
2. **Does Goku feel appropriately powerful at higher speeds?**
3. **Can upcoming curves be identified early enough?** At which speed does this
   stop being true?
4. **Can you brake predictably?** At which speed does braking stop being a
   usable tactic?
5. **Is steering responsive without becoming excessively sensitive?**
6. **Are the physical road edges consistently visible?**
7. **Does the camera remain comfortable?** Including at F07 and above.
8. **Does falling feel like your mistake rather than an engine failure?**
9. **Which pathway widths feel appropriate?** (See the preset table in §7.)
10. **Which speed ranges are enjoyable?** Name the band.
11. **Does extremely fast travel preserve the sense of a pilgrimage?** This is
    the one we are least able to predict. At Mach 80 you cross a thousand
    kilometres every forty seconds. Does that still feel like a journey, or
    does it feel like a loading screen?
12. **Would you willingly return to this over many sessions?**

---

## 9. Two things to read before deciding

Both contain decisions only you can make, and M0.1 found things that change
them.

- **`docs/architecture/WORLD_SCALE_FEASIBILITY.md`** §10–13. Short version:
  widening the road genuinely restores legibility at any speed, so the plan
  works — but the end of Snake Way would then be a near-straight 97 m highway
  with a 497 km minimum curve radius, and **the generated route currently
  passes through itself about 6,000 times.**
- **`docs/art/CHARACTER_RENDERING_FEASIBILITY.md`**, M0.1 addendum. The sprite
  direction count, the camera depression angle and the download budget are all
  waiting on you, and the full production asset specification is written and
  ready to send to the art agent once you decide.

---

## 10. What is deliberately missing

So you do not report these as bugs:

- No Goku, no artwork, no textures, no sound. The sprite experiment is
  intentionally crude debug graphics.
- No stamina, no permanent improvement curve, no persistence.
- No Princess Snake, no King Kai's planet.
- The fixtures are **not** parts of Snake Way and are not meant to look like
  it. They are test tracks.
- The real route is still generated only around you. The full 1,000,000 km has
  **never been generated or traversed** — that is M7.
- No mouse camera control.

---

## 11. Milestone status

| | |
|---|---|
| M0 | development and automated validation complete; **human validation still pending** |
| M0.1 | development and automated validation complete |
| M0.1 human validation | **PENDING — this document** |
| M1 | **not started** |

M0.1 is a feasibility extension. Neither M0 nor M0.1 is approved, and M1 will
not begin without your explicit approval.
