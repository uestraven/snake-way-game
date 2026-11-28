# M0.2 Human Validation Guide

**For the project owner.** No source reading required. About 30 minutes.

You said traversing Snake Way was surprisingly enjoyable, that 60 m/s was fun,
that the initial speed was too slow, that jumping didn't feel right, that the
developer tools wouldn't let you go faster, and that King Kai's planet was
missing. This build responds to all six. Your job now is to say whether the
responses are right.

**Two things are fixed before you start, and you should notice both:**

- **You can now go faster than 60 m/s.** That was a slider bound in the
  developer panel and nothing else — the simulation was already validated to
  27,778 m/s in M0.1. The slider said `max: 60`. That is the whole story.
- **The beginning of Snake Way was not what you saw at the endpoint.** The
  literal start is 778 km away. What you saw was *another part of Snake Way,
  about 4 km earlier on the route*, lying 42–223 m away, because the road
  doubles back on itself inside the drawn window. Details in §9.

---

## 1. Launch

```bash
cd snake-way
npm install        # only if you have not already
npm run dev        # then open http://127.0.0.1:5173/
```

Click once on the page for keyboard focus.

`W`/`↑` forward · `S`/`↓` back · `A`/`D` steer · `Shift` run · **`Space` jump**
· `Esc` pause · **`F1` developer tools**

---

## 2. Initial walking and running speed

Start on the real route. Walk with `W`, then run with `W`+`Shift`.

| | M0.1 | now |
|---|---|---|
| Walking | 4.2 m/s | **8 m/s** |
| Initial running | 11 m/s | **30 m/s** |

**Question 1: does the initial speed feel appropriate now?** You said 11 m/s
was too slow and 60 m/s was fun; 30 m/s is a guess at a starting point that
grows into 60. If it is still too slow, say what it should be.

Note that at 30 m/s the road requires real steering. That is intended — the
road never steers for you — but if it now feels *fussy* rather than demanding,
that is worth saying.

---

## 3. Becoming faster

Press `F1`. Under **running progression**, click **ACCELERATED (testing)**.

> Accelerated progression is a **testing configuration**, not balance. It is
> 200× faster than the proposed normal pacing so you can feel the curve's
> shape in two minutes instead of ten hours.

Now run. Hold `W`+`Shift` and keep steering to stay on the road. Watch the
HUD's `running progress` line:

```
running progress   max run 42.4 m/s = 153 km/h   xp 1.004 km   this attempt 1.004 km   ...
```

| Running distance | Max speed |
|---|---|
| ~30 s | 42 m/s |
| **~90 s** | **60 m/s** |
| ~4 min | 100 m/s |
| ~12 min | 300 m/s |

Experience is earned **per metre of route progress made while running**. It is
earned by nothing else: not walking, not standing, not holding Shift, not
strafing, not falling, not pausing, not from developer teleportation, and not
from distance skipped by a shortcut.

**Question 2: is becoming faster satisfying?** Is continuous improvement right,
or would you rather feel distinct milestones?

Under normal (not accelerated) pacing, 60 m/s would arrive after about 600 km
of running. **Question 3: is that the right order of magnitude?**

---

## 4. Running faster than 60 m/s

Under **manual running speed** there are presets: 8, 30, 60, 100, 150, 300,
600, 1000 m/s, plus a text box for any value you like.

> Picking a speed here **disables** progression, because otherwise the curve
> would immediately overwrite your choice. The panel says so.

Try 60, then 100, then 300, then 1000. The readout shows the active
configuration and the limits:

```
run (active)       300.0 m/s = 1080 km/h
validated bound    27,778 m/s (M0.1 F10 fixture; nothing is tested above this)
speed limits are developer-UI only; the simulation itself has no cap.
```

Values above 27,778 m/s are clamped, and the panel tells you it clamped them.
That bound is where the automated tests stop, not where the simulation breaks.
For the regimes beyond it, the M0.1 speed fixtures (F01–F10) are still there
further down the panel.

**Question 4: which speeds are actually enjoyable?** Name a band. Also worth
knowing: where does it stop being *fun* and start being *stressful*, and are
those the same point?

---

