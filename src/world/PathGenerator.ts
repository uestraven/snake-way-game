/**
 * Builds the concrete geometry of one chunk from its curvature/pitch profile.
 *
 * All positions in a chunk are stored *relative to that chunk's own start
 * frame*, so they never exceed the chunk length in magnitude (2 km by
 * default). A chunk built at station 999,998,000 m has exactly the same
 * coordinate magnitudes as a chunk built at station 0, which is what keeps the
 * geometry representable in Float32 once it reaches the GPU.
 */

import type { RouteConfig } from '../config/GameConfig.js';
import { integrateOffset } from './ArcLength.js';
import type { Frame, Vector3Like } from './Frames.js';
import { tangent } from './Frames.js';
import type { ChunkProfile } from './RouteProfile.js';
import {
  chunkProfileAsCurve,
  curvatureAtLocalStation,
  generateChunkProfile,
  pitchAtLocalStation,
  yawAtLocalStation,
} from './RouteProfile.js';

/** Simpson panels used per sample interval when integrating the centreline. */
const PANELS_PER_SAMPLE_INTERVAL = 2;

export interface RouteChunk {
  readonly chunkIndex: number;
  readonly profile: ChunkProfile;
  readonly lengthMetres: number;
  readonly sampleSpacingMetres: number;
  readonly sampleCount: number;
  /** Centreline position relative to the chunk start frame. */
  readonly positionX: Float64Array;
  readonly positionY: Float64Array;
  readonly positionZ: Float64Array;
  /** Yaw relative to the chunk start frame. */
  readonly yawRadians: Float64Array;
  readonly pitchRadians: Float64Array;
  readonly curvaturePerMetre: Float64Array;
  /** The chunk's end frame, expressed in its start frame. */
  readonly endDelta: Frame;
}

export interface ChunkSample {
  /** Centreline position relative to the chunk start frame. */
  readonly position: Vector3Like;
  readonly yawRadians: number;
  readonly pitchRadians: number;
  readonly curvaturePerMetre: number;
}

export function buildChunk(
  worldSeedWord: number,
  chunkIndex: number,
  route: RouteConfig,
): RouteChunk {
  const profile = generateChunkProfile(worldSeedWord, chunkIndex, route);
  return buildChunkFromProfile(profile, route.sampleSpacingMetres);
}

export function buildChunkFromProfile(
  profile: ChunkProfile,
  sampleSpacingMetres: number,
): RouteChunk {
  const intervals = Math.round(profile.lengthMetres / sampleSpacingMetres);
  if (intervals < 1 || Math.abs(intervals * sampleSpacingMetres - profile.lengthMetres) > 1e-9) {
    throw new Error(
      `Chunk length ${profile.lengthMetres} is not an exact multiple of sample spacing ${sampleSpacingMetres}`,
    );
  }
  const sampleCount = intervals + 1;
  const curve = chunkProfileAsCurve(profile);

  const positionX = new Float64Array(sampleCount);
  const positionY = new Float64Array(sampleCount);
  const positionZ = new Float64Array(sampleCount);
  const yawRadians = new Float64Array(sampleCount);
  const pitchRadians = new Float64Array(sampleCount);
  const curvaturePerMetre = new Float64Array(sampleCount);

  yawRadians[0] = yawAtLocalStation(profile, 0);
  pitchRadians[0] = pitchAtLocalStation(profile, 0);
  curvaturePerMetre[0] = curvatureAtLocalStation(profile, 0);

  for (let i = 1; i < sampleCount; i += 1) {
    const from = (i - 1) * sampleSpacingMetres;
    const to = i * sampleSpacingMetres;
    const offset = integrateOffset(curve, from, to, PANELS_PER_SAMPLE_INTERVAL);
    positionX[i] = (positionX[i - 1] ?? 0) + offset.x;
    positionY[i] = (positionY[i - 1] ?? 0) + offset.y;
    positionZ[i] = (positionZ[i - 1] ?? 0) + offset.z;
    yawRadians[i] = yawAtLocalStation(profile, to);
    pitchRadians[i] = pitchAtLocalStation(profile, to);
    curvaturePerMetre[i] = curvatureAtLocalStation(profile, to);
  }

  const last = sampleCount - 1;
  const endDelta: Frame = {
    x: positionX[last] ?? 0,
    y: positionY[last] ?? 0,
    z: positionZ[last] ?? 0,
    yawRadians: profile.totalYawChangeRadians,
  };

  return {
    chunkIndex: profile.chunkIndex,
    profile,
    lengthMetres: profile.lengthMetres,
    sampleSpacingMetres,
    sampleCount,
    positionX,
    positionY,
    positionZ,
    yawRadians,
    pitchRadians,
    curvaturePerMetre,
    endDelta,
  };
}

/**
 * Samples the centreline at an arbitrary station inside the chunk.
 *
 * Yaw, pitch and curvature come straight from the analytic profile, so they
 * are exact. Position is interpolated with cubic Hermite using those exact
 * unit tangents, which keeps the interpolation error at O(h^4) — about a
 * micrometre at the default 2 m spacing and 95 m minimum radius — instead of
 * the ~5 mm chord error linear interpolation would give.
 */
export function sampleChunk(chunk: RouteChunk, localStationMetres: number): ChunkSample {
  const h = chunk.sampleSpacingMetres;
  const clamped = Math.min(chunk.lengthMetres, Math.max(0, localStationMetres));
  const rawIndex = clamped / h;
  let index = Math.floor(rawIndex);
  if (index >= chunk.sampleCount - 1) {
    index = chunk.sampleCount - 2;
  }
  const t = rawIndex - index;

  const x0 = chunk.positionX[index];
  const y0 = chunk.positionY[index];
  const z0 = chunk.positionZ[index];
  const x1 = chunk.positionX[index + 1];
  const y1 = chunk.positionY[index + 1];
  const z1 = chunk.positionZ[index + 1];
  const yaw0 = chunk.yawRadians[index];
  const pitch0 = chunk.pitchRadians[index];
  const yaw1 = chunk.yawRadians[index + 1];
  const pitch1 = chunk.pitchRadians[index + 1];
  if (
    x0 === undefined ||
    y0 === undefined ||
    z0 === undefined ||
    x1 === undefined ||
    y1 === undefined ||
    z1 === undefined ||
    yaw0 === undefined ||
    pitch0 === undefined ||
    yaw1 === undefined ||
    pitch1 === undefined
  ) {
    throw new Error(`sampleChunk: index ${index} out of range`);
  }

  const t0 = tangent(yaw0, pitch0);
  const t1 = tangent(yaw1, pitch1);
  const t2 = t * t;
  const t3 = t2 * t;
  const h00 = 2 * t3 - 3 * t2 + 1;
  const h10 = t3 - 2 * t2 + t;
  const h01 = -2 * t3 + 3 * t2;
  const h11 = t3 - t2;

  const localYaw = yawAtLocalStation(chunk.profile, clamped);
  const localPitch = pitchAtLocalStation(chunk.profile, clamped);

  return {
    position: {
      x: h00 * x0 + h10 * h * t0.x + h01 * x1 + h11 * h * t1.x,
      y: h00 * y0 + h10 * h * t0.y + h01 * y1 + h11 * h * t1.y,
      z: h00 * z0 + h10 * h * t0.z + h01 * z1 + h11 * h * t1.z,
    },
    yawRadians: localYaw,
    pitchRadians: localPitch,
    curvaturePerMetre: curvatureAtLocalStation(chunk.profile, clamped),
  };
}
