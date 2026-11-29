# M1.2 Human Validation Guide

**For the project owner.** No source reading required. About an hour.

You reported eleven things. Here is what happened to each:

| What you said | What was done |
| --- | --- |
| Terrain variety still insufficient | The road was **86.1% effectively straight** and I could prove it. Now 36.2% |
| "Long straightaways interrupted by random sections of extreme turns" | Exactly right. **Every** bend in the M1.1 world turned more than 90°. Now 5.7% do, and the median bend is 25° |
| Should feel more naturally serpentine | New continuously winding terrain, 30% of the route; 72% of kilometres now turn 10° or more, against 18% before |
| Curves need not turn 180° | Serpentine lobes down from 92° to 55–80°; the longest continuous straight is 97 km, down from **2,090 km** |
| Hairpins impossible at 500 m/s | They are now rare — about one every 2,600 km — and there is a brake |
| Deceleration needs to be easier | `Ctrl` brakes at 3.2 g: **641 m** from top speed against 2,044 m coasting |
| 300 m/s preferable | Done — **and it is what made the terrain fixable.** See question 1's note |
| More hills and elevation changes | Elevation is now its own layer. Median 44 m of rise and fall per 20 km, 95% of cells with 20 m or more |
| Dip beneath the cloud layer | The clouds used to follow you, so the road *could not* dip below them. Now they sit at a fixed height and the road passes through |
| Goku should fly | `F`. 11.3 seconds on a full bar |
| Flight must not replace running | Measured: running wins by 1.1× at the start and 11.3× at the end |

---

## 1. Launch

```bash
cd snake-way
npm install            # only if you have not already
npm run dev            # then open http://127.0.0.1:5173/
```

Click once on the page for keyboard focus.

| | |
| --- | --- |
| `W`/`↑` | forward |
| `S`/`↓` | back — **brakes first if you are moving forward** |
| `A`/`D` | steer |
| `Shift` | run |
| **`Ctrl`** | **brake** on the ground, **descend** while flying |
| `Space` | jump; **climb** while flying |
| **`F`** | **fly** |
| `[` `]` | running-speed target |
| `Esc` | pause |
| **`F2`** | **technical readout** (the HUD is now a short gameplay one by default) |
| `F1` | developer tools |

---

## 2. The road — the main thing to judge

`F1` → **M1 route inspector** → *"go to next"*. Teleporting earns no
experience and moves no counter.

| Button | What it is | Try it at |
| --- | --- | --- |
| `straightaway` | long and open; 15% of the route now, was 30% | 300 m/s |
| **`winding`** | **new.** Continuous gentle S-curves, 30% of the route | 300, then 200 |
| `rolling` | broad bends over hills, 30% | 200 |
| `sweeping` | a broad S, 50–70° each way | 200 |
| `serpentine` | pronounced lobes, 55–80° | 100 |
| `coil` / `hairpins` | tight; **rare now** | 60 |
| `vertical-stack` | decks 18–40 m apart | 60 |

And separately, **go to next elevation** — because elevation is chosen
independently of the curves now, so "hilly" and "winding" are different
questions:

| Button | What it is |
| --- | --- |
| `level` | deliberately almost flat; 10% of cells |
| `gentle` | mild undulation |
| `hilly` | repeated rolling hills |
| `ridge` | one broad climb to a summit and down |
| **`dip`** | **a descent beneath the cloud surface** |

Each of these lands you at the deepest or highest point of the cell, not at its
edge — the edges are level by construction, so landing there would show you
flat road and call it a ridge.

**Question 1: does the road now feel naturally serpentine?**
**Question 2: are ordinary curves more enjoyable than the previous extreme turns?**
**Question 3: is there enough vertical variation?**

> **Why 300 m/s was the fix, not just a preference.** Steering holds lateral
> acceleration constant, so the tightest curve you can follow at the cap grows
> with the *square* of the cap: 1,736 m at 500 m/s, 625 m at 300. Road stops
> looking curved at all above about 4,100 m. At 500 m/s, "runnable at top
> speed" and "visibly curved" were mutually exclusive — the generator could
> only give you straights and hairpins. Your two requests were the same request.

