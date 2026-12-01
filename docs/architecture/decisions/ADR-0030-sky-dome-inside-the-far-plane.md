# ADR-0030: The sky dome's radius is bounded by the camera's far plane

Status: accepted
Date: 2026-12-01
Milestone: M1.4-D2-R

## Context

M1.4-D2-R was opened to solve an "exposed purple void beneath the cloud
ocean", which the brief made a mandatory acceptance condition and which it
framed as a cloud-volume problem — the proposed remedies were three
cloud-rendering prototypes (procedural geometry, volumetric, hybrid).

The void was not a cloud problem. It was the sky dome being clipped away.

`SkyDome` was built with `domeRadiusMetres: 9000` in M1.4-A. The camera's
`farPlaneMetres` is 4000, and the speed-aware far plane is
`max(farPlaneMetres, lookAhead * farPlaneLookAheadMultiple)`, so 4000 m is the
**smallest** value it ever takes and the dome was beyond it at every speed.
Frustum clipping discards a triangle that lies wholly beyond the far plane,
and it is a separate, earlier stage from depth testing: the material's
`depthTest: false` — written to mean "the sky can never be occluded" — does
not exempt it.

So the dome was never drawn, in any direction, at any time. Everything that
looked like sky from M1.4-A onward was the flat `scene.background`, which is
`presentation.skyColour` = `celestialLavender` `0xA88BC0`. Looking down, there
was nothing below the cloud sheets but that flat lavender, which is exactly
what reads as a void.

The gradient shader had always computed a golden nadir: below the horizon it
mixes 85% of the way to `cloudGlowColour`. The golden lower atmosphere §4 asks
for was already implemented and simply never on screen.

Two things let this survive three milestones of visual work:

1. `depthTest: false` reads as an exemption from occlusion of every kind.
2. `Renderer.skyDomeVisible` returned `mesh.visible`, which was `true`
   throughout. The one diagnostic that claimed to report the sky's health
   could not distinguish "flagged visible" from "actually drawn", so it
   asserted the sky was fine for as long as the defect existed.

MEASURED in Chromium at 1440x900, at `straightaway`:

| view                           | 9000 m dome   | 3000 m dome |
| ------------------------------ | ------------- | ----------- |
| upper sky, rows 0–160          | #A88BC0, flat | gradient    |
| straight down, mean colour     | #A88CBE       | #F3D15D     |
| straight down, purple pixels   | 97.5%         | 0.0%        |

"Flat" is literal: the upper sky was byte-identical `#A88BC0` across 160 rows,
which is what proved the shader was contributing nothing at all.

## Decision

**The sky dome's radius must stay strictly inside the smallest far plane the
camera can take, with a margin of at least 20%.** It is set to 3000 m against
a 4000 m minimum far plane.

The radius is otherwise arbitrary — the dome is centred on the camera every
frame and shaded by direction, so its size has no effect on the gradient. It
is therefore free to be chosen to satisfy this bound, and nothing else
competes for it.

`Renderer.skyDomeVisible` now reports `mesh.visible && radius < camera.far`,
so the diagnostic cannot claim the dome is healthy while it is clipped.

The bound is asserted by `tests/unit/skyDomeClipping.test.ts` across the full
speed range, not merely at rest.

## Alternatives considered

**Raise the far plane past 9000 m.** Rejected. The far plane is sized for
depth precision against a 0.2 m near plane; more than doubling it to
accommodate a dome whose radius does not matter would spend precision on
nothing. The dome is the free variable here, not the camera.

**Disable frustum culling on the dome.** Does not work, and is the trap worth
recording. `frustumCulled = false` is already set and only skips three.js's
own object-level cull; it has no effect on the GPU's clip-space clipping,
which is what was discarding the geometry.

**Scale the dome from the camera's live far plane each frame.** Rejected as
an abstraction with no second case: the far plane's minimum is a constant, so
a constant radius under it is correct at every speed, and a per-frame
resize would add a moving part to the one object in the scene that currently
has none.

**Build the cloud prototypes the brief proposed.** Not an alternative to this
fix — the prototypes address a different defect (see Consequences).

## Consequences

- The Other World sky specified in M1.4-A §8 is visible for the first time:
  lavender zenith, warm horizon, golden reflected cloud light below.
- §4's mandatory downward-view condition is met with no new cloud system:
  0.0% purple at 120 m, 260 m and 1200 m, and at all five sweep locations.
- **Every visual judgement made before this is suspect.** The M1.4-A sky
  evaluation, the M1.4-D1 lighting calibration and the M1.4-D2 cloud repeat
  calibration were all performed against a flat lavender background rather
  than against the sky. Their conclusions may still be right, but the
  evidence behind them was not showing what it claimed to.
- A diagnostic that reports a flag rather than an outcome is worse than no
  diagnostic. `skyDomeVisible` actively suppressed this finding.

## Open risks

- **This does not fix the flat-sheet cloud problem.** The owner's separate
  complaint — that the cloud ocean reads as flat planes rather than volume —
  is untouched and is visible in `154-m14d2r-down-1200m.png`, where the deck
  is plainly a painted sheet seen from above. M1.4-D2-R §5–§7 still have a
  subject; the void is simply no longer it.
- The scene fog colour is still `skyColour`, so distant geometry fades toward
  lavender while the sky behind it is now warm. Measured purple at all five
  locations is 0.0–0.1%, so this is not currently visible, but the fog colour
  no longer agrees with the sky and should be revisited when the clouds are.
- The dome radius is now inside `fogFarMetres` (3600 m). This costs nothing
  because the dome is drawn with `fog: false`, but it means the two values can
  no longer both be raised freely.
