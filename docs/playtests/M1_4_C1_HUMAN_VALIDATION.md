# M1.4-C1 — Human Validation

**What this is:** the first production artwork in the game. Four static views of
Goku, delivered as art package A02, integrated into the M1.4-A rendering
pipeline.

**What you are deciding:** whether this is good enough to commission the
rear-facing running animation (A03) against. Nothing else in the game changed.

**Time:** about 15 minutes.

---

## 0. What is and is not real

| | |
| --- | --- |
| **Real artwork** | Goku, four standing views, with his halo baked in |
| **Still a placeholder** | the road, the clouds, the sky — all procedural technical textures |
| **Deliberately absent** | every animation. The package is idle poses only |

**Movement animation is intentionally incomplete.** Goku holds a standing pose
while running, jumping and flying, and the HUD says so (`F2` → `character art`
reports `idle (for run)`). That is §7 of the brief, not a defect: the running
animation is the next art package and this evaluation decides whether to
commission it.

Nothing is approved. The manifest records the asset as `integrated` and
`awaiting-approval`, and only you can change the second one.

## 1. Launch

```bash
npm install
npm run dev          # http://127.0.0.1:5173
```

Controls, including the ones you need here:

| Key | |
| --- | --- |
| `W` / `Shift`+`W` | walk / run (hold — nothing moves on its own) |
| `A` / `D` | steer |
| `F` | fly, `Space` / `Ctrl` up and down |
| `F2` | technical readout, including the `character art` row |
| `F3` | hide the HUD |
| `F4` | cycle graphics preset |
| `F1` | developer panel |

The inspection tools are in the browser console (`F12`). **Every one of them
stops the session saving** — deliberately, so inspection can never contaminate
real progress. Use a throwaway session.

## 2. Look at him

Just run for a minute first, at the ordinary camera, before using any tools.

**Q1: does he look authentic?** Recognisably Goku, in the Saiyan Saga style,
in the Other World.

**Q2: is the scale right?** He is **1.750 m** tall in world terms — measured
from the geometry, not estimated — on a road **11 m** wide.

One thing to know before you answer, because it changes what "right" means: a
Y-axis billboard stays vertical while the camera looks down on it at 35°, so he
is **foreshortened by 18%**. Measured on screen he is 133 px tall where an
unforeshortened object of his height would be 155 px. **If he looks slightly
short, that is why**, and the one-line remedy is
`__snakeWay.setSpriteTuning({ quadHeightScale: 1.2 })` — try it and tell me
whether it looks better.

Three things to weigh, which pull against each other:

- large enough to recognise during ordinary play;
- small enough that Snake Way still feels vast;
- correctly placed on the surface rather than floating or sunk.

**Q3: do his feet look planted?** The sprite is anchored at the soles of his
boots, measured from the delivered file (the bottom-most opaque row). If he
looks like he is hovering or standing in the road, tell me — and the number to
change is in the manifest, not the artwork.

**Q4: does the halo look right?** It is baked into the artwork and the engine
draws no halo of its own, so there is exactly one. At the gameplay camera it is
subtle; at close range it is a clean thin ellipse.

## 3. The four views

The production camera sits behind Goku's heading, so **you cannot see his front
by playing** — turning him turns the camera with him. To see all four views:

```js
__snakeWay.inspectCharacter({ relativeDegrees: 0,   distanceMetres: 3.4, heightMetres: 0.91 })  // rear
__snakeWay.inspectCharacter({ relativeDegrees: 45,  distanceMetres: 3.4, heightMetres: 0.91 })  // rear-left
__snakeWay.inspectCharacter({ relativeDegrees: -45, distanceMetres: 3.4, heightMetres: 0.91 })  // rear-right
__snakeWay.inspectCharacter({ relativeDegrees: 180, distanceMetres: 3.4, heightMetres: 0.91 })  // front
__snakeWay.inspectCharacter(null)                                                               // back to normal
```

Those numbers put the camera at the artwork's own 15° depression. The gameplay
camera's line of sight to Goku is **35°** — so in play you see him from a
steeper angle than he was drawn for. That mismatch is mine (my specification
asked for 15°) and it is in the report; I have not changed the production
camera to hide it.

**Q5: are left and right the right way round?** At `+45` you should see his
back and his face peeking toward the **left** of the screen; at `-45`, toward
the right. I verified this by measuring where the skin-coloured pixels sit in
each frame and by re-deriving the engine's turn convention, and both agree —
but a mirrored character is the kind of error that survives arithmetic and not
an eye.

**Q6: is the front view at the right angle?** 180° should be a straight-on
front view.

**Q7: how bad is the stepping?** With only four views the worst case is
**67.5°** of error, which you can look at directly:

```js
__snakeWay.inspectCharacter({ relativeDegrees: 112.5, distanceMetres: 3.4, heightMetres: 0.91 })
```

He will be drawn turned less than he really is. **But here is the thing that
matters more**: I measured how far the relative angle actually departs from the
rear view during the hardest turning the game allows — **19.9° on the ground
and 9.6° in flight, in 60 samples, never once crossing the 22.5° boundary
where a different view would be chosen.** So in ordinary play the engine draws
the rear view essentially always.

That has a direct consequence for your next decision, and it is the single most
useful thing I found: **more directions would buy almost nothing with the
current camera.** The rear view is what the player sees. If you want the other
views to earn their keep, that needs a camera change, which is a gameplay
decision and yours to make.

