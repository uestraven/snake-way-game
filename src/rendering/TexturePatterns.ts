/**
 * Procedural technical textures (M1.4-A sections 6 and 7).
 *
 * These exist so the rendering pipeline can be built, calibrated and profiled
 * before any artwork exists, and so a missing production asset has something
 * visibly temporary in its place rather than a silent fallback that could be
 * mistaken for art (section 15).
 *
 * **Nothing in this file is artwork.** The UV pattern is a labelled
 * checkerboard; the surface is flat ivory with imperceptible grain; the scales
 * are outlines; the clouds are noise. R13 reserves artwork for the art agent,
 * and every texture produced here is registered in the manifest as
 * `technical-placeholder` so the distinction is machine-readable.
 *
 * All of them tile seamlessly, which is checked arithmetically in
 * `PatternMath.ts` rather than by eye.
 */

import { CanvasTexture, LinearFilter, RepeatWrapping, SRGBColorSpace, type Texture } from 'three';
import { checkerIndex, periodicFractalNoise, scaleRow, surfaceGrain } from './PatternMath.js';

function createCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = globalThis.document?.createElement('canvas');
  if (canvas === undefined) {
    throw new Error('no DOM available; procedural textures require a canvas');
  }
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function context2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const context = canvas.getContext('2d');
  if (context === null) {
    throw new Error('2D canvas context unavailable; cannot build procedural textures');
  }
  return context;
}

function hexToCss(colour: number): string {
  return `#${(colour & 0xffffff).toString(16).padStart(6, '0')}`;
}

/**
 * Wraps a canvas as a tiling texture.
 *
 * `RepeatWrapping` on both axes is what makes the local-station UV scheme work
 * (see `RoadUv.ts`): V values run 0..250 across a chunk and the sampler does
 * the wrapping. Mipmaps are generated because the road is viewed at a very
 * shallow angle, where an unmipmapped texture aliases into noise.
 */
function tilingTexture(canvas: HTMLCanvasElement, label: string): Texture {
  const texture = new CanvasTexture(canvas);
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.colorSpace = SRGBColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = LinearFilter;
  texture.magFilter = LinearFilter;
  texture.anisotropy = 4;
  texture.name = label;
  return texture;
}

/**
 * The UV validation pattern (section 6).
 *
 * Designed to make four things obvious at a glance: which way U runs (letters
 * across), which way V runs (numbers along), whether a tile is square (the
 * checker cells), and whether a chunk boundary shifts the phase (the heavy
 * border, which should appear exactly once per tile and never doubled).
 */
export function createUvTestPatternTexture(pixels = 256): Texture {
  const canvas = createCanvas(pixels, pixels);
  const context = context2d(canvas);
  const cells = 8;
  const cell = pixels / cells;

  for (let cu = 0; cu < cells; cu += 1) {
    for (let cv = 0; cv < cells; cv += 1) {
      const index = checkerIndex((cu + 0.5) / cells, (cv + 0.5) / cells, cells);
      context.fillStyle = index === 0 ? '#d8cbb0' : '#8d7f66';
      context.fillRect(cu * cell, cv * cell, cell, cell);
    }
  }

  // U runs across in letters, V runs along in numbers.
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.font = `${Math.round(cell * 0.42)}px monospace`;
  for (let cu = 0; cu < cells; cu += 1) {
    for (let cv = 0; cv < cells; cv += 1) {
      context.fillStyle =
        checkerIndex((cu + 0.5) / cells, (cv + 0.5) / cells, cells) === 0 ? '#2a2319' : '#f2ead8';
      const letter = String.fromCharCode(65 + cu);
      context.fillText(`${letter}${cv}`, (cu + 0.5) * cell, (cv + 0.5) * cell);
    }
  }

  // Tile border: one per repeat. Two adjacent heavy lines mean the tile length
  // does not divide the chunk and the texture is seaming.
  context.strokeStyle = '#c4452b';
  context.lineWidth = Math.max(2, pixels * 0.016);
  context.strokeRect(
    context.lineWidth / 2,
    context.lineWidth / 2,
    pixels - context.lineWidth,
    pixels - context.lineWidth,
  );
  // A single directional arrow, so "forward" is unambiguous in a screenshot.
  context.beginPath();
  context.moveTo(pixels * 0.5, pixels * 0.08);
  context.lineTo(pixels * 0.42, pixels * 0.22);
  context.lineTo(pixels * 0.58, pixels * 0.22);
  context.closePath();
  context.fillStyle = '#c4452b';
  context.fill();

  return tilingTexture(canvas, 'technical:uv-test-pattern');
}

/**
 * The pale ivory road surface (section 4's "pale ivory Snake Way surface").
 *
 * Flat, matte, with grain far too faint to read as a pattern and just strong
 * enough to give the eye something to track at speed.
 */
