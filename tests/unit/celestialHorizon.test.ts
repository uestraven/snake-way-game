/**
 * M1.4-E05-D §15 — the celestial horizon band, without a browser.
 *
 * What is testable here is the configuration contract and the uniform
 * plumbing: that degrees reach the shader as radians, that `enabled` gates
 * compositing independently of whether a texture is loaded, that a rebuild
 * cannot lose the installed artwork, and that disposal releases what it
 * allocated.
 *
 * What is NOT testable here is whether the band LOOKS right, or whether it is
 * the right way up. That needed a rendered frame, and the orientation default
 * was decided from one — see the milestone notes. A test asserting the flip
 * flag against my reasoning would have asserted the wrong value, because my
 * reasoning was wrong.
 */

import { describe, expect, it } from 'vitest';
import { ClampToEdgeWrapping, RepeatWrapping, SRGBColorSpace, Texture } from 'three';
import { SkyDome } from '../../src/rendering/SkyDome.js';
import {
  cloneConfig,
  DEFAULT_CONFIG,
  SKY_PALETTE_ANIME,
  SKY_PALETTE_APPROVED,
  withGraphicsPreset,
} from '../../src/config/GameConfig.js';

const SKY = DEFAULT_CONFIG.visual.sky;

function fakeOverlay(): Texture {
  // A stand-in for the delivered file, configured the way the loader
  // configures it from the manifest's `repeat-horizontal` tiling. The point is
  // the wrapping and colour space, not the pixels.
  const texture = new Texture();
  texture.image = { width: 2048, height: 512 };
  texture.colorSpace = SRGBColorSpace;
  texture.wrapS = RepeatWrapping;
  texture.wrapT = ClampToEdgeWrapping;
  texture.generateMipmaps = true;
  return texture;
}

describe('E05 configuration defaults', () => {
  it('ships DISABLED, opaque, and placed below the horizon', () => {
    const horizon = SKY.horizon;
    // Disabled since M1.4-E05-F: the revised four-stop sky palette supplies
    // the luminous horizon E05 was brought in for, and E05 over it reads as a
    // grey-olive dulling (370-C) or as nothing at all (370-D). The artwork is
    // retained and one click away; it is not in the recommendation.
    expect(horizon.enabled).toBe(false);
    expect(horizon.opacity).toBe(1);
    // Below the eye line on purpose: §7 forbids an elevated wall of cloud,
    // and a bank centred on the horizon reads as exactly that.
    expect(horizon.centreElevationDegrees).toBeLessThan(0);
    expect(horizon.extentDegrees).toBeGreaterThan(0);
    // §6: begin with a single repetition around the azimuth.
    expect(horizon.azimuthRepeats).toBe(1);
    // The artwork's own alpha ramps are authoritative unless a developer
    // overrides them.
    expect(horizon.upperFade).toBe(0);
    expect(horizon.lowerFade).toBe(0);
  });

  it('keeps the band clear of the direct downward view', () => {
    // §7: the corrected golden nadir must stay authoritative beneath the
    // cloud ocean. The band's lower edge must therefore stop well short of
    // the nadir at -90 degrees.
    const { centreElevationDegrees, extentDegrees } = SKY.horizon;
    const lowerEdge = centreElevationDegrees - extentDegrees / 2;
    expect(lowerEdge).toBeGreaterThan(-45);
    // And its upper edge must leave the lavender zenith alone.
    const upperEdge = centreElevationDegrees + extentDegrees / 2;
    expect(upperEdge).toBeLessThan(45);
  });

  it('is deep-copied by cloneConfig', () => {
    // The developer panel mutates a clone. If `horizon` were shared by
    // reference, a panel change would reach into the baseline that the
    // "restore defaults" button reads from, and the comparison baseline §10
    // requires would silently drift.
    const clone = cloneConfig(DEFAULT_CONFIG);
    expect(clone.visual.sky.horizon).not.toBe(DEFAULT_CONFIG.visual.sky.horizon);
    expect(clone.visual.sky.horizon).toEqual(DEFAULT_CONFIG.visual.sky.horizon);
  });
});

