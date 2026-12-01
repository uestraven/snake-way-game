/**
 * The golden cloud ocean (M1.4-A section 7).
 *
 * ## What was there before, and why it had to go
 *
 * M0 drew one opaque plane at the cloud elevation. It established the altitude
 * and nothing else: from above it was a flat gold floor with no depth, during
 * flight it was a sheet of card, and a road section inside it had nothing to be
 * inside. Section 7 asks for "visible depth", "slowly varying formations",
 * "convincing appearance from above" and "support for road sections inside the
 * cloud layer" — none of which a single opaque plane can have.
 *
 * ## The technique, and why this one
 *
 * Section 7 lists six candidates. Measured against a desktop browser, a 1,000
 * km journey and the constraint that cloud must never affect collision:
 *
 * | Technique | Verdict |
 * | --- | --- |
 * | Layered cloud textures | **chosen.** Depth from parallax between sheets, bounded cost (one draw per sheet), and a sheet is trivially placeable above or below the road. |
 * | Camera-facing sprites | Thousands of quads for an ocean this size, and they cross the road plane at a shallow angle, producing sorting artefacts right where the player needs to see the edge. |
 * | Procedural density fields (volumetric) | The correct answer visually and the wrong answer here: a raymarched field is a per-pixel loop, costs scale with screen area, and it would be the single most expensive thing in a game that must run for hours. |
 * | Height-dependent fog | **also chosen, and already present.** Not an alternative — it is what makes entering the layer gradual. Kept, unchanged, from M1.2. |
 * | Shader-based atmospheric layers | Adopted in the small: the sheets are ordinary meshes, the sky is a shader (`SkyDome.ts`). |
 * | Distance-dependent LOD | Adopted as the layer count, which the graphics preset owns. |
 *
 * So: three stacked, drifting, alpha-cut sheets of seamless golden noise, plus
 * the existing height fog, plus a shader sky. Four draw calls at the medium
 * preset.
 *
 * ## Depth comes from parallax, not from opacity
 *
 * Each sheet is a different size of the same noise and drifts at a different
 * speed. Looking down, the player sees through the gaps in the top sheet to
 * the ones below, and the gaps move relative to each other — which reads as a
 * volume even though nothing here is volumetric. Making the sheets merely
 * semi-transparent instead would read as fog on glass.
 *
 * ## It cannot affect gameplay
 *
 * The sheets are meshes in the scene with no collision, no raycast
 * participation, and no path back into the simulation — this module imports no
 * simulation type at all. The failure boundary is
 * `presentation.fallResetHeightMetres`, measured from the surface the
 * character left, and nothing here touches it.
 */

import {
  AdditiveBlending,
  Group,
  Mesh,
  MeshBasicMaterial,
  NormalBlending,
  PlaneGeometry,
  type Texture,
} from 'three';
import type { CloudRenderConfig } from '../config/GameConfig.js';
import { createCloudSheetTexture } from './TexturePatterns.js';

interface CloudSheet {
  readonly mesh: Mesh;
  readonly material: MeshBasicMaterial;
  readonly texture: Texture;
  /** Metres below the cloud surface this sheet sits. */
  readonly depthMetres: number;
  readonly driftX: number;
  readonly driftZ: number;
  readonly tileMetres: number;
}

export interface CloudLayerStats {
  readonly sheetCount: number;
  readonly texturePixels: number;
  readonly triangles: number;
  /** Texture memory for the cloud sheets, bytes (RGBA, with mipmaps). */
  readonly textureBytes: number;
}

export class CloudLayers {
  readonly root = new Group();
  private readonly sheets: CloudSheet[] = [];
  private readonly config: CloudRenderConfig;
  private readonly layerCount: number;
  private readonly texturePixels: number;
  /** E04, when installed. Null means the procedural placeholder is drawn. */
  private readonly productionTexture: Texture | null;
  private elapsedSeconds = 0;

