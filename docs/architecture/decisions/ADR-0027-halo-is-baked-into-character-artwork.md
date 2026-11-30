# ADR-0027: Goku's halo is baked into the character artwork, and the engine draws none

Status: accepted
Date: 2026-11-30
Milestone: M1.4-C2

## Context

`docs/art/CHARACTER_ASSET_SPECIFICATION.md` originally instructed the art agent
**not** to bake an aura into the character frames, and the engine was built
with a configurable halo slot (`effects.haloEnabled`, off by default) to draw
one itself. The reasoning was sound on paper: a baked halo cannot be turned off,
and an additive aura would fight the sprite's alpha cut.

Both delivered packages ignored that instruction. A02 (four static directional
views) and A03 (the six-frame run cycle) each arrived with the halo painted in.

M1.4-C1 handled this as a one-off — it set `haloBaked: true` on A02's manifest
entry and suppressed the engine halo so that two rings would not be drawn over
one head. M1.4-C2 made it a pattern rather than an exception, and two
measurements settled it.

The halo in A03 **bobs with the head through the stride**, and deforms with it.
An engine-drawn billboard centred on the quad cannot do that: it would sit
still while the head moved under it, on every frame of every cycle, forever.

The halo is also **not body**. It extends about 4% above the hair tip. Counting
occupied pixels naively gives 228 px of height per A02 frame; measuring soles
to hair tip gives 218.25. Scaling the character by the first figure draws him
4% short — which is the error M1.4-C1 made and corrected.

## Decision

**The halo is part of the artwork. Every character atlas bakes it in and
declares `haloBaked: true` in the manifest. The engine draws no halo at all.**

Worth being exact, because it is stronger than "suppressed when baked":
`CharacterSprite.drawsEngineHalo` returns `false` unconditionally and there is
no engine halo implementation to enable. `effects.haloEnabled` is a config flag
with nothing behind it. The halo is therefore not a rendering feature that
defers to the artwork — it is a rendering feature the engine does not have, by
decision.

Two supporting rules follow and are enforced:

1. **Scale is measured soles to hair tip, excluding the halo.** The manifest's
   `characterHeightFraction` is that figure (0.8525 for A02, which A03 also
   uses).
2. **A duplicate halo is a test failure.** `Renderer.drawsDuplicateHalo`
   (`haloIsBaked && drawsEngineHalo`) is asserted false with production
   artwork installed, in both the unit and the browser suites. It is false by
   construction today; the assertion exists so that *adding* an engine halo
   later cannot silently double up — which is the only way this defect could
   now appear.

`docs/art/CHARACTER_ASSET_SPECIFICATION.md` §7 was rewritten to ask for the
baked halo rather than forbid it.

## Alternatives considered

**Ask the art agent to redeliver A02 and A03 without the halo.** The original
specification's position, enforced. Rejected on the evidence: the painted halo
is better than the engine could draw, because it moves with the head. It would
also discard two accepted deliveries to satisfy a document rather than a
requirement, and R13 makes the art agent the authority on artwork.

**Keep the engine halo and ask for haloless artwork from A04 onward.** Rejected
as the worst available option: it would put a haloless Goku next to a haloed
one the moment the movement state changed — braking into a run would make the
ring blink in and out.

**Strip the halo from the delivered PNGs in code or by editing them.** Rejected
twice over. The coding agent is forbidden from repainting production artwork
(CLAUDE.md §4), and an alpha-matted ring cannot be separated from hair cleanly
anyway.

**Draw an engine halo *on top of* the baked one, offset to track the head.**
Rejected: it needs per-frame head positions the artwork does not publish, and
two overlapping auras is the exact defect M1.4-C1 §3 was told to prevent.

## Consequences

- The halo cannot be switched off, dimmed, or made to pulse without new
  artwork. If a glowing-aura effect is ever wanted (Super Saiyan, Kaio-ken) it
  is an additive asset request, not a config flag.
- Every future character package **must** bake it, consistently in colour and
  radius, and must set `haloBaked: true`. An omission is a visible defect, not
  a cosmetic one.
- `effects.haloEnabled` is now permanently dead. It was already inert — no code
  reads it — and this decision means nothing ever will. It should be deleted,
  or repurposed for a genuinely additive effect, rather than left to imply a
  capability that does not exist.
- Measurement discipline: any tool that derives character scale from occupied
  pixels is wrong by about 4%. The manifest's declared fraction is the only
  authority.

## Open risks

- **Consistency across packages is unverified until each arrives.** Nothing can
  assert that A04's halo matches A03's radius and colour; it can only be looked
  at. The acceptance criteria now say so explicitly.
- **A03 inherits A02's drawn perspective, halo included.** If the production
  camera moves, the halo's drawn angle is wrong along with everything else —
  see M1.4-C1-V. This ADR does not address that and is not meant to.
- **The dead flag invites the mistake it cannot cause.** `effects.haloEnabled`
  does nothing, so setting it is harmless today — but a future implementer who
  wires it up without reading this ADR would draw a second halo over every
  frame. The `drawsDuplicateHalo` assertion is the tripwire for exactly that,
  and it is the reason the assertion exists even though it cannot fail now.
