# M1.1 Human Validation Guide

**For the project owner.** No source reading required. About 45 minutes.

> **Naming.** This is **M1.1**, the refinement milestone after M1. It is not
> the M11 extended-playtesting milestone on the roadmap. The file is
> `M11_HUMAN_VALIDATION.md` because `M1.1` is not a safe filename; the
> milestone report is `docs/milestones/M11.md` and says the same thing at the
> top.

You reported seven things. Here is what happened to each:

| What you said | What was done |
| --- | --- |
| The road needs a better balance of straights, hills and curves | New terrain categories, measured at 29.8% straight / 25.9% rolling / 30.5% serpentine / 9.3% tight / 4.5% exceptional against targets of 30/25/30/10/5 |
| You reached ~500 m/s with developer tools | 500 m/s is now the **experimental** normal ceiling |
| 500 m/s was controllable on straightaways | Confirmed by measurement: 23.2 km per minute, no falls. In tight terrain it still falls, deliberately |
| Reducing steering sensitivity helped a lot | This turned out to be the whole answer. Steering now holds **lateral acceleration constant** above 100 m/s |
| You could not find Princess Snake | There is now a palace you can see from the road at km 400,000, and a navigable branch to walk |
| Jumping gets worse at high speed | Reproduced. The road curves away during a long flight — it is geometry, not a bug. Air steering is the answer and question 7 asks whether that is enough |
| **The character falls through the road** | **Reproduced and fixed.** It was real: 276 m below a valid surface at 400 m/s on a 10% grade |

---

## 1. Launch

```bash
cd snake-way
npm install            # only if you have not already
npm run dev            # then open http://127.0.0.1:5173/
```

Click once on the page for keyboard focus.

`W`/`↑` forward · `S`/`↓` back · `A`/`D` steer · `Shift` run · `Space` jump
· **`[` `]` or the mouse wheel: running-speed target** · `Esc` pause
· **`F1` developer tools**

> If the HUD's `route manifest` line says `absent`, run
> `npm run build:manifest` once (about 15 minutes). It is committed, so you
> should not need to.

---

## 2. The speed target — read this before anything else

This is the control that makes everything else usable.

Holding `Shift` runs toward a **target** you choose, not toward your maximum.
Press `[` to lower it, `]` to raise it, or use the wheel. The HUD shows:

```
speed target       max earned (500 m/s)   [ and ] adjust
```

Press `[` once and it becomes `475 m/s of 500 m/s earned`. The target can never
exceed what you have earned, and it never rises on its own — so if you pick
150 m/s, you keep 150 m/s even as your maximum grows.

**Why it matters:** at 500 m/s you cannot take a tight corner. Nothing slows
you down for it. Lowering the target is how you take one.

**Question 5: does selecting a lower target help you navigate curves?**

---

## 3. Representative places, without running there

`F1` → **M1 route inspector** → *"go to next"*. Each button walks forward to
the next formation of that type and teleports you there. Teleporting earns no
experience and moves no counter.

| Button | What it is | Try it at |
| --- | --- | --- |
| `straightaway` | long, open, built for the cap | 100, then 500 m/s |
| `rolling` | **new**: long gentle hills with mild bends | 100, then 500 |
| `sweeping` | broad opposed curves | 100, then 300 |
| `serpentine` | many alternating lobes | 60, then 150 |
| `coil` | a tight fold; **not jumpable** | 60, then try 300 |
| `hairpins` | a switchback with jumpable legs | 60 |
| `coil-gate` | three parallel legs | 100 |
| `vertical-stack` | decks 18–40 m apart; drop down only | 60 |
| `palace site` | Princess Snake's reservation | 100 |
| `endpoint` | the end of Snake Way | 100 |

**Question 1: does the road have a satisfying balance of straights, hills and
curves?**
**Question 2: does it feel recognisably like Snake Way?**

---

## 4. 500 m/s

Go to a `straightaway`. Set the target to 500 (`]` until the HUD says so). Hold
`W`+`Shift`.

The steering is deliberately much heavier than it was. At 500 m/s you have
**12% of the sensitivity** you have at 30 m/s — and the lateral acceleration a
full stick produces is the same at both speeds, which is the point. That is
why it is predictable.

Then, on the same straightaway, accelerate from a standstill to 500 and watch
for any step change in handling. There should be none: the curve is continuous.

**Question 3: does 500 m/s remain enjoyable with the adaptive steering?**
**Question 4: is the steering predictable while accelerating?**
**Question 6: does braking feel natural?** (release `Shift`, or lower the
target with `[`)

Now take the same 500 m/s into a `coil`. It will not go well. That is
intended — the measured result is that the character falls — and it is the
reason question 5 exists.

If the steering is still wrong for you, `F1` has a player-facing sensitivity
setting. **Please record which value you ended up preferring.**

---

## 5. Jumping, and the defect you found

### The fall-through-road defect

This was real and it is fixed. If you can still make it happen, that is the
single most important thing you can report.

Where to try hardest:

1. A `rolling` formation at 300–500 m/s, jumping **while going uphill**. This
   is the exact shape of the reproduction: a road climbing into you faster than
   you rise.
2. Landing right on a chunk boundary (the inspector shows your chunk).
3. Cross-section jumps between switchback legs at speed.
4. Jumping near a road edge.

**Question 8: can you reproduce falling through a valid road surface?**

### Why jumps feel worse fast

Reproduced, and it is not penetration. A 2.2 s flight at 300 m/s covers 660 m,
and road with an 8 km radius has moved 27 m sideways in that distance — five
times the road's half-width. **The road leaves from under you.**

