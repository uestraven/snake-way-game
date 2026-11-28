/**
 * Deterministic pseudo-random number generation.
 *
 * Requirements this has to satisfy:
 *
 *  - Identical output for identical (seed, chunkIndex) on every machine and in
 *    every browser. We therefore use only 32-bit integer operations through
 *    `Math.imul` and `>>>`, never floating-point accumulation and never
 *    `Math.random`.
 *  - O(1) derivation of a chunk's random stream from its index, so that chunk
 *    500,000 can be generated without generating chunks 0..499,999.
 *
 * The generator is `sfc32`, seeded from a 128-bit state derived by running the
 * MurmurHash3 finalizer over the world seed word and the chunk index.
 */

export interface Rng {
  /** Uniform in [0, 1). */
  nextFloat(): number;
  /** Uniform in [min, max). */
  nextRange(min: number, max: number): number;
  /** Uniform integer in [0, exclusiveMax). */
  nextInt(exclusiveMax: number): number;
  /** True with the given probability. */
  nextBool(probability: number): boolean;
  /** Uniform element of a non-empty array. */
  pick<T>(items: readonly T[]): T;
}

/** MurmurHash3 32-bit finalizer. Pure, branch-free, deterministic. */
export function mix32(value: number): number {
  let h = value >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/**
 * Combines two 32-bit words into one.
 *
 * Order sensitive on purpose: `combine32(a, b)` must differ from
 * `combine32(b, a)`, otherwise chunk index and purpose could collide. A bare
 * XOR would be commutative, so `a` is mixed before being combined.
 */
export function combine32(a: number, b: number): number {
  const mixedA = mix32(Math.imul(a >>> 0, 0x9e3779b1) >>> 0);
  return mix32(Math.imul(mixedA ^ (b >>> 0), 0x85ebca6b) >>> 0);
}

/**
 * Maps an arbitrary world-seed string onto a 32-bit word. Uses the FNV-1a
 * mixing constants, which are specified exactly and therefore portable.
 */
export function hashSeedString(seed: string): number {
  let h = 0x811c9dc5 >>> 0;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i) & 0xff;
    h = Math.imul(h, 0x01000193) >>> 0;
    // Mix the high byte of multi-byte code units too, so that e.g. "é" and "e"
    // do not collide.
    const high = (seed.charCodeAt(i) >>> 8) & 0xff;
    if (high !== 0) {
      h ^= high;
      h = Math.imul(h, 0x01000193) >>> 0;
    }
  }
  return mix32(h);
}

/** sfc32, seeded from four 32-bit words. */
export function createRngFromWords(w0: number, w1: number, w2: number, w3: number): Rng {
  let a = w0 >>> 0;
  let b = w1 >>> 0;
  let c = w2 >>> 0;
  let d = w3 >>> 0;

  const nextUint32 = (): number => {
    const t = (((a + b) >>> 0) + d) >>> 0;
    d = (d + 1) >>> 0;
    a = (b ^ (b >>> 9)) >>> 0;
    b = (c + (c << 3)) >>> 0;
    c = ((c << 21) | (c >>> 11)) >>> 0;
    c = (c + t) >>> 0;
    return t >>> 0;
  };

  // Discard the first few outputs so that structurally similar seeds diverge.
  for (let i = 0; i < 12; i += 1) {
    nextUint32();
  }

  const nextFloat = (): number => nextUint32() / 4_294_967_296;

  return {
    nextFloat,
    nextRange: (min, max) => min + (max - min) * nextFloat(),
    nextInt: (exclusiveMax) => Math.floor(nextFloat() * exclusiveMax),
    nextBool: (probability) => nextFloat() < probability,
    pick<T>(items: readonly T[]): T {
      if (items.length === 0) {
        throw new Error('Rng.pick called with an empty array');
      }
      const chosen = items[Math.floor(nextFloat() * items.length)];
      if (chosen === undefined) {
        throw new Error('Rng.pick produced an out-of-range index');
      }
      return chosen;
    },
  };
}

/**
 * Derives an independent random stream for one purpose within one chunk.
 *
 * `purpose` separates streams that must not be correlated (for example the
 * curvature profile and the elevation profile of the same chunk).
 */
export function createChunkRng(worldSeedWord: number, chunkIndex: number, purpose: number): Rng {
  const base = combine32(combine32(worldSeedWord, chunkIndex >>> 0), purpose >>> 0);
  return createRngFromWords(
    mix32(base ^ 0x01),
    mix32(base ^ 0x9e3779b9),
    mix32(base ^ 0x7f4a7c15),
    mix32(base ^ 0x2545f491),
  );
}

/**
 * A stateless, O(1) scalar hash in [0, 1) keyed on (seed, index, purpose).
 *
 * Used for values that must be identical when queried from either side of a
 * chunk boundary — for example the curvature at a chunk boundary, which chunk
 * `i` sees as its end value and chunk `i + 1` sees as its start value.
 */
export function hashUnitScalar(worldSeedWord: number, index: number, purpose: number): number {
  return combine32(combine32(worldSeedWord, index >>> 0), purpose >>> 0) / 4_294_967_296;
}