describe('E05 uniform plumbing', () => {
  it('reports nothing installed before a texture arrives', () => {
    const dome = new SkyDome(SKY);
    const d = dome.horizonDiagnostics;
    expect(d.textureInstalled).toBe(false);
    // ENABLED IN CONFIG BUT NOT COMPOSITING. The distinction is the whole
    // reason the diagnostic reports the shader rather than the config: a
    // readout that showed `enabled` here would claim an integration that is
    // not happening, which is the dishonesty ADR-0030 removed from
    // `skyDomeVisible`.
    expect(d.compositing).toBe(false);
    dome.dispose();
  });

  it('converts degrees to radians on the way to the shader', () => {
    const dome = new SkyDome(SKY);
    dome.applyHorizonConfig({
      ...SKY.horizon,
      centreElevationDegrees: -12,
      extentDegrees: 30,
    });
    const d = dome.horizonDiagnostics;
    // The diagnostic converts back, so a round trip proves both directions.
    // Six decimal places: this is pure arithmetic, so any tolerance beyond
    // float representation would be hiding a real conversion error.
    expect(d.centreElevationDegrees).toBeCloseTo(-12, 6);
    expect(d.extentDegrees).toBeCloseTo(30, 6);
    dome.dispose();
  });

  it('composites only when a texture is installed AND enabled', () => {
    const dome = new SkyDome(SKY);
    const texture = fakeOverlay();

    dome.setHorizonOverlay(texture);
    dome.applyHorizonConfig({ ...SKY.horizon, enabled: true });
    expect(dome.horizonDiagnostics.compositing).toBe(true);
    expect(dome.hasHorizonOverlay).toBe(true);

    dome.applyHorizonConfig({ ...SKY.horizon, enabled: false });
    expect(dome.horizonDiagnostics.compositing).toBe(false);
    // THE TEXTURE STAYS LOADED. Disabling the band must not unload the
    // artwork, or the A/B comparison §10 asks for would need a fetch to undo
    // and nobody would use it.
    expect(dome.horizonDiagnostics.textureInstalled).toBe(true);
    expect(dome.horizonDiagnostics.textureWidth).toBe(2048);

    dome.applyHorizonConfig({ ...SKY.horizon, enabled: true });
    expect(dome.horizonDiagnostics.compositing).toBe(true);

    texture.dispose();
    dome.dispose();
  });

  it('reports the texture configuration the loader applied', () => {
    const dome = new SkyDome(SKY);
    const texture = fakeOverlay();
    dome.setHorizonOverlay(texture);
    const d = dome.horizonDiagnostics;
    expect(d.textureWidth).toBe(2048);
    expect(d.textureHeight).toBe(512);
    expect(d.colourSpace).toBe(SRGBColorSpace);
    // HORIZONTAL WRAP, VERTICAL CLAMP. Repeat on S is what makes the band
    // wrap around the azimuth; ClampToEdge on T is what makes sampling
    // outside the band yield the texture's own fully transparent edge rows
    // rather than wrapping the golden bottom round to the top.
    expect(d.wrapS).toBe(RepeatWrapping);
    expect(d.wrapT).toBe(ClampToEdgeWrapping);
    expect(d.mipmaps).toBe(true);
    texture.dispose();
    dome.dispose();
  });

  it('survives a configuration rebuild without losing the artwork', () => {
    const dome = new SkyDome(SKY);
    const texture = fakeOverlay();
    dome.setHorizonOverlay(texture);
    // A gradient change, as a graphics preset or a lighting change produces.
    dome.applyConfig({ ...SKY, zenithColour: 0x112233 });
    // `enabled` passed explicitly: the shipped default is now false, and this
    // test is about the TEXTURE surviving a rebuild, not about the default.
    dome.applyHorizonConfig({ ...SKY.horizon, enabled: true });
    expect(dome.horizonDiagnostics.textureInstalled).toBe(true);
    expect(dome.horizonDiagnostics.compositing).toBe(true);
    texture.dispose();
    dome.dispose();
  });

  it('removes the band when the texture is removed', () => {
    const dome = new SkyDome(SKY);
    const texture = fakeOverlay();
    dome.setHorizonOverlay(texture);
    dome.setHorizonOverlay(null);
    expect(dome.horizonDiagnostics.textureInstalled).toBe(false);
    expect(dome.horizonDiagnostics.compositing).toBe(false);
    texture.dispose();
    dome.dispose();
  });

  it('carries every §10 control through to the shader', () => {
    const dome = new SkyDome(SKY);
    dome.applyHorizonConfig({
      enabled: true,
      opacity: 0.4,
      centreElevationDegrees: -9,
      extentDegrees: 18,
      azimuthRepeats: 3,
      azimuthOffset: 0.25,
      upperFade: 0.15,
      lowerFade: 0.3,
      flipVertical: false,
    });
    const d = dome.horizonDiagnostics;
    expect(d.opacity).toBeCloseTo(0.4, 6);
    expect(d.centreElevationDegrees).toBeCloseTo(-9, 6);
    expect(d.extentDegrees).toBeCloseTo(18, 6);
    expect(d.azimuthRepeats).toBe(3);
    expect(d.azimuthOffset).toBeCloseTo(0.25, 6);
    expect(d.upperFade).toBeCloseTo(0.15, 6);
    expect(d.lowerFade).toBeCloseTo(0.3, 6);
    expect(d.flipVertical).toBe(false);
    dome.applyHorizonConfig({ ...SKY.horizon, flipVertical: true });
    expect(dome.horizonDiagnostics.flipVertical).toBe(true);
    dome.dispose();
  });
});