You can steer in the air (`A`/`D`, 0.9 rad/s, about 2 radians over a full
flight), which is enough to follow the road if you know to do it.

Try: an uphill jump, a downhill jump, and a jump on a straightaway, each at
60 and then 300 m/s, with and without steering in the air.

**Question 7: do jumps feel increasingly powerful at higher speeds?** And is
air steering discoverable, or does it need telling?

---

## 5a. Shortcuts — worth knowing before you judge them

Question 9 asks whether shortcuts are reachable and worthwhile. Two measured
facts to have in mind:

- **Reachable: yes, trivially, now.** At 500 m/s a jump covers 1,122 m, and the
  widest gap the route builds is 191 m. There are 10,480 opportunities, one
  every 95 km. 77% are makeable at 30 m/s and all of them by 150 m/s.
- **Worthwhile: less than they were.** The flight is a fixed 2.22 s at every
  speed, so above about **236 m/s a shortcut is slower than running round the
  gap.** Taking every one of them saves 18.5 hours at 100 m/s and *loses*
  1.5 hours at 500.

So shortcuts are now a skill expression rather than a time saving. Nothing was
widened to change that, because widening gaps would alter world geometry you
have not approved — and because the limit is not range, it is aim. Whether the
route should offer gaps that are *hard* at 500 m/s is question 9's real
subject.

`F1` → `hairpins` or `coil-gate` to find one.

---

## 6. Princess Snake

`F1` → **palace site** puts you on the real route at kilometre 400,000. Look
left: a palace silhouette in primitive geometry, standing below the road.
Boxes, cylinders and cones — a landmark, not architecture. Final artwork is
ChatGPT's.

`F1` → **Princess Snake Palace** loads the branch as a test world: the main
pathway, a spur leaving left and descending, a wide level court in front of the
palace, and a return spur rejoining the road. You can run straight past on the
main pathway and never take it.

**What is NOT built:** the branch is not wired into the real route. Attaching a
side road to the generated route needs the main route's absolute position at
runtime, which it does not have (it is anchored relative to your own chunk).
That integration belongs with the quest in M8. What exists now is the geometry,
walkable in the test world, and the landmark, visible from the real road.

**Question 10: is the placeholder location recognisable?**

---

## 7. Sustained running

Go to a `straightaway`, set 500 m/s, and run for a few minutes.

Measured in the simulation: the physics uses **0.03% of the 60 Hz budget** at
500 m/s, with six substeps per step. But **there is no GPU in that
measurement**, so it says nothing about your frame rate.

That is what this section is for. While running, the HUD shows:

```
render             58 fps  draws 11  tris 21863  chunk meshes 4
simulation         60 Hz fixed  steps 722  last frame 5  discarded 2.07 s
```

Watch for: `render` dropping below about 50, `discarded` climbing steadily
(that means the simulation cannot keep up), or visible hitching when new road
appears.

**Question 11: does sustained running feel smooth?** Please report the `render`
figure you see at 100, 250 and 500 m/s, and your machine.

---

## 8. The question behind all of it

Persistence is next (M1.2). It will tie a saved journey to this movement
system, this terrain and this progression curve — and a save is tied to the
world it was made in, so changing the generator afterwards invalidates saves.

**Question 12: would you be comfortable trusting this movement system with a
long-lived saved journey?**

If the answer is anything short of yes, it is much cheaper to say so now.

Worth knowing for that decision: the new progression curve means **781 hours**
of active travel at the earned maximum, down from M1's 2,778. That is a large
change in the journey's scale and it came from the brief's own anchor table —
if 781 hours is not what you intended, the anchors are a single table in one
file.

---

## 9. Feedback table

| | Your answer |
| --- | --- |
| 1. Satisfying balance of straights, hills and curves? | |
| 2. Does it feel recognisably like Snake Way? | |
| 3. Is 500 m/s enjoyable with adaptive steering? | |
| 4. Is steering predictable while accelerating? | |
| 5. Does a lower speed target help with curves? | |
| 6. Does braking feel natural? | |
| 7. Do jumps feel increasingly powerful at speed? Is air steering discoverable? | |
| 8. **Can you reproduce falling through a valid road?** | |
| 9. Are shortcuts physically reachable and worthwhile? | |
| 10. Is Princess Snake's placeholder recognisable? | |
| 11. Does sustained running feel smooth? (`render` fps at 100/250/500) | |
| 12. **Would you trust this with a long-lived saved journey?** | |
| 13. Preferred steering sensitivity setting? | |
| 14. Is 781 hours the right journey scale? | |

---

## 10. What is deliberately missing

- No Goku, no artwork, no textures, no sound.
- **No persistence.** Refreshing clears everything. M1.2.
- No Princess Snake character, dialogue, quest or escape sequence.
- No King Kai, no arrival sequence — the endpoint sphere is a placeholder.
- No stamina, and no final balancing of the progression curve or the cap.
- The jump laboratory, slope worlds and palace branch are **test tracks**,
  excluded from production builds.

---

## 11. Milestone status

| | |
| --- | --- |
| M0 | complete; **human validation still pending** |
| M0.1 | complete; the ten high-speed fixtures have **never** been human validated |
| M0.2 | complete; human validated |
| M1 | complete; human validated |
| M1.1 | development and automated validation complete |
| M1.1 human validation | **PENDING — this document** |
| M1.2 (persistence) | not started |

The 500 m/s ceiling, the terrain distribution, the progression curve and the
steering parameters are all **experimental and require your approval**. M1.2
will not begin without it.
