# M1 Human Validation Guide

**For the project owner.** No source reading required. About 45 minutes.

You asked for four things after the last playtest, and this build answers all
four:

- **100 m/s is now the ceiling.** Nothing in normal play goes faster, and the
  road is built for that speed rather than for Mach 30.
- **The road is no longer too spread apart to jump.** Shortcuts are placed on
  purpose now, at distances measured from the actual jump, not guessed.
- **The road no longer passes through itself.** That was never visible to you,
  but it was there — roughly six times per thousand kilometres — and it is gone
  by construction rather than by cleanup.
- **The save format is defined** (not built — that is next), including how a
  position reconstructs the same place months later.

One thing you should know before you start: **the journey is now 2,778 hours**
of active travel. That is 1,000,000 km at 100 m/s. That number is the direct
consequence of your two decisions — literal distance and a 100 m/s cap — and it
is recorded as intentional. Question 12 at the end asks whether you still want
it.

---

## 1. Launch

```bash
cd snake-way
npm install            # only if you have not already
npm run build:manifest # ONCE, ~17 minutes. See the note below.
npm run dev            # then open http://127.0.0.1:5173/
```

**About `build:manifest`:** it generates the whole 1,000,000 km route once,
offline, and writes the data file the game uses for collision against road
that is nearby in space but far away along the route. It is already committed,
so you should not need to run it — but if the HUD's `route manifest` line says
`absent`, that is why.

Click once on the page for keyboard focus.

`W`/`↑` forward · `S`/`↓` back · `A`/`D` steer · `Shift` run · `Space` jump
· `Esc` pause · **`F1` developer tools**

---

## 2. Normal movement, and the new ceiling

Start on the real route. Walk, then run.

| | M0.2 | now |
| --- | --- | --- |
| Walking | 8 m/s | 8 m/s |
| Initial running | 30 m/s | 30 m/s |
| **Maximum** | 1,000 m/s | **100 m/s** |

Press `F1`. Under **manual running speed** the presets are now `8 / 30 / 60 /
100`. Anything above the cap is in a separate row headed *"above the 100 m/s
production cap (developer research only)"* — it still works, because the
research fixtures need it, but it is no longer part of the game.

**Question 1: is 100 m/s the right ceiling?** You said movement becomes
unpredictable above it. Running at exactly 100 on the new geometry is the test
of whether that was about the speed or about the old road.

---

## 3. The first 20 km are deliberately calm

The entrance is now a **reservation**: 20 km of near-straight, level road where
nothing tighter than a 2 km radius is allowed. It is where a new player learns
to hold W.

You can confirm it costs nothing: hold `W`+`Shift` from the start and do not
steer. You will not fall off. Past 20 km, you will.

**Question 2: is 20 km the right length for that?** At 30 m/s it is about 11
minutes of very easy road.

---

## 4. Getting to the interesting parts without running there

Press `F1` → **M1 route inspector**. Under *"go to next"* there are buttons for
each formation type, plus **entrance**, **palace site** and **endpoint**.

> These teleport. They do **not** earn experience and do **not** move any
> distance counter — developer navigation is kept out of the statistics on
> purpose.

The readout below them tells you where you are: the formation, its span, the
region, the local curve radius, how much steering the current speed needs, and
which nearby chunks of road are in collision range.

Visit each in turn. For each one, the question is the same: **does this look
and feel like Snake Way?**

| Button | What you should see |
| --- | --- |
| `straightaway` | long, open, barely curving road. The isolated stretches. |
| `sweeping` | two broad opposed curves, runnable at 100 m/s with room to spare |
| `serpentine` | many alternating lobes. Demanding. You will want to slow down. |
| `coil` | a tight fold of 5–9 parallel legs, 230–400 m apart. **Not jumpable** — you have to run it. |
| `coil-gate` | three parallel legs at a jumpable distance |
| `hairpins` | a switchback of 3–5 legs, each pair jumpable |
| `vertical-stack` | 2–3 decks stacked above one another, 18–40 m apart |

**Question 3: does the road feel more like Snake Way than it did?**
**Question 4: is there enough variety, or does it start repeating?**

---

## 5. Jumping that matters

This is the part your feedback was about.

### Hairpins and parallel legs

Go to `hairpins`. You are on one leg of a switchback; the next leg runs the
other way, close enough to jump. The gap is between **13 and 87 m** depending
on the formation, and which band it is in is shown in the inspector as a
*tier*:

| Tier | Gap | Reachable from |
| --- | --- | --- |
| beginner | 8–19 m | walking (8 m/s) |
| intermediate | 19–48 m | 30 m/s |
| fast | 48–87 m | 60 m/s |
| maximum | 87–141 m | 100 m/s |
| precision | 141–200 m | 100 m/s, little margin |

