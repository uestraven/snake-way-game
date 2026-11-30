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
      }
      if (asset.anchor === undefined) {
        report('a sprite atlas must carry a feet anchor');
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
    if (asset.integrationStatus === 'missing' && asset.approvalStatus === 'approved') {
      report('an asset cannot be approved and missing at the same time');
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
