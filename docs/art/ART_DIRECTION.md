# Art Direction — Dragon Ball Z: Snake Way

**Milestone:** M1.4-A
**Author:** Claude Code (engineering agent)
**Art owner:** ChatGPT (R13)
**Decision owner:** project owner
**Status:** working direction. The palette and every principle below are
**subject to the owner's visual approval** and are not yet approved.

This document exists so that two agents who never see each other's work in
progress can agree on what the game looks like. It is written from the engine's
side: what the renderer can do, what it needs from artwork, and what it will
refuse. Where it states a visual intention, that intention is the owner's
(M1.4-A §4) rather than mine.

---

## 1. The target

Late-1980s and early-1990s anime, specifically the Dragon Ball Z Saiyan Saga.
Snake Way in the Other World: a pale ivory serpent road suspended over an ocean
of golden cloud, under a lavender sky.

The feeling to protect is **isolation and distance**. The player is going to
look at this view for somewhere between eleven hours and, literally, years. It
has to reward long looking and it must never fatigue. That single fact decides
most of what follows.

## 2. What the engine will not do

| | |
| --- | --- |
| Photorealism | The lighting ratio is kept deliberately shallow: a strong flat hemisphere term plus one weak directional light. Surfaces read as painted, not modelled. |
| Generic low-poly | The road is a smooth swept ribbon with a surface, two walls and an underside, not a faceted tube. |
| Excessive bloom | There is no bloom pass at all. |
| Neon | The palette is warm and desaturated. Nothing in it is a primary. |
| Aggressive motion blur | None. At 300 m/s it would smear the one thing the player must see. |
| Camera shake | None, ever. |
| Effects that hide hazards | Wind streaks occupy a peripheral annulus and are capped at 0.55 opacity; fog never closes nearer than 140 m. |

The last two are not stylistic preferences. **The only hazard in this game is
the edge of the road.** Anything that obscures it converts an endurance game
into a lottery, and §12 forbids it.

## 3. The working palette (§5)

Owner-proposed, held in one place as `WORKING_PALETTE` in
`src/config/GameConfig.ts` so the approved palette is a single edit.

| Role | Hex | Where it is used |
| --- | --- | --- |
| Celestial lavender | `#A88BC0` | sky zenith; the scene's ambient tint |
| Distant sky | `#D9A7BF` | horizon band |
| Golden cloud highlights | `#FFE4A0` | cloud tops; fog colour inside cloud; flight trail |
| Cloud shadows | `#D5A35D` | cloud hollows; hemisphere ground term; brake marker |
| Snake Way surface | `#E9D9B9` | the road's walking surface |
| Road detailing | `#B3A080` | side walls, scale detail |
| Goku orange | `#EC782E` | character; placeholder torso |
| Goku blue | `#304B88` | character; placeholder legs and belt |
| Atmospheric shadows | `#40334F` | road underside; contact shadows |

Two notes on using it:

- **The road must stay the lightest thing in the frame below the horizon.** It
  is pale ivory against golden cloud, and the contrast between them is what
  makes the road's silhouette readable at three kilometres.
- **The rim along each physical edge is a contrasting band** — currently the
  road-detailing tone, 1.35x darker than the ivory surface in luminance — and
  is drawn as geometry, not texture, so it survives any artwork that replaces
  the surface. On a near-white road a *lighter* rim is nearly invisible; what
  the edge needs is contrast, and a test enforces a minimum of 1.2x.

## 4. Composition

The camera sits about 8 m behind and 6 m above the character, looking slightly
down, with a vertical field of view of 55°. At speed it pulls back and narrows.
So in practice:

- the road occupies the lower-middle third of the frame and recedes to a
  vanishing point near the horizon line;
- the cloud ocean fills the lower corners and most of the middle distance;
- the upper half is sky, which is why the sky must be interesting without being
  busy;
- the character is a small element — about 10% of frame height at the default
  camera — and is almost always seen **from behind**.

That last point should govern the art budget. The rear view is the single most
important drawing in the game.

## 5. Light

One sun, high and behind the camera's default heading, warm (`#FFF3D6`). It
exists to separate the road's surface from its side walls; it is not a
dramatic light and it does not move. There is no day/night cycle (§8) and no
weather beyond the cloud layer.

Cloud tops catch the light and brighten; hollows fall to `#D5A35D`. The road's
underside is the one place the palette goes genuinely dark, because nothing
lights it.

## 6. The serpent

Snake Way is a snake. The engine expresses that in three places, in descending
order of importance:

1. **The road's shape** — it coils, winds and switchbacks. This already exists
   and is the strongest serpent cue in the game.
2. **The side walls** — overlapping scales, roughly a metre each, in rows
   offset by half a scale. This is where the artwork does the work.
3. **The underside** — the same scales, flattened and in deep shadow.

What the engine deliberately does **not** do: a head, a face, eyes, or body
segmentation. The player is somewhere in the middle of a creature a million
kilometres long, and every part of it they can see is body.

## 7. Atmosphere and depth

Depth is built in layers, each cheap:

- **fog** from 400 m to 3,600 m, in the sky colour, thickening to the cloud
  colour as the camera descends into the cloud layer;
- **three drifting cloud sheets** at different scales and speeds, so parallax
  between them reads as volume;
- **a gradient sky** with a golden band low down where the cloud ocean throws
  light back up;
- **distant road** at a coarser tessellation, hazed by the same fog.

See `docs/architecture/VISUAL_RENDERING.md` for how each is implemented and
what it costs.

## 8. The interface

Minimal. Five rows — speed, stamina, speed target, journey distance, save
status — and a key that hides even those. Detailed statistics live in the
journey journal, behind the pause menu.

The HUD is currently a monospace technical readout. That is deliberate for a
prototype and is **not** the production interface; the journey interface is
M10's work and its artwork has not been requested (§13).

## 9. What is a placeholder right now

Everything visual in the game today is either geometry or a procedurally
generated technical texture. The manifest
(`docs/art/PRODUCTION_ASSET_MANIFEST.md`) lists all thirteen expected
production assets and the status of each. Nine do not exist, four have a
labelled technical stand-in, **none is approved and none is integrated.**

The engine will not silently substitute a placeholder for production artwork
(§15): placeholders are named `technical:…` in the scene graph, the character
placeholder has the word PLACEHOLDER drawn on every frame, and the HUD reports
the counts.
