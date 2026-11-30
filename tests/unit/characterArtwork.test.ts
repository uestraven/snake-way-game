/**
 * M1.4-C1 §12 — the delivered A02 artwork, and the engine's treatment of it.
 *
 * These tests read the actual production PNG. That is the point: an asset
 * specification is only worth having if something checks the delivered file
 * against it, and "the art agent said so" is not a check. Every number here
 * was measured from the file before being written down, and several of them
 * contradict what a reasonable person would have assumed:
 *
 *  - 228 pixels are occupied, but only ~220 of them are Goku. The rest is the
 *    baked halo floating above his hair, and §6 forbids counting it as body.
 *  - the production copy must be byte-identical to the preserved source, so a
 *    "small fix" to the served file cannot drift from what was approved.
 *
 * Tolerances: the pixel assertions are exact integers. The metre assertions
 * use 1e-9 — these are products of exact ratios, so anything larger would mean
 * the arithmetic changed rather than the rounding.
 */

import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { LinearFilter, NearestFilter, Texture } from 'three';
import {
  ASSET_MANIFEST_VERSION,
  findAsset,
  isLoadableArtwork,
  validateManifest,
  type ProductionAssetManifest,
} from '../../src/assets/AssetManifest.js';
import { parseProductionManifest } from '../../src/assets/loadProductionManifest.js';
import { DEFAULT_CONFIG, GRAPHICS_PRESETS } from '../../src/config/GameConfig.js';
import { AssetLoader } from '../../src/rendering/AssetLoader.js';
import { CharacterSprite, type CharacterAtlas } from '../../src/rendering/CharacterSprite.js';
import {
  chooseDirection,
  relativeFacingRadians,
  wrapSigned,
} from '../../src/rendering/SpriteDirection.js';
import { decodePng, occupiedBounds, type DecodedPng } from '../helpers/png.js';

const PRODUCTION_PATH = 'public/assets/art/character-idle-directions.png';
const PRESERVED_SOURCE_PATH = 'docs/art/source/A02/character-idle-directions.png';
const ASSET_ID = 'character-idle-directions';
const FRAME_PIXELS = 256;

/** The A02 rows, top to bottom, as the manifest declares them. */
const ROWS = [
  { index: 0, degrees: 0, label: 'rear' },
  { index: 1, degrees: 45, label: 'rear-left' },
  { index: 2, degrees: -45, label: 'rear-right' },
  { index: 3, degrees: 180, label: 'front' },
] as const;

let cached: DecodedPng | null = null;
async function atlas(): Promise<DecodedPng> {
  cached ??= decodePng(await readFile(PRODUCTION_PATH));
  return cached;
}

async function manifest(): Promise<ProductionAssetManifest> {
  const result = parseProductionManifest(
    await readFile('public/assets/production-assets.json', 'utf8'),
  );
  if (!result.ok) {
    throw new Error(`the shipped manifest does not parse: ${result.detail}`);
  }
  return result.manifest;
}