export function createRoadSurfaceTexture(colour: number, pixels = 256): Texture {
  const canvas = createCanvas(pixels, pixels);
  const context = context2d(canvas);
  const base = colour & 0xffffff;
  const r = (base >> 16) & 0xff;
  const g = (base >> 8) & 0xff;
  const b = base & 0xff;
  const image = context.createImageData(pixels, pixels);
  for (let y = 0; y < pixels; y += 1) {
    for (let x = 0; x < pixels; x += 1) {
      const grain = surfaceGrain((x + 0.5) / pixels, (y + 0.5) / pixels, 0x5e9a);
      // ±5% brightness. Measured by eye against the requirement in section 4
      // that the road stay "pale ivory" rather than becoming a textured stone.
      const scale = 0.95 + grain * 0.1;
      const offset = (y * pixels + x) * 4;
      image.data[offset] = Math.min(255, Math.round(r * scale));
      image.data[offset + 1] = Math.min(255, Math.round(g * scale));
      image.data[offset + 2] = Math.min(255, Math.round(b * scale));
      image.data[offset + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
  return tilingTexture(canvas, 'technical:road-surface');
}

/**
 * Serpent-scale side detailing (section 6).
 *
 * Overlapping scale outlines in rows offset by half a scale, which is how
 * scales tessellate. The layout comes from `PatternMath.scaleRow`, so the
 * numbers in the environment asset specification are the numbers the engine
 * actually used.
 */
export function createScaleSideTexture(
  baseColour: number,
  detailColour: number,
  pixels = 256,
): Texture {
  const canvas = createCanvas(pixels, pixels);
  const context = context2d(canvas);
  context.fillStyle = hexToCss(baseColour);
  context.fillRect(0, 0, pixels, pixels);

  const rows = 4;
  const scalesPerTile = 4;
  context.strokeStyle = hexToCss(detailColour);
  context.lineWidth = Math.max(1, pixels * 0.012);
  context.globalAlpha = 0.55;
  for (let rowIndex = 0; rowIndex < rows; rowIndex += 1) {
    const row = scaleRow(rowIndex, scalesPerTile, rows);
    const radius = (row.width * pixels) / 2;
    const y = row.baseline * pixels;
    for (const centre of row.centres) {
      const x = centre * pixels;
      // Drawn three times, at x - pixels, x and x + pixels, so a scale that
      // straddles the tile edge appears on both sides and the tile stays
      // seamless. A single draw would clip it and produce a visible column.
      for (const dx of [-pixels, 0, pixels]) {
        context.beginPath();
        context.arc(x + dx, y, radius, Math.PI, Math.PI * 2);
        context.stroke();
      }
    }
  }
  context.globalAlpha = 1;

  // A darker band along the bottom: the slab's underside catching no light,
  // which is what makes the road's thickness read from the side.
  const gradient = context.createLinearGradient(0, pixels * 0.55, 0, pixels);
  gradient.addColorStop(0, 'rgba(0,0,0,0)');
  gradient.addColorStop(1, 'rgba(0,0,0,0.45)');
  context.fillStyle = gradient;
  context.fillRect(0, pixels * 0.55, pixels, pixels * 0.45);

  return tilingTexture(canvas, 'technical:road-scales');
}

/** The underside: deep shadow, almost featureless, because nothing lights it. */
export function createUndersideTexture(colour: number, pixels = 128): Texture {
  const canvas = createCanvas(pixels, pixels);
  const context = context2d(canvas);
  context.fillStyle = hexToCss(colour);
  context.fillRect(0, 0, pixels, pixels);
  context.globalAlpha = 0.18;
  context.fillStyle = '#000000';
  for (let y = 0; y < pixels; y += 1) {
    for (let x = 0; x < pixels; x += 1) {
      if (
        periodicFractalNoise((x + 0.5) / pixels, (y + 0.5) / pixels, {
          octaves: 2,
          basePeriod: 4,
          persistence: 0.5,
          seed: 0x7711,
        }) > 0.62
      ) {
        context.fillRect(x, y, 1, 1);
      }
    }
  }
  context.globalAlpha = 1;
  return tilingTexture(canvas, 'technical:road-underside');
}

/**
 * One sheet of the cloud ocean (section 7).
 *
 * Golden, soft-edged, and transparent in the gaps so stacked sheets read as
 * depth rather than as layers of paint. The alpha is the point: an opaque
 * cloud texture would make three sheets look like three floors.
 */
export function createCloudSheetTexture(
  highlightColour: number,
  shadowColour: number,
  pixels = 512,
  seed = 0x9f31,
): Texture {
  const canvas = createCanvas(pixels, pixels);
  const context = context2d(canvas);
  const image = context.createImageData(pixels, pixels);
  const hi = {
    r: (highlightColour >> 16) & 0xff,
    g: (highlightColour >> 8) & 0xff,
    b: highlightColour & 0xff,
  };
  const lo = {
    r: (shadowColour >> 16) & 0xff,
    g: (shadowColour >> 8) & 0xff,
    b: shadowColour & 0xff,
  };
  for (let y = 0; y < pixels; y += 1) {
    for (let x = 0; x < pixels; x += 1) {
      const u = (x + 0.5) / pixels;
      const v = (y + 0.5) / pixels;
      const density = periodicFractalNoise(u, v, {
        octaves: 4,
        basePeriod: 3,
        persistence: 0.55,
        seed,
      });
      // Below the floor there is no cloud at all, which is what creates gaps
      // for the sheet beneath to show through.
      const floor = 0.42;
      const alpha = density <= floor ? 0 : Math.min(1, (density - floor) / 0.38);
      // Denser cloud is brighter: the sun is above, so the tops catch it.
      const t = Math.min(1, Math.max(0, (density - floor) / 0.45));
      const offset = (y * pixels + x) * 4;
      image.data[offset] = Math.round(lo.r + (hi.r - lo.r) * t);
      image.data[offset + 1] = Math.round(lo.g + (hi.g - lo.g) * t);
      image.data[offset + 2] = Math.round(lo.b + (hi.b - lo.b) * t);
      image.data[offset + 3] = Math.round(alpha * 255);
    }
  }
  context.putImageData(image, 0, 0);
  const texture = tilingTexture(canvas, `technical:cloud-sheet-${seed.toString(16)}`);
  return texture;
}

/**
 * A soft radial falloff for the character's contact shadow (M1.4-C1-V §3).
 *
 * A technical material, not artwork: it is a radial alpha gradient and nothing
 * else. `softness` is the fraction of the radius over which the alpha fades,
 * so 0 gives the hard-edged disc that shipped in M1.4-C1 and 1 fades from the
 * very centre.
 *
 * The alpha is premultiplied into white so the material's own colour and
 * opacity still control the tint and the strength; this texture only decides
 * the SHAPE of the falloff.
 */
export function createContactShadowTexture(softness: number, pixels = 128): Texture {
  const canvas = createCanvas(pixels, pixels);
  const context = context2d(canvas);
  const image = context.createImageData(pixels, pixels);
  const centre = (pixels - 1) / 2;
  const clamped = Math.min(1, Math.max(0, softness));
  // Where the fade begins, as a fraction of the radius.
  const inner = 1 - clamped;
  for (let y = 0; y < pixels; y += 1) {
    for (let x = 0; x < pixels; x += 1) {
      const distance = Math.hypot(x - centre, y - centre) / centre;
      let alpha: number;
      if (distance >= 1) {
        alpha = 0;
      } else if (distance <= inner) {
        alpha = 1;
      } else {
        const t = (distance - inner) / Math.max(1e-6, 1 - inner);
        // Smoothstep rather than linear: a linear falloff leaves a visible
        // ring where the gradient starts.
        alpha = 1 - t * t * (3 - 2 * t);
      }
      const offset = (y * pixels + x) * 4;
      image.data[offset] = 255;
      image.data[offset + 1] = 255;
      image.data[offset + 2] = 255;
      image.data[offset + 3] = Math.round(alpha * 255);
    }
  }
  context.putImageData(image, 0, 0);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.generateMipmaps = false;
  texture.minFilter = LinearFilter;
  texture.magFilter = LinearFilter;
  texture.name = 'technical:contact-shadow';
  return texture;
}

/**
 * A labelled stand-in for a missing character sprite sheet.
 *
 * Deliberately ugly and deliberately labelled "NO ART": section 15 forbids
 * silently substituting a placeholder for missing production artwork, and the
 * cheapest way to keep that honest is for the placeholder to be impossible to
 * mistake for art in a screenshot.
 */
export function createMissingArtworkTexture(pixels = 128): Texture {
  const canvas = createCanvas(pixels, pixels);
  const context = context2d(canvas);
  context.fillStyle = '#2b1f33';
  context.fillRect(0, 0, pixels, pixels);
  context.strokeStyle = '#ff5fa2';
  context.lineWidth = Math.max(2, pixels * 0.03);
  context.beginPath();
  context.moveTo(0, 0);
  context.lineTo(pixels, pixels);
  context.moveTo(pixels, 0);
  context.lineTo(0, pixels);
  context.stroke();
  context.strokeRect(0, 0, pixels, pixels);
  context.fillStyle = '#ffffff';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.font = `bold ${Math.round(pixels * 0.14)}px monospace`;
  context.fillText('NO ART', pixels / 2, pixels * 0.42);
  context.font = `${Math.round(pixels * 0.1)}px monospace`;
  context.fillText('PLACEHOLDER', pixels / 2, pixels * 0.58);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.name = 'technical:missing-artwork';
  return texture;
}
