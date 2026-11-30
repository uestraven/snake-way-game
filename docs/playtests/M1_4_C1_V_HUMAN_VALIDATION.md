# M1.4-C1-V — Camera Evaluation: How to Look at the Options

**What this is:** a camera comparison, not a change. Nothing has been adopted —
the game still boots on the shipping camera with Goku at his measured 1.750 m.

**What you are deciding:** which camera configuration A03's running animation
should be drawn for.

**Time:** 10 minutes, or 2 if you just want to look at the contact sheets.

> **Note added at commit time.** This guide was written while A03 was locked.
> A03 has since been delivered and integrated — see
> `M1_4_C2_HUMAN_VALIDATION.md`, which you may prefer to read first since Goku
> now moves. **The camera questions below are still open and still yours.**
> Answering them matters more now, not less: both art packages share one drawn
> perspective, so a camera change is two packages of rework rather than one.

---

## The short version

Goku's artwork is drawn as though seen from **15°** above. The camera actually
looks at him from **35°**, and a vertical billboard at that angle is
foreshortened, so he reads smaller than his real height.

Lowering the camera fixes that and **costs road visibility**, which is the one
thing in this game worth protecting — the edge of the road is the only hazard.
Measured, across identical scenes:

| Camera | Goku on screen | Road band visible | Road reaches |
| --- | --- | --- | --- |
| 15° (matches the artwork) | **181 px** | 479 rows | 59% up the frame |
| 25° (middle) | 164 px | 562 rows | 69% |
| **35° (what ships today)** | 139 px | **653 rows** | **79%** |

**My recommendation: keep the camera and draw Goku 1.2× larger instead.** That
gives the apparent size of a 24° camera while keeping all of the road. It is a
one-line visual change and it cannot affect how the game plays.

If you want to look at nothing else, look at these two images:

- `docs/evidence/screenshots/98-m14c1v-contact-sheet-depressions.png`
- `docs/evidence/screenshots/99-m14c1v-contact-sheet-sprite-scale.png`

---

## Look at it yourself

```bash
npm run dev          # http://127.0.0.1:5173
```

Open the console (`F12`). **Every command below stops the session saving**, on
purpose — use a throwaway session. `F3` hides the HUD.

### The five camera depressions

```js
__snakeWay.goToLocation('straightaway')
__snakeWay.setCameraTrial({ depressionDegrees: 15 })
__snakeWay.setCameraTrial({ depressionDegrees: 20 })
__snakeWay.setCameraTrial({ depressionDegrees: 25 })
__snakeWay.setCameraTrial({ depressionDegrees: 30 })
__snakeWay.setCameraTrial({ depressionDegrees: 35 })
__snakeWay.setCameraTrial(null)              // back to the production camera
```

Give each one a second to settle — the camera is smoothed, so it glides into
the new framing rather than snapping.

`__snakeWay.cameraTrial()` reports the measured angle and Goku's height in
pixels, so you can check any number in this document.

**The question to ask at each:** can you see enough of the road ahead to
commit to a line, and is Goku big enough to enjoy looking at?

### The sprite multiplier — my recommendation

```js
__snakeWay.setCameraTrial(null)                          // shipping camera
__snakeWay.setSpriteTuning({ quadHeightScale: 1.0 })     // as it ships
__snakeWay.setSpriteTuning({ quadHeightScale: 1.1 })
__snakeWay.setSpriteTuning({ quadHeightScale: 1.2 })     // recommended
```

At ×1.2 the drawn body is 2.10 m where his collision capsule is 1.75 m. Nothing
renders the capsule, so the only way to notice is to compare him against the
road — which is exactly what I am asking you to do.

### Everything else you can adjust

```js
__snakeWay.setCameraTrial({ depressionDegrees: 25, distanceMetres: 6, fieldOfViewDegrees: 60 })
__snakeWay.setSpriteTuning({ verticalOffsetMetres: 0.03 })   // lift the sprite
__snakeWay.setSpriteTuning({ contactShadowScale: 0.8 })      // shadow size
__snakeWay.setSpriteTuning({ contactShadowOpacity: 0.2 })    // shadow strength
__snakeWay.setSpriteTuning({ contactShadowSoftness: 1 })     // soft edge, 0..1
```

The shadow is now soft-edged (0.55) rather than the hard disc M1.4-C1 shipped.
That is a procedural gradient, not artwork; a genuinely painted shadow would be
an art request.