describe('A02 production atlas, as delivered (§2, §12)', () => {
  it('is a 256x1024 8-bit RGBA PNG with an embedded colour profile', async () => {
    const png = await atlas();
    expect(png.width).toBe(256);
    expect(png.height).toBe(1024);
    // `decodePng` throws for anything that is not 8-bit RGBA non-interlaced,
    // so reaching here proves the format. The profile is a separate claim.
    expect(png.chunkTypes).toContain('iCCP');
  });

  it('is byte-identical to the preserved source', async () => {
    // §3: "do not regenerate, repaint, stretch or otherwise modify the
    // supplied artwork. Preserve the source file." Two copies exist -- the
    // served one and the preserved delivery -- and this is what stops them
    // diverging.
    const [served, preserved] = await Promise.all([
      readFile(PRODUCTION_PATH),
      readFile(PRESERVED_SOURCE_PATH),
    ]);
    const digest = (data: Buffer): string => createHash('sha256').update(data).digest('hex');
    expect(digest(served)).toBe(digest(preserved));
  });

  it('has four frames of exactly 228 occupied pixels, anchored consistently', async () => {
    const png = await atlas();
    for (const row of ROWS) {
      const bounds = occupiedBounds(png, row.index * FRAME_PIXELS, FRAME_PIXELS);
      const localTop = bounds.minY - row.index * FRAME_PIXELS;
      const localBottom = bounds.maxY - row.index * FRAME_PIXELS;
      expect(localBottom - localTop + 1).toBe(228);
      expect(localTop).toBe(14);
      expect(localBottom).toBe(241);
      // Centred within one pixel, so the feet anchor at U = 0.5 is honest.
      const centre = (bounds.minX + bounds.maxX + 1) / 2;
      expect(Math.abs(centre - 128)).toBeLessThanOrEqual(0.5);
    }
  });

  it('keeps every frame clear of its cell edges, so no frame can bleed', async () => {
    const png = await atlas();
    for (const row of ROWS) {
      const top = row.index * FRAME_PIXELS;
      const bounds = occupiedBounds(png, top, FRAME_PIXELS);
      // 14 px of clear padding above and below, 85 at the sides. This is what
      // makes the frame boundaries safe, and it is why mipmaps are the only
      // real bleeding risk (they average across the whole chain, so they stay
      // off for atlases).
      expect(bounds.minY - top).toBeGreaterThanOrEqual(8);
      expect(top + FRAME_PIXELS - 1 - bounds.maxY).toBeGreaterThanOrEqual(8);
      expect(bounds.minX).toBeGreaterThanOrEqual(8);
      expect(png.width - 1 - bounds.maxX).toBeGreaterThanOrEqual(8);
    }
  });

  it('bakes the halo in, and the body is SHORTER than the occupied region', async () => {
    const png = await atlas();
    // The body's top is found from the HAIR, which is near-black, rather than
    // by excluding "yellow" pixels. Two earlier attempts at this disagreed:
    // the halo has a dark yellow-brown outline that is not yellow enough to
    // classify as halo, so a colour test counted it as body and put the hair
    // line 8 px too high. Near-black is unambiguous -- nothing else in the
    // artwork comes close to it -- and it gives a 1-pixel spread across the
    // four frames instead of a 5-pixel one.
    const hairLike = (r: number, g: number, b: number): boolean => r < 60 && g < 60 && b < 60;
    const haloLike = (r: number, g: number, b: number): boolean =>
      r > 120 && g > 100 && b < 150 && g >= 0.72 * r;
    const bodyHeights: number[] = [];
    for (const row of ROWS) {
      const top = row.index * FRAME_PIXELS;
      let haloRows = 0;
      let bodyTop: number | null = null;
      for (let y = top; y < top + 60; y += 1) {
        let halo = 0;
        let hair = 0;
        for (let x = 0; x < png.width; x += 1) {
          const offset = (y * png.width + x) * png.channels;
          const alpha = png.pixels[offset + 3] ?? 0;
          const r = png.pixels[offset] ?? 0;
          const g = png.pixels[offset + 1] ?? 0;
          const b = png.pixels[offset + 2] ?? 0;
          if (alpha > 64 && haloLike(r, g, b)) {
            halo += 1;
          }
          if (alpha > 200 && hairLike(r, g, b)) {
            hair += 1;
          }
        }
        if (halo > 0) {
          haloRows += 1;
        }
        if (hair >= 3 && bodyTop === null) {
          bodyTop = y - top;
        }
      }
      // Every frame has a halo.
      expect(haloRows).toBeGreaterThan(0);
      if (bodyTop === null) {
        throw new Error(`no body found in the ${row.label} frame`);
      }
      // And the halo is ABOVE the body, so the body is shorter than 228.
      expect(bodyTop).toBeGreaterThan(14);
      bodyHeights.push(241 - bodyTop + 1);
    }
    // Measured: 218, 219, 218, 218 -- mean 218.25, which is the manifest's
    // 0.8525 of a 256-pixel frame. If the art ever changes the halo's size or
    // the hair's height, this fails and the scale basis has to be re-derived
    // rather than quietly drifting.
    const mean = bodyHeights.reduce((sum, value) => sum + value, 0) / bodyHeights.length;
    expect(mean).toBeCloseTo(218.25, 2);
    expect(mean / FRAME_PIXELS).toBeCloseTo(0.8525, 4);
    // Strictly shorter than the occupied region, because the halo is in there.
    expect(mean).toBeLessThan(228);
    for (const height of bodyHeights) {
      // Within 1 px of each other: the art agent normalised the heights, so
      // one quad height suits all four frames to within 8 mm at 1.75 m.
      expect(Math.abs(height - mean)).toBeLessThanOrEqual(1);
    }
  });

  it('places the face where the declared direction says it should be', async () => {
    // §5 asks whether the left and right views are mapped correctly. The
    // measurable version: at +45° the character has turned to its own left, so
    // its left side -- and its face -- faces the camera and appears toward
    // SCREEN-LEFT. The reverse for -45°. Skin is the marker.
    const png = await atlas();
    const skin = (r: number, g: number, b: number): boolean =>
      r > 200 && g > 150 && g < 215 && b > 110 && b < 190 && g > 0.7 * r;
    const offsets = new Map<number, number>();
    for (const row of ROWS) {
      const top = row.index * FRAME_PIXELS;
      let sum = 0;
      let count = 0;
      for (let y = top; y < top + 90; y += 1) {
        for (let x = 0; x < png.width; x += 1) {
          const offset = (y * png.width + x) * png.channels;
          if ((png.pixels[offset + 3] ?? 0) <= 128) {
            continue;
          }
          if (
            skin(png.pixels[offset] ?? 0, png.pixels[offset + 1] ?? 0, png.pixels[offset + 2] ?? 0)
          ) {
            sum += x;
            count += 1;
          }
        }
      }
      offsets.set(row.degrees, count === 0 ? 0 : sum / count - 128);
    }
    // Rear: face hidden, so very little skin and no bias.
    expect(Math.abs(offsets.get(0) ?? 99)).toBeLessThan(2);
    // +45°: face toward screen-left, so a NEGATIVE x offset.
    expect(offsets.get(45) ?? 0).toBeLessThan(-1);
    // -45°: face toward screen-right.
    expect(offsets.get(-45) ?? 0).toBeGreaterThan(1);
    // Front: face centred and much more skin than the rear.
    expect(Math.abs(offsets.get(180) ?? 99)).toBeLessThan(3);
  });
});