describe('E05 clipping and far-plane compatibility (§9)', () => {
  it('adds no geometry, so ADR-0030 cannot be reintroduced', () => {
    // The band lives in the EXISTING dome's fragment shader. The dome's
    // radius is therefore the only thing that has to clear the far plane, and
    // it is unchanged by E05 -- which is the whole argument for this
    // architecture over an atmospheric band mesh.
    const dome = new SkyDome(SKY);
    expect(dome.radiusMetres).toBe(SKY.domeRadiusMetres);
    expect(dome.radiusMetres).toBeLessThan(DEFAULT_CONFIG.camera.farPlaneMetres);
    // 25% of clearance, so no field-of-view or rounding change can clip it.
    expect(dome.radiusMetres / DEFAULT_CONFIG.camera.farPlaneMetres).toBeLessThan(0.8);
    const texture = fakeOverlay();
    dome.setHorizonOverlay(texture);
    // Installing E05 does not change it.
    expect(dome.radiusMetres).toBe(SKY.domeRadiusMetres);
    texture.dispose();
    dome.dispose();
  });

  it('keeps the dome first in the render order and out of the depth buffer', () => {
    const dome = new SkyDome(SKY);
    expect(dome.mesh.renderOrder).toBeLessThan(0);
    expect(dome.mesh.frustumCulled).toBe(false);
    dome.dispose();
  });
});

describe('E05 graphics preset compatibility (§15)', () => {
  it('survives a preset change unchanged, at every preset', () => {
    // The band is a SKY setting, not a graphics setting, so a preset change
    // must not silently drop or alter it. `withGraphicsPreset` replaces
    // `graphics` only; this asserts that against the whole horizon object, so
    // a field added to one path and not the other cannot slip through.
    for (const preset of ['low', 'medium', 'high'] as const) {
      const config = withGraphicsPreset(DEFAULT_CONFIG, preset);
      expect(config.visual.sky.horizon, preset).toEqual(DEFAULT_CONFIG.visual.sky.horizon);
      // And the dome still clears that preset's far plane, which is the §9
      // check applied per preset rather than once.
      expect(config.visual.sky.domeRadiusMetres, preset).toBeLessThan(config.camera.farPlaneMetres);
    }
  });

  it('builds a working dome from every preset configuration', () => {
    for (const preset of ['low', 'medium', 'high'] as const) {
      const config = withGraphicsPreset(DEFAULT_CONFIG, preset);
      const dome = new SkyDome(config.visual.sky);
      const texture = fakeOverlay();
      dome.setHorizonOverlay(texture);
      dome.applyHorizonConfig({ ...config.visual.sky.horizon, enabled: true });
      expect(dome.horizonDiagnostics.compositing, preset).toBe(true);
      expect(dome.radiusMetres, preset).toBe(config.visual.sky.domeRadiusMetres);
      texture.dispose();
      dome.dispose();
    }
  });
});