---

## 3. Braking

Get to 300 m/s on a `straightaway` (`F1` → `Grant xp for 300 m/s`, then
`]` until the HUD says 300, then `W`+`Shift`). Now:

- release `Shift` — coasting, 22 m/s²
- hold `Ctrl` — braking, 70 m/s²

| From | Brake | Coast |
| --- | --- | --- |
| 100 m/s | 71 m | 227 m |
| 200 m/s | 285 m | 909 m |
| 300 m/s | **641 m** | 2,044 m |

The technical readout (`F2`) shows both distances live, so you can see what the
brake buys before a curve rather than after it.

Then try `S` while running at speed: it brakes to a stop before reversing,
rather than sweeping through zero.

**Question 4: is braking responsive and predictable?**
**Question 5: does steering stay comfortable while braking and accelerating?**
**Question 6: is 300 m/s the right maximum?**

---

## 4. Stamina

The HUD shows a 20-character bar. Full is 100.

- Running costs 0.1/s — **a full bar is 16.7 minutes of running**, which is
  300 km at top speed.
- Standing still recovers 5/s: a full bar in 20 seconds.
- Walking recovers 1/s.
- A jump costs 2.

So in ordinary running, stamina is a **2% tax** — 50 seconds of running per
second of rest. I think that is too light to feel like a mechanic, and I have
not changed it because the numbers are yours and section 13 says not to
finalise them without playtesting.

To feel the bottom of the bar: `F1` has a stamina control, or fly for 12
seconds. At zero, running tapers to a walk — it does not stop, and walking
always works.

**Question 7: does stamina management improve the experience, or is 0.1/s so
light that it may as well not exist while running?**

---

## 5. Flight

Press `F`. You rise slightly, then:

- `W` forward (72 m/s, or 120 with `Shift`), `S` to brake to a hover
- `A`/`D` to steer — much more authority than on the ground
- `Space` up, `Ctrl` down, 40 m/s either way
- `F` again to stop flying: gravity returns and **you keep your momentum**, so
  if you were climbing you keep climbing for a second or two

A full bar is **11.3 seconds** of flight, or 6 with `Shift`. Activating costs
10 units before you move at all. There is no recovery while flying. Running out
drops you.

The ceiling is 600 m above the road — high enough to see where the road goes,
which on a continuously winding route is genuinely a different view.

**Question 8: does flight feel powerful?**
**Question 9: is it sufficiently exhausting?**
**Question 10: does it complement running rather than replace it?**

> **Measured, so you do not have to take it on faith.** A fly-and-rest cycle
> averages 25.9 m/s. Running averages 29.4 m/s at the very start of the game
> and 294 m/s at the end. Flying the whole route would take about nine times
> longer than running it. The closest it ever gets is **1.1×, right at the
> start** — that is the one place the relationship could invert if any number
> moves.

---

## 6. Flight as rescue — the one I most want you to try

Run off the edge of the road on purpose. While falling, press `F`.

You have **140 m of fall** before the attempt is finalised, which at a fall's
acceleration is about 3.5 seconds. If you get flight going before that, you can
fly back to the road and land. Nothing teleports you: you have to physically
return, and your route position is wherever you land.

Past 140 m the attempt is over and `F` does nothing. That is deliberate and it
is absolute — flight can never cancel a failure that has already happened.

**Note one consequence you may not like:** the 140 m boundary applies *while
flying too*. If you take off and deliberately descend 140 m below the road to
look at the clouds, you lose the attempt. I think that is right — it keeps the
boundary meaning one thing — but it means flight cannot be used to explore
below the road.

**Question 11: is recovering from a missed jump through flight enjoyable?**
**Question 12: should the failure boundary apply to powered flight, or should
flight get a deeper one?**

---

## 7. Clouds

