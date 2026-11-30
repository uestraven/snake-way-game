/**
 * Loading production artwork (M1.4-A sections 15, 16 and 17).
 *
 * Every production texture enters the engine through here, and the rules are
 * the same for all of them:
 *
 *  1. **Only what the manifest says is loadable gets loaded.** An asset marked
 *     `missing` or `technical-placeholder` is not fetched at all. That is what
 *     stops a file dropped into `public/assets/` from quietly becoming part of
 *     the game without a manifest entry — and, in the other direction, stops a
 *     manifest entry for a placeholder from resolving to an invented file.
 *  2. **The delivered file is validated against its specification**, and a
 *     mismatch is a reported failure rather than a correction. The engine does
 *     not resize, recolour, pad or repaint artwork: R13 reserves that for the
 *     art agent, and section 16 says to "load the artwork without repainting
 *     it" and to raise a correction request instead.
 *  3. **A failure is never fatal and never silent.** The renderer keeps its
 *     technical placeholder, the HUD reports the count, and the reason is
 *     recorded with the asset id. A black screen or an untextured void would
 *     both be worse than a labelled absence.
 *
 * The `ImageDecoder` indirection exists so these rules are testable without a
 * browser: the unit tests supply a fake decoder that returns dimensions, or
 * throws, and assert on the outcome.
 */

import {
  ClampToEdgeWrapping,
  LinearFilter,
  LinearMipmapLinearFilter,
  LinearSRGBColorSpace,
  RepeatWrapping,
  SRGBColorSpace,
  Texture,
} from 'three';
import {
  isLoadableArtwork,
  type AssetRequirement,
  type ProductionAssetManifest,
} from '../assets/AssetManifest.js';

export type AssetLoadFailure =
  'not-loadable' | 'fetch-failed' | 'decode-failed' | 'dimension-mismatch' | 'no-decoder';

export interface AssetLoadSuccess {
  readonly ok: true;
  readonly assetId: string;
  readonly texture: Texture;
  readonly widthPixels: number;
  readonly heightPixels: number;
}

export interface AssetLoadRejection {
  readonly ok: false;
  readonly assetId: string;
  readonly failure: AssetLoadFailure;
  readonly detail: string;
}

export type AssetLoadResult = AssetLoadSuccess | AssetLoadRejection;

export interface DecodedImage {
  readonly width: number;
  readonly height: number;
  /** What a `Texture` can take as its image. */
  readonly source: TexImageSource;
}

/** Decodes a URL to an image. Replaced in tests. */
export type ImageDecoder = (url: string) => Promise<DecodedImage>;

/**
 * The browser decoder.
 *
 * `createImageBitmap` over an `Image` element: it decodes off the main thread,
 * which matters because this game's frame budget is already spent on a 300 m/s
 * camera, and a synchronous decode of a 2048-pixel atlas is a visible stall.
 */
export const browserImageDecoder: ImageDecoder = async (url: string) => {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  const blob = await response.blob();
  // `imageOrientation: 'flipY'` is NOT optional (D-34).
  //
  // Three.js expects texture data in bottom-up order and normally arranges it
  // with `texture.flipY`, which works for an HTMLImageElement or a canvas. It
  // does NOT work for an ImageBitmap: the flag is ignored for that source
  // type, so a bitmap decoded in natural top-down order uploads vertically
  // mirrored.
  //
  // The consequences were not subtle and were not symmetrical, which is why
  // this is worth a comment rather than a one-liner: the delivered Goku
  // rendered UPSIDE DOWN, and because the atlas rows are selected by a V
  // offset, the four directional rows were mirrored too -- row 0 would have
  // sampled the front view and row 3 the rear. The developer placeholder
  // looked perfect throughout, because it is a CanvasTexture and `flipY`
  // applies to canvases.
  //
  // Flipping at decode rather than setting `texture.flipY = false` keeps ONE
  // orientation convention across both paths, so the atlas UV arithmetic in
  // `CharacterSprite` is the same for a delivered file and for the
  // procedural placeholder.
  const bitmap = await createImageBitmap(blob, { imageOrientation: 'flipY' });
  return { width: bitmap.width, height: bitmap.height, source: bitmap };
};

export interface AssetLoaderOptions {
  /** Prefix for `filename`, e.g. `./assets/`. */
  readonly baseUrl: string;
  readonly decoder?: ImageDecoder;
}

export class AssetLoader {
  private readonly manifest: ProductionAssetManifest;
  private readonly baseUrl: string;
  private readonly decoder: ImageDecoder | null;
  private readonly results = new Map<string, AssetLoadResult>();

  constructor(manifest: ProductionAssetManifest, options: AssetLoaderOptions) {
    this.manifest = manifest;
    this.baseUrl = options.baseUrl;
    this.decoder = options.decoder ?? null;
  }

  /** Every outcome so far, for the HUD and the milestone report. */
  get outcomes(): readonly AssetLoadResult[] {
    return [...this.results.values()];
  }

  /**
   * Every non-success, including assets that were never meant to be loaded.
   *
   * Rarely what a caller wants -- see `genuineFailures`.
   */
  get allRejections(): readonly AssetLoadRejection[] {
    return this.outcomes.filter((result): result is AssetLoadRejection => !result.ok);
  }

