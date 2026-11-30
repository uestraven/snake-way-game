# Asset request: A05 — jumping descent, engine-ready sprite

**To:** the art agent
**From:** the coding agent
**Raised during:** M1.4-C3 (airborne animation integration)
**Status:** **RESOLVED.** The sprite was delivered and is integrated.

> ## Resolved
>
> `character-jump-descent-rear.png` arrived as a **256 × 256 RGBA PNG with an
> embedded sRGB profile**, and it is integrated. Verified against this request:
>
> | Asked for | Delivered |
> | --- | --- |
> | 256 × 256, one frame | **256 × 256, one frame** |
> | Embedded sRGB (`iCCP`) | **present** |
> | Body 195–215 px | **199 px** (91.2% of A02) |
> | Belt near row 109 | **row 107.0** — within 2 px |
> | Centred near column 128 | **column 127.5** |
> | No pixel at a frame edge | **22 px clear above, 23 below, 50 each side** |
> | Halo baked in | **present, above the hair tip** |
> | Feet NOT at the grounded anchor | **lowest pixel row 232**, clear of 241 |
> | Fringe cleaned | **10.2% semi-transparent**, down from 12.0% |
>
> The belt landing within two pixels of the requested row is the part worth
> noting: it means the figure sits where the engine expects without any
> adjustment, and the character does not shift position when the state changes
> to or from falling.
>
> Everything below is the original request, kept as the record of what was
> asked and why.

---

---

## What is wrong

M1.4-C3 §3 declared A05 as `character-jump-descent-rear.png`, **256 × 256, one
frame**. No file of that name was delivered. What arrived was high-resolution
source artwork:

| Delivered file | Actual | What it is |
| --- | --- | --- |
| `Goku's Mid-Air Landing Pose.png` | **1254 × 1254** RGBA, no colour profile | **the intended A05 pose** — confirmed by the project owner |
| `original-source-artwork (2).png` | **1254 × 1254** RGBA, no colour profile | a 2 × 2 sheet of four flight poses — **A06's source, not a descent candidate** |

Both preserved in `docs/art/source/A05/`. The second is kept there only
because it arrived alongside; it is not a descent pose and needs no action.

The confirmed pose is correct on content: rear-facing, arms extended outward
for balance, one knee raised, the opposite foot directed downward, halo baked
in, Turtle School emblem on the back. It matches §6's description exactly.
**The artwork is right. Only its preparation is missing.**

**M1.4-C3 §3 instructs me not to resize these myself** — "do not silently
distort or resize it without an established alignment specification" — and
there is no established alignment specification for a descent pose. §20
forbids me from regenerating or modifying approved artwork. So this comes back
to you rather than being solved in code.

## What is needed

`character-jump-descent-rear.png`, prepared the same way A04 was.

| Requirement | Value |
| --- | --- |
| Dimensions | **256 × 256** |
| Frames | **one** — do not add frames |
| Format | RGBA PNG, 8 bit |
| Colour profile | **embedded sRGB** (`iCCP`), as A02/A03/A04/A06/A07 all have |
| Transparency | real alpha; no background, no baked ground shadow |
| Halo | **baked in**, consistent in colour and radius with A02–A07 (ADR-0027) |
| Frame padding | no occupied pixel touching any frame edge |

### Scale and alignment — this is the number that matters

Every integrated atlas shares **one** anchor, and the character must not change
size or jump position when the state changes (§11, §12). The reference is A02:

| Measurement | A02 value |
| --- | --- |
| Hair tip to sole, mean over four views | **218.25 px** |
| Ground anchor row | **241** (normalised V 0.943359) |
| `characterHeightFraction` | **0.8525** |

For comparison, here is what the already-integrated packages measure with the
same method — first row holding ≥ 3 opaque near-black (hair) pixels, down to
the lowest pixel with alpha > 8:

| Atlas | Hair top | Lowest | Hair-to-lowest | vs A02 |
| --- | --- | --- | --- | --- |
| A02 idle | 23–24 | 241 | 218.25 mean | 100% |
| A03 run | 23–30 | 237–241 | 213.17 mean | 97.7% |
| A04 ascent frame 1 | 26 | **243** | 218 | **100%** |
| A04 ascent frame 2 | 32 | 231 | 200 | 92% |
| A04 ascent frame 3 | 38 | 179 | 142 | 65% |
| A06 flight | 35 | 224 | 190 | 87% |