### The six scenes

```js
__snakeWay.goToLocation('straightaway')
__snakeWay.goToLocation('sweeping')
__snakeWay.goToLocation('rolling')
__snakeWay.goToLocation('descending')    // -6.1% grade, new
__snakeWay.goToLocation('cloud')         // 25 m inside the cloud layer
__snakeWay.goToLocation('serpentine')
```

The **descending road** is the one that most rewards a steeper camera: the road
falls away from the view, so a shallow camera sees less of what is coming. Try
15° and then 35° there.

---

## The thing I would most like you to look at

**Run at speed.** This is the finding I did not expect and it may matter more
than the depression:

```js
__snakeWay.setExperienceForSpeed(300)    // grants the earned-speed ceiling
// then hold Shift + W
```

| Speed | Goku on screen |
| --- | --- |
| 30 m/s | 123 px |
| 100 m/s | 83 px |
| 200 m/s | 57 px |
| 300 m/s | **41 px** |

He shrinks to a third of his size, and the camera's aim-ahead never grows — it
stays at 30 m whether you are walking or doing 1,000 km/h. The cause is the
camera's smoothing: a smoothed follower falls behind a fast subject, about 48 m
at 300 m/s.

**The depression question is nearly moot at speed**, because at 300 m/s Goku is
41 px tall whatever angle you view him from. There is already a speed-aware
camera in the codebase from M0.1 — it pulls back, narrows the field of view and
extends the look-ahead with speed — and it is switched **off** for the main
route. Switching it on would change how the game feels to play, so it is yours
to decide, and I have not touched it.

Screenshots 94–97 show all four speeds if you would rather not run for them.

### There is a fix, and it is one constant

You asked about this, so it was measured properly. Four presets, each
accelerated to the 300 m/s ceiling, counting only **grounded** samples above
240 m/s:

| Preset | Goku at the ceiling | Camera | FOV |
| --- | --- | --- | --- |
| **`shipping`** (today) | **34 px** | 8 m | 55° |
| `speed-aware` (the M0.1 package) | 69 px | **24 m** | **34°** |
| `responsive` (shipping framing, faster follow) | **76 px** | 8 m | 55° |
| **`responsive-30`** (faster still) | **118 px** | 8 m | 55° |

```js
__snakeWay.setExperienceForSpeed(300)
__snakeWay.setCameraResponse('shipping')        // as it ships
__snakeWay.setCameraResponse('speed-aware')     // the M0.1 package
__snakeWay.setCameraResponse('responsive')      // smoothing only
__snakeWay.setCameraResponse('responsive-30')   // smoothing only, faster
// then hold Shift + W for twenty seconds or so
```

**The surprise: `responsive` beats the full speed-aware package** — 76 px
against 69 px — while keeping the shipping framing. The speed-aware preset
pulls the camera out to 24 m and narrows the lens to 34° to compensate for a
problem that only the *smoothing* was causing, so it was fighting its own
benefit.

`responsive-30` more than triples what ships today, and it changes one
constant: how fast the camera catches up. No geometry, no field of view, no
look-ahead.

**The trade-off to feel for:** a faster follow is more rigid. It will transmit
every bump and every steering correction straight to your view, where the
current smoothing absorbs them. That is a comfort judgement and it is why I
have not picked one — at 300 m/s on a narrow road, "rigid" might read as
"twitchy".

---

## Decisions I need

| # | Decision | |
| --- | --- | --- |
| 1 | **Camera**: keep 35° / move to 25° / something else? | |
| 2 | **Sprite multiplier**: 1.0, 1.1 or 1.2? | |
| 3 | **Contact shadow**: is 0.55 softness and 0.3 opacity right? | |
| 4 | **Camera response**: keep `shipping`, or adopt `responsive` / `responsive-30`? | |
| 5 | **A03**: commission the rear-facing run against the chosen configuration? | |

Question 5 is the one that unblocks the art agent. Questions 1 and 2 should be
settled first, because a run cycle drawn for the wrong camera is eight frames
of rework.

## What has not changed

- The production camera, the sprite scale, and every other default.
- The A02 artwork — not touched, byte-identical, still `awaiting-approval`.
- Collision, movement, steering, braking, jumping, flight, stamina,
  progression, world geometry, persistence. A test asserts the character is
  still 1.75 m with a 0.35 m radius after every control here is set to an
  extreme.
- A03 — not started.