describe('M1.4-E05-R output colour-space encoding', () => {
  it('is on by default', () => {
    // The root cause of the muddy horizon band. See the note in SkyDome's
    // fragment shader: this is a raw ShaderMaterial, so three.js injects no
    // linear-to-sRGB transfer function into it, while the colours and the
    // sRGB-tagged texture feeding it are both in linear space.
    expect(SKY.encodeOutputColourSpace).toBe(true);
  });

  it('is reported by the diagnostic and switchable', () => {
    const dome = new SkyDome(SKY);
    expect(dome.horizonDiagnostics.encodeOutput).toBe(true);
    dome.applyConfig({ ...SKY, encodeOutputColourSpace: false });
    expect(dome.horizonDiagnostics.encodeOutput).toBe(false);
    dome.applyConfig({ ...SKY, encodeOutputColourSpace: true });
    expect(dome.horizonDiagnostics.encodeOutput).toBe(true);
    dome.dispose();
  });

  it('is present at every graphics preset', () => {
    for (const preset of ['low', 'medium', 'high'] as const) {
      const config = withGraphicsPreset(DEFAULT_CONFIG, preset);
      expect(config.visual.sky.encodeOutputColourSpace, preset).toBe(true);
    }
  });
});

describe('M1.4-E05-F revised sky palette', () => {
  it('ships the anime palette, with every stop inside the camera view', () => {
    // §4's requirement that "the ordinary third-person camera actually
    // reveals the intended violet sky". The running camera shows roughly the
    // lowest 15 degrees of elevation, so a stop above that is configured but
    // never seen. This is the assertion that catches a palette whose colours
    // are right and whose placement makes them invisible.
    const sky = DEFAULT_CONFIG.visual.sky;
    expect(sky.zenithColour).toBe(SKY_PALETTE_ANIME.zenithColour);
    expect(sky.zenithElevationDegrees).toBeLessThanOrEqual(20);
    expect(sky.midElevationDegrees).toBeLessThan(sky.zenithElevationDegrees);
    expect(sky.lowerElevationDegrees).toBeLessThan(sky.midElevationDegrees);
    expect(sky.lowerElevationDegrees).toBeGreaterThan(0);
  });

  it('keeps the stops monotonically ordered in both palettes', () => {
    for (const [name, palette] of [
      ['anime', SKY_PALETTE_ANIME],
      ['approved', SKY_PALETTE_APPROVED],
    ] as const) {
      expect(palette.lowerElevationDegrees, name).toBeGreaterThan(0);
      expect(palette.midElevationDegrees, name).toBeGreaterThan(palette.lowerElevationDegrees);
      expect(palette.zenithElevationDegrees, name).toBeGreaterThan(palette.midElevationDegrees);
    }
  });

  it('does not promote E05 into the recommended composition', () => {
    // §5: the revised sky alone produced the strongest anime fidelity, so the
    // artwork is retained but not enabled. Screenshots 370-B/C/D.
    expect(DEFAULT_CONFIG.visual.sky.horizon.enabled).toBe(false);
  });

  it('leaves the approved cloud configuration untouched', () => {
    // §3: the Golden Sea is frozen. These are the owner-selected values from
    // M1.4-D2-O, asserted here so a sky change cannot quietly disturb them.
    const clouds = DEFAULT_CONFIG.visual.proceduralClouds;
    expect(clouds.footprintScale).toBeCloseTo(1.3, 6);
    expect(clouds.populationMultiplier).toBeCloseTo(2, 6);
    expect(clouds.lowerFormationsPerCell).toBe(3);
    expect(clouds.lowerVerticalOffsetMetres).toBeCloseTo(-200, 6);
    expect(clouds.cullingEnabled).toBe(true);
  });
});