describe('the manifest entry for A02 (§3, §12)', () => {
  it('records the asset as delivered and integrated, and not approved', async () => {
    const asset = findAsset(await manifest(), ASSET_ID);
    if (asset === null) {
      throw new Error('the manifest no longer declares the A02 asset');
    }
    expect(asset.filename).toBe('art/character-idle-directions.png');
    expect(asset.integrationStatus).toBe('integrated');
    // §15: do not claim final artistic approval on the owner's behalf.
    expect(asset.approvalStatus).toBe('awaiting-approval');
    expect(isLoadableArtwork(asset)).toBe(true);
    expect(asset.haloBaked).toBe(true);
  });

  it('declares the dimensions and layout the file actually has', async () => {
    const [png, declared] = await Promise.all([atlas(), manifest()]);
    const asset = findAsset(declared, ASSET_ID);
    const animation = asset?.animation;
    const anchor = asset?.anchor;
    if (asset === null || animation === undefined || anchor === undefined) {
      throw new Error('the A02 manifest entry is incomplete');
    }
    expect(asset.widthPixels).toBe(png.width);
    expect(asset.heightPixels).toBe(png.height);
    expect(animation.directionDegrees).toEqual([0, 45, -45, 180]);
    expect(animation.states).toEqual(['idle']);
    expect(animation.framesPerRow).toBe(1);
    // The anchor is the measured sole position, not the nominal 0.94: the
    // bottom occupied row is 241, so (241 + 0.5) / 256.
    expect(anchor.feetV).toBeCloseTo(241.5 / 256, 6);
    expect(anchor.feetU).toBe(0.5);
    // And the body fraction excludes the halo (§6).
    expect(anchor.characterHeightFraction).toBeCloseTo(0.8525, 4);
    expect(anchor.characterHeightFraction).toBeLessThan(228 / 256);
  });

  it('still validates with no problems', async () => {
    expect(validateManifest(await manifest())).toEqual([]);
    expect((await manifest()).manifestVersion).toBe(ASSET_MANIFEST_VERSION);
  });
});

