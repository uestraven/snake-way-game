# M0 Human Validation Guide

**For the project owner.** You do not need to read any source code to follow
this. It should take about 20 minutes.

M0 is a **technical prototype**, not a game. There is no art, no sound, no
menus, and no Goku — just a capsule with a blue nose cone standing on a long
red road above a sheet of golden cloud. The point of this session is to find
out whether *walking along a road* is worth building a game around, and whether
the movement and camera feel right enough to continue.

**Nothing you do here can break anything.** There is no save file.

---

## 1. Install dependencies

Open a terminal in the project folder and run:

```bash
npm install
```

This takes under a minute. You need Node.js 22.12 or newer; check with
`node --version`.

If `npm install` fails with an authentication error, the machine is configured
to use an internal package registry. The project includes a `.npmrc` that
points at the public npm registry, so running the command from inside the
project folder should work.

---

## 2. Start the development server

```bash
npm run dev
```

You will see something like:

```
  ➜  Local:   http://127.0.0.1:5173/
```

Leave this terminal running. Press `Ctrl+C` when you are finished.

---

## 3. Open the prototype

Open **http://127.0.0.1:5173/** in Chrome, Edge or Firefox on the same machine.
(The server deliberately only accepts connections from this machine.)

You should see, within a second or two:

- a pink-lavender sky
- a golden cloud layer far below
- a red road running away from you into the distance
- an orange capsule with a dark head, a **blue cone pointing forward** and a
  small dark marker at the back
- a block of white text in the top-left corner — the technical HUD
- a line of controls along the bottom

**Click once on the page** before using the keyboard, so the browser gives it
keyboard focus.

If the screen is blank or you see a "WebGL initialisation failed" message,
stop here and report it — that is a hard failure.

---

## 4. How to walk

**Hold `W`** (or the up arrow).

The character should start moving forward, accelerate over about a quarter of a
second, and then hold a steady pace.

**Release `W`.** The character should coast to a stop over a short distance
rather than stopping dead.

Things to notice:
- Does holding a key to move feel acceptable, or does it feel like a chore
  within the first thirty seconds?
- Does the acceleration feel responsive or mushy?
- Does the coast-to-stop feel like weight, or like loss of control?

---

## 5. How to run

**Hold `W`, then also hold `Shift`.**

The character should speed up noticeably — from about 4 m/s to about 11 m/s.
The HUD's `movement` line should change from `walking` to `running`.

**Now release `W` but keep holding `Shift`.** The character must come to a stop
and stay stopped. **Holding Shift on its own must never move you.** If it does,
that is a bug — please report it.

Things to notice:
- Is the difference between walking and running clearly felt, or is it subtle?
- At running speed, do you feel in control or on the edge of control?
- Does running feel like it should be the thing that makes you stronger?

---

## 6. How to steer

**Hold `A`** to turn left, **`D`** to turn right. You can steer while standing
still or while moving.

Important: **the road does not steer for you.** If you hold `W` through a curve
without steering, you will drift to the outside edge and fall off. That is
intended.

Also: when you stop steering, the character keeps its new heading. It does not
snap back to pointing down the road.

Things to notice:
- Is steering predictable? Do you end up where you expected?
- At running speed, is the character *too* hard or *too* easy to turn?
- Can you hold a line down the middle of the road without constant correction,
  or does it feel like balancing a pencil?

---

## 7. How to test stopping

1. Run (`W` + `Shift`) until you are at full speed.
2. Release everything.
3. Watch the `speed` line in the HUD count down to `0.00 m/s`.

Things to notice:
- Does the stopping distance feel right for how fast you were going?
- Could you stop before an edge if you needed to?

---

## 8. How to navigate curves

Just keep running forward and steering. Within the first kilometre or two the
road contains, by design: a long straight, a sweeping left, a sweeping right,
at least one tight curve, and a stretch of noticeable climb or descent.

Watch the HUD's `route coords` line: `curvature` is near zero on straights,
positive in left curves and negative in right curves. The developer panel
(§11) shows the turn radius in metres.

