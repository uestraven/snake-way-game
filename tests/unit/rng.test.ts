import { describe, expect, it } from 'vitest';
import {
  combine32,
  createChunkRng,
  createRngFromWords,
  hashSeedString,
  hashUnitScalar,
  mix32,
} from '../../src/core/Rng.js';

describe('Rng', () => {
  it('hashes seed strings deterministically and distinguishes similar seeds', () => {
    expect(hashSeedString('snake-way-0001')).toBe(hashSeedString('snake-way-0001'));
    expect(hashSeedString('snake-way-0001')).not.toBe(hashSeedString('snake-way-0002'));
    expect(hashSeedString('')).toBe(hashSeedString(''));
  });

  it('produces 32-bit unsigned words', () => {
    for (const value of [0, 1, 0xffffffff, 123456789]) {
      const mixed = mix32(value);
      expect(Number.isInteger(mixed)).toBe(true);
      expect(mixed).toBeGreaterThanOrEqual(0);
      expect(mixed).toBeLessThanOrEqual(0xffffffff);
    }
  });

  it('combine32 is order sensitive', () => {
    expect(combine32(1, 2)).not.toBe(combine32(2, 1));
  });

  it('replays an identical stream for identical words', () => {
    const a = createRngFromWords(1, 2, 3, 4);
    const b = createRngFromWords(1, 2, 3, 4);
    const left = Array.from({ length: 64 }, () => a.nextFloat());
    const right = Array.from({ length: 64 }, () => b.nextFloat());
    expect(left).toEqual(right);
  });

  it('keeps nextFloat inside [0, 1)', () => {
    const rng = createRngFromWords(0xdeadbeef, 0x12345678, 0x9abcdef0, 0x0f0f0f0f);
    for (let i = 0; i < 5000; i += 1) {
      const value = rng.nextFloat();
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });

  it('derives independent chunk streams in O(1)', () => {
    const seedWord = hashSeedString('snake-way-0001');
    const near = createChunkRng(seedWord, 7, 1).nextFloat();
    const nearAgain = createChunkRng(seedWord, 7, 1).nextFloat();
    const far = createChunkRng(seedWord, 499_999, 1).nextFloat();
    const otherPurpose = createChunkRng(seedWord, 7, 2).nextFloat();
    expect(near).toBe(nearAgain);
    expect(near).not.toBe(far);
    expect(near).not.toBe(otherPurpose);
  });

  it('hashUnitScalar is stateless and in range', () => {
    const seedWord = hashSeedString('snake-way-0001');
    for (const index of [0, 1, 1000, 250_000, 499_999]) {
      const value = hashUnitScalar(seedWord, index, 0x101);
      expect(value).toBe(hashUnitScalar(seedWord, index, 0x101));
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });

  it('pick rejects empty arrays', () => {
    const rng = createRngFromWords(1, 2, 3, 4);
    expect(() => rng.pick([])).toThrow(/empty/);
  });
});