/**
 * A real `three` texture carrying the delivered atlas's dimensions.
 *
 * Real rather than a stand-in object, because the sprite writes the sampler
 * fields (`repeat`, `offset`, `magFilter`, `generateMipmaps`) and those
 * assignments are part of what these tests check.
 */
function atlasTexture(): Texture {
  const texture = new Texture();
  texture.image = { width: 256, height: 1024 };
  return texture;
}

function a02Atlas(): CharacterAtlas {
  return {
    assetId: ASSET_ID,
    texture: atlasTexture(),
    states: ['idle'],
    directionDegrees: [0, 45, -45, 180],
    framesPerRow: 1,
    frameCount: 1,
    anchor: { feetU: 0.5, feetV: 241.5 / 256, characterHeightFraction: 0.8525 },
    haloBaked: true,
  };
}

describe('rendering the A02 atlas (§4, §6, §8, §12)', () => {
  const config = DEFAULT_CONFIG.visual.characterSprite;

  it('draws the body at exactly the physical character height', () => {
    const sprite = new CharacterSprite(DEFAULT_CONFIG.character, config);
    sprite.setAtlases([a02Atlas()]);
    const metrics = sprite.quadMetrics;
    if (metrics === null) {
      throw new Error('expected quad metrics');
    }
    // §6: the halo must not count as body. The quad is taller than the
    // character precisely because it carries the halo and the padding.
    expect(metrics.bodyHeightMetres).toBeCloseTo(DEFAULT_CONFIG.character.heightMetres, 9);
    expect(metrics.quadHeightMetres).toBeGreaterThan(DEFAULT_CONFIG.character.heightMetres);
    expect(metrics.quadHeightMetres).toBeCloseTo(1.75 / 0.8525, 9);
    sprite.dispose();
  });

  it('puts the quad pivot on the soles of the boots', () => {
    const sprite = new CharacterSprite(DEFAULT_CONFIG.character, config);
    sprite.setAtlases([a02Atlas()]);
    const quad = sprite.root.children[0] as unknown as {
      geometry: {
        computeBoundingBox(): void;
        boundingBox: { min: { x: number; y: number }; max: { x: number; y: number } } | null;
      };
    };
    quad.geometry.computeBoundingBox();
    const box = quad.geometry.boundingBox;
    if (box === null) {
      throw new Error('expected a bounding box');
    }
    const quadHeight = box.max.y - box.min.y;
    // The soles are at 241.5/256 of the frame from the top, so the pivot
    // (y = 0) sits that fraction below the quad's top — equivalently
    // (1 - feetV) of the quad height below zero.
    //
    // Six places, not nine: the bounding box is computed from Float32 vertex
    // data, whose ULP at this magnitude is about 7e-9, so a nine-place
    // comparison measures Float32 rounding rather than the anchor arithmetic.
    // One micrometre is three orders of magnitude below anything visible.
    expect(box.min.y).toBeCloseTo(-quadHeight * (1 - 241.5 / 256), 6);
    // 14 rows of transparent padding below the soles, which is why the quad
    // dips slightly below the surface: 11 cm of nothing.
    expect(box.min.y).toBeGreaterThan(-0.12);
    expect(box.min.y).toBeLessThan(0);
    expect(box.min.x + box.max.x).toBeCloseTo(0, 9);
    sprite.dispose();
  });

  it('selects one atlas row per declared direction, in the declared order', () => {
    const sprite = new CharacterSprite(DEFAULT_CONFIG.character, config);
    sprite.setAtlases([a02Atlas()]);
    sprite.setVisible(true);
    // Camera on the negative x axis, so a character at yaw 0 (forward +x)
    // faces directly away from it.
    const camera = { position: { x: -10, y: 1, z: 0 } } as never;
    for (const row of ROWS) {
      // relative = characterYaw - awayYaw, and awayYaw is 0 for this camera.
      const yaw = (row.degrees * Math.PI) / 180;
      sprite.update({
        position: { x: 0, y: 0, z: 0 },
        characterYawRadians: yaw,
        movement: {
          speedMetresPerSecond: 0,
          grounded: true,
          flying: false,
          braking: false,
          verticalSpeedMetresPerSecond: 0,
          flightAccelerated: false,
          secondsSinceLanding: 10,
          walkSpeedMetresPerSecond: 8,
        },
        deltaSeconds: 1 / 60,
        camera,
        contactShadow: null,
        altitudeMetres: 0,
      });
      expect(sprite.lastDiagnostics.directionIndex).toBe(row.index);
      // Row 0 is the TOP of the image, so its V offset is the highest band.
      const offset = sprite.activeFrameOffset();
      expect(offset?.v).toBeCloseTo(1 - (row.index + 1) / 4, 9);
      expect(Math.abs(sprite.lastDiagnostics.directionErrorDegrees)).toBeLessThan(0.001);
    }
    sprite.dispose();
  });

  it('configures alpha and filtering for hand-drawn artwork', () => {
    const sprite = new CharacterSprite(DEFAULT_CONFIG.character, config);
    const texture = atlasTexture();
    sprite.setAtlases([{ ...a02Atlas(), texture }]);
    const material = (
      sprite.root.children[0] as unknown as {
        material: {
          transparent: boolean;
          depthWrite: boolean;
          alphaTest: number;
        };
      }
    ).material;
    // A tiny alpha test, so the anti-aliased silhouette survives (§8).
    expect(material.alphaTest).toBeLessThan(0.1);
    expect(material.alphaTest).toBeGreaterThan(0);
    expect(material.transparent).toBe(true);
    // Depth is tested but not written, so the road occludes the character and
    // the character's soft edge blends with what is behind it.
    expect(material.depthWrite).toBe(false);
    // Mipmaps off: coarse levels average across frame boundaries.
    expect(texture.generateMipmaps).toBe(false);
    // Linear magnification for cel artwork drawn near 1:1, stable in motion.
    expect(texture.magFilter).toBe(LinearFilter);
    expect(texture.minFilter).toBe(LinearFilter);
    // And the config knob is what decides it, not the loader.
    const pixelatedSprite = new CharacterSprite(DEFAULT_CONFIG.character, {
      ...config,
      pixelated: true,
    });
    const pixelatedTexture = atlasTexture();
    pixelatedSprite.setAtlases([{ ...a02Atlas(), texture: pixelatedTexture }]);
    expect(pixelatedTexture.magFilter).toBe(NearestFilter);
    pixelatedSprite.dispose();
    sprite.dispose();
  });

  it('never draws a second halo over the baked one (§4)', () => {
    const sprite = new CharacterSprite(DEFAULT_CONFIG.character, config);
    sprite.setAtlases([a02Atlas()]);
    expect(sprite.haloIsBaked).toBe(true);
    expect(sprite.drawsEngineHalo).toBe(false);
    // And the effects config, which is what a future engine halo would read,
    // is off by default. If it is ever turned on, this fails and whoever does
    // it has to deal with the baked halo first.
    expect(DEFAULT_CONFIG.visual.effects.haloEnabled).toBe(false);
    sprite.dispose();
  });

  it('is unaffected by the graphics preset', () => {
    // §12 asks for preset compatibility. The sprite's size, anchor and
    // sampler come from the artwork and the sprite config; a preset changes
    // neither, so the drawn body must be identical at all three.
    const heights = new Set<number>();
    for (const preset of Object.values(GRAPHICS_PRESETS)) {
      expect(preset.preset).toBeTruthy();
      const sprite = new CharacterSprite(DEFAULT_CONFIG.character, config);
      sprite.setAtlases([a02Atlas()]);
      heights.add(sprite.quadMetrics?.bodyHeightMetres ?? -1);
      sprite.dispose();
    }
    expect(heights.size).toBe(1);
    expect([...heights][0]).toBeCloseTo(1.75, 9);
  });

  it('keeps the placeholder when the delivered file cannot be loaded', async () => {
    // §12: missing asset handling. The manifest says `integrated`, so the
    // engine WILL try to fetch -- and a failure must leave the placeholder in
    // place and be reported, not crash or silently substitute.
    const declared = await manifest();
    const asset = findAsset(declared, ASSET_ID);
    if (asset === null) {
      throw new Error('missing asset');
    }
    const loader = new AssetLoader(declared, {
      baseUrl: './assets/',
      decoder: () => Promise.reject(new Error('HTTP 404')),
    });
    const result = await loader.load(asset);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure).toBe('fetch-failed');
    }
    expect(loader.genuineFailures).toHaveLength(1);

    // With no atlas installed the sprite refuses to be visible, which is what
    // leaves the primitive placeholder on screen.
    const sprite = new CharacterSprite(DEFAULT_CONFIG.character, config);
    sprite.setVisible(true);
    expect(sprite.visible).toBe(false);
    expect(sprite.hasArtwork).toBe(false);
    sprite.dispose();
  });

  it('refuses a delivered file whose dimensions disagree with the manifest', async () => {
    const declared = await manifest();
    const asset = findAsset(declared, ASSET_ID);
    if (asset === null) {
      throw new Error('missing asset');
    }
    const loader = new AssetLoader(declared, {
      baseUrl: './assets/',
      // A plausible wrong delivery: the same frames at double resolution.
      decoder: () => Promise.resolve({ width: 512, height: 2048, source: {} as TexImageSource }),
    });
    const result = await loader.load(asset);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure).toBe('dimension-mismatch');
      expect(result.detail).toMatch(/does not rescale/);
    }
  });
});

