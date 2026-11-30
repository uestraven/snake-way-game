# M1.4-A — Human Validation

**What this is:** the visual foundation. Not the finished look — there is no
production artwork in the game at all yet. What you are judging is whether the
*shape* of the look is right, before any artwork is commissioned against it.

**Time:** about 30 minutes, plus however long you want to spend looking at it.

**What I need from you:** mostly aesthetic judgement, which is the one thing I
cannot supply. Seven questions, marked **Q1**–**Q7**.

---

## 0. Before you start: what is and is not real

| | |
| --- | --- |
| **Real** | the road's shape, the three materials, the UV mapping, the layered clouds, the sky gradient, the fog, the level of detail, the HUD, the presets |
| **Technical placeholder** | the road surface, scale and underside textures; the cloud texture. Procedurally generated, structurally correct, deliberately characterless |
| **Nothing at all** | the painted horizon band, every character frame, all UI artwork |
| **Still the M0 primitive** | the character — a capsule, a sphere, a cone and a block |

**0 of 13 production assets are approved. 0 are integrated.** If something
looks unfinished, it probably is, and the manifest will say so.

## 1. Launch

```bash
npm install
npm run dev          # http://127.0.0.1:5173
```

Controls, including the new ones:

| Key | |
| --- | --- |
| `W` | forward (hold — nothing moves on its own) |
| `Shift` + `W` | run |
| `A` / `D` | steer |
| `Ctrl` | brake on the ground, descend in flight |
| `Space` | jump; ascend while flying |
| `F` | toggle flight |
| `[` `]` or wheel | speed target |
| `Esc` | pause menu |
| **`F2`** | gameplay HUD ↔ full technical readout |
| **`F3`** | **hide the HUD entirely** — new |
| **`F4`** | **cycle graphics preset: low → medium → high** — new |

---

## Test A — The road, up close

1. Start a new pilgrimage and just stand still for a moment.
2. Look at the road surface, its two side walls and the bright rim along each
   edge.
3. Walk (`W`), then run (`Shift`+`W`). Watch the surface go past.

The surface is pale ivory with faint grain; the sides have outlined scales; the
rim is a lighter strip marking the true physical edge, and it is *geometry*, so
no artwork can hide it.

**Q1: is the edge of the road unmistakable at a glance, at speed?** This is the
only hazard in the game. If you ever have to look for it, that is a defect and
I need to know.

Worth knowing before you answer: the rim started this milestone at a 1.10x
luminance contrast against the ivory surface — effectively invisible — and
separately, the rim colour was being interpolated away across its own width.
Both are fixed and the rim is now a 1.33x band, measured. Your eye is the test
of whether 1.33x is enough.

**Q2: does the surface give you enough to track to feel speed?** The painted
texture will add more; I need to know whether the structure is right.

## Test B — The road from below

1. Press `F` to fly, then hold `Ctrl` to descend until you are under the road.
2. Look up.

M1.4-A added the underside. Before it, the road was hollow and read as a strip
of paper from below. You will see this view during every fall.

**Q3: does the road read as a solid object with thickness?**

Note: you cannot actually get *under* Snake Way. Flight collides with the road
exactly as running does, and it will not descend below the deck even clear of
the edge — so the underside is only ever glimpsed during a fall. If you think
being able to fly beneath it matters, say so; it would be a gameplay change and
therefore yours to ask for.

## Test C — Sky and clouds

1. Fly up (`Space`) for a few seconds and look around.
2. Then press `F3` to hide the HUD and just look.

Lavender at the top, warm pink at the horizon, golden light coming up off the
cloud ocean. Three cloud sheets drifting at different speeds — the depth comes
from the gaps in the top one moving against the ones below.

**Q4: does the cloud ocean read as an ocean with depth, or as flat layers?**
This is the question I am least able to answer myself, and the answer decides
whether the preset should go to four sheets.

**Q5: is the sky worth looking at for hundreds of hours?** It is deliberately
plain right now — the painted horizon band that would give it character has not
been drawn. I want to know whether the *colours* are right before asking for
it.

## Test D — Inside the clouds

The cloud top sits 60 m below the entrance, so you cannot reach it at the start
of the route: flying down over the road just lands you on the road, and leaving
the road is a fall. The layer is only enterable where Snake Way itself dips
below it.

If you want to see it now rather than after 250 km of running, open the
developer console (`F12`) and type:

```js
__snakeWay.simulation.devJumpToStation(269500)
```

That is a developer jump — it will stop this session saving, deliberately, and
the HUD will say so. Use a throwaway session for it.

The road there sits 78 m inside the cloud layer. Run along it.

**Q6: inside the cloud, can you still see the edges of the road well enough to
navigate it fairly?** The fog is floored at 140 m of visibility for exactly
this reason. If it feels like a blindfold rather than weather, the floor is
wrong.

## Test E — The character pipeline

The character is still the M0 primitive. To see what the production sprite path
does with real artwork-shaped input, install the labelled placeholder atlas:

```js
__snakeWay.installSampleAtlas()
```

Every frame has the word PLACEHOLDER on it. **This is not art and never will
be** — it exists so the pipeline could be proved before anything was
commissioned. It is built to the exact dimensions and feet anchor the art
agent has been asked for: four standing views and one eight-frame rear run.

Things to notice:

- the feet stay on the road (that is the anchor working);
- turning left and right steps between four views;
- running switches to the rear run animation, and keeps using it even when you
  turn — because the sample has only one running direction;
- press `F2` and look at the `character art` row: it reports the direction
  error in degrees and flags **COARSE** above 24°.

**Q7: with only four directional views, how bad is the stepping?** The worst
case is 67.5° of error. Your answer decides whether I ask the art agent for
eight views or sixteen — which is a difference of dozens of drawings, so it is
worth your time to turn in circles for a minute.

## Test F — Graphics presets

1. Press `F4` to cycle low → medium → high.
2. Press `F2` and watch the `graphics` row: cloud sheets, texture memory,
   geometry and texture counts.

Measured on my machine, medium: 20 draw calls, 31,587 triangles, 0.5 ms of
CPU-side render time, and a simulation step of 4.9 µs — 0.03% of a frame.

**Does any preset feel worse than its name suggests?** Note that these are
provisional and have been run on exactly one machine.

## 1a. One thing worth knowing about saving

While capturing evidence for this milestone I found that a **single tab could
declare itself an observer and stop saving** — the HUD would read "SAVING
BLOCKED — another tab owns this pilgrimage" with nothing else open. It was a
250 ms deadline in M1.3's ownership code being exceeded while the page was
still loading, and M1.3's own report had listed it as a known risk. It is
fixed, and three tests now cover it.

So if you ever see that banner with only one tab open, it is a defect and I
want to know. The save row in the HUD (and `F2`'s fuller readout) is the place
to check.

## 2. Things to try breaking

- Run at the highest speed you have earned and look for texture seams. There
  should be none: every tile length divides the chunk length exactly, and the
  arithmetic is tested. A seam would be a real defect.
- Cross a chunk boundary (every 2 km) and watch the road surface for a jump in
  the texture.
- Fly far from the road, then come back, and watch for a cloud sheet or the sky
  jumping when the world origin rebases. The sky is centred on the camera and
  the test asserts a zero offset, but your eye may catch something a number
  does not.
- Switch presets while running and confirm your position, speed and experience
  do not change. (They cannot — the simulation never reads the graphics config
  — but it is worth your own check.)
- Turn the UV test pattern on and look for anything misaligned:
  `__snakeWay.setRoadTestPattern(true)`. Letters run across the road, numbers
  along it, one red border per 8 m.

## 3. Feedback table

| # | Question | Your answer |
| --- | --- | --- |
| Q1 | Is the road's edge unmistakable at speed? | |
| Q2 | Does the surface convey speed? | |
| Q3 | Does the road read as solid from below? | |
| Q4 | Do the clouds read as depth or as layers? | |
| Q5 | Are the sky's colours right? | |
| Q6 | Is the road fair to navigate inside cloud? | |
| Q7 | How bad is four-direction stepping? | |

And three decisions I need from you to proceed:

| Decision | |
| --- | --- |
| **The working palette** (§5 of the brief) — approve, or change which colours? | |
| **Directional views** — 4, 8 or 16 for production? | |
| **Is the layered-cloud approach right**, or should I evaluate something more expensive? | |

## 4. What is deliberately missing

Not defects. All of these are either a later milestone or awaiting your
approval:

- **All production artwork.** Nine assets do not exist; four have a technical
  placeholder.
- **The painted horizon band**, which is what would give the sky character.
- **The production HUD.** The current one is a technical readout, deliberately;
  the journey interface is M10.
- **Character animation beyond the two placeholder states.**
- **Princess Snake, King Kai's planet, music, menus beyond save management.**
- **The M2 gameplay refinements** you asked for after M1.2 — still recorded in
  `docs/design/M2_GAMEPLAY_REFINEMENT_BACKLOG.md`, still unimplemented.

## 5. What I cannot promise

- **The presets have been run on one machine.** The low preset is a guess at
  what a weak machine needs.
- **Frame-time figures are CPU-side.** `renderer.render()` returns when draw
  commands are submitted, not when the GPU has finished them, and the browser
  tests run under software rendering. Your real figures will differ.
- **One browser.** Headless Chromium. The shader is plain GLSL ES and should be
  portable, but Firefox and Safari are untested.
- **Three cloud sheets is a judgement, not a measurement.** It is enough for
  parallax to read to me.

## 6. Milestone status

| | |
| --- | --- |
| Development | **complete** |
| Automated validation | **complete** — 535 unit/integration tests, 92 browser tests, production build, production-isolation check |
| Human validation | **PENDING — this document** |
| Milestone approved | **no** |

I cannot mark the last two. Only you can.
