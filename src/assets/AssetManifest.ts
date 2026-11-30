/**
 * The production asset manifest (M1.4-A sections 15 and 16).
 *
 * One machine-readable list of every asset the finished game expects, what it
 * must technically be, and where it is in the pipeline. The manifest is the
 * contract between two agents who never see each other's work in progress: the
 * art agent reads it to know what to draw, and the engine reads it to know what
 * it is allowed to load.
 *
 * ## The rule this file exists to enforce
 *
 * Section 15: "do not silently substitute placeholder artwork for missing
 * production artwork." It would be easy, and wrong, for a missing texture to
 * fall back to the procedural test pattern and for a screenshot of that to be
 * presented as progress. So the status is part of the manifest, the loader
 * refuses to treat a placeholder as production artwork, and the HUD reports
 * the counts. A missing asset is a visible, named absence.
 *
 * `integrationStatus` and `approvalStatus` are deliberately separate axes.
 * Artwork can be integrated and unapproved (the normal state during review),
 * and it can be approved and not yet integrated (the normal state right after
 * the owner says yes). Collapsing them into one field would make one of those
 * two states unrepresentable.
 */

/**
 * `reference` is artwork the ENGINE NEVER LOADS: a character reference sheet
 * exists so the art agent and the owner can agree on what Goku looks like.
 * Listing it in the manifest keeps the art pipeline's deliverables in one
 * place; marking it `reference` keeps the loader away from it.
 */
export type AssetKind = 'texture' | 'sprite-atlas' | 'sky' | 'ui' | 'reference';

/**
 * Where an asset is in the pipeline.
 *
 * - `missing` — nothing exists. The engine renders without it and says so.
 * - `technical-placeholder` — the engine generates something procedurally to
 *   keep development moving. Never artwork, never shippable.
 * - `supplied` — the art agent has delivered a file, not yet wired in.
 * - `integrated` — loaded and rendering, awaiting the owner's eye.
 */
export type IntegrationStatus = 'missing' | 'technical-placeholder' | 'supplied' | 'integrated';

export type ApprovalStatus = 'not-submitted' | 'awaiting-approval' | 'approved' | 'rejected';

export type ColourSpace = 'srgb' | 'linear';

/**
 * `repeat-longitudinal` repeats along the road (V) and clamps across it;
 * `repeat-horizontal` repeats around the horizon (U) and clamps vertically,
 * which is what a painted sky band needs.
 */
export type TilingMode = 'repeat-both' | 'repeat-longitudinal' | 'repeat-horizontal' | 'clamp';

export interface AnimationMetadata {
  /** Frames in one cycle of this animation. */
  readonly frameCount: number;
  /** Intended duration of one cycle at the reference speed, seconds. */
  readonly cycleSeconds: number;
  /** Frames laid out left-to-right within a row. */
  readonly framesPerRow: number;
  /**
   * Whether the sequence repeats.
   *
   * `false` means play once and hold the final frame, which is what a jump
   * ascent needs (M1.4-C3 §5: "do not loop the ascent sequence", "hold frame
   * three until physical descent begins"). Absent means `true`, because every
   * atlas before A04 was a loop and absence should not change their meaning.
   *
   * This is metadata rather than code because the engine must not decide that
   * a three-frame sequence is "probably" a one-shot. A04 is a one-shot and A06
   * is a loop; they differ only in the delivery's intent.
   */
  readonly loops?: boolean;
  /**
   * The delivered playback rate, frames per second.
   *
   * Recorded per asset because each package arrived with its own intended
   * cadence (M1.4-C3 §5 ~8.3, §7 7, §8 10) and §4 requires the actual rates to
   * be recorded rather than assumed. The run cycle ignores this and uses the
   * speed curve instead (ADR-0026); every other state uses it.
   */
  readonly framesPerSecond?: number;
  /** Which animation states the atlas contains, in row order. */
  readonly states: readonly string[];
  /**
   * The directions the atlas supplies, in degrees, where 0 is "facing directly
   * away from the camera" and positive is a left turn.
   *
   * A partial list is legitimate and expected for the first sample (section
   * 10). The engine selects the nearest available direction and reports the
   * error rather than inventing the missing views.
   */
  readonly directionDegrees: readonly number[];
}