## 5. Falling and keeping your training

With accelerated progression on, run until your max speed is clearly above 30
(say 60+). Note the `xp` figure. Then deliberately steer off the edge and let
the fall complete.

After the reset, check the HUD:

| Line | Should show |
|---|---|
| `route position` | back to 0 |
| `running progress` → `xp` | **unchanged** |
| `running progress` → `max run` | **unchanged** |
| `running progress` → `this attempt` | reset to 0 |

That split is R08: the journey resets, the training does not. Running is the
only thing that earns experience, and running is what gets you killed.

**Question 5: does falling feel fair, given that you keep the training?**

---

## 6. Jumping

Jump with `Space` on the real route first.

| | M0.1 | now |
|---|---|---|
| Apex | 1.39 m | **7.4 m** |
| Airtime | 0.65 s | ~1.6 s, more if you hold Space |
| Holding Space | did nothing | **jumps higher** (0.28 s window) |
| Holding Space on landing | **re-jumped immediately** | requires a fresh press |
| Air steering | shrank to nothing at speed | fixed 0.9 rad/s |

The audit found your instinct was right but not for the reason you might
expect: the jump's *momentum* and *gravity* were already correct. It was simply
**too small** — 0.8 body heights for a Saiyan. It is now 4.2.

Try: a standing jump, a walking jump, a running jump, a tap vs a held `Space`,
and steering in mid-air with `A`/`D`.

**Question 6: does jumping feel powerful and predictable now?** Powerful and
predictable are different things; say if you get one without the other.

---

## 7. The jump laboratory

`F1` → **Jump laboratory**. This is a handcrafted test track, **not part of
Snake Way**. Seven separate pieces of road, laid out so you can test one thing
at a time. The collision boundary is turned on automatically — the green lines
are the exact edges.

```
S0 main run      walk jumps first half, run jumps second half
S1 24 m right    reachable with a sideways running jump
S2 70 m right    needs real speed and commitment
S3 18 m down     22 m LEFT: step off the left edge to drop onto it
S4 26 m up       78 m left and above; jump DOWN from it, not up to it
S5 hairpin       jump the 46 m gap to skip the bend (a shortcut)
S6 300 m right   deliberately impossible; this is how you fail
```

There are **no invisible walls, no magnetic landing and no targeting
assistance.** You choose when and where to jump. Missing means falling.

While airborne a **dark shadow** marks the point directly below you on whatever
surface is beneath. That is the only cue telling you where you will land, and
it is new — it is there specifically so jump height and landing accuracy are
readable.

### Things to try, in order

1. **Walking jumps** on the first half of S0. About 20 m.
2. **Running jumps** on the second half. About 54 m — nearly 3× further, purely
   because you were going faster.
3. **Parallel sections.** Run past 320 m, aim right, jump for S1 (24 m). Then
   try S2 (70 m) — that one needs real speed and real commitment.
4. **Vertically separated sections.** Around 480 m, step off the **left** edge.
   S3 is 18 m below. You should land on it, not fall.
5. **The hairpin.** Run to the end of S0 (900 m) where the bend begins. You can
   run the bend, or jump the 46 m gap across it. Watch the HUD's `shortcuts`
   line: `bypassed +0.066 km` means you skipped 66 m of road.
6. **Failing.** Aim at S6, 300 m away. You cannot make it. Watch
   `shortcuts → failed` increment and the attempt reset.

**Question 7: does airborne control feel right?** Enough to adjust, not enough
to fly?

**Question 8: do cross-section jumps create interesting risk?** This is the one
that matters most — you suggested it, and it is a proposed change to the rule
that there are no shortcuts. If it is not interesting, we should not do it.

**Question 9: are the landing surfaces readable?** Can you tell, before
committing, whether you will make it? If not, is it the shadow, the camera, or
the geometry?

---

## 8. Shortcut accounting

The HUD's `shortcuts` line separates four things that are easy to confuse:

```
shortcuts   landings 4   cross-section 2   failed 1   bypassed +0.066 km / -0.000 km
```

- **Bypassed distance is never counted as travelled distance.** The
  `actual movement` line only ever goes up by metres you physically moved.