  /**
   * Rejections that represent something being WRONG.
   *
   * `not-loadable` is excluded, and the distinction matters more than it
   * looks: on a healthy build with no artwork yet, every one of the thirteen
   * declared assets is legitimately absent, and counting those as failures
   * made the HUD report "10 REFUSED" on a correctly working game. A status
   * line that cries wolf on day one is worse than no status line, because the
   * real refusal -- a delivered file that disagrees with its specification --
   * is the one that has to stand out.
   */
  get genuineFailures(): readonly AssetLoadRejection[] {
    return this.allRejections.filter((rejection) => rejection.failure !== 'not-loadable');
  }

  /**
   * Loads one asset.
   *
   * Idempotent: a second call returns the first outcome, including a failure.
   * Retrying a missing file every frame would turn one absent asset into a
   * network loop.
   */
  async load(asset: AssetRequirement): Promise<AssetLoadResult> {
    const cached = this.results.get(asset.id);
    if (cached !== undefined) {
      return cached;
    }
    const result = await this.loadUncached(asset);
    this.results.set(asset.id, result);
    return result;
  }

  private async loadUncached(asset: AssetRequirement): Promise<AssetLoadResult> {
    if (!isLoadableArtwork(asset)) {
      return {
        ok: false,
        assetId: asset.id,
        failure: 'not-loadable',
        detail:
          `integration status is "${asset.integrationStatus}"; the engine does not fetch a file ` +
          'for an asset that is missing or is a technical placeholder',
      };
    }
    if (this.decoder === null) {
      return {
        ok: false,
        assetId: asset.id,
        failure: 'no-decoder',
        detail: 'no image decoder was supplied; nothing can be loaded in this environment',
      };
    }

    const url = `${this.baseUrl}${asset.filename}`;
    let decoded: DecodedImage;
    try {
      decoded = await this.decoder(url);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // A fetch that resolved and a decode that failed are different problems
      // for whoever has to fix it: one is a missing file or a path, the other
      // is a corrupt or unsupported image.
      const failure: AssetLoadFailure = /HTTP|fetch|network/i.test(message)
        ? 'fetch-failed'
        : 'decode-failed';
      return { ok: false, assetId: asset.id, failure, detail: `${url}: ${message}` };
    }

    if (decoded.width !== asset.widthPixels || decoded.height !== asset.heightPixels) {
      return {
        ok: false,
        assetId: asset.id,
        failure: 'dimension-mismatch',
        detail:
          `${url} is ${decoded.width}x${decoded.height}, the specification says ` +
          `${asset.widthPixels}x${asset.heightPixels}. The engine does not rescale artwork; ` +
          'either the file or the specification needs correcting.',
      };
    }

    const texture = new Texture(decoded.source);
    texture.name = `asset:${asset.id}`;
    // Linear data (masks, normal maps) must not be gamma-decoded; colour
    // artwork must be.
    texture.colorSpace = asset.colourSpace === 'srgb' ? SRGBColorSpace : LinearSRGBColorSpace;
    switch (asset.tiling) {
      case 'repeat-both':
        texture.wrapS = RepeatWrapping;
        texture.wrapT = RepeatWrapping;
        break;
      case 'repeat-longitudinal':
        texture.wrapS = ClampToEdgeWrapping;
        texture.wrapT = RepeatWrapping;
        break;
      case 'repeat-horizontal':
        texture.wrapS = RepeatWrapping;
        texture.wrapT = ClampToEdgeWrapping;
        break;
      case 'clamp':
        texture.wrapS = ClampToEdgeWrapping;
        texture.wrapT = ClampToEdgeWrapping;
        break;
    }
    // Sprite atlases are sampled frame by frame, so mipmaps would bleed
    // neighbouring frames into each other at distance. Tiling environment
    // textures need mipmaps for exactly the opposite reason.
    const isAtlas = asset.kind === 'sprite-atlas';
    // Mipmaps off for an atlas: coarse levels average across frame
    // boundaries, so a distant sprite bleeds the neighbouring direction's
    // artwork into its own.
    texture.generateMipmaps = !isAtlas;
    // MIPMAPPED minification for a tiling texture (M1.4-D1 §11).
    //
    // `LinearFilter` as the MIN filter generates mipmaps and then never
    // samples them: the GPU takes one bilinear tap from level 0 however small
    // the texel footprint is. For a road seen at a shallow angle and run
    // along at up to 300 m/s that is the worst case there is -- it is the
    // cause of brick-seam crawl and scale shimmer rather than a cure for it.
    //
    // Atlases keep plain linear deliberately: their mipmaps are off, because
    // coarse levels average across frame boundaries and would bleed one
    // sprite direction into the next.
    texture.minFilter = isAtlas ? LinearFilter : LinearMipmapLinearFilter;
    // Linear here, for every kind. The LOADER does not get to decide a style
    // question: `CharacterSprite` sets magnification from
    // `visual.characterSprite.pixelated`, and M1.4-A had the loader forcing
    // nearest regardless, so the config knob did nothing for the one asset
    // type it existed for.
    texture.magFilter = LinearFilter;
    texture.needsUpdate = true;

    return {
      ok: true,
      assetId: asset.id,
      texture,
      widthPixels: decoded.width,
      heightPixels: decoded.height,
    };
  }

  /** Loads every loadable asset, reporting rather than throwing. */
  async loadAll(): Promise<readonly AssetLoadResult[]> {
    const loadable = this.manifest.assets.filter((asset) => isLoadableArtwork(asset));
    await Promise.all(loadable.map(async (asset) => this.load(asset)));
    return this.outcomes;
  }

  dispose(): void {
    for (const result of this.results.values()) {
      if (result.ok) {
        result.texture.dispose();
      }
    }
    this.results.clear();
  }
}
