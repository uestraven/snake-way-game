/**
 * Deterministic generation, chunk continuity and O(1) seeking.
 *
 * Tolerances. Geometric continuity is checked to 1e-6 m (one micrometre),
 * which is far below the ~5 mm scale at which a seam would be visible and far
 * above Float64 noise on coordinates of order 1e3 m.
 */

import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, DEFAULT_WORLD_SEED } from '../../src/config/GameConfig.js';
import { hashSeedString } from '../../src/core/Rng.js';
import {
  analyseRouteFeatures,
  checkM0FeatureRequirements,
} from '../../src/devtools/RouteFeatureAnalysis.js';
import { buildChunk, sampleChunk } from '../../src/world/PathGenerator.js';
import {
  boundaryCurvature,
  curvatureAtLocalStation,
  generateChunkProfile,
  MAX_YAW_CHANGE_PER_CHUNK_RADIANS,
  maximumBoundaryYawContributionRadians,
  pitchAtLocalStation,
  yawAtLocalStation,
} from '../../src/world/RouteProfile.js';
import { Route } from '../../src/world/Route.js';
import { composeFrames, invertFrame } from '../../src/world/Frames.js';

const CONTINUITY_TOLERANCE_METRES = 1e-6;
const CONTINUITY_TOLERANCE_RADIANS = 1e-9;
const route = DEFAULT_CONFIG.route;

describe('seeded generation determinism', () => {
  it('produces byte-identical chunk geometry for the same seed', () => {
    const seedWord = hashSeedString(DEFAULT_WORLD_SEED);
    const a = buildChunk(seedWord, 42, route);
    const b = buildChunk(seedWord, 42, route);
    expect(Array.from(a.positionX)).toEqual(Array.from(b.positionX));
    expect(Array.from(a.positionY)).toEqual(Array.from(b.positionY));
    expect(Array.from(a.positionZ)).toEqual(Array.from(b.positionZ));
    expect(Array.from(a.yawRadians)).toEqual(Array.from(b.yawRadians));
    expect(a.endDelta).toEqual(b.endDelta);
  });

  it('produces different geometry for a different seed', () => {
    const one = buildChunk(hashSeedString('snake-way-0001'), 42, route);
    const two = buildChunk(hashSeedString('snake-way-0002'), 42, route);
    expect(Array.from(one.positionX)).not.toEqual(Array.from(two.positionX));
  });

  it('gives two independently constructed routes identical samples', () => {
    const a = new Route(DEFAULT_WORLD_SEED, route);
    const b = new Route(DEFAULT_WORLD_SEED, route);
    for (const station of [0, 777.5, 2000, 123_456.75, 500_000_000]) {
      const sampleA = a.sampleAtStation(station, a.chunkIndexForStation(station));
      const sampleB = b.sampleAtStation(station, b.chunkIndexForStation(station));
      expect(sampleA).toEqual(sampleB);
    }
  });
});

describe('chunk reconstruction without regenerating predecessors', () => {
  it('builds a far chunk having built nothing before it', () => {
    const instance = new Route(DEFAULT_WORLD_SEED, route);
    expect(instance.builtChunkCount).toBe(0);
    const chunk = instance.getChunk(499_999);
    expect(chunk.chunkIndex).toBe(499_999);
    expect(instance.builtChunkCount).toBe(1);
  });

  it('matches a chunk built in isolation against the same chunk built after its neighbours', () => {
    const cold = new Route(DEFAULT_WORLD_SEED, route);
    const isolated = cold.getChunk(250_000);

    const warm = new Route(DEFAULT_WORLD_SEED, route);
    warm.getChunk(249_998);
    warm.getChunk(249_999);
    const afterNeighbours = warm.getChunk(250_000);

    expect(Array.from(isolated.positionX)).toEqual(Array.from(afterNeighbours.positionX));
    expect(isolated.endDelta).toEqual(afterNeighbours.endDelta);
  });

  it('has exactly the right chunk count for a 1,000,000 km route', () => {
    const instance = new Route(DEFAULT_WORLD_SEED, route);
    expect(instance.chunkCount).toBe(500_000);
    expect(instance.chunkCount * route.chunkLengthMetres).toBe(1_000_000_000);
  });
});