- **Bypassed distance never earns experience.** You cannot train by cutting
  corners.
- Landing on an **earlier** part of the route reduces your route position, and
  is recorded under the negative figure.

**This is a prototype policy and it needs your explicit approval.** Allowing a
landing to move your route position at all is a change to the previous
no-shortcuts rule. The three options are: forbid it, allow the jump but give no
route credit, or allow it with credit (what this build does). **Question 10:
which?**

---

## 9. The endpoint and the planet

`F1` → **Endpoint + planet**.

A short terminating stretch of Snake Way with a **placeholder sphere** where
King Kai's planet goes. The sphere is a primitive, not artwork — King Kai, the
arrival sequence and all final art are M9 and are not implemented.

Two things to check:

1. **The road stops.** No road exists past the authoritative endpoint. (It
   briefly did: building this fixture exposed a bug where rounding the section
   length up to a whole chunk put 100 m of road past the end. Fixed.)
2. **The planet is there to be jumped at**, ahead and above the end, with
   nothing below. Try it. You will probably not make it; that is the point of
   showing it to you now rather than guessing later.

### On what you saw before

The investigation walked the entire 1,000,000 km route (287 seconds) to get
absolute positions, then examined exactly what the renderer draws.

| | |
|---|---|
| Straight-line distance, start to endpoint | **778 km** |
| Camera far plane | 4 km |
| **So: can the beginning be seen from the end?** | **No. Not remotely.** |
| Closest two strands of road *inside the drawn window* at the endpoint | **222.7 m** |
| …one chunk earlier | **42.0 m** |
| Road winding inside that window | 366–506° |

**You were looking at another part of Snake Way about 4 km earlier on the
route.** The road doubles back through 360–500° inside the 4 km that gets
drawn, so two strands end up tens of metres apart. It looked like "the
beginning" because one stretch of placeholder road is indistinguishable from
another.

This also happens at the start (348 m) and mid-route (448 m). It is not an
endpoint problem — it is what this road looks like everywhere.

The related and more serious finding: the generated route **passes through
itself** about 6,000 times over the full length. That is in
`docs/architecture/GLOBAL_ROUTE_TOPOLOGY.md` and it has to be fixed before M1
finalises the generator.

---

## 10. Feedback table

| | Your answer |
|---|---|
| 1. Does the initial speed (walk 8, run 30) feel appropriate? | |
| 2. Is becoming faster satisfying? | |
| 3. Is ~600 km to reach 60 m/s the right order of magnitude? | |
| 4. Which speeds are enjoyable? Where does it stop being fun? | |
| 5. Does falling feel fair, keeping the training? | |
| 6. Does jumping feel powerful and predictable? | |
| 7. Does airborne control feel right? | |
| 8. Do cross-section jumps create interesting risk? | |
| 9. Are landing surfaces readable? | |
| 10. Shortcut policy: forbid / allow without credit / allow with credit? | |
| 11. Does the planet placeholder make the endpoint feel like a destination? | |
| 12. **Do you want to keep travelling?** | |

Question 12 is the one that decides whether any of the rest matters.

---

## 11. What is deliberately missing

- No Goku, no artwork, no textures, no sound. The centre stripe, the tonal
  bands and the jump shadow are technical materials, not art.
- No persistence: refreshing the page clears your experience.
- No stamina system.
- No Princess Snake, no King Kai himself, no arrival sequence.
- The jump laboratory and the endpoint fixture are **test tracks**, not parts
  of Snake Way, and are excluded from production builds.
- The full 1,000,000 km has still **never been generated or traversed** in
  play. M0.2 walked all of it once, offline, to answer the endpoint question.

---

## 12. Milestone status

| | |
|---|---|
| M0 | development and automated validation complete; **human validation still pending** |
| M0.1 | development and automated validation complete; **human validation partially done** — you played the real route, not the ten high-speed fixtures |
| M0.2 | development and automated validation complete |
| M0.2 human validation | **PENDING — this document** |
| M1 | **not started** |

M0.2 is a feasibility extension. Nothing is approved, and M1 will not begin
without your explicit approval. Cross-section shortcuts in particular are an
experimental direction that needs your decision (question 10).