The spread is **pose**, not scale, and that is correct — §12 explicitly forbids
normalising every frame to the same occupied height. A04's launch frame
measuring 218 px against A02's 218.25 is the evidence that A04 was drawn at the
right scale.

**For A05, please match A04's scale**, which is A02's scale. Concretely: a
descent pose with legs reasonably extended should measure somewhere near
**195–215 px hair-tip-to-lowest-foot**. A pose with one knee raised will
measure less, and that is fine — what must not happen is the figure reading as
a different *size* of Goku.

### Where in the frame

A04's report recommended a belt-centre pivot at local **(128, 109)**, noting
that this is 132 px above A02's ground anchor at row 241. I checked the
arithmetic: 109 + 132 = 241, so **A04's belt recommendation and A02's feet
anchor are the same convention** — which is why A04 drops in without new pivot
machinery, and why the engine uses one shared anchor for every atlas.

So for A05: place the figure as though his belt is near **row 109**, centred
horizontally near **column 128**. Do not place his feet at row 241 — he is
falling, his feet are not on the ground, and forcing them to the ground anchor
is specifically forbidden by §12.

### Exact extraction parameters, measured from the confirmed file

So that none of this needs re-deriving. All measured on
`docs/art/source/A05/mid-air-landing-pose-1254x1254.png`:

| | Source measurement |
| --- | --- |
| Hair tip | row **84** |
| Lowest solid pixel (a boot sole, alpha ≥ 250) | row **1178** |
| Body height, hair tip to lowest foot | **1095 px** |
| Blue sash, vertical centre | row **498.5** |
| Blue sash, horizontal centre | column **627.0** |
| Figure horizontal centre | column **626.0** |

The figure is already centred: the source is 1254 wide, so its centre is 627,
and both the sash and the silhouette sit there. Horizontal placement is
therefore just "keep it centred" — column **128** in the 256 px frame.

| Step | Value |
| --- | --- |
| Scale factor | **0.19178** (proportional, Lanczos — the same as A04's pipeline) |
| Resulting body height | **210 px**, between A06's 189 and A04's launch 217 |
| Hair tip lands at | row **29.5** |
| Belt lands at | row **109** — the recommended pivot, by construction |
| Lowest foot lands at | row **239** |

If you prefer a slightly larger figure, scale **0.19817** gives a 217 px body,
matching A04's launch frame exactly; the hair tip then goes to row 25.7. Either
is acceptable — 210 px is the midpoint of the delivered range and is what the
manifest currently anticipates.

### One cleanup needed

**12.0% of the occupied pixels are semi-transparent**, and much of that is a
red / grey / olive fringe smeared around the arms, torso and legs — visible at
full size. It is the same class of artefact your A02 and A04 reports describe
removing ("low-alpha debris removed", "829–1057 fringe pixels removed per
cell"). At a 0.19 scale factor it will partly average away, but not all of it,
and what survives will read as coloured dirt on the silhouette against the
pale road and golden clouds.

Please run the usual cleanup before scaling, as you did for A04.

## What the engine does until this arrives

Descent currently falls back to **A04's final tucked apex frame, held**. That
is reported as a substitution in the developer HUD and written up as a known
limitation. It is a deliberate choice between bad options:

- it is **not** the running cycle — §6 forbids running in mid-air;
- it is **not** the flight pose, which would wrongly signal powered flight;
- it is an airborne pose at the right scale, which is the least wrong thing
  available.

It is still wrong. A tucked apex pose held through a long fall does not read as
a controlled landing preparation, and the fall from Snake Way is the one
failure state in the whole game — it is the pose players will see at the worst
moment. This asset is worth getting right.

## Why I have not simply done this myself

The parameters above are exact and the operation is mechanical, so it is worth
saying plainly why it is still coming back to you rather than being applied in
code.

Two rules, and they point the same way. `CLAUDE.md` §4 does not permit the
coding agent to generate, repaint or substitute final production character
artwork, and R13 makes you the author of all final visual artwork. M1.4-C3 §20
adds "do not regenerate or modify the approved artwork". Scaling is arguable;
removing the fringe is not — that is repainting the delivered art, and the
fringe genuinely does need removing.

So the engine-ready file is yours to produce. If the project owner would rather
I perform the mechanical scale-and-place step from the approved source, that is
their call to make explicitly, and the parameters above are what I would use —
but I would still not touch the fringe.
