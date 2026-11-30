# M1.4-C2 — Goku Is Running: How to Judge It

**What changed:** Goku now has a six-frame running cycle (art package A03). He
animates when he moves and stands still when he stops.

**What you are deciding:** whether the cycle and its speed are right, and
whether A02 and A03 are approved artwork.

**Time:** 5 minutes to watch, 15 if you want to try the controls.

**The camera did not change.** Neither did Goku's size. Your M1.4-C1-V
decisions are still open.

---

## Watch it first

```
docs/evidence/recordings/m14c2-goku-running.webm
```

A real session accelerating from a standstill through the speed range. This is
better evidence than any screenshot, because the thing being judged is motion.

Then, if you want to see the frames themselves:

- `docs/evidence/screenshots/119-m14c2-contact-sheet-six-frames.png` — the idle
  pose plus all six run frames, close up.
- `docs/evidence/screenshots/120-m14c2-contact-sheet-speeds.png` — 30, 100, 200
  and 300 m/s side by side.

---

## The two things I most want your eye on

### 1. Four of the six frames have both feet off the ground

Measured, from the artwork:

| Frame | 1 | 2 | 3 | 4 | 5 | 6 |
| --- | --- | --- | --- | --- | --- | --- |
| Feet | up | **down** | up | up | **down** | up |

That makes this a **bounding** run rather than a jogging one. It is not a bug
and I have not "fixed" it — re-anchoring each frame to its own feet would
delete the airborne phase and make him slide along the road instead of striding
over it, which is why the brief forbade doing that.

But it is an artistic choice, and it is yours. Look at frames 1, 3, 4 and 6 in
screenshot 119: there is a visible gap between his soles and his shadow. In
motion this reads as bounce. **Is that the run you want for a 1,000,000 km
pilgrimage?** A flatter cycle with three or four contact frames would read as
more of an endurance jog.

### 2. The speed curve is my judgement, not a measurement

Goku's legs move faster as you speed up, but only a little:

| Speed | Frames per second |
| --- | --- |
| 30 m/s | 10 |
| 60 m/s | 12 |
| 100 m/s | 13 |
| 200 m/s | 15 |
| 300 m/s | 16 — and it stops there |

**A 10× change in speed buys 1.6× the cadence.** I made it this flat on
purpose: at 300 m/s Goku is only about 41 pixels tall, his legs are a blur
either way, and what sells the speed is the road rushing past. An uncapped rate
would strobe.

You may well disagree — a steeper curve would make speed feel more earned. Try
it (below) and tell me.

---

## Try it yourself

```bash
npm run dev          # http://127.0.0.1:5173
```

Open the console (`F12`). `F3` hides the HUD. **Every command here stops the
session saving** — use a throwaway run.

### Hold a single frame and look at it

```js
__snakeWay.setAnimation({ paused: true, frame: 0 })
__snakeWay.setAnimation({ frame: 1 })   // a contact frame
__snakeWay.setAnimation({ frame: 2 })
__snakeWay.setAnimation({ frame: 3 })
__snakeWay.setAnimation({ frame: 4 })   // the other contact frame
__snakeWay.setAnimation({ frame: 5 })
__snakeWay.setAnimation({ paused: false, frame: null })   // back to normal
```

### Change the cadence

Hold Shift + W, then while running:

```js
__snakeWay.setAnimation({ framesPerSecond: 6 })
__snakeWay.setAnimation({ framesPerSecond: 9 })
__snakeWay.setAnimation({ framesPerSecond: 12.5 })  // the delivered cadence
__snakeWay.setAnimation({ framesPerSecond: 15 })
__snakeWay.setAnimation({ framesPerSecond: 18 })
__snakeWay.setAnimation({ framesPerSecond: null })  // back to the speed curve
```

**The question:** at walking-into-jogging speed, which of these looks like Goku
running? My guess is somewhere between 9 and 12.5, and I would rather have your
answer than my guess.

### See it at speed

```js
__snakeWay.setExperienceForSpeed(300)   // grants the earned ceiling
// then hold Shift + W for a while
```

Watch the legs speed up as the number climbs. `__snakeWay.animation()` reports
the live frame, the frame count and the current FPS, so you can check any
number in this document.

### The idle/run boundary

Run, then brake (Ctrl) to a complete stop and watch the moment he stops
animating. It should switch once, cleanly. If you can make it flicker, that is
a defect and I want to know.

```js
__snakeWay.setAnimation({ runThresholdHysteresisMetresPerSecond: 0 })
```

That removes the guard, so you can see what it is preventing. Set it back to
`2` afterwards.

### Pause

Press `Escape` mid-stride. The cycle should freeze on the frame it was on, and
resume from there — not snap to frame 0. Switching to another browser tab
should also freeze it.

---

## Things I know are wrong

1. **Jumping, flying, braking and walking all play the running cycle.** A03
   only contains a run. Jump and watch: he pedals in mid-air. This is the most
   obvious incompleteness and it needs A04/A05 artwork, not code.
2. **One direction.** The run is the rear view only. Running sideways draws the
   rear run. The four *static* views cover facing; the run does not.
3. **The shadow does not follow his feet** on the airborne frames.
4. **Idle cuts to running on a single frame** — no lean-in. A real game would
   smooth that with a transition frame or two. Not requested, so not invented.
5. **The drawn perspective still disagrees with the camera** by about 20°,
   unchanged from M1.4-C1. A03 was drawn to match A02, so the two cut together
   — but that means **moving the camera is now two art packages of rework**.
   This is the strongest reason to settle the camera question before A04.

---

## Decisions I need

| # | Decision |
| --- | --- |
| 1 | **A03**: approved as production artwork, or does the cycle need changes? |
| 2 | **A02**: still awaiting your approval from M1.4-C1 |
| 3 | **Cadence**: is the curve right? Flatter, steeper, different anchors? |
| 4 | **The bounding gait**: keep it, or ask for more contact frames? |
| 5 | **Camera** (still open from M1.4-C1-V): 35° as it ships, or 25°? |
| 6 | **Sprite multiplier** (still open): 1.0, 1.1 or 1.2? |
| 7 | **Next art package**: A04 brake, or A05 airborne/flight first? |

Decision 5 gates decision 7. Every further package inherits whatever camera is
chosen, and the rework cost grows with each one delivered.

## What has not changed

- The camera, the sprite scale, the contact shadow, and every other default.
- The A02 and A03 files — byte-identical to delivery, both still
  `awaiting-approval`.
- Collision, movement, steering, braking, jumping, flight, stamina,
  progression, world geometry, persistence, the world seed. A test asserts the
  character is still 1.75 m with a 0.35 m radius after every control in this
  document is set to an extreme.
- A04 and every later package — not started.
