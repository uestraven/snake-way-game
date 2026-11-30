/**
 * Pattern arithmetic for the procedural technical textures (M1.4-A sections 6
 * and 7).
 *
 * Pure functions: no `three`, no canvas, no DOM. The textures themselves are
 * drawn in `TexturePatterns.ts`, which needs a canvas; the properties that
 * matter — that a tile is seamless, that noise is deterministic, that a scale
 * row tessellates — are arithmetic and are tested here without a browser.
 *
 * ## These are technical materials, not artwork
 *
 * Section 6 says "use temporary test patterns to validate UV mapping" and "do
 * not produce final road textures"; section 7 says the same for clouds. So
 * everything here is deliberately diagrammatic or procedural: a checkerboard
 * with readable numbers, a tessellating scale outline, value noise. None of it
 * is an attempt at the Dragon Ball Z look, and none of it should survive the
 * art agent's delivery.
 *
 * ## Why seamlessness is arithmetic rather than eyeballed
 *
 * A tiling texture whose left edge does not match its right edge produces a
 * seam every repeat — every 8 m of road, hundreds of thousands of times over
 * the route. `periodicValueNoise` is seamless by construction: it interpolates
 * a lattice whose indices wrap modulo the period, so the sample at u = 1 is
 * the same lattice point as u = 0. `isSeamless` checks it rather than trusting
 * it.
 */

/**
 * Deterministic hash of two lattice coordinates to [0, 1).
 *
 * The same integer-mixing approach as the world generator: a texture must be
 * identical on every machine and across every reload, because a cloud that
 * reshuffled on reload would make screenshot evidence unreproducible.
 */
export function latticeValue(x: number, y: number, seed: number): number {
  let h = (Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ (seed | 0)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2545f491) >>> 0;
  h = (h ^ (h >>> 13)) >>> 0;
  return h / 0x100000000;
}

/** Smoothstep, for interpolating between lattice values without visible grid lines. */
export function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}

/**
 * Value noise on a periodic lattice.
 *
 * `u` and `v` are in [0, 1) across one tile; `period` is the lattice size. The
 * result is seamless because lattice indices are taken modulo `period`.
 */
export function periodicValueNoise(u: number, v: number, period: number, seed: number): number {
  const x = u * period;
  const y = v * period;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = smoothstep(x - x0);
  const fy = smoothstep(y - y0);
  const wrap = (value: number): number => ((value % period) + period) % period;
  const x0w = wrap(x0);
  const y0w = wrap(y0);
  const x1w = wrap(x0 + 1);
  const y1w = wrap(y0 + 1);
  const v00 = latticeValue(x0w, y0w, seed);
  const v10 = latticeValue(x1w, y0w, seed);
  const v01 = latticeValue(x0w, y1w, seed);
  const v11 = latticeValue(x1w, y1w, seed);
  const top = v00 + (v10 - v00) * fx;
  const bottom = v01 + (v11 - v01) * fx;
  return top + (bottom - top) * fy;
}

export interface OctaveConfig {
  readonly octaves: number;
  /** Lattice period of the first octave. Must be an integer to stay periodic. */
  readonly basePeriod: number;
  /** Amplitude multiplier per octave. */
  readonly persistence: number;
  readonly seed: number;
}

/**
 * Summed periodic octaves, normalised to [0, 1].
 *
 * Each octave doubles the period, so every octave is itself periodic over the
 * tile and the sum therefore is too. This is the whole reason the cloud sheets
 * can tile a 6 km plane from a 512-pixel texture without a visible grid.
 */
export function periodicFractalNoise(u: number, v: number, config: OctaveConfig): number {
  let amplitude = 1;
  let total = 0;
  let normalisation = 0;
  let period = Math.max(1, Math.round(config.basePeriod));
  for (let octave = 0; octave < config.octaves; octave += 1) {
    total += periodicValueNoise(u, v, period, config.seed + octave * 7919) * amplitude;
    normalisation += amplitude;
    amplitude *= config.persistence;
    period *= 2;
  }
  return normalisation === 0 ? 0 : total / normalisation;
}

/**
 * Checks that a sampling function is seamless across the tile boundary.
 *
 * Used by the tests, and by the texture report, to verify a pattern rather
 * than to assert it. `samples` points along each edge are compared.
 */
export function isSeamless(
  sample: (u: number, v: number) => number,
  samples = 64,
  tolerance = 1e-9,
): boolean {
  for (let index = 0; index < samples; index += 1) {
    const t = index / samples;
    if (Math.abs(sample(0, t) - sample(1, t)) > tolerance) {
      return false;
    }
    if (Math.abs(sample(t, 0) - sample(t, 1)) > tolerance) {
      return false;
    }
  }
  return true;
}

export interface ScaleRow {
  /** Centre of each scale across the tile, in [0, 1). */
  readonly centres: readonly number[];
  /** Width of one scale, as a fraction of the tile. */
  readonly width: number;
  /** Vertical position of the row's baseline, in [0, 1]. */
  readonly baseline: number;
}

/**
 * Lays out one row of serpent scales across a tile.
 *
 * Rows alternate offset by half a scale, which is how overlapping scales
 * actually tessellate, and is why `rowIndex` matters. The count must divide
 * the tile for the row to wrap, so it is an integer and the offset is a
 * fraction of one scale rather than an arbitrary number of pixels.
 *
 * This is the side detailing section 6 asks for, expressed as geometry the
 * drawing code consumes — so the layout is testable and the art agent's
 * specification can quote exact numbers.
 */
export function scaleRow(rowIndex: number, scalesPerTile: number, rowsPerTile: number): ScaleRow {
  const count = Math.max(1, Math.round(scalesPerTile));
  const rows = Math.max(1, Math.round(rowsPerTile));
  const width = 1 / count;
  const offset = rowIndex % 2 === 0 ? 0 : width / 2;
  const centres: number[] = [];
  for (let index = 0; index < count; index += 1) {
    centres.push(((index + 0.5) * width + offset) % 1);
  }
  return {
    centres,
    width,
    baseline: ((rowIndex % rows) + 0.5) / rows,
  };
}

/**
 * The checker colour index for a test-pattern cell.
 *
 * Returns 0 or 1. Used by the UV test pattern, whose entire purpose is that a
 * human can see immediately whether U and V are the right way round, whether
 * the aspect ratio is square, and whether a chunk boundary shifts the phase.
 */
export function checkerIndex(u: number, v: number, cells: number): number {
  const cu = Math.floor(u * cells);
  const cv = Math.floor(v * cells);
  return (cu + cv) % 2 === 0 ? 0 : 1;
}

/**
 * Longitudinal grain amplitude for the ivory road surface.
 *
 * A flat ivory road at a shallow camera angle is a featureless cream void: the
 * player loses all sense of speed, which M0.2 already found out with a flat
 * coloured road. The grain is a faint, high-frequency longitudinal variation —
 * enough to read as a surface, far too subtle to read as a pattern.
 */
export function surfaceGrain(u: number, v: number, seed: number): number {
  const fine = periodicValueNoise(u, v, 16, seed);
  const coarse = periodicValueNoise(u, v, 4, seed + 31);
  return fine * 0.6 + coarse * 0.4;
}
