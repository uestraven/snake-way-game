# ADR-0029: The accelerated-flight ki field is a separate quad behind the character, not a composited atlas

Status: accepted
Date: 2026-11-30
Milestone: M1.4-C3

## Context

Art package A07 was delivered twice: once composited onto Goku
(`character-flight-accelerated-rear.png`) and once as the ki field alone
(`character-flight-accelerated-aura.png`). M1.4-C3 §8 asked for the
independent approach to be preferred, both retained, and the two compared
visually.

Two measurements decided it rather than preference. Sampling only where A06 is
strongly opaque — Goku's interior — **98% of the composited atlas's body pixels
are within 16/255 of A06's, with a mean channel delta of 2.8**; the residual is
the glow tinting his edges. And the aura atlas contains **zero** orange-gi
pixels against 5,950 in the composite, so it genuinely holds no character.

Together: the composite *is* A06 plus that field, and the field can be drawn
separately without reproducing the character.

## Decision

**The default is A06's body with the aura drawn behind it on its own quad, with
its own phase and its own rate.** The composited atlas is retained, marked
`variant: 'composited'` in the manifest, and is selected only when
`visual.characterSprite.compositedAura` is set.

Four rules make the two approaches mutually exclusive rather than additive:

1. An aura declares `auraForState` and **no animation states of its own**, so
   `resolveState` can never select it as a body. The manifest validator rejects
   an aura that claims its own state.
2. The aura is held **outside** `entries`, the list state resolution walks.
3. A `variant: 'composited'` atlas is **skipped during resolution** unless the
   composited approach is selected. Without this the composite would win its
   own state and the independent aura would be drawn over an already-auraed
   Goku.
4. The aura is keyed on the **requested** state, not the drawn one — in the
   independent approach the body resolves to `flight` while the state is still
   `flight-accelerated`.

`drawsDuplicateAura` reports the failure of all four and is asserted false in
every state, in both the unit and the browser suites.

## Alternatives considered

**Use the composited atlas and drop the aura.** One texture, one draw call, no
new machinery. Rejected because it forces one timing on both: the field is
10 FPS and the body 7, and §8 explicitly asks for independent timing. It also
means two atlases depicting the same character, which can drift apart on
redelivery.

**Use the aura and drop the composite.** Rejected because §8 asks for the
composite to be retained as a comparison and a fallback, and because the owner
has not yet chosen between them — discarding one would be deciding on their
behalf.

**Install both as character atlases and let the fallback chain sort it out.**
This is what the code did before rule 3 was added, and it drew the ki field
twice. The chain has no way to know that two atlases are alternative
*renderings* of one state rather than different states.

**Composite the aura onto the body at load time, in code.** Rejected: it is
repainting production artwork, which `CLAUDE.md` §4 forbids, and it would throw
away the independent timing that motivated the approach.

## Consequences

- One extra draw call and one extra quad, **only while accelerated flight is
  being drawn**. In ordinary gameplay the aura is never visible, so the
  steady-state cost is one more texture and no extra draw.
- The aura declares the **same anchor** as A06, so both quads are built to
  identical dimensions from identical metadata and cannot drift apart.
- Render order: the aura sits at `renderOrder - 1` with depth writing off, so
  it is drawn first and the body paints over it. Reversing that would put the
  ki field over Goku's face.
- Because the body always comes from A06, ordinary and accelerated flight share
  one character atlas and cannot disagree about where Goku is or how big he is.
- Any future effect that decorates a state can use the same mechanism by
  declaring `auraForState`. The name is now slightly too specific for that.

## Open risks

- **Unjudged against the real background.** The field renders correctly over the
  golden cloud ocean (screenshot 144), but whether a white-blue effect reads
  well there, and whether it obscures the character, is the owner's call and
  has not been made.
- **No gameplay state selects it.** §9 defers accelerated flight to M2, so this
  is reachable only through the developer preview. The wiring is tested but
  has never run in a real play session.
- **`auraForState` admits exactly one aura per state.** A second effect on the
  same state would need the field to become a list.
