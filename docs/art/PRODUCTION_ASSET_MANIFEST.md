# Production Asset Manifest

**Milestone:** M1.4-A §15
**Machine-readable source of truth:** `public/assets/production-assets.json`
**Status:** 13 assets declared. **7 missing, 4 technical placeholder, 0
supplied, 2 integrated, 0 approved.**

`character-idle-directions` was delivered as art package A02 and integrated in
M1.4-C1. `character-run-rear` was delivered as art package A03 and integrated
in M1.4-C2. Both are `awaiting-approval`: the owner has not yet seen either in
the game.

This document explains the manifest. The manifest itself is the JSON file — it
is what the engine reads, what the engine validates, and what changes when
artwork is delivered. If the two ever disagree, the JSON is right.

Regenerate the counts with `npm run report:visual` (§6 of its output).

---

## 1. Why the status is two axes, not one

| Field | Values | Means |
| --- | --- | --- |
| `integrationStatus` | `missing` · `technical-placeholder` · `supplied` · `integrated` | where the FILE is |
| `approvalStatus` | `not-submitted` · `awaiting-approval` · `approved` · `rejected` | where the OWNER is |

They are separate because both of these are normal states and collapsing the
two fields would make one of them unrepresentable:

- **integrated and unapproved** — the file is in the game and the owner has not
  yet looked at it. This is where artwork spends review.
- **approved and not integrated** — the owner has said yes and the wiring has
  not happened yet.

The engine refuses the contradiction `missing` + `approved` at manifest
validation.

## 2. What each integration status means to the engine

| Status | Does the engine fetch a file? |
| --- | --- |
| `missing` | **No.** Nothing exists. The renderer uses geometry or a procedural technical texture and the HUD reports the count. |
| `technical-placeholder` | **No.** The engine *generates* something procedurally. Fetching a file for one of these would be the silent substitution §15 forbids. |
| `supplied` | **Yes.** Validated against the specification, then installed. |
| `integrated` | **Yes.** Same as supplied; the distinction is bookkeeping for the handoff. |

`kind: reference` is never fetched whatever its status — a character reference
sheet exists for humans, not for the renderer.

**This is the mechanism that keeps the game honest about what is art.** A file
dropped into `public/assets/` without a manifest change is deliberately
ignored; a manifest entry without a file is reported as `fetch-failed` and the
placeholder stays. Neither ever quietly becomes "the artwork".

## 3. The thirteen assets

### Character (6 + 1 reference)

| id | Size | Contents | Status |
| --- | --- | --- | --- |
| `character-master-reference` | 2048² | reference sheet, never loaded | delivered with A02 |
| `character-idle-directions` | 256 × 1024 | 4 directions × 1 idle frame | **integrated, awaiting approval** |
| `character-run-rear` | **1536 × 256** | 1 direction × **6** run frames | **integrated, awaiting approval** |
| `character-run-directions` | 1536 × 2048 | 8 directions × 6 run frames | missing — not requested |
| `character-airborne` | 1024² | 2 directions × airborne + land | missing — not requested |
| `character-flight` | 1024 × 512 | 2 directions × 4 flight frames | missing — not requested |
| `character-brake` | 1024 × 512 | 2 directions × 4 brake frames | missing — not requested |

The first three are the whole of the first request (§11) and **all three have
now been delivered**. The other four are declared so the eventual shape of the
work is visible and are explicitly **not requested**: §11 forbids commissioning
hundreds of frames before the sample is integrated and approved. Full
specification: `CHARACTER_ASSET_SPECIFICATION.md`.

Two of those declarations were revised in M1.4-C2 to match what was actually
delivered rather than what was asked for. `character-run-rear` arrived with
**six** frames where eight were specified, and the engine reads the count from
metadata, so six is what plays. `character-run-directions` was then revised
from eight frames per direction to six: its rear row has to *be* A03 or the
stride jumps when the player turns. See ADR-0026.

### Environment (5)

| id | Size | Repeat | Status |
| --- | --- | --- | --- |
| `road-surface` | 1024² | 8 m along × full width | technical placeholder |
| `road-scales` | 512² | 4 m along × full slab height | technical placeholder |
| `road-underside` | 512² | 16 m along × full width | technical placeholder |
| `cloud-sheet` | 1024² | 900 m square (top sheet) | technical placeholder |
| `sky-horizon-band` | 2048 × 512 | full 360° of azimuth | **missing** |

The four placeholders are procedurally generated — flat ivory with
imperceptible grain, outlined scales, value noise — and are structurally
correct and completely characterless. The sky band has no stand-in at all,
because a gradient is the base and inventing a painted horizon would be a
substitution. Full specification: `ENVIRONMENT_ASSET_SPECIFICATION.md`.

### Interface (1)

| id | Size | Status |
| --- | --- | --- |
| `ui-journey-frame` | 1024 × 256 | missing — **not requested** |

Listed for completeness. §13 forbids producing final UI artwork in M1.4-A, and
the HUD's layout has to be approved before its frame is drawn.

## 4. What the engine validates, per asset

Checked by `validateManifest` at boot, every problem reported rather than the
first:

1. unique id;
2. dimensions within 4096 px;
3. **power-of-two in both dimensions for any tiling texture** — WebGL cannot
   mipmap a non-power-of-two repeating texture, and an unmipmapped road at this
   camera angle shimmers violently;
4. no transparency claimed for a `jpg`;
5. a sprite atlas carries animation metadata and a feet anchor;
6. frame width and height divide the image exactly;
7. the anchor lies inside the frame and the character height fraction is in
   (0, 1];
8. not `missing` and `approved` at once;
9. at least one acceptance criterion.

Then, when a file is actually loaded (`AssetLoader`):

10. it fetches;
11. it decodes;
12. **its dimensions match the specification exactly.** The engine does not
    rescale artwork — a mismatch is reported as a correction request, naming
    both numbers.

The shipped manifest currently reports **0 validation problems**, asserted by a
unit test that reads the real file.

## 5. Delivery procedure (§16)

1. Put the file at the path in `filename`, under `public/assets/`.
2. Change that asset's `integrationStatus` from `missing` to `supplied`.
3. Reload. The HUD's `production assets` row (F2) reports the new counts, and
   any refusal with its reason.
4. Capture screenshots: `npm run test:e2e`.
5. Problems become a correction request to the art agent. **The engine does
   not fix artwork** (R13).
6. On the owner's approval, set `approvalStatus` to `approved` and
   `integrationStatus` to `integrated`.

Partial delivery is expected and supported: each slot installs independently,
and everything else keeps its placeholder.

## 6. The honest summary

**One asset is production artwork: Goku's four standing views.** Everything
else visible in the game is geometry or a procedurally generated technical
texture. Every visible surface is
either geometry or a procedurally generated technical texture, the character is
a primitive placeholder, and the one developer-only character atlas has the
word PLACEHOLDER drawn on every frame and cannot reach a production build.

**0 of 13 assets are approved. 2 are integrated.** Integration and approval are
separate axes for exactly this reason: the artwork is in the game so it can be
judged, and judging it is the owner's.