export interface AnchorMetadata {
  /**
   * Where the character's feet are within a frame, as a fraction of the frame.
   *
   * (0.5, 1.0) is bottom-centre. The sprite is positioned by this point, not
   * by the frame's centre, which is what keeps the character standing ON the
   * road instead of hovering above it or sunk into it as the art changes.
   */
  readonly feetU: number;
  readonly feetV: number;
  /** The character's height within the frame, as a fraction of frame height. */
  readonly characterHeightFraction: number;
}

export interface AssetRequirement {
  readonly id: string;
  readonly filename: string;
  readonly kind: AssetKind;
  readonly format: 'png' | 'webp' | 'jpg';
  readonly widthPixels: number;
  readonly heightPixels: number;
  readonly colourSpace: ColourSpace;
  readonly transparency: boolean;
  /** What the engine does with it, in engine terms. */
  readonly usage: string;
  readonly tiling: TilingMode;
  readonly animation?: AnimationMetadata;
  readonly anchor?: AnchorMetadata;
  /**
   * The artwork already contains the character's halo.
   *
   * Recorded per asset because it is a property of the delivered file, and
   * because getting it wrong draws two halos. The A02 package bakes it in, so
   * the engine must not add one (M1.4-C1 §4). `CharacterSprite` refuses to
   * build an engine halo for an atlas that declares this, whatever the
   * effects config says.
   */
  readonly haloBaked?: boolean;
  /**
   * This atlas is an effect drawn BEHIND the character while in this state,
   * not a character atlas.
   *
   * A07 shipped twice: once composited onto Goku, and once as the ki field
   * alone. M1.4-C3 §8 prefers the independent aura, so the aura atlas declares
   * which state it belongs to and the engine draws it behind the A06 body with
   * its own timing. Declaring it here rather than inferring it from the
   * filename is what stops the aura being mistaken for a character atlas and
   * drawn as a second Goku.
   */
  readonly auraForState?: string;
  /**
   * A composited alternative that replaces a body-plus-aura pair.
   *
   * A07 shipped twice: composited onto Goku, and as the ki field alone.
   * M1.4-C3 §8 prefers the independent aura and asks that the composite be
   * retained as a comparison and fallback. Marking it here is what lets the
   * engine keep exactly one of the two approaches live at a time instead of
   * drawing the ki field twice.
   */
  readonly variant?: 'composited';
  readonly integrationStatus: IntegrationStatus;
  readonly approvalStatus: ApprovalStatus;
  /** Why the asset exists, for the art agent. */
  readonly purpose: string;
  /** What has to be true for the engine to accept the delivered file. */
  readonly acceptanceCriteria: readonly string[];
}

export interface ProductionAssetManifest {
  readonly manifestVersion: number;
  readonly worldIdentityHash: string;
  readonly assets: readonly AssetRequirement[];
}

export const ASSET_MANIFEST_VERSION = 1;

/** Largest texture the manifest may ask for. */
export const MAXIMUM_TEXTURE_DIMENSION = 4096;

export interface ManifestProblem {
  readonly assetId: string;
  readonly problem: string;
}

function isPowerOfTwo(value: number): boolean {
  return value > 0 && (value & (value - 1)) === 0;
}

/**
 * Validates a manifest, returning every problem rather than the first.
 *
 * Returning all of them is a deliberate choice carried over from the save
 * validator: an art agent fixing a specification wants the whole list, not one
 * error per round trip.
 */