`F1` → **go to next elevation** → `dip`.

The cloud surface now sits at a **fixed height in the world** (60 m below the
route's starting elevation) instead of following you around. Where the road
dips into a valley it passes beneath the cloud top, and the fog thickens with
depth rather than switching on. Visibility never closes below 140 m, so you can
always see the road's edges.

Running on cloud-covered road is completely safe — the clouds are scenery, not
a hazard, and they are nothing to do with the failure boundary.

For this milestone the clouds are a flat plane and technical fog. Final
artwork is ChatGPT's.

**Question 13: do cloud-covered sections improve the atmosphere?**

---

## 8. Landings

Two defects were found and fixed in this area, and both are worth trying to
break.

1. **A valid landing must always succeed.** Jump between the legs of a
   `hairpins` or `coil-gate` formation, land on a `vertical-stack` deck below
   you, land after flying, land on a hill, land on a chunk boundary.
2. **A genuine miss must still fail.** Run off the edge and fall. This one
   *did not work* in M1.1: the character was pulled back onto the road from as
   much as 99 m below it, so running off the edge of a winding road was
   survivable. It is fixed, and if you can still survive a clean fall off the
   edge that is the most important thing you can report.

**Question 14: are all valid landings reliable?**
**Question 15: can you survive a fall you should not survive?**

---

## 9. The question behind all of it

Persistence is next (M1.3). A save is tied to the world it was made in, so the
terrain, the speed ceiling and the progression curve all have to settle before
a long-lived journey can be trusted to them.

The journey is now **1,194 hours** of active travel at the earned maximum, up
from M1.1's 781 and down from M1's 2,778. That figure assumes you run
continuously, always at your maximum, and never fall — so it is a floor, not a
prediction.

**Question 16: does running remain the primary activity?**
**Question 17: are you ready to begin a persistent pilgrimage on this world?**

If the answer to 17 is anything short of yes, it is much cheaper to say so now
than after M1.3.

---

## 10. Feedback table

| | Your answer |
| --- | --- |
| 1. Does the road feel naturally serpentine? | |
| 2. Are ordinary curves more enjoyable than the extreme turns? | |
| 3. Is there enough vertical variation? | |
| 4. Is braking responsive and predictable? | |
| 5. Does steering stay comfortable while braking and accelerating? | |
| 6. Is 300 m/s the right maximum? | |
| 7. Does stamina improve the experience, or is the running cost too light? | |
| 8. Does flight feel powerful? | |
| 9. Is flight sufficiently exhausting? | |
| 10. Does flight complement running rather than replace it? | |
| 11. Is flight recovery from a missed jump enjoyable? | |
| 12. Should the failure boundary apply while flying? | |
| 13. Do cloud-covered sections improve the atmosphere? | |
| 14. Are all valid landings reliable? | |
| 15. **Can you survive a fall you should not?** | |
| 16. Does running remain the primary activity? | |
| 17. **Ready for a persistent pilgrimage?** | |
| 18. Preferred flight speed, if 120 m/s is wrong? | |

---

## 11. What is deliberately missing

- No Goku, no artwork, no textures, no sound. Clouds are a plane and fog.
- **No persistence.** Refreshing clears everything. M1.3.
- No Princess Snake quest. The palace is still a primitive silhouette at
  km 400,000, and its branch is still a developer test world rather than part
  of the real route.
- No King Kai, no arrival sequence.
- No final balancing of anything in this milestone.

---

## 12. Milestone status

| | |
| --- | --- |
| M0, M0.1 | complete; M0.1's ten speed fixtures have **never** been human validated |
| M0.2, M1, M1.1 | complete; human validated |
| M1.2 | development and automated validation complete |
| M1.2 human validation | **PENDING — this document** |
| M1.3 (persistence) | not started, and will not start without your approval |

The 300 m/s cap, the terrain distribution, the braking rate, the progression
anchors, the stamina values and every flight parameter are **experimental and
require your approval**.
