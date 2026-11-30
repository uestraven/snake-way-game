/**
 * A minimal PNG reader, for validating delivered artwork without a browser.
 *
 * Exists because M1.4-C1 §12 asks for coverage of "production atlas
 * dimensions", and the only honest way to check what the art agent actually
 * delivered is to read the file. Node has no image decoder and adding one as a
 * dependency to assert four numbers would be out of proportion — the project
 * has exactly one runtime dependency and no intention of acquiring more.
 *
 * Supports 8-bit RGB and RGBA, non-interlaced, zlib-deflated — the delivered
 * artwork is RGBA and Playwright's screenshots are RGB. Anything else throws,
 * which is the correct response to an asset that does not match its
 * specification.
 */

import { inflateSync } from 'node:zlib';

export interface DecodedPng {
  readonly width: number;
  readonly height: number;
  /** Three or four bytes per pixel, row-major from the TOP. */
  readonly pixels: Uint8Array;
  /** 3 for RGB, 4 for RGBA. */
  readonly channels: number;
  /** Chunk types present, so a test can assert an embedded colour profile. */
  readonly chunkTypes: readonly string[];
}

export function decodePng(data: Buffer): DecodedPng {
  if (data.readUInt32BE(0) !== 0x89504e47) {
    throw new Error('not a PNG');
  }
  let position = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colourType = 0;
  let interlace = 0;
  const chunkTypes: string[] = [];
  const idatParts: Buffer[] = [];
  while (position < data.length) {
    const length = data.readUInt32BE(position);
    const type = data.toString('latin1', position + 4, position + 8);
    const body = data.subarray(position + 8, position + 8 + length);
    chunkTypes.push(type);
    if (type === 'IHDR') {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      bitDepth = body[8] ?? 0;
      colourType = body[9] ?? 0;
      interlace = body[12] ?? 0;
    } else if (type === 'IDAT') {
      idatParts.push(body);
    }
    position += 12 + length;
  }
  if (bitDepth !== 8 || (colourType !== 6 && colourType !== 2)) {
    throw new Error(
      `expected 8-bit RGB or RGBA, got bit depth ${bitDepth} colour type ${colourType}`,
    );
  }
  if (interlace !== 0) {
    throw new Error('interlaced PNG is not supported');
  }

  const raw = inflateSync(Buffer.concat(idatParts));
  const bytesPerPixel = colourType === 6 ? 4 : 3;
  const stride = width * bytesPerPixel;
  const pixels = new Uint8Array(width * height * bytesPerPixel);
  let previous = new Uint8Array(stride);
  let offset = 0;
  for (let y = 0; y < height; y += 1) {
    const filter = raw[offset] ?? 0;
    offset += 1;
    const line = new Uint8Array(raw.subarray(offset, offset + stride));
    offset += stride;
    for (let x = 0; x < stride; x += 1) {
      const left = x >= bytesPerPixel ? (line[x - bytesPerPixel] ?? 0) : 0;
      const up = previous[x] ?? 0;
      const upLeft = x >= bytesPerPixel ? (previous[x - bytesPerPixel] ?? 0) : 0;
      const value = line[x] ?? 0;
      switch (filter) {
        case 0:
          break;
        case 1:
          line[x] = (value + left) & 0xff;
          break;
        case 2:
          line[x] = (value + up) & 0xff;
          break;
        case 3:
          line[x] = (value + ((left + up) >> 1)) & 0xff;
          break;
        case 4: {
          const p = left + up - upLeft;
          const pa = Math.abs(p - left);
          const pb = Math.abs(p - up);
          const pc = Math.abs(p - upLeft);
          const predictor = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
          line[x] = (value + predictor) & 0xff;
          break;
        }
        default:
          throw new Error(`unsupported PNG filter ${filter}`);
      }
    }
    pixels.set(line, y * stride);
    previous = line;
  }
  return { width, height, pixels, channels: bytesPerPixel, chunkTypes };
}

/** Alpha at a pixel. An RGB image is fully opaque everywhere. */
export function alphaAt(png: DecodedPng, x: number, y: number): number {
  if (png.channels < 4) {
    return 255;
  }
  return png.pixels[(y * png.width + x) * png.channels + 3] ?? 0;
}

/** RGB at a pixel. */
export function rgbAt(
  png: DecodedPng,
  x: number,
  y: number,
): { readonly r: number; readonly g: number; readonly b: number } {
  const offset = (y * png.width + x) * png.channels;
  return {
    r: png.pixels[offset] ?? 0,
    g: png.pixels[offset + 1] ?? 0,
    b: png.pixels[offset + 2] ?? 0,
  };
}

export interface FrameBounds {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  readonly occupiedPixels: number;
}

/** Bounds of the non-transparent region within one horizontal band. */
export function occupiedBounds(
  png: DecodedPng,
  topY: number,
  heightPixels: number,
  alphaThreshold = 0,
): FrameBounds {
  let minX = png.width;
  let maxX = -1;
  let minY = topY + heightPixels;
  let maxY = -1;
  let occupiedPixels = 0;
  for (let y = topY; y < topY + heightPixels; y += 1) {
    for (let x = 0; x < png.width; x += 1) {
      if (alphaAt(png, x, y) > alphaThreshold) {
        occupiedPixels += 1;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  return { minX, maxX, minY, maxY, occupiedPixels };
}