describe('the four-view gap, measured (§5)', () => {
  const angles = [0, 45, -45, 180].map((degrees) => (degrees * Math.PI) / 180);

  it('reports the worst-case direction error honestly', () => {
    // Halfway between +45° and 180° is 112.5°, which is 67.5° from either --
    // the single worst angle the package can be asked for. The HUD flags
    // anything over 24° as COARSE, so this is visible rather than hidden.
    const worst = chooseDirection(wrapSigned((112.5 * Math.PI) / 180), angles);
    expect(Math.abs((worst.errorRadians * 180) / Math.PI)).toBeCloseTo(67.5, 4);
    expect(Math.abs((worst.errorRadians * 180) / Math.PI)).toBeGreaterThan(
      DEFAULT_CONFIG.visual.characterSprite.directionErrorWarningDegrees,
    );
  });

  it('maps every relative angle to the nearest available view', () => {
    // The whole circle, so the mapping is documented rather than sampled.
    const expected: readonly [number, number][] = [
      [0, 0],
      [22, 0],
      [23, 1],
      [45, 1],
      [112, 1],
      [113, 3],
      [180, 3],
      [-113, 3],
      [-112, 2],
      [-45, 2],
      [-23, 2],
      [-22, 0],
    ];
    for (const [degrees, index] of expected) {
      const choice = chooseDirection(wrapSigned((degrees * Math.PI) / 180), angles);
      expect(choice.index, `${degrees}° should select row ${index}`).toBe(index);
    }
  });

  it('agrees with the engine frame convention about which way is left', () => {
    // A character that has turned to its own LEFT from facing away must
    // produce a positive relative angle, which is what selects row 1 -- the
    // frame the art agent drew as rear-left. Getting this backwards would
    // mirror every three-quarter view and look like an artwork fault.
    const cameraToCharacterX = 1;
    const cameraToCharacterZ = 0;
    const turnedLeft = relativeFacingRadians(0.4, cameraToCharacterX, cameraToCharacterZ);
    expect(turnedLeft).toBeGreaterThan(0);
    expect(chooseDirection(turnedLeft, angles).index).toBe(1);
    const turnedRight = relativeFacingRadians(-0.4, cameraToCharacterX, cameraToCharacterZ);
    expect(turnedRight).toBeLessThan(0);
    expect(chooseDirection(turnedRight, angles).index).toBe(2);
  });
});
