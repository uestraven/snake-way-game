# ADR-0023: The cloud ocean is layered alpha-cut sheets, not a volumetric field

Status: accepted
Date: 2026-11-30
Milestone: M1.4-A

## Context

M1.4-A section 7 asks for the technical cloud plane to be replaced with an
"extensible layered-cloud rendering system", lists six candidate techniques,
and requires an approach "appropriate for a desktop browser" to be selected.

The requirements it has to satisfy: a golden cloud ocean with visible depth,
slowly varying formations, convincing from above and during flight, support for
road sections inside the layer, no abrupt transitions on entry or exit,
readable road edges in fog, and bounded cost.

M0's single opaque plane established the altitude and nothing else: flat gold
from above, a sheet of card during flight, and nothing for a road section
inside it to be inside of.

The hard constraint is duration. This game is intended to be played for
hundreds of hours, so a technique whose cost scales with screen area is not
merely expensive, it is the dominant cost forever.

## Decision

**Three stacked, drifting, alpha-cut sheets of seamless golden noise, plus the
existing height-dependent fog, plus a gradient sky shader.** Four draw calls at
the medium preset; the sheet count is owned by the graphics preset.

Two details carry most of the visual result:

- **Depth comes from parallax, not opacity.** Each sheet is a different scale
  of a differently seeded noise, drifting at a different speed. Looking down,
  the player sees through the gaps in the top sheet to the ones below, and the
  gaps move relative to each other. That reads as volume although nothing here
  is volumetric. Making the sheets merely semi-transparent instead reads as fog
  on glass.
- **Drift is applied to the texture offset, not the mesh.** A texture offset
  lives in tile space, which a floating-origin rebase does not touch, so the
  clouds need no rebase handling at all.

The sheets follow the camera in XZ so the ocean has no edge, with the texture
offset compensating so the clouds do not slide with the player.

## Alternatives considered

| Technique (section 7's list) | Verdict |
| --- | --- |
| **Layered cloud textures** | **Chosen.** Depth from parallax, one draw per sheet, and a sheet is trivially placeable above or below the road. |
| Camera-facing cloud sprites | Thousands of quads for an ocean this size. Worse, they cross the road plane at a shallow angle, producing sorting artefacts exactly where the player must see the road's edge — which section 12 forbids. |
| Procedural density fields (volumetric raymarching) | Visually the best answer available and operationally the wrong one. A raymarched field is a per-pixel loop whose cost scales with screen area; it would be the single most expensive thing in the game, forever, in a game that must hold its frame rate for hours. Revisit only if the game ever gets a quality tier aimed at short sessions. |
| **Height-dependent fog** | **Also adopted** — and already present from M1.2, unchanged. Not an alternative to the sheets: it is what makes entering the layer gradual, and it is what keeps road edges readable inside it. |
| Shader-based atmospheric layers | Adopted in the small: the sky is a shader (ADR-0024). The cloud sheets are ordinary meshes because they need to be positioned relative to an absolute elevation, which a full-screen shader would have to reconstruct. |
| Distance-dependent level of detail | Adopted as the sheet count and texture size, owned by the graphics preset. |

## Consequences

- Cloud cost is bounded and known: one draw and two triangles per sheet, and
  0.33 / 4.00 / 21.33 MB of texture at the three presets (measured,
  `docs/evidence/visual-cost.txt` §3). The high figure is the one to watch.
- The art agent's deliverable is one tiling texture whose **alpha is the
  point**: 35–45% fully transparent in large connected gaps. An opaque texture
  would make three sheets look like three floors and defeat the technique.
- Cloud rendering cannot affect gameplay: `CloudLayers` imports no simulation
  type, participates in no collision, and takes numbers rather than state.
- The cloud surface remains an absolute elevation (−60 m), which is what makes
  road sections inside the layer representable at all.

## Open risks

- **Three sheets is a guess at the right number for the look.** It is enough
  for parallax to read; whether it is enough for the owner is a visual-approval
  question, and the preset can go to four.
- Additive blending on the deeper sheets brightens where gaps overlap. That is
  physically the right direction for cloud lit from above, but with a painted
  texture of high contrast it could clip to white. The texture specification
  asks for highlights rather than pure white for this reason.
- Seen from directly above at high altitude, three sheets at 55 m spacing may
  read as distinct strata rather than one mass. Not yet judged by a human.