## 4. Look closely

```js
__snakeWay.inspectCharacter({ relativeDegrees: 0, distanceMetres: 1.6, heightMetres: 0.43 })
```

At this distance the sprite is **magnified**, whereas in play it is *minified*
to about 0.6× of its source resolution. So this close-up judges the artwork's
edges under much harsher conditions than the game ever will.

**Q8: are there edge artefacts?** Look for a pale or coloured fringe around his
silhouette, jagged outlines, or any trace of a neighbouring frame bleeding in.
I found none, and the art agent's cleanup notes say why; your eye is the check.

Filtering is **linear**, chosen deliberately and on a measurement: in play the
sprite is minified to roughly 0.6×, and minification is exactly where
nearest-neighbour aliases worst — it keeps one source pixel and discards the
rest, so a moving sprite shimmers. Nearest looks crisper in a close-up like
this one and worse where it matters. To compare:

```js
__snakeWay.setSpriteTuning({ pixelated: true })   // nearest
__snakeWay.setSpriteTuning({ pixelated: false })  // linear, the default
```

## 5. Look at him in context

Six measured locations on the real route:

```js
__snakeWay.goToLocation('straightaway')   // level straight, 970,000 km
__snakeWay.goToLocation('sweeping')       // broad S curve
__snakeWay.goToLocation('rolling')        // rolling hills
__snakeWay.goToLocation('ridge')          // elevated ridge, 71 m relief
__snakeWay.goToLocation('cloud')          // road 25 m INSIDE the cloud layer
__snakeWay.goToLocation('serpentine')     // 16 lobes, closest approach 224 m
```

**Q9: does he stay readable?** Particularly against the bright golden cloud and
inside the cloud layer, where the fog closes to a few hundred metres. A
character who disappears against the clouds would be a real problem and an art
request.

Also worth a look at each graphics preset (`F4`) — the artwork should be
identical at all three, and a test asserts it is.

## 6. Compare with what came before

```js
await __snakeWay.setCharacterSource('placeholder')  // the labelled developer sprite
await __snakeWay.setCharacterSource('primitive')    // M0's capsule and cone
await __snakeWay.setCharacterSource('production')   // the delivered artwork
```

Same camera, same place, three sources. The placeholder is retained precisely
so this comparison is possible.

**Q10: is the presentation suitable for commissioning the running animation?**
This is the decision the milestone exists for.

## 7. Tuning knobs, if something looks wrong

All visual, none of them touch physics — a test asserts that the character's
collision height stays 1.75 m and its radius 0.35 m whatever you set here:

```js
__snakeWay.setSpriteTuning({ quadHeightScale: 1.1 })        // 10% bigger drawing
__snakeWay.setSpriteTuning({ verticalOffsetMetres: 0.03 })  // lift 3 cm
__snakeWay.setSpriteTuning({ contactShadowScale: 0.8 })     // bigger shadow
__snakeWay.setSpriteTuning({ contactShadowOpacity: 0.2 })   // fainter shadow
__snakeWay.setSpriteTuning({ alphaTest: 0.2 })              // harsher alpha cut
```

If you find a better value, tell me the number and I will make it the default.
If the fix needs the *artwork* changed, that is a correction request to the art
agent and I will not touch the file.

## 8. Feedback table

| # | Question | Your answer |
| --- | --- | --- |
| Q1 | Does he look authentic? | |
| Q2 | Is the scale right? | |
| Q3 | Do his feet look planted? | |
| Q4 | Does the halo look right? | |
| Q5 | Are left and right correct? | |
| Q6 | Is the front view at the right angle? | |
| Q7 | How bad is the stepping? | |
| Q8 | Any edge artefacts? | |
| Q9 | Is he readable against cloud and fog? | |
| Q10 | Ready to commission the running animation? | |

And three decisions:

| Decision | |
| --- | --- |
| **Approve A02** for production use, or request a correction? | |
| **Commission A03** (rear-facing run) next? | |
| **Directions**: stay at four, given that play almost only ever shows the rear? | |

## 9. Known issues, stated plainly

1. **No animation at all.** Deliberate (§7).
2. **The camera's line of sight to Goku is 35°; the artwork is drawn for 15°,
   and he is foreshortened by 18%.** Both measured. I have not altered the
   production camera to compensate, because §6 forbids it. The options are
   yours: change the camera, raise `quadHeightScale` to about 1.2, ask for
   artwork at the steeper angle, or accept it. **This one should be settled
   before A03 is drawn.**
3. **Three-quarter views are nearly unreachable in play**, and the front view
   entirely so (§3 above).
4. **The contact shadow is a flat hard-edged ellipse.** I reduced it from the
   M1.4-A placeholder size — it was as wide as Goku is tall — to the
   character's actual collision footprint, and softened it. A genuinely soft
   shadow would be an art asset.
5. **The sprite does not write depth**, so it is drawn over the transparent
   cloud sheets. In ordinary play the character is above them and this is
   correct; inside the cloud layer a sheet that should be in front of him will
   not be.
6. **One browser.** Headless Chromium.

## 10. Milestone status

| | |
| --- | --- |
| Development | **complete** |
| Automated validation | **complete** — 555 unit/integration tests, 109 browser tests, production build, production-isolation check |
| Human validation | **PENDING — this document** |
| Artistic approval | **PENDING — yours alone** |
| Milestone approved | **no** |

I cannot mark the last three.