Things to notice:
- **Can you see curves coming in time to react?** This is the single most
  important question in this session.
- Does the camera show you enough of the road ahead?
- Are the curves interesting, or arbitrary?
- Does the road feel like *Snake Way*, or just like a road?

---

## 9. How to fall from the pathway

Deliberately steer off the edge: hold `W` + `Shift` + `D` and keep holding.

You should: reach the edge, leave the surface, and fall. The HUD's `contact`
line changes from `GROUNDED` to `AIRBORNE`, and `height` starts counting
negative. There is no invisible wall and no last-moment save.

After falling about 140 metres the prototype resets (§10).

Things to notice:
- Is the edge legible? Could you see where it was before you crossed it?
- Does falling feel like your mistake, or like the game's?
- Is the fall too long, too short, or about right?

---

## 10. How to verify the prototype reset

After the fall completes, check the HUD:

| Line | What it should show |
|---|---|
| `route position` | back to `0.000000 km` |
| `attempt` | `#2` (then `#3`, and so on) |
| `furthest route` | **unchanged** — the furthest you ever got |
| `actual movement` | **unchanged and still growing** |
| `lifetime running` | **unchanged** |

That split is the point: *where you are* resets, *what you have done* does not.
That is requirement R08 in miniature.

You can also trigger a reset without falling: open the developer panel (§11)
and click **Force prototype reset (simulate fall)**.

> **Note.** This reset is a temporary technical demonstration, not the real
> failure system. The real one — with persistence, attempt history and actual
> permanent physical improvement — is milestone M4. What M0 proves is only the
> *shape* of the rule.

---

## 11. How to inspect the technical HUD

The block in the top-left is always visible. Line by line:

| Line | Meaning |
|---|---|
| `movement` | idle / walking / running / reversing / airborne, plus `[PAUSED]` |
| `speed` | current speed in metres per second, and vertical speed |
| `route position` | **how far along Snake Way you are**, in km, to the millimetre |
| `route remaining` | how much is left, and what fraction you have done |
| `furthest route` | the furthest you have ever been |
| `actual movement` | every metre your legs have moved, in any direction |
| `lifetime running` | every metre moved *while running* |
| `contact` | grounded or airborne, how far off-centre you are, your height |
| `simulation` | 60 Hz fixed rate, total steps, steps last frame, discarded time |
| `render` | frames per second, draw calls, triangles, chunk meshes loaded |
| `world seed` | the seed the road was generated from |
| `local position` | your position in *rendering* coordinates (always small) |
| `route coords` | which 2 km chunk you are in, and the road's curvature |
| `origin rebases` | how many times the rendering origin has moved |
| `input cleared` | how many times held keys were dropped, and why |
| `attempt` | attempt number, falls, resets |

Note that `route position` can reach 1,000,000 km while `local position` stays
under a few thousand metres. That separation is the core of the
million-kilometre coordinate strategy.

### Developer tools — press `F1`

A green-bordered panel appears on the right. It is developer instrumentation
and will not ship.

- **Reset prototype** — clears everything, including the lifetime ledger.
- **Force prototype reset (simulate fall)** — as if you had fallen.
- **Route centreline: ON/OFF** — draws a yellow line down the exact centre.
- **Collision boundary: ON/OFF** — draws green lines at the exact positions
  where you stop being on the road. Turn this on and walk to the edge: the
  moment you cross the green line is the moment you fall. What you see is
  literally what the simulation tests.
- **Sliders** — walk speed, run speed, acceleration, deceleration, steering,
  gravity, character height, road width, camera distance, camera height,
  camera field of view. **Please use these.** If the prototype feels wrong,
  finding the value that feels right is far more useful than describing the
  problem. Note down whatever you land on.
- **Pathway geometry** — the curvature, turn radius and grade where you stand.
- **Logical coordinate experiments** — the buttons `0 km`, `100,000 km`,
  `500,000 km`, `999,999 km`, `1,000,000 km` move the simulation to those
  logical positions on the route so you can confirm the game still works
  there. Try `999,999 km` and then walk around: movement, the camera and the
  edge should behave exactly as they do at the start. **This is not fast
  travel** — it is a coordinate test and it is developer-only.