Those bands are not guesses. They come from **measuring the implemented jump**:
at 60 m/s, holding Space and forward, the jump travels 146.6 m. Each tier's
limit is 60% of the measured range at its speed, so a jump the game calls
"beginner" is makeable by someone who is not frame-perfect.

**Question 5: do closely spaced legs make jumping meaningful?**
**Question 6: are the tiers honest?** A `fast` gap should feel demanding at
60 m/s and comfortable at 100.

### Vertical stacks

Go to `vertical-stack`. The decks are 18–40 m apart vertically. You can drop to
the deck below. **You cannot jump up** — the measured apex is 13.4 m, so the
shortcut is one-way by arithmetic rather than by a rule.

**Question 7: does a one-way shortcut feel fair or arbitrary?**

### Coils, which you cannot jump

Go to `coil`. It looks like the tightest thing in the game and its passes are
230–400 m apart, which no jump reaches. This is deliberate: if every fold were
jumpable, a 20 km coil would become a 12-rung ladder skipping 86% of itself,
and the pilgrimage would be a sequence of trivial jumps.

Try jumping one anyway. You will fall, and the attempt will reset.

**Question 8: is "tight but not jumpable" readable?** Can you tell a coil from
a switchback before committing?

### Failing

Aim at a gap you cannot make. Watch the HUD's `shortcuts` line: `failed`
increments, and the attempt resets to kilometre zero — your training survives.

**Question 9: does falling still feel fair at 100 m/s?**

---

## 6. How much of the journey can be skipped

Every shortcut in the entire route, taken, skips about **1% of it**. The worst
single 20 km cell can have at most 25% of its length bypassed, and that bound is
enforced by the generator and asserted by the validator.

So shortcuts are a skill expression, not a route-planning optimisation. You
cannot shortcut your way to King Kai.

**Question 10: is 1% the right magnitude?** Higher makes shortcuts matter more
and the pilgrimage mean less.

---

## 7. The endpoint

`F1` → **endpoint**. The road terminates at exactly 1,000,000 km with the
placeholder sphere where King Kai's planet goes. Still a primitive, still not
artwork — M9 owns that.

Two things to check:

1. **The road stops.** Nothing past the end.
2. **The beginning is not visible.** The start is now about **188,000 km away**
   in a straight line. In M0.2 you saw what looked like the beginning from the
   endpoint; that was another part of the road 4 km earlier, and the reason it
   was there — the route doubling back on itself — is gone. The route's heading
   is now bounded, so it always makes progress along one axis and never returns.

**Question 11: does the endpoint feel like a destination?**

---

## 8. Scale

The HUD shows `route position` and `route remaining`. At the entrance the
remaining figure is 999,980 km.

| | |
| --- | --- |
| At 100 m/s, the whole route | **2,778 hours** of active travel |
| An hour a day | 7.6 years |
| What you have personally traversed so far | a few kilometres |

**Question 12: do you want this journey?** This is the question that decides
whether the rest matters. A 2,778-hour pilgrimage is a deliberate choice and
it is reversible — the cap, the route length and the progression curve are all
single numbers. If this is not the game, now is a much better time to say so
than after persistence is built around it.

---

## 9. Feedback table

| | Your answer |
| --- | --- |
| 1. Is 100 m/s the right ceiling? | |
| 2. Is a 20 km calm entrance right? | |
| 3. Does the road feel more like Snake Way? | |
| 4. Enough variety, or repetitive? | |
| 5. Do closely spaced legs make jumping meaningful? | |
| 6. Are the difficulty tiers honest? | |
| 7. Does a one-way vertical shortcut feel fair? | |
| 8. Is "tight but not jumpable" readable before you commit? | |
| 9. Does falling feel fair at 100 m/s? | |
| 10. Is ~1% bypassable the right magnitude? | |
| 11. Does the endpoint feel like a destination? | |
| 12. **Do you want a 2,778-hour journey?** | |
| 13. Anything that felt broken rather than hard? | |

---

## 10. What is deliberately missing

- No Goku, no artwork, no textures, no sound. Technical materials only.
- **No persistence.** Refreshing clears everything. That is the next milestone,
  and `docs/architecture/SAVE_STATE_CONTRACT.md` defines what it will record.
- No Princess Snake quest or palace — only the reserved location at km 400,000.
- No King Kai, no arrival sequence — only the placeholder sphere.
- No stamina system, no final balancing of the progression curve.
- The jump laboratory from M0.2 is still there (`F1` → Jump laboratory) and is
  still a test track, excluded from production builds.

---

## 11. Milestone status

| | |
| --- | --- |
| M0 | development and automated validation complete; **human validation still pending** |
| M0.1 | complete; **the ten high-speed fixtures have never been human validated** and are now developer-research only |
| M0.2 | complete; human validated by you |
| M1 | development and automated validation complete |
| M1 human validation | **PENDING — this document** |
| M2 (persistence) | not started |

Nothing here is approved. M1.1 will not begin without your explicit approval.
