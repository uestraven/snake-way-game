/**
 * Turning delivered files into rendering state (M1.4-A section 16).
 *
 * The one place that knows which manifest id feeds which part of the renderer.
 * Everything it does is reportable: the result says what was installed, what
 * was refused and why, so the asset-handoff procedure has an artefact instead
 * of an impression.
 *
 * Nothing here repaints, rescales or recolours a delivered file. Validation
 * happens in `AssetLoader`, installation happens here, and a mismatch becomes
 * a correction request to the art agent (section 16) rather than a silent fix
 * in the engine (R13).
 */

import {
  findAsset,
  summariseManifest,
  type ManifestSummary,
  type ProductionAssetManifest,
} from '../assets/AssetManifest.js';
import type { AssetLoader, AssetLoadRejection } from './AssetLoader.js';
import type { CharacterAtlas } from './CharacterSprite.js';
import type { Renderer } from './Renderer.js';

/** Manifest ids the renderer knows how to consume. */
export const ROAD_SURFACE_ASSET = 'road-surface';
export const ROAD_SCALES_ASSET = 'road-scales';
export const ROAD_UNDERSIDE_ASSET = 'road-underside';
export const SKY_BAND_ASSET = 'sky-horizon-band';
export const CLOUD_SHEET_ASSET = 'cloud-sheet';

/**
 * Character atlas ids, in the order they are offered to the sprite.
 *
 * Order is resolution priority, not file order: the sprite walks its state
 * fallback chain across whatever is present, and listing the specific atlases
 * before the general ones means a delivered brake pose wins over the run pose
 * it would otherwise fall back to.
 *
 * THIS LIST MUST NAME EVERY CHARACTER ATLAS IN THE MANIFEST. It is explicit
 * rather than derived so the priority order is visible, and that made it a
 * silent single point of failure: in M1.4-C3 all four delivered airborne
 * atlases loaded correctly, validated correctly, and were never installed,
 * because nothing here had been told they existed. The engine reported a
 * clean, healthy, two-atlas build.
 *
 * `visualFoundation.test.ts` now asserts this list against the manifest, so a
 * future delivery cannot be dropped the same way.
 */
export const CHARACTER_ATLAS_ASSETS: readonly string[] = [
  'character-idle-directions',
  'character-run-rear',
  'character-run-directions',
  'character-jump-ascent-rear',
  'character-jump-descent-rear',
  'character-flight-rear',
  'character-flight-accelerated-rear',
  'character-flight-accelerated-aura',
  'character-brake',
];

export interface VisualAssetReport {
  readonly summary: ManifestSummary;
  readonly installed: readonly string[];
  readonly refused: readonly AssetLoadRejection[];
  readonly characterAtlasCount: number;
  readonly roadTexturesInstalled: number;
  readonly skyOverlayInstalled: boolean;
}

/**
 * Loads every loadable asset and installs what succeeded.
 *
 * Partial success is the expected case, not an error: during the sample
 * integration exactly two character atlases exist and no environment artwork
 * does. The renderer keeps its technical placeholder for every slot that did
 * not arrive.
 */
export async function integrateVisualAssets(
  manifest: ProductionAssetManifest,
  loader: AssetLoader,
  renderer: Renderer,
): Promise<VisualAssetReport> {
  const installed: string[] = [];
  const refused: AssetLoadRejection[] = [];

  const textureFor = async (id: string) => {
    const asset = findAsset(manifest, id);
    if (asset === null) {
      return null;
    }
    const result = await loader.load(asset);
    if (!result.ok) {
      // `not-loadable` is the ordinary state of an asset nobody has drawn yet;
      // it is recorded in the summary, not reported as a failure, or the
      // report would be thirteen failures long on day one.
      if (result.failure !== 'not-loadable') {
        refused.push(result);
      }
      return null;
    }
    installed.push(id);
    return result.texture;
  };

  const surface = await textureFor(ROAD_SURFACE_ASSET);
  const side = await textureFor(ROAD_SCALES_ASSET);
  const underside = await textureFor(ROAD_UNDERSIDE_ASSET);
  const roadTexturesInstalled = [surface, side, underside].filter(
    (texture) => texture !== null,
  ).length;
  if (roadTexturesInstalled > 0) {
    renderer.setRoadTextures({ surface, side, underside });
  }

  const skyBand = await textureFor(SKY_BAND_ASSET);
  if (skyBand !== null) {
    renderer.setSkyOverlay(skyBand);
  }

  // E04 (M1.4-D2). Installed before the character atlases so the environment
  // is complete by the time anything is drawn over it.
  const cloudSheet = await textureFor(CLOUD_SHEET_ASSET);
  if (cloudSheet !== null) {
    renderer.setCloudTexture(cloudSheet);
  }

  const atlases: CharacterAtlas[] = [];
  for (const id of CHARACTER_ATLAS_ASSETS) {
    const asset = findAsset(manifest, id);
    if (asset === null) {
      continue;
    }
    const animation = asset.animation;
    const anchor = asset.anchor;
    if (animation === undefined || anchor === undefined) {
      // The manifest validator reports this; skipping here keeps a malformed
      // entry from producing a sprite with no idea where its feet are.
      continue;
    }
    const result = await loader.load(asset);
    if (!result.ok) {
      if (result.failure !== 'not-loadable') {
        refused.push(result);
      }
      continue;
    }
    installed.push(id);
    atlases.push({
      assetId: id,
      texture: result.texture,
      states: animation.states,
      directionDegrees: animation.directionDegrees,
      framesPerRow: animation.framesPerRow,
      frameCount: animation.frameCount,
      // M1.4-C3 §4: metadata-driven animation definitions. The loop mode, the
      // delivered rate, the aura binding and the composited-variant marker
      // are all properties of the DELIVERY, so they travel with the file
      // rather than being decided in code. Spread conditionally so an atlas
      // that declares none of them is byte-for-byte the shape it was before
      // this milestone.
      ...(animation.loops === undefined ? {} : { loops: animation.loops }),
      ...(animation.framesPerSecond === undefined
        ? {}
        : { framesPerSecond: animation.framesPerSecond }),
      ...(asset.auraForState === undefined ? {} : { auraForState: asset.auraForState }),
      ...(asset.variant === undefined ? {} : { variant: asset.variant }),
      anchor,
      haloBaked: asset.haloBaked === true,
    });
  }
  // Only install when something was actually found. Integration's job is to
  // install what it loaded, not to REMOVE artwork: calling this with an empty
  // list on a build with no delivered atlases wiped whatever was already
  // there, which is how the developer placeholder atlas vanished a moment
  // after being installed when the manifest fetch resolved second.
  if (atlases.length > 0) {
    renderer.setCharacterAtlases(atlases);
  }

  return {
    summary: summariseManifest(manifest),
    installed,
    refused,
    characterAtlasCount: atlases.length,
    roadTexturesInstalled,
    skyOverlayInstalled: skyBand !== null,
  };
}

/** One line for the HUD. Says what is real and what is a placeholder. */
export function describeVisualAssets(report: VisualAssetReport | null): string {
  if (report === null) {
    return 'manifest not loaded — all visuals are technical placeholders';
  }
  const { summary } = report;
  const parts = [
    `${summary.total} declared`,
    `${summary.missing} missing`,
    `${summary.technicalPlaceholder} placeholder`,
    `${report.installed.length} integrated`,
    `${summary.approved} approved`,
  ];
  if (report.refused.length > 0) {
    parts.push(`${report.refused.length} REFUSED`);
  }
  return parts.join('   ');
}