describe('chunk boundary continuity', () => {
  const seedWord = hashSeedString(DEFAULT_WORLD_SEED);

  it('agrees on boundary curvature from both sides', () => {
    for (const index of [0, 1, 5, 1000, 499_998]) {
      const left = generateChunkProfile(seedWord, index, route);
      const right = generateChunkProfile(seedWord, index + 1, route);
      const endOfLeft = curvatureAtLocalStation(left, left.lengthMetres);
      const startOfRight = curvatureAtLocalStation(right, 0);
      expect(Math.abs(endOfLeft - startOfRight)).toBeLessThan(1e-15);
      expect(endOfLeft).toBe(boundaryCurvature(seedWord, index + 1, route));
    }
  });

  it('agrees on boundary pitch from both sides', () => {
    for (const index of [0, 3, 777, 250_000]) {
      const left = generateChunkProfile(seedWord, index, route);
      const right = generateChunkProfile(seedWord, index + 1, route);
      expect(
        Math.abs(pitchAtLocalStation(left, left.lengthMetres) - pitchAtLocalStation(right, 0)),
      ).toBeLessThan(1e-15);
    }
  });

  it('joins chunk geometry without a position or heading seam', () => {
    const instance = new Route(DEFAULT_WORLD_SEED, route);
    for (const index of [0, 1, 17, 250_000]) {
      const anchor = index;
      const before = instance.sampleAtStation((index + 1) * route.chunkLengthMetres - 1e-7, anchor);
      const after = instance.sampleAtStation((index + 1) * route.chunkLengthMetres + 1e-7, anchor);
      expect(Math.abs(before.position.x - after.position.x)).toBeLessThan(
        CONTINUITY_TOLERANCE_METRES,
      );
      expect(Math.abs(before.position.y - after.position.y)).toBeLessThan(
        CONTINUITY_TOLERANCE_METRES,
      );
      expect(Math.abs(before.position.z - after.position.z)).toBeLessThan(
        CONTINUITY_TOLERANCE_METRES,
      );
      expect(Math.abs(before.yawRadians - after.yawRadians)).toBeLessThan(
        CONTINUITY_TOLERANCE_RADIANS,
      );
    }
  });

  it('respects the yaw budget and the minimum curve radius', () => {
    const maxCurvature = 1 / route.minimumCurveRadiusMetres;
    // Midpoint integration of a piecewise-linear profile is exact except
    // across keyframes, where the 10 m sample step can misattribute at most
    // maxCurvature * step per keyframe. With up to 4 segments that is well
    // under 1%, so a 2% allowance is generous but still meaningful.
    const allowance = 1.02;
    for (let index = 0; index < 400; index += 1) {
      const profile = generateChunkProfile(seedWord, index, route);
      for (const keyframe of profile.curvatureKeyframes) {
        expect(Math.abs(keyframe.value)).toBeLessThanOrEqual(maxCurvature + 1e-12);
      }
      let totalAbs = 0;
      const step = 10;
      for (let s = 0; s < profile.lengthMetres; s += step) {
        totalAbs += Math.abs(curvatureAtLocalStation(profile, s + step / 2)) * step;
      }
      expect(totalAbs).toBeLessThan(MAX_YAW_CHANGE_PER_CHUNK_RADIANS * allowance);
    }
  });

  it('keeps the budget satisfiable: the shared boundaries alone stay under it', () => {
    // This is why boundary curvature is capped separately. The budget is
    // enforced by shrinking interior keyframes only, so the boundary
    // contribution must be below the budget on its own or no solution exists.
    expect(maximumBoundaryYawContributionRadians(route)).toBeLessThan(
      MAX_YAW_CHANGE_PER_CHUNK_RADIANS,
    );
  });

  it('keeps the grade inside the configured maximum', () => {
    for (let index = 0; index < 200; index += 1) {
      const profile = generateChunkProfile(seedWord, index, route);
      for (let s = 0; s <= profile.lengthMetres; s += 25) {
        const grade = Math.abs(Math.tan(pitchAtLocalStation(profile, s)));
        expect(grade).toBeLessThanOrEqual(route.maximumGrade + 1e-9);
      }
    }
  });
});

describe('analytic yaw matches the sampled table', () => {
  it('agrees at sample points', () => {
    const seedWord = hashSeedString(DEFAULT_WORLD_SEED);
    const chunk = buildChunk(seedWord, 11, route);
    for (let i = 0; i < chunk.sampleCount; i += 37) {
      const expected = yawAtLocalStation(chunk.profile, i * chunk.sampleSpacingMetres);
      expect(Math.abs((chunk.yawRadians[i] ?? 0) - expected)).toBeLessThan(1e-15);
    }
  });

  it('interpolates position consistently with the sample table', () => {
    const seedWord = hashSeedString(DEFAULT_WORLD_SEED);
    const chunk = buildChunk(seedWord, 11, route);
    for (let i = 0; i < chunk.sampleCount; i += 53) {
      const sample = sampleChunk(chunk, i * chunk.sampleSpacingMetres);
      expect(Math.abs(sample.position.x - (chunk.positionX[i] ?? 0))).toBeLessThan(1e-9);
      expect(Math.abs(sample.position.y - (chunk.positionY[i] ?? 0))).toBeLessThan(1e-9);
      expect(Math.abs(sample.position.z - (chunk.positionZ[i] ?? 0))).toBeLessThan(1e-9);
    }
  });
});

describe('frame composition', () => {
  it('composing a frame with its inverse is the identity', () => {
    const frame = { x: 12.5, y: -3.25, z: 88.125, yawRadians: 1.1 };
    const identity = composeFrames(frame, invertFrame(frame));
    expect(Math.abs(identity.x)).toBeLessThan(1e-12);
    expect(Math.abs(identity.y)).toBeLessThan(1e-12);
    expect(Math.abs(identity.z)).toBeLessThan(1e-12);
    expect(Math.abs(identity.yawRadians)).toBeLessThan(1e-12);
  });

  it('walking the chunk window forward and back returns to the anchor', () => {
    const instance = new Route(DEFAULT_WORLD_SEED, route);
    const forward = instance.chunkFrameRelativeTo(103, 100);
    const backward = instance.chunkFrameRelativeTo(100, 103);
    const identity = composeFrames(forward, backward);
    expect(Math.abs(identity.x)).toBeLessThan(1e-7);
    expect(Math.abs(identity.y)).toBeLessThan(1e-7);
    expect(Math.abs(identity.z)).toBeLessThan(1e-7);
    expect(Math.abs(identity.yawRadians)).toBeLessThan(1e-12);
  });
});

describe('M0-E demonstration features', () => {
  it('the default seed shows every required feature within the first 6 km', () => {
    const instance = new Route(DEFAULT_WORLD_SEED, route);
    const summary = analyseRouteFeatures(instance, 0, 6000);
    const result = checkM0FeatureRequirements(summary);
    expect(result.missing).toEqual([]);
    expect(result.satisfied).toBe(true);
  });
});
