/**
 * Deterministic generation, chunk continuity and O(1) seeking.
 *
 * Tolerances. Geometric continuity is checked to 1e-6 m (one micrometre),
 * which is far below the ~5 mm scale at which a seam would be visible and far
 * above Float64 noise on coordinates of order 1e3 m.
 */

import { PRODUCTION_MAX_RUN_SPEED_METRES_PER_SECOND } from '../../src/config/GameConfig.js';
import { ENTRANCE_RESERVATION_LENGTH_METRES } from '../../src/world/MacroRoute.js';
import {
  ABSOLUTE_MINIMUM_RADIUS_METRES,
  curvatureAtStation,
  formationForCell,
  FORMATION_CELL_LENGTH_METRES,
  YAW_RATE_AT_CAP_RADIANS_PER_SECOND,
} from '../../src/world/Formations.js';
import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, DEFAULT_WORLD_SEED } from '../../src/config/GameConfig.js';
import { hashSeedString } from '../../src/core/Rng.js';
import {
  analyseRouteFeatures,
  checkM0FeatureRequirements,
} from '../../src/devtools/RouteFeatureAnalysis.js';
import { buildChunk, sampleChunk } from '../../src/world/PathGenerator.js';
import {
  curvatureAtLocalStation,
  generateChunkProfile,
  MAX_YAW_CHANGE_PER_CHUNK_RADIANS,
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

  it('agrees on boundary curvature EXACTLY, from the same function', () => {
    // M0 made the two sides of a boundary agree by hashing the same value
    // twice. M1 makes them agree structurally: both are
    // `Formations.curvatureAtStation` evaluated at the same global station, so
    // the assertion is bit equality rather than a tolerance. A tolerance here
    // would hide a regression in which the two sides merely came close.
    for (const index of [0, 1, 5, 1000, 11, 499_998]) {
      const left = generateChunkProfile(seedWord, index, route);
      const right = generateChunkProfile(seedWord, index + 1, route);
      const endOfLeft = curvatureAtLocalStation(left, left.lengthMetres);
      const startOfRight = curvatureAtLocalStation(right, 0);
      expect(endOfLeft).toBe(startOfRight);
      expect(endOfLeft).toBe(
        curvatureAtStation(seedWord, (index + 1) * route.chunkLengthMetres, route),
      );
    }
  });

  it('agrees across a FORMATION cell boundary too', () => {
    // A cell is 20 km, a chunk is 2 km, so every tenth chunk boundary is also
    // a formation boundary -- the place where a discontinuity would be most
    // likely and most visible, since the two sides come from different
    // formation plans entirely.
    const chunksPerCell = FORMATION_CELL_LENGTH_METRES / route.chunkLengthMetres;
    for (const cell of [1, 2, 3, 6, 9, 25]) {
      const index = cell * chunksPerCell - 1;
      const left = generateChunkProfile(seedWord, index, route);
      const right = generateChunkProfile(seedWord, index + 1, route);
      expect(curvatureAtLocalStation(left, left.lengthMetres)).toBe(
        curvatureAtLocalStation(right, 0),
      );
      // Both are zero, because every formation plan begins and ends with a
      // straight. That is the property that makes cells composable at all.
      expect(curvatureAtLocalStation(right, 0)).toBe(0);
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

  it('never emits curvature tighter than the absolute minimum radius', () => {
    // The minimum radius is now FORMATION-DEPENDENT, which is the substantive
    // M1 change to geometry: a hairpin is allowed 20 m because its whole
    // purpose is to be untraversable at the speed cap and jumpable instead,
    // while a sweeping curve is held at 772 m so it can be run at 100 m/s.
    // `route.minimumCurveRadiusMetres` is therefore no longer a global bound
    // and asserting it would assert the old architecture. What IS global is
    // the absolute floor.
    const absoluteMax = 1 / ABSOLUTE_MINIMUM_RADIUS_METRES;
    for (let index = 0; index < 400; index += 1) {
      const profile = generateChunkProfile(seedWord, index, route);
      for (const keyframe of profile.curvatureKeyframes) {
        expect(Math.abs(keyframe.value)).toBeLessThanOrEqual(absoluteMax + 1e-12);
      }
    }
  });

  it('stays inside the per-chunk yaw advisory', () => {
    // Midpoint integration of a piecewise-linear profile is exact except
    // across keyframes, where a 10 m sample step can misattribute at most
    // `curvature * step` per keyframe. At the absolute minimum radius that is
    // 0.5 rad per keyframe crossed, so the 2% allowance is the integration
    // error, not slack in the rule.
    const allowance = 1.02;
    for (let index = 0; index < 400; index += 1) {
      const profile = generateChunkProfile(seedWord, index, route);
      let totalAbs = 0;
      const step = 2;
      for (let s = 0; s < profile.lengthMetres; s += step) {
        totalAbs += Math.abs(curvatureAtLocalStation(profile, s + step / 2)) * step;
      }
      expect(totalAbs).toBeLessThan(MAX_YAW_CHANGE_PER_CHUNK_RADIANS * allowance);
    }
  });

  it('holds a sweeping curve at a radius runnable at the speed cap', () => {
    // The geometry calibration that matters for the speed cap: road the
    // generator labels runnable at the cap must actually be followable with
    // steering authority to spare. The cell is SEARCHED for rather than
    // assumed -- M1.1 changed the formation mix, so cell 1 is no longer a
    // sweeping curve, and hard-coding it tested the mix instead of the
    // calibration.
    let found = null;
    for (let cell = 1; cell < 400 && found === null; cell += 1) {
      const candidate = formationForCell(seedWord, cell, route);
      if (candidate.type === 'sweeping') {
        found = candidate;
      }
    }
    expect(found).not.toBeNull();
    if (found === null) {
      return;
    }
    const requiredYawRate = PRODUCTION_MAX_RUN_SPEED_METRES_PER_SECOND / found.radiusMetres;
    expect(requiredYawRate).toBeLessThanOrEqual(YAW_RATE_AT_CAP_RADIANS_PER_SECOND / 3 + 1e-6);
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

describe('demonstration features', () => {
  it('the entrance reservation is deliberately calm', () => {
    // M1 section 14 asks for a clear beginning, and the reservation is how the
    // generator guarantees one. Asserting it here is what stops a future
    // generator change from opening the journey onto a hairpin.
    const instance = new Route(DEFAULT_WORLD_SEED, route);
    const summary = analyseRouteFeatures(instance, 0, ENTRANCE_RESERVATION_LENGTH_METRES);
    // Nothing tighter than a 2 km radius, which at the 100 m/s cap needs 5% of
    // the available steering authority.
    expect(summary.tightestRadiusMetres).toBeGreaterThan(2_000);
    expect(summary.longestStraightMetres).toBeGreaterThan(10_000);
  });

  it('the default seed shows every required feature just after the entrance', () => {
    const instance = new Route(DEFAULT_WORLD_SEED, route);
    const summary = analyseRouteFeatures(
      instance,
      ENTRANCE_RESERVATION_LENGTH_METRES,
      ENTRANCE_RESERVATION_LENGTH_METRES + 60_000,
    );
    const result = checkM0FeatureRequirements(summary);
    expect(result.missing).toEqual([]);
    expect(result.satisfied).toBe(true);
  });
});