  constructor(
    config: CloudRenderConfig,
    layerCount: number,
    texturePixels: number,
    production: Texture | null = null,
  ) {
    this.config = config;
    this.layerCount = Math.max(1, Math.floor(layerCount));
    this.texturePixels = Math.max(64, Math.floor(texturePixels));
    this.productionTexture = production;
    this.root.name = 'cloud-layers';

    const geometry = new PlaneGeometry(config.halfExtentMetres * 2, config.halfExtentMetres * 2);

    for (let index = 0; index < this.layerCount; index += 1) {
      // Each sheet gets its own seed, so the layers are different cloud rather
      // than the same cloud at two heights — which would read as a double
      // image and defeat the parallax.
      // E04 when it is installed, the procedural sheet otherwise (M1.4-D2 §7).
      //
      // The production texture is SHARED across layers, which is safe because
      // each layer sets its own `repeat` and `offset` -- three.js keeps those
      // on the Texture, so a shared texture would have them fight. Hence a
      // clone per layer: same image data, independent sampler state.
      const texture =
        production === null
          ? createCloudSheetTexture(
              config.highlightColour,
              config.shadowColour,
              this.texturePixels,
              0x9f31 + index * 0x1d37,
            )
          : production.clone();
      if (production !== null) {
        // A clone shares the image but needs its own upload flag set once.
        texture.needsUpdate = true;
      }
      const tileMetres = config.tileMetres * config.tileGrowth ** index;
      const repeats = (config.halfExtentMetres * 2) / tileMetres;
      texture.repeat.set(repeats, repeats);

      // The top sheet is the brightest and most opaque; deeper sheets fade,
      // because they are seen through the ones above.
      const fade = 1 / (1 + index * 0.85);
      const material = new MeshBasicMaterial({
        map: texture,
        transparent: true,
        opacity: config.topOpacity * fade,
        depthWrite: false,
        // The top sheet writes normally; deeper sheets add, so overlapping
        // gaps brighten rather than darken. Golden cloud lit from above gets
        // brighter where it is thicker, which is the opposite of what plain
        // alpha stacking does.
        // BLENDING DEPENDS ON WHAT IS BEING DRAWN (§11).
        //
        // The procedural sheets are dim noise, and additive stacking made
        // overlapping gaps brighten, which is how golden cloud lit from above
        // behaves. E04 is not dim: 48.26% of it is fully opaque at a mean
        // #FAE361. Added together, three layers of that saturate to white and
        // the painted shadows disappear -- the "excessive alpha clipping" and
        // white-halo failure §7 lists.
        //
        // So production artwork blends normally on every layer and the
        // procedural placeholder keeps the additive behaviour it was tuned
        // for. Switching on the artwork rather than on a config flag means
        // the placeholder comparison still looks like the placeholder did.
        blending: production !== null || index === 0 ? NormalBlending : AdditiveBlending,
      });
      material.name = `cloud-sheet-${index}`;

      const mesh = new Mesh(geometry, material);
      mesh.rotation.x = -Math.PI / 2;
      mesh.name = `cloud-sheet-${index}`;
      // Drawn after the opaque road and before nothing: the sheets are
      // transparent and must not write depth, or the road beneath a gap would
      // be culled.
      mesh.renderOrder = 10 + index;
      mesh.frustumCulled = false;
      this.root.add(mesh);

      const angle = (index / this.layerCount) * Math.PI * 2 + 0.6;
      const speed = this.config.driftMetresPerSecond / (1 + index * 0.5);
      this.sheets.push({
        mesh,
        material,
        texture,
        depthMetres: index * config.layerSpacingMetres,
        driftX: Math.cos(angle) * speed,
        driftZ: Math.sin(angle) * speed,
        tileMetres,
      });
    }
  }

  get stats(): CloudLayerStats {
    // RGBA plus the mipmap chain, which converges to 4/3 of the base level.
    const bytesPerSheet = this.texturePixels * this.texturePixels * 4 * (4 / 3);
    return {
      sheetCount: this.sheets.length,
      texturePixels: this.texturePixels,
      triangles: this.sheets.length * 2,
      textureBytes: Math.round(bytesPerSheet * this.sheets.length),
    };
  }

  /**
   * Positions and drifts the sheets.
   *
   * @param cloudSurfaceY  the cloud top, in the renderer's anchor-frame
   *                       coordinates — the same value the fog uses, so the
   *                       sheets and the fog always agree about where the
   *                       cloud is.
   * @param cameraX,cameraZ the camera's horizontal position, which the sheets
   *                       follow so the ocean has no edge.
   *
   * Drift is applied to the TEXTURE OFFSET rather than to the mesh, because a
   * moving mesh would eventually need rebasing and a texture offset never
   * does. It also means drift is unaffected by a floating-origin rebase: the
   * offset is in tile space, which the origin does not touch.
   */
  update(cloudSurfaceY: number, cameraX: number, cameraZ: number, deltaSeconds: number): void {
    if (Number.isFinite(deltaSeconds) && deltaSeconds > 0) {
      this.elapsedSeconds += deltaSeconds;
    }
    for (const sheet of this.sheets) {
      sheet.mesh.position.set(cameraX, cloudSurfaceY - sheet.depthMetres, cameraZ);
      const offsetX = (this.elapsedSeconds * sheet.driftX) / sheet.tileMetres;
      const offsetZ = (this.elapsedSeconds * sheet.driftZ) / sheet.tileMetres;
      // The sheets follow the camera, so the texture must be offset by the
      // camera's position too or the clouds would slide with the player and
      // the ocean would look painted on the lens.
      sheet.texture.offset.set(
        offsetX + cameraX / sheet.tileMetres,
        offsetZ - cameraZ / sheet.tileMetres,
      );
    }
  }

  /** Which texture the sheets are drawing: the delivery or the placeholder. */
  get textureSource(): 'production' | 'placeholder' {
    return this.productionTexture === null ? 'placeholder' : 'production';
  }

  dispose(): void {
    for (const sheet of this.sheets) {
      sheet.material.dispose();
      sheet.texture.dispose();
    }
    // One shared geometry across every sheet.
    this.sheets[0]?.mesh.geometry.dispose();
    this.sheets.length = 0;
  }
}
