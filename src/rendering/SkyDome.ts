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
import type { CelestialHorizonConfig, SkyRenderConfig } from '../config/GameConfig.js';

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
  uniform vec3 uMid;
  uniform vec3 uLower;
  uniform vec3 uHorizon;
  uniform float uMidElevation;
  uniform float uLowerElevation;
  uniform float uZenithElevation;
  uniform vec3 uCloudGlow;
  uniform float uHorizonExponent;
  uniform float uGlowSpread;
  uniform float uOverlayStrength;
  uniform sampler2D uOverlay;
  uniform bool uHasOverlay;
  uniform float uHorizonCentre;
  uniform float uHorizonExtent;
  uniform float uHorizonRepeats;
  uniform float uHorizonAzimuth;
  uniform float uHorizonUpperFade;
  uniform float uHorizonLowerFade;
  uniform float uHorizonFlip;
  uniform float uEncodeOutput;

  varying vec3 vDirection;

  void main() {
    vec3 direction = normalize(vDirection);
    // 0 at the horizon, 1 at the zenith, 1 at the nadir.
    float height = direction.y;
    float up = clamp(height, 0.0, 1.0);

    // FOUR-STOP GRADIENT, KEYED TO ELEVATION IN DEGREES (M1.4-E05-F).
    //
    // The previous form was a single pow() blend from zenith to horizon over
    // the whole hemisphere. Two problems with that for anime parity:
    //
    //  1. it has two colours, and the reference has four distinct regions --
    //     saturated violet above, a violet-to-pink transition, pink-lavender,
    //     then a luminous near-white pink at the horizon;
    //  2. it spread them over 90 degrees of elevation, and THE GAMEPLAY
    //     CAMERA ONLY SHOWS ABOUT 15. Measured from the rendered frame: the
    //     horizon sits near y=290 of 900 at a 45 degree vertical field of
    //     view, so the top of the screen is roughly +14.5 degrees. A stop
    //     placed at the zenith is therefore never seen while running, which
    //     is exactly the failure the brief warns about -- the intended violet
    //     existing in the config but not in the player's view.
    //
    // So the stops are positioned in DEGREES OF ELEVATION, inside the band
    // the third-person camera actually reveals, and smoothstep between them
    // keeps the gradient continuous rather than banded.
    float elevationDegrees = degrees(asin(clamp(height, -1.0, 1.0)));
    vec3 colour = uHorizon;
    colour = mix(colour, uLower, smoothstep(0.0, uLowerElevation, elevationDegrees));
    colour = mix(colour, uMid, smoothstep(uLowerElevation, uMidElevation, elevationDegrees));
    colour = mix(
      colour,
      uZenith,
      smoothstep(uMidElevation, uZenithElevation, elevationDegrees)
    );

    // Golden light reflected up off the cloud ocean. Strongest just below the
    // horizon and fading upward, which is what "golden reflected cloud
    // illumination" means physically: the clouds are below the viewer.
    float glow = smoothstep(uGlowSpread, -uGlowSpread, height);
    colour = mix(colour, uCloudGlow, glow * 0.85);

    if (uHasOverlay) {
      // E05 celestial horizon (M1.4-E05-D).
      //
      // Sampled by AZIMUTH so it wraps around the full 360 degrees, and by
      // ELEVATION ANGLE so a given angular extent subtends the same angle
      // wherever the band is placed. The previous mapping used height*2+0.5
      // -- direction.y directly -- which is cheaper and compresses the
      // band toward the horizon, i.e. distorts it worst exactly where §6
      // forbids distortion. asin() costs one transcendental per fragment and
      // removes that.
      float azimuth = atan(direction.z, direction.x) / 6.2831853 + 0.5;
      azimuth = azimuth * uHorizonRepeats + uHorizonAzimuth;

      float elevation = asin(clamp(direction.y, -1.0, 1.0));
      // 0 at the band's bottom edge, 1 at its top.
      float band = (elevation - uHorizonCentre) / max(1e-4, uHorizonExtent) + 0.5;

      // Outside the band there is nothing to composite. The texture's own top
      // and bottom rows are fully transparent and it is loaded with
      // ClampToEdge on T, so sampling outside already yields alpha 0 -- but
      // discarding explicitly keeps the fades below from reaching for samples
      // that do not exist and makes the intent legible.
      if (band > -0.001 && band < 1.001) {
        float v = uHorizonFlip > 0.5 ? 1.0 - band : band;
        vec4 painted = texture2D(uOverlay, vec2(azimuth, v));

        // OPTIONAL extra fades, zero by default. The artwork's own alpha
        // ramps are authoritative; these exist because §10 asks for the
        // controls, and any non-zero value narrows what was painted.
        float fade = 1.0;
        if (uHorizonLowerFade > 0.0) {
          fade *= smoothstep(0.0, uHorizonLowerFade, band);
        }
        if (uHorizonUpperFade > 0.0) {
          fade *= smoothstep(0.0, uHorizonUpperFade, 1.0 - band);
        }

        // Straight (non-premultiplied) alpha, which the delivered texture is:
        // 627,424 of its pixels have a colour channel greater than their
        // alpha, which is impossible under premultiplication. So the RGB is
        // used as-is and mix() does the compositing. Premultiplying here, or
        // dividing by alpha, would both be wrong.
        //
        // The sky shader writes a colour that three.js then converts to the
        // output colour space once, and the texture is tagged SRGBColorSpace
        // so the sampler decodes it once. Neither conversion is repeated here.
        colour = mix(colour, painted.rgb, clamp(painted.a * uOverlayStrength * fade, 0.0, 1.0));
      }
    }

    // OUTPUT COLOUR-SPACE ENCODING (M1.4-E05-R).
    //
    // This shader is a raw ShaderMaterial with no colorspace_fragment
    // include, so three.js injects no linear-to-sRGB conversion into it --
    // unlike every built-in material. Meanwhile Color.setHex converts the
    // configured colours INTO linear working space, and an sRGB-tagged
    // texture is decoded to linear by the sampler.
    // So linear values were being written straight to an sRGB framebuffer and
    // read back as if they were already sRGB: everything in the dome rendered
    // darker and more saturated than it was authored.
    //
    // MEASURED: the zenith rendered (148,91,130) against its authored
    // A88BC0 = (168,139,192), with green hit hardest -- the signature of a
    // missing transfer function rather than of a wrong colour.
    //
    // It matters most for E05 and least for the clouds, which is exactly why
    // the band looked muddy while the cloud field looked fine. The gap
    // between linear and sRGB is widest in the mid-tones: a 0.5 sRGB value
    // becomes 0.214 linear, a 2.3x darkening. E05's visible rows are its
    // lavender-to-gold transition -- mid-tones -- while the clouds are
    // near-white highlights where the two curves nearly meet.
    //
    // Switchable rather than unconditional, because turning it on changes the
    // approved sky's appearance (toward what was authored) and that is the
    // owner's call, not mine.
    // NOT named "output": that is a reserved word in GLSL ES 3.0, and using
    // it failed compilation silently. The dome then drew nothing and the flat
    // scene.background showed through -- a uniform lavender with no
    // gradient at all, which is indistinguishable at a glance from "the
    // encoding made the sky flat" and is how this nearly got misdiagnosed as
    // the encoding being wrong.
    vec3 encoded = colour;
    if (uEncodeOutput > 0.5) {
      vec3 low = encoded * 12.92;
      vec3 high = 1.055 * pow(max(encoded, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055;
      encoded = mix(high, low, step(encoded, vec3(0.0031308)));
    }
    gl_FragColor = vec4(encoded, 1.0);
  }
`;

export class SkyDome {
  readonly mesh: Mesh;
  private readonly material: ShaderMaterial;
  private readonly geometry: SphereGeometry;
  /**
   * The installed E05 texture, held separately from `uHasOverlay`.
   *
   * The uniform means "composite it this frame" and the developer panel
   * toggles that; this field means "it is loaded". Conflating them would make
   * disabling the band unload the artwork, so re-enabling it would need a
   * fetch -- and the comparison §10 asks for has to be instant to be useful.
   */
  private overlayTexture: Texture | null = null;
  private horizonEnabled = true;

  constructor(config: SkyRenderConfig) {
    this.horizonEnabled = config.horizon.enabled;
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
        uMid: { value: new Color(config.midColour) },
        uLower: { value: new Color(config.lowerColour) },
        uHorizon: { value: new Color(config.horizonColour) },
        uMidElevation: { value: config.midElevationDegrees },
        uLowerElevation: { value: config.lowerElevationDegrees },
        uZenithElevation: { value: config.zenithElevationDegrees },
        uCloudGlow: { value: new Color(config.cloudGlowColour) },
        uHorizonExponent: { value: config.horizonExponent },
        uGlowSpread: { value: config.glowSpread },
        uOverlay: { value: null },
        uHasOverlay: { value: false },
        uOverlayStrength: { value: config.horizon.opacity },
        uHorizonCentre: { value: (config.horizon.centreElevationDegrees * Math.PI) / 180 },
        uHorizonExtent: { value: (config.horizon.extentDegrees * Math.PI) / 180 },
        uHorizonRepeats: { value: config.horizon.azimuthRepeats },
        uHorizonAzimuth: { value: config.horizon.azimuthOffset },
        uHorizonUpperFade: { value: config.horizon.upperFade },
        uHorizonLowerFade: { value: config.horizon.lowerFade },
        uHorizonFlip: { value: config.horizon.flipVertical ? 1 : 0 },
        uEncodeOutput: { value: config.encodeOutputColourSpace ? 1 : 0 },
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
  setHorizonOverlay(texture: Texture | null, strength?: number): void {
    this.overlayTexture = texture;
    const overlay = this.material.uniforms['uOverlay'];
    const hasOverlay = this.material.uniforms['uHasOverlay'];
    const overlayStrength = this.material.uniforms['uOverlayStrength'];
    if (overlay !== undefined) {
      overlay.value = texture;
    }
    if (hasOverlay !== undefined) {
      hasOverlay.value = texture !== null && this.horizonEnabled;
    }
    if (overlayStrength !== undefined && strength !== undefined) {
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

  /** Applies the E05 band parameters. Degrees in, radians to the shader. */
  applyHorizonConfig(horizon: CelestialHorizonConfig): void {
    const u = this.material.uniforms;
    const set = (name: string, value: number): void => {
      const uniform = u[name];
      if (uniform !== undefined) {
        uniform.value = value;
      }
    };
    set('uOverlayStrength', horizon.opacity);
    set('uHorizonCentre', (horizon.centreElevationDegrees * Math.PI) / 180);
    set('uHorizonExtent', (horizon.extentDegrees * Math.PI) / 180);
    set('uHorizonRepeats', horizon.azimuthRepeats);
    set('uHorizonAzimuth', horizon.azimuthOffset);
    set('uHorizonUpperFade', horizon.upperFade);
    set('uHorizonLowerFade', horizon.lowerFade);
    set('uHorizonFlip', horizon.flipVertical ? 1 : 0);
    this.horizonEnabled = horizon.enabled;
    // `enabled` gates the WHOLE band, including a texture that is already
    // installed, so the pre-E05 environment is reachable without unloading
    // anything (§10's comparison baseline).
    const hasOverlay = u['uHasOverlay'];
    if (hasOverlay !== undefined) {
      hasOverlay.value = horizon.enabled && this.overlayTexture !== null;
    }
  }

  /** What the shader is actually compositing. Developer diagnostic. */
  get horizonDiagnostics(): {
    readonly textureInstalled: boolean;
    readonly compositing: boolean;
    readonly opacity: number;
    readonly centreElevationDegrees: number;
    readonly extentDegrees: number;
    readonly azimuthRepeats: number;
    readonly azimuthOffset: number;
    readonly upperFade: number;
    readonly lowerFade: number;
    readonly flipVertical: boolean;
    readonly textureWidth: number;
    readonly textureHeight: number;
    readonly colourSpace: string;
    readonly wrapS: number;
    readonly wrapT: number;
    readonly mipmaps: boolean;
    readonly anisotropy: number;
    readonly encodeOutput: boolean;
  } {
    const u = this.material.uniforms;
    const texture = this.overlayTexture;
    const image = texture?.image as { width?: number; height?: number } | undefined;
    const radians = (name: string): number => ((u[name]?.value as number) ?? 0) * (180 / Math.PI);
    return {
      textureInstalled: texture !== null,
      compositing: u['uHasOverlay']?.value === true,
      opacity: (u['uOverlayStrength']?.value as number) ?? 0,
      centreElevationDegrees: radians('uHorizonCentre'),
      extentDegrees: radians('uHorizonExtent'),
      azimuthRepeats: (u['uHorizonRepeats']?.value as number) ?? 0,
      azimuthOffset: (u['uHorizonAzimuth']?.value as number) ?? 0,
      upperFade: (u['uHorizonUpperFade']?.value as number) ?? 0,
      lowerFade: (u['uHorizonLowerFade']?.value as number) ?? 0,
      flipVertical: ((u['uHorizonFlip']?.value as number) ?? 0) > 0.5,
      textureWidth: image?.width ?? 0,
      textureHeight: image?.height ?? 0,
      colourSpace: texture?.colorSpace ?? 'none',
      wrapS: texture?.wrapS ?? 0,
      wrapT: texture?.wrapT ?? 0,
      mipmaps: texture?.generateMipmaps ?? false,
      anisotropy: texture?.anisotropy ?? 0,
      encodeOutput: ((u['uEncodeOutput']?.value as number) ?? 0) > 0.5,
    };
  }

  applyConfig(config: SkyRenderConfig): void {
    const uniforms = this.material.uniforms;
    const encode = uniforms['uEncodeOutput'];
    if (encode !== undefined) {
      encode.value = config.encodeOutputColourSpace ? 1 : 0;
    }
    (uniforms['uZenith']?.value as Color | undefined)?.setHex(config.zenithColour);
    (uniforms['uMid']?.value as Color | undefined)?.setHex(config.midColour);
    (uniforms['uLower']?.value as Color | undefined)?.setHex(config.lowerColour);
    (uniforms['uHorizon']?.value as Color | undefined)?.setHex(config.horizonColour);
    for (const [name, value] of [
      ['uMidElevation', config.midElevationDegrees],
      ['uLowerElevation', config.lowerElevationDegrees],
      ['uZenithElevation', config.zenithElevationDegrees],
    ] as const) {
      const uniform = uniforms[name];
      if (uniform !== undefined) {
        uniform.value = value;
      }
    }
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
