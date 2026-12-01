/**
 * The Other World sky (M1.4-A section 8).
 *
 * Lavender at the zenith, warm pink at the horizon, and a golden band low down
 * where the cloud ocean throws light back up. Section 8's requirement list,
 * in order: lavender upper sky, warm pink horizon, golden reflected cloud
 * illumination, gradual spatial variation, and stability under floating-origin
 * rebasing.
 *
 * ## Shader, painted texture, or both
 *
 * Section 8 asks for the evaluation, so here it is.
 *
 * A **painted sky texture** on a dome is how a 1990s anime background would
 * have been done, and it is what the art agent is best at. Against it: a
 * single equirectangular sky large enough not to look blurry at this field of
 * view is 4096x2048 — about 8 MB before compression, on a bundle currently
 * under 1.5 MB — and it bakes in a fixed horizon height, which is wrong
 * because the player flies.
 *
 * A **gradient shader** costs nothing to download, is sharp at every field of
 * view, and can respond to altitude. Against it: a gradient cannot have
 * painted cloud banks or a horizon silhouette, and those are exactly what
 * would make the sky look like Dragon Ball Z rather than like a gradient.
 *
 * **Chosen: both, in layers.** The shader is the base — authored here, cheap,
 * always correct — and the specification asks the art agent for an *overlay*:
 * a transparent, horizontally tiling band of painted distant cloud for the
 * horizon only, at 2048x512. That is 1/16 the pixels of a full sky, it does
 * not bake the zenith, and it tiles, so it cannot be caught out by the camera
 * turning. The overlay slot exists in this class and is empty until the art
 * agent delivers; it is registered in the manifest as `missing`, not
 * substituted.
 *
 * ## Rebase stability, which is the part that could silently break
 *
 * The world origin moves under the scene whenever the floating origin rebases.
 * Anything positioned in world coordinates would jump. The dome is immune for
 * two separate reasons, and either alone would be enough:
 *
 *  1. its position is set to the camera's position every frame, so it is
 *     always centred on the viewer and has no world position of its own;
 *  2. the shader colours by the fragment's direction from the dome's centre,
 *     normalised — a direction is unchanged by any translation.
 *
 * The browser test asserts the sky is stable across a rebase by sampling the
 * rendered pixels before and after one.
 */

import {
  BackSide,
  Color,
  Mesh,
  ShaderMaterial,
  SphereGeometry,
  type Camera,
  type Texture,
} from 'three';
import type { SkyRenderConfig } from '../config/GameConfig.js';

const VERTEX_SHADER = /* glsl */ `
  varying vec3 vDirection;
  void main() {
    // The dome is centred on the camera, so the local position IS the view
    // direction. Deliberately not using the world position: that would make
    // the sky translate with the origin and shear on a rebase.
    vDirection = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  precision mediump float;

  uniform vec3 uZenith;
  uniform vec3 uHorizon;
  uniform vec3 uCloudGlow;
  uniform float uHorizonExponent;
  uniform float uGlowSpread;
  uniform float uOverlayStrength;
  uniform sampler2D uOverlay;
  uniform bool uHasOverlay;

  varying vec3 vDirection;

  void main() {
    vec3 direction = normalize(vDirection);
    // 0 at the horizon, 1 at the zenith, 1 at the nadir.
    float height = direction.y;
    float up = clamp(height, 0.0, 1.0);

    // Zenith to horizon, with the falloff concentrated near the horizon so
    // most of the visible sky is lavender and the pink is a band rather than
    // half the screen.
    float t = pow(1.0 - up, uHorizonExponent);
    vec3 colour = mix(uZenith, uHorizon, t);

    // Golden light reflected up off the cloud ocean. Strongest just below the
    // horizon and fading upward, which is what "golden reflected cloud
    // illumination" means physically: the clouds are below the viewer.
    float glow = smoothstep(uGlowSpread, -uGlowSpread, height);
    colour = mix(colour, uCloudGlow, glow * 0.85);

    if (uHasOverlay) {
      // Painted horizon band, when the art agent supplies one. Sampled by
      // azimuth so it tiles horizontally, and by height so it occupies only
      // the horizon band.
      float azimuth = atan(direction.z, direction.x) / 6.2831853 + 0.5;
      float band = clamp(height * 2.0 + 0.5, 0.0, 1.0);
      vec4 painted = texture2D(uOverlay, vec2(azimuth, band));
      colour = mix(colour, painted.rgb, painted.a * uOverlayStrength);
    }

    gl_FragColor = vec4(colour, 1.0);
  }
`;