export function validateManifest(manifest: ProductionAssetManifest): readonly ManifestProblem[] {
  const problems: ManifestProblem[] = [];
  const seen = new Set<string>();

  if (manifest.manifestVersion !== ASSET_MANIFEST_VERSION) {
    problems.push({
      assetId: '(manifest)',
      problem: `manifest version ${manifest.manifestVersion} is not the expected ${ASSET_MANIFEST_VERSION}`,
    });
  }

  for (const asset of manifest.assets) {
    const report = (problem: string): void => {
      problems.push({ assetId: asset.id, problem });
    };
    if (seen.has(asset.id)) {
      report('duplicate asset id');
    }
    seen.add(asset.id);

    if (asset.widthPixels > MAXIMUM_TEXTURE_DIMENSION) {
      report(`width ${asset.widthPixels} exceeds the ${MAXIMUM_TEXTURE_DIMENSION} px maximum`);
    }
    if (asset.heightPixels > MAXIMUM_TEXTURE_DIMENSION) {
      report(`height ${asset.heightPixels} exceeds the ${MAXIMUM_TEXTURE_DIMENSION} px maximum`);
    }
    // Tiling textures must be power-of-two so mipmapping stays available:
    // WebGL will not generate mipmaps for a non-power-of-two repeating
    // texture, and a road surface without mipmaps shimmers violently at the
    // shallow camera angle this game uses.
    if (asset.tiling !== 'clamp') {
      if (!isPowerOfTwo(asset.widthPixels) || !isPowerOfTwo(asset.heightPixels)) {
        report(
          `a tiling texture must be power-of-two in both dimensions for mipmapping, got ` +
            `${asset.widthPixels}x${asset.heightPixels}`,
        );
      }
    }
    if (asset.transparency && asset.format === 'jpg') {
      report('jpg cannot carry transparency');
    }
    if (asset.kind === 'sprite-atlas') {
      const animation = asset.animation;
      if (animation === undefined) {
        report('a sprite atlas must carry animation metadata');
      } else {
        if (animation.directionDegrees.length === 0) {
          report('a sprite atlas must declare at least one direction');
        }
        if (animation.frameCount < 1) {
          report('frame count must be at least 1');
        }
        if (animation.framesPerRow < 1) {
          report('frames per row must be at least 1');
        }
        const frameWidth = asset.widthPixels / animation.framesPerRow;
        if (!Number.isInteger(frameWidth)) {
          report(
            `frame width ${frameWidth} is not a whole number of pixels ` +
              `(${asset.widthPixels} px / ${animation.framesPerRow} frames per row)`,
          );
        }
        const rows = animation.states.length * animation.directionDegrees.length;
        if (rows > 0) {
          const frameHeight = asset.heightPixels / rows;
          if (!Number.isInteger(frameHeight)) {
            report(
              `frame height ${frameHeight} is not a whole number of pixels ` +
                `(${asset.heightPixels} px / ${rows} rows)`,
            );
          }
        }
        // M1.4-C3 §4: the playback rate is metadata, so a nonsensical rate is
        // a load error rather than a silently strobing or frozen animation.
        const rate = animation.framesPerSecond;
        if (rate !== undefined && (!Number.isFinite(rate) || rate <= 0 || rate > 60)) {
          report(`frames per second ${rate} must be finite and within (0, 60]`);
        }
        // A one-shot needs more than one frame to be a sequence at all, and a
        // single-frame LOOP is just a static pose -- both are legitimate, but
        // a single frame declared as a one-shot is a contradiction worth
        // catching, because it would hold frame 0 forever and look identical
        // to a broken animation.
        if (animation.loops === false && animation.framesPerRow < 2) {
          report('a non-looping sequence needs at least two frames');
        }
      }
      if (asset.anchor === undefined && asset.auraForState === undefined) {
        report('a sprite atlas must carry a feet anchor');
      }
    }
    // An aura declares the state it decorates. It must not also claim to be a
    // character atlas for that state, or the engine would have two candidates
    // and could draw the ki field as the body.
    if (asset.auraForState !== undefined) {
      if (asset.auraForState.length === 0) {
        report('auraForState must name a state');
      }
      if (asset.animation?.states.includes(asset.auraForState) === true) {
        report(
          `an aura must not also declare "${asset.auraForState}" as one of its own states, ` +
            'or it could be selected as the character atlas',
        );
      }
    }
    const anchor = asset.anchor;
    if (anchor !== undefined) {
      if (anchor.feetU < 0 || anchor.feetU > 1 || anchor.feetV < 0 || anchor.feetV > 1) {
        report(`feet anchor (${anchor.feetU}, ${anchor.feetV}) must lie within the frame`);
      }
      if (anchor.characterHeightFraction <= 0 || anchor.characterHeightFraction > 1) {
        report(`character height fraction ${anchor.characterHeightFraction} must be in (0, 1]`);
      }
    }
    // APPROVED AND MISSING IS LEGITIMATE, as of M1.4-C3.
    //
    // This used to be reported as a contradiction, on the reasoning that
    // nobody can approve a file that does not exist. A05 disproved it: the
    // owner approved the descent pose, and directed its simplification from
    // three frames to one, from source artwork — and then the engine-ready
    // 256x256 sprite was not delivered. The artwork is genuinely approved and
    // genuinely unloadable, and the whole point of two independent axes
    // (see docs/art/PRODUCTION_ASSET_MANIFEST.md §1) is to be able to say so.
    //
    // Forcing a single status here would mean lying on one axis or the other:
    // calling approved artwork unapproved, or calling an absent file present.
    // The second is worse than cosmetic — `isLoadableArtwork` would return
    // true, the loader would fetch a 404, and a healthy build would report an
    // asset failure. That is the defect M1.4-C2 logged as D-28.
    //
    // What IS contradictory is artwork wired into the game that was never
    // submitted for approval, or that was actively rejected. Those are
    // checked instead, and they catch a worse mistake than the old rule did:
    // shipping art the owner turned down.
    if (asset.integrationStatus === 'integrated' && asset.approvalStatus === 'rejected') {
      report('rejected artwork must not be integrated');
    }
    if (asset.integrationStatus === 'integrated' && asset.approvalStatus === 'not-submitted') {
      report('integrated artwork cannot be unsubmitted; it is in the game and must be reviewable');
    }
    if (asset.acceptanceCriteria.length === 0) {
      report('every asset needs at least one acceptance criterion');
    }
  }

  return problems;
}

