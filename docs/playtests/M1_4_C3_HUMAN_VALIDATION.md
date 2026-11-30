# M1.4-C3 — Goku in the Air: How to Judge It

**What changed:** Goku now jumps, falls and flies with real artwork. Art
packages **A04** (ascent), **A05** (descent), **A06** (flight) and **A07**
(accelerated flight, with its ki field) are all integrated.

**A05 arrived on a second delivery** and is in. The belt landed within two
pixels of where the engine expects it, so he does not shift position when the
state changes to or from falling.

**The camera and gameplay did not change.** No jump height, no gravity, no
flight speed, no stamina. Your M1.4-C1-V camera decisions are still open.

**Time:** 5 minutes to look, 15 to try everything.

---

## Look at this first

```
docs/evidence/screenshots/151-m14c3-contact-sheet-states.png
```

Every animation state side by side, in engine, unretouched. Then:

| # | What |
| --- | --- |
| 124 | the descent pose |
| 128–130 | the three ascent frames, held, so you can read the pose |
| 131–134 | the four flight frames — notice how little moves |
| 135–138 | a real standing jump: ascent, apex, descent, landing |
| 139–141 | the same from a 100 m/s run |
| 142–147 | flight low over the road, the ki field near the road and against the clouds, both aura approaches, and the fall out of flight |
| 148–150 | the contact shadow on the ground, mid-jump and at the apex |

---

## Try it yourself

```bash
npm run dev          # http://127.0.0.1:5173
```

Press **F1** for the developer panel. Three new buttons:

| Button | What it does |
| --- | --- |
| **Animation: follow movement** | cycles idle → run → ascend → descend → flight → **flight-accelerated** → back |
| **Ki field: independent** | switches to **composited A07** and back |
| **Animation: playing** | pause, then step one frame at a time, then release |

`F3` hides the HUD. **Every developer control stops the session saving** — use
a throwaway run.

### Accelerated flight is only reachable this way

This is deliberate, and it is the one thing you will not find by playing. You
asked for Shift-accelerated flight with higher stamina drain; §9 of the brief
defers that mechanic to **M2**, and showing the accelerated visuals while the
player is not actually accelerating would be a lie. So the artwork is
integrated and previewable, and nothing in gameplay selects it.

Click **Animation** round to `flight-accelerated`, or:

```js
__snakeWay.setAnimation({ state: 'flight-accelerated' })
__snakeWay.setAnimation({ compositedAura: true })   // the other approach
__snakeWay.setAnimation({ state: null })            // back to normal play
```

### Jumping and flying for real

- **Space** jumps on the ground, and **climbs** in powered flight.
- **F** toggles powered flight. **Ctrl** descends while flying, brakes on foot.

A standing jump peaks at **12.7 m** and a 100 m/s running jump at **8.5 m** —
measured. So the standing jump is the higher one, which may surprise you; it
is existing physics and §17 froze it, with "powerful jump height independent of
running speed" recorded as deferred M2 work.

---

## The things I most want your eye on

### 1. Is the ascent visible enough?

The ascent is **three frames at 8.3 FPS — 0.36 s** — and the measured rise
lasts **1.15 to 1.67 s**. So the three poses play out in the first third of the
climb and the final tucked frame is then **held for about a second**.

That is exactly what §5 asked for. But it means most of what you see going up
is one still pose. Watch 128, 129, 130 in order, then jump and see whether the
rise reads as an animation or as a snap into a held tuck. If it needs more,
that is an art request, not a code change.

### 2. The flight loop is deliberately almost still

You rejected excessive body movement in flight, and A06 honours that
precisely. Measured: **all four frames share an identical occupied bounding box
and an identical hair-top row.** Only interior pixels differ.

So the question is whether it is now *too* still — at a glance it can read as a
static image rather than a loop. Compare 131–134, then fly and watch. Pause and
step the frames with the panel button if you want to confirm it is moving at
all.

### 3. The ki field, two ways

A07 arrived twice: composited onto Goku, and as the field alone. I measured
that the composite's body **is** A06's body (mean difference 2.8 out of 255 —
the edges are tinted by the glow and nothing else), so the two approaches
produce nearly the same picture.

The independent one is the default, because it lets the field animate at 10 FPS
while the body holds 7, and because one body atlas means the two states cannot
disagree about where Goku is. Compare 144 against 145 — against the golden
clouds is the hard case for a white-blue field.

**The question:** does the field read clearly against the clouds, and does it
obscure him? If you prefer the composited look, say so and it becomes the
default.

### 4. The descent pose, at the moment that matters

A05 is now real artwork: arms out, one knee raised, the other foot down. It is
**one frame, held** — §6 asked for exactly that and forbids looping an
artificial falling animation, so there is no motion in a fall however long it
lasts.

This is the pose you see at the moment of failure (R07), so it is worth judging
in play rather than as a still: run off the edge and watch. The question is
whether a single held pose carries a fall that can last several seconds, or
whether it starts to look frozen.

---

## Things I know are wrong or incomplete

1. **Walking and braking still show the run cycle.** Unchanged from M1.4-C2;
   A08 would be the brake pose. This is now the largest gap.
2. **One direction only, for every airborne pose.** A04, A05, A06 and A07 are
   rear-facing. Turning in mid-air draws the rear view.
3. **A05 still carries a little edge fringe** — 10.2% of its pixels are
   semi-transparent, down from 12.0% in the source. Much less visible at
   256 px, but it is there.
4. **Cancelling flight does not drop you.** It hands you back to gravity with
   whatever vertical velocity you had — measured: cancelling at 67.6 m while
   climbing at +25.3 m/s leaves you still *rising*. That is existing flight
   physics, frozen by §17, and recorded as deferred M2 work.
5. **No transition frames anywhere.** Idle cuts to run cuts to ascent on a
   single frame.
6. **The drawn perspective still disagrees with the camera** by about 20°,
   inherited from A02. Now **five** packages share it, so a camera change is
   five packages of rework rather than one. This is the strongest reason to
   settle the camera question.

---

## Decisions I need

| # | Decision |
| --- | --- |
| 1 | **A04 ascent**: three frames enough, or does the rise need more? |
| 2 | **A06 flight**: right amount of stillness, or too static? |
| 3 | **Ki field**: independent (default) or composited? |
| 4 | **A05 descent**: does one held pose carry a long fall, or does it need more? |
| 5 | **A02**: still awaiting your approval from M1.4-C1 — I have not touched it |
| 6 | **Camera** (open since M1.4-C1-V): 35° as shipped, or 25°? |
| 7 | **Sprite multiplier** (open): 1.0, 1.1 or 1.2? |
| 8 | **Next package**: A08 brake, or the full-coverage directional run? |

Decision 6 gates decision 8, and its cost grows with every package delivered.

## What has not changed

- Jump height, jump arc, gravity, flight speed, vertical flight controls,
  stamina, collision, failure rules, world generation, route geometry, running
  speed, progression, steering, braking, the persistence schema, save
  compatibility. A test asserts gravity, jump impulse, the character's
  dimensions and the road's width are all identical after every control in this
  document is set to an extreme.
- The camera, the sprite scale, the contact shadow's size and softness.
- The A02–A07 artwork: byte-identical to delivery.
- **A02 remains `awaiting-approval`.** §1 of the brief approved A03–A07 and did
  not mention A02, and approval is yours alone to give.
