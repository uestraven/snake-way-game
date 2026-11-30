/**
 * Arc-length UV mapping for the road ribbon (M1.4-A section 6).
 *
 * Pure arithmetic, no `three`, so the rule that makes a texture seamless is
 * testable without a browser.
 *
 * ## The two requirements that fight each other
 *
 * Section 6 asks for "longitudinal UV coordinates based on physical arc length"
 * AND "continuous texture placement across chunks". The obvious implementation
 * — `v = absoluteStation / tileLength` — satisfies both on paper and fails in
 * practice, because UV attributes are Float32. At station 999,999 km with an
 * 8 m tile that is a V of 1.25e8, where one Float32 ULP is 8 — a whole tile.
 * The texture would quantise into immovable blocks somewhere past the first few
 * hundred kilometres, which is exactly the regime this game spends its life in.
 *
 * ## The rule
 *
 * V is computed from the station LOCAL to the chunk, so it never exceeds
 * `chunkLength / tileLength` (250 for the shipping numbers). Continuity across
 * a chunk boundary then holds if and only if the tile length divides the chunk
 * length exactly: chunk N ends at an integer V, chunk N+1 starts at V = 0, and
 * under `RepeatWrapping` an integer V and zero sample the same texel row.
 *
 * That divisibility is a real constraint on the art, not a detail — so
 * `assertTileLengthDividesChunk` refuses a tile length that would produce a
 * visible seam every two kilometres, rather than letting it ship and be
 * mistaken for a texture defect. The same rule already governs the tonal bands
 * in the technical material.
 *
 * The lateral coordinate has no such problem: U is a fraction of the road's
 * width, so it is bounded by construction.
 */

/** Smallest tile length worth allowing, metres. Below this, U/V precision within a tile starts to matter more than the seam rule. */
const MINIMUM_TILE_LENGTH_METRES = 0.25;

export class TileLengthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TileLengthError';
  }
}

export interface RoadUvConfig {
  /** Longitudinal length of one repeat of the surface texture, metres. */
  readonly surfaceTileLengthMetres: number;
  /** Longitudinal length of one repeat of the side (scale) texture, metres. */
  readonly sideTileLengthMetres: number;
  /** How many times the surface texture repeats across the road's full width. */
  readonly surfaceWidthRepeats: number;
  /**
   * How many times the side texture repeats up the wall's height, or null to
   * DERIVE it so the texels are square (M1.4-D1 §3).
   *
   * Null is the approved provisional default. The derivation is
   * `wallHeight / sideTileLengthMetres`, evaluated per chunk against the
   * actual rendered slab thickness -- which is
   * `max(minimumThickness, roadThickness * scale, halfWidth * 0.18)` and so
   * varies with the road's width. Deriving from a config constant would be
   * right only where the road happens to be 11 m wide.
   *
   * At the 4 m default and the 1.2 m wall that gives 0.3, which is 512 * 0.3
   * / 1.2 = 128 texels per metre vertically against 512 / 4 = 128
   * horizontally: equal density, square texels, undistorted scales.
   *
   * A number here forces a fixed value instead, which keeps the previous
   * stretched mapping reachable as a developer comparison. The old default of
   * 1 stretched one square tile across 4 m by 1.2 m -- a 3.33x horizontal
   * smear that made the serpent scales read as broad flat arcs.
   */
  readonly sideHeightRepeats: number | null;
  /**
   * Flip the side wall's V, so the texture runs base-to-lip instead of
   * lip-to-base (M1.4-D1 §9). A developer comparison for scale tip
   * direction; it changes the V the MESH asks for and never the texture.
   */
  readonly sideTextureFlipped: boolean;
  /** Visual cross-section of the body (M1.4-D1 §5). Rendering only. */
  readonly bodyProfile: 'rectangular' | 'rounded';
  /** Body depth as a fraction of the navigable road width (§6). */
  readonly bodyDepthFraction: number;
  /** Absolute cap on body depth, metres (§6's bounded relationship). */
  readonly bodyMaximumDepthMetres: number;
  /** Fraction of the cross-section arc reserved for E03 (§9). */
  readonly ventralArcFraction: number;
  /** Longitudinal length of one repeat of the underside texture, metres. */
  readonly undersideTileLengthMetres: number;
  /** How many times the underside texture repeats across the road's width. */
  readonly undersideWidthRepeats: number;
}

/**
 * Throws unless `tileLengthMetres` divides `chunkLengthMetres` exactly.
 *
 * "Exactly" within one part in 1e9 of the chunk length: these are authored
 * decimal numbers, and insisting on bit-exact division would reject a
 * legitimate 2.5 m tile for a floating-point reason that has nothing to do
 * with whether the seam is visible. One part in 1e9 of 2 km is 2 µm, which is
 * far below a texel.
 */