- **Run precision probe** — prints the floating-point measurements behind the
  coordinate strategy.

### Other keys

- `Esc` — pause. The overlay appears and nothing progresses. Hold `W` while
  paused as hard as you like; `route position` must not change. Press `Esc`
  again to resume.
- `S` / down arrow — walk backward. `route position` should **decrease**.
- `Space` — jump. This is a feasibility experiment only; whether the finished
  game has a jump is undecided.
- Clicking away to another window should stop the character dead, even if you
  are still physically holding `W`. Check the `input cleared` line.

---

## 12. How to report camera or movement problems

Please report in whatever form is easiest, but these details make a report
actionable:

1. **What you were doing** — walking / running / steering / falling / paused.
2. **What you expected and what happened instead.**
3. **The HUD's `route coords` line**, which tells us exactly which piece of
   road you were on. With the world seed, we can reproduce the same stretch.
4. **Any slider value you changed** to make it better.
5. A screenshot if it is visual.

To reproduce a specific stretch of road, add the seed to the URL:
`http://127.0.0.1:5173/?seed=snake-way-0003`.

---

## 13. Qualitative feedback requested

This is the part that actually gates the milestone. Rough notes are fine;
honesty is worth more than detail.

**Movement responsiveness.** Does the character do what you tell it, when you
tell it? Is there a delay you can feel? Does the acceleration and the
coast-to-stop feel like a body with weight, or like a lag?

**Camera comfort.** Could you look at this for an hour? Is it too close, too
far, too high, too low? Does it make you queasy in curves? Does it move too
much, or too little?

**Road visibility.** Can you see far enough ahead to react? Is the edge
obvious? Can you tell how far off-centre you are without looking at the HUD?

**Sense of speed.** Does running *feel* faster than walking, beyond the number
changing? At 11 m/s, do you feel like you are moving? (There are deliberately
no speed-line effects or camera shake in M0 — the question is whether speed
reads without them.)

**Steering predictability.** Do you end up where you aimed? Is the loss of
turning authority at running speed a satisfying trade or just frustrating?

**And the question the whole project rests on:**

> **Is simply traversing this road intrinsically satisfying?**
>
> Not "is it fun" — is there something there? Would you keep going? Is there a
> version of this you would walk for hours?
>
> If the answer is no, say so plainly. It is far cheaper to find out now.

---

## 14. What is deliberately missing

So you do not report these as bugs:

- No Goku, no artwork, no textures, no sky art, no sound, no music.
- No stamina, no permanent improvement curve, no persistence (refreshing the
  page starts over).
- No Princess Snake, no King Kai's planet.
- No real HUD, no menus, no settings screen.
- The road only exists for a few kilometres around you at any moment. The full
  1,000,000 km has **never been generated or traversed** — that is milestone M7.
- No mouse camera control. The camera is fully automatic.

---

## 15. Before you decide

Two documents are worth your attention before approving or rejecting M0. Both
contain decisions only you can make.

- **`docs/architecture/WORLD_SCALE_FEASIBILITY.md`** — the honest arithmetic on
  what 1,000,000 km means. Short version: at the speed you just walked, the
  journey takes 7.5 years; finishing in a day requires speeds around Mach 30,
  at which an 11 m road is about 8 pixels wide when you need to react to it.
  There are four options and the recommendation needs your approval.
- **`docs/art/CHARACTER_RENDERING_FEASIBILITY.md`** — how Goku should actually
  be rendered. The recommended option requires a resource neither agent on this
  project has (a rigged 3D model), which is a project-scope decision.

Twelve further open design decisions are listed in
`docs/design/GAME_DESIGN.md` §10.

---

## 16. Milestone status

| | |
|---|---|
| Development | **complete** |
| Automated validation | **complete** (96 automated tests, browser tests, production build) |
| Human validation | **PENDING — this document** |
| Milestone approval | **PENDING — yours to give** |

M0 is not approved because the code works. It is approved when you say it is.