export class SkyDome {
  readonly mesh: Mesh;
  private readonly material: ShaderMaterial;
  private readonly geometry: SphereGeometry;

  constructor(config: SkyRenderConfig) {
    // Low segment counts: it is a smooth gradient, so tessellation buys
    // nothing, and this geometry is drawn every frame forever.
    this.geometry = new SphereGeometry(config.domeRadiusMetres, 24, 16);
    this.material = new ShaderMaterial({
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
      side: BackSide,
      depthWrite: false,
      // The sky is infinitely far away; it must lose to everything. Depth
      // testing is disabled and render order forces it first, which is
      // cheaper and more reliable than trying to keep a 9 km dome inside the
      // far plane as the speed-aware camera moves it.
      depthTest: false,
      fog: false,
      uniforms: {
        uZenith: { value: new Color(config.zenithColour) },
        uHorizon: { value: new Color(config.horizonColour) },
        uCloudGlow: { value: new Color(config.cloudGlowColour) },
        uHorizonExponent: { value: config.horizonExponent },
        uGlowSpread: { value: config.glowSpread },
        uOverlay: { value: null },
        uHasOverlay: { value: false },
        uOverlayStrength: { value: 1 },
      },
    });
    this.material.name = 'sky-dome';
    this.mesh = new Mesh(this.geometry, this.material);
    this.mesh.name = 'sky-dome';
    this.mesh.renderOrder = -1000;
    this.mesh.frustumCulled = false;
  }

  /**
   * Installs the art agent's painted horizon band.
   *
   * Null removes it and returns to the pure gradient. There is no procedural
   * stand-in: section 15 forbids substituting placeholder artwork for missing
   * production artwork, and an invented painted horizon is exactly that.
   */
  setHorizonOverlay(texture: Texture | null, strength = 1): void {
    const overlay = this.material.uniforms['uOverlay'];
    const hasOverlay = this.material.uniforms['uHasOverlay'];
    const overlayStrength = this.material.uniforms['uOverlayStrength'];
    if (overlay !== undefined) {
      overlay.value = texture;
    }
    if (hasOverlay !== undefined) {
      hasOverlay.value = texture !== null;
    }
    if (overlayStrength !== undefined) {
      overlayStrength.value = strength;
    }
  }

  /** The dome's radius, so callers can check it against the camera's far plane. */
  get radiusMetres(): number {
    return this.geometry.parameters.radius;
  }

  get hasHorizonOverlay(): boolean {
    return this.material.uniforms['uHasOverlay']?.value === true;
  }

  applyConfig(config: SkyRenderConfig): void {
    const uniforms = this.material.uniforms;
    (uniforms['uZenith']?.value as Color | undefined)?.setHex(config.zenithColour);
    (uniforms['uHorizon']?.value as Color | undefined)?.setHex(config.horizonColour);
    (uniforms['uCloudGlow']?.value as Color | undefined)?.setHex(config.cloudGlowColour);
    const exponent = uniforms['uHorizonExponent'];
    if (exponent !== undefined) {
      exponent.value = config.horizonExponent;
    }
    const spread = uniforms['uGlowSpread'];
    if (spread !== undefined) {
      spread.value = config.glowSpread;
    }
  }

  /** Centres the dome on the camera. The only per-frame work it needs. */
  update(camera: Camera): void {
    this.mesh.position.copy(camera.position);
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