export function assertTileLengthDividesChunk(
  tileLengthMetres: number,
  chunkLengthMetres: number,
  label: string,
): void {
  if (!Number.isFinite(tileLengthMetres) || tileLengthMetres < MINIMUM_TILE_LENGTH_METRES) {
    throw new TileLengthError(
      `${label} tile length must be a finite length of at least ${MINIMUM_TILE_LENGTH_METRES} m, got ${tileLengthMetres}`,
    );
  }
  const repeats = chunkLengthMetres / tileLengthMetres;
  const rounded = Math.round(repeats);
  const tolerance = Math.max(1e-9, chunkLengthMetres * 1e-9) / tileLengthMetres;
  if (rounded < 1 || Math.abs(repeats - rounded) > tolerance) {
    throw new TileLengthError(
      `${label} tile length ${tileLengthMetres} m does not divide the ${chunkLengthMetres} m chunk ` +
        `(${repeats} repeats); a tile that does not divide the chunk produces a visible seam at every ` +
        `chunk boundary. Use a divisor, e.g. ${chunkLengthMetres / rounded} m.`,
    );
  }
}

/** Validates every tile length in a UV configuration against the chunk length. */
export function validateRoadUvConfig(config: RoadUvConfig, chunkLengthMetres: number): void {
  assertTileLengthDividesChunk(config.surfaceTileLengthMetres, chunkLengthMetres, 'road surface');
  assertTileLengthDividesChunk(config.sideTileLengthMetres, chunkLengthMetres, 'road side');
  assertTileLengthDividesChunk(
    config.undersideTileLengthMetres,
    chunkLengthMetres,
    'road underside',
  );
}

/**
 * Longitudinal texture coordinate for a point at `localStationMetres` along a
 * chunk.
 *
 * Deliberately NOT wrapped into [0, 1): wrapping per-vertex would make the
 * triangle that straddles a tile boundary interpolate from 0.98 back to 0.01
 * and smear the whole texture across it. `RepeatWrapping` does the wrapping in
 * the sampler, where it belongs.
 */
export function longitudinalV(localStationMetres: number, tileLengthMetres: number): number {
  return localStationMetres / tileLengthMetres;
}

/**
 * Lateral texture coordinate across the road surface.
 *
 * `lateralMetres` runs from `-halfWidth` (one physical edge) to `+halfWidth`
 * (the other), so U runs 0..`widthRepeats` across the full width regardless of
 * how the road's width varies along the route. A road that widens therefore
 * stretches its texture laterally rather than revealing untextured space —
 * the alternative, a fixed metres-per-repeat, would make the two edges land on
 * different texels and break the symmetry of a centred surface design.
 */
export function lateralU(
  lateralMetres: number,
  halfWidthMetres: number,
  widthRepeats: number,
): number {
  if (halfWidthMetres <= 0) {
    return 0;
  }
  return ((lateralMetres + halfWidthMetres) / (2 * halfWidthMetres)) * widthRepeats;
}

/**
 * The V value at which a chunk's texture ends, which is also the V the next
 * chunk must begin at modulo one tile.
 *
 * Used by the continuity test rather than by the builder: the builder gets
 * continuity for free from the divisibility rule, and this function states the
 * property that makes that true.
 */
export function chunkEndV(chunkLengthMetres: number, tileLengthMetres: number): number {
  return chunkLengthMetres / tileLengthMetres;
}

/**
 * Whether two V values are continuous across a chunk boundary under repeat
 * wrapping — that is, whether they differ by a whole number of tiles.
 */
export function isSeamlessAcrossBoundary(endV: number, startV: number): boolean {
  const difference = endV - startV;
  return Math.abs(difference - Math.round(difference)) < 1e-6;
}

/**
 * Largest Float32 error in a V coordinate, in metres along the road, for a
 * given chunk and tile length.
 *
 * This is the number that justifies the local-station rule, so it is computed
 * rather than asserted: the report prints it next to the absolute-station
 * alternative, and the gap is seven orders of magnitude.
 */
export function worstCaseVPrecisionMetres(
  chunkLengthMetres: number,
  tileLengthMetres: number,
): number {
  const maximumV = chunkEndV(chunkLengthMetres, tileLengthMetres);
  // Float32 has a 24-bit significand; the ULP at a magnitude is 2^(exponent-23).
  const exponent = maximumV === 0 ? 0 : Math.floor(Math.log2(maximumV));
  const ulp = 2 ** (exponent - 23);
  return ulp * tileLengthMetres;
}