export interface ManifestSummary {
  readonly total: number;
  readonly missing: number;
  readonly technicalPlaceholder: number;
  readonly supplied: number;
  readonly integrated: number;
  readonly approved: number;
}

/** Counts by status, for the HUD and the milestone report. */
export function summariseManifest(manifest: ProductionAssetManifest): ManifestSummary {
  let missing = 0;
  let technicalPlaceholder = 0;
  let supplied = 0;
  let integrated = 0;
  let approved = 0;
  for (const asset of manifest.assets) {
    switch (asset.integrationStatus) {
      case 'missing':
        missing += 1;
        break;
      case 'technical-placeholder':
        technicalPlaceholder += 1;
        break;
      case 'supplied':
        supplied += 1;
        break;
      case 'integrated':
        integrated += 1;
        break;
    }
    if (asset.approvalStatus === 'approved') {
      approved += 1;
    }
  }
  return {
    total: manifest.assets.length,
    missing,
    technicalPlaceholder,
    supplied,
    integrated,
    approved,
  };
}

/**
 * Whether an asset may be loaded as production artwork.
 *
 * `supplied` and `integrated` files are real artwork and may be loaded.
 * `missing` has nothing to load. `technical-placeholder` must NOT resolve to a
 * file: the engine generates those procedurally and labels them, and loading a
 * file for one would be the silent substitution section 15 forbids.
 */
export function isLoadableArtwork(asset: AssetRequirement): boolean {
  if (asset.kind === 'reference') {
    return false;
  }
  return asset.integrationStatus === 'supplied' || asset.integrationStatus === 'integrated';
}

/** Finds an asset by id, or null. Never throws, so a caller can report it. */
export function findAsset(manifest: ProductionAssetManifest, id: string): AssetRequirement | null {
  return manifest.assets.find((asset) => asset.id === id) ?? null;
}
