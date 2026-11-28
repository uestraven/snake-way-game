/**
 * The route: a finite, deterministic, 1,000,000 km pathway addressed by arc
 * length.
 *
 * Nothing here holds the whole route in memory. Chunks are built on demand,
 * cached, and discarded. A station query is O(1) in the station: it maps to a
 * chunk index by division, and that chunk is generated from a hash of
 * (world seed, chunk index) with no reference to any other chunk.
 */

import { ROUTE_LENGTH_METRES, type RouteConfig } from '../config/GameConfig.js';
import { hashSeedString } from '../core/Rng.js';
import { stationToChunk } from './ArcLength.js';
import {
  composeFrames,
  IDENTITY_FRAME,
  invertFrame,
  transformPoint,
  type Frame,
  type Vector3Like,
} from './Frames.js';
import {
  buildChunk,
  buildChunkFromProfile,
  sampleChunk,
  type RouteChunk,
} from './PathGenerator.js';
import type { ChunkProfile } from './RouteProfile.js';

export interface RouteSample {
  readonly chunkIndex: number;
  readonly localStationMetres: number;
  /** Centreline position in the coordinates of the requested anchor chunk. */
  readonly position: Vector3Like;
  /** Yaw in the coordinates of the requested anchor chunk. */
  readonly yawRadians: number;
  readonly pitchRadians: number;
  readonly curvaturePerMetre: number;
}

/**
 * Overrides used by the M0.1 developer speed fixtures.
 *
 * A fixture is an authored, deterministic stretch of road with its own length,
 * chunk size, width profile and geometry. Expressing it as a `Route` with a
 * different profile provider means the fixtures exercise exactly the same
 * chunking, caching, frame composition, floating origin and collision code as
 * the real route — which is the point of the experiment. Fixtures are NOT part
 * of the production world.
 */
export interface RouteOptions {
  /** Total route length. Defaults to the authoritative 1,000,000 km. */
  readonly lengthMetres?: number;
  /** Replaces the procedural generator. Must be deterministic in chunkIndex. */
  readonly profileProvider?: (chunkIndex: number) => ChunkProfile;
  /**
   * Replaces the constant half-width.
   *
   * Must be piecewise linear at a resolution no finer than the physics
   * substep budget: the surface test is only evaluated at substep endpoints,
   * and a finer feature can be stepped over. See
   * tests/unit/collisionGuarantees.test.ts.
   */
  readonly halfWidthProvider?: (stationMetres: number) => number;
  /** Human-readable label, shown in the developer HUD. */
  readonly label?: string;
}

export class Route {
  readonly worldSeed: string;
  readonly worldSeedWord: number;
  readonly config: RouteConfig;
  readonly lengthMetres: number;
  readonly chunkCount: number;
  readonly label: string;

  private readonly cache = new Map<number, RouteChunk>();
  private chunkBuildCount = 0;
  private readonly profileProvider: ((chunkIndex: number) => ChunkProfile) | undefined;
  private readonly halfWidthProvider: ((stationMetres: number) => number) | undefined;

  constructor(worldSeed: string, config: RouteConfig, options: RouteOptions = {}) {
    this.worldSeed = worldSeed;
    this.worldSeedWord = hashSeedString(worldSeed);
    this.config = config;
    this.lengthMetres = options.lengthMetres ?? ROUTE_LENGTH_METRES;
    this.chunkCount = Math.ceil(this.lengthMetres / config.chunkLengthMetres);
    this.label = options.label ?? 'Snake Way';
    this.profileProvider = options.profileProvider;
    this.halfWidthProvider = options.halfWidthProvider;
  }

  /** True when this route is an authored developer fixture, not Snake Way. */
  get isFixture(): boolean {
    return this.profileProvider !== undefined;
  }

  /** Number of chunks actually generated so far. Surfaced in the dev HUD. */
  get builtChunkCount(): number {
    return this.chunkBuildCount;
  }

  get cachedChunkCount(): number {
    return this.cache.size;
  }

  clampStationMetres(stationMetres: number): number {
    if (!Number.isFinite(stationMetres)) {
      return 0;
    }
    return Math.min(this.lengthMetres, Math.max(0, stationMetres));
  }

  clampChunkIndex(chunkIndex: number): number {
    return Math.min(this.chunkCount - 1, Math.max(0, chunkIndex));
  }

  getChunk(chunkIndex: number): RouteChunk {
    const index = this.clampChunkIndex(chunkIndex);
    const cached = this.cache.get(index);
    if (cached !== undefined) {
      return cached;
    }
    const chunk =
      this.profileProvider === undefined
        ? buildChunk(this.worldSeedWord, index, this.config)
        : buildChunkFromProfile(this.profileProvider(index), this.config.sampleSpacingMetres);
    this.chunkBuildCount += 1;
    this.cache.set(index, chunk);
    while (this.cache.size > this.config.chunkCacheSize) {
      const oldest = this.cache.keys().next();
      if (oldest.done === true) {
        break;
      }
      this.cache.delete(oldest.value);
    }
    return chunk;
  }

  chunkIndexForStation(stationMetres: number): number {
    return this.clampChunkIndex(
      stationToChunk(this.clampStationMetres(stationMetres), this.config.chunkLengthMetres)
        .chunkIndex,
    );
  }

  /**
   * The start frame of chunk `chunkIndex`, expressed in the start frame of
   * chunk `anchorChunkIndex`.
   *
   * Cost is O(|chunkIndex - anchorChunkIndex|), never O(chunkIndex). Only the
   * handful of chunks in the render window is ever walked, which is why the
   * game never needs an absolute world position.
   */
  chunkFrameRelativeTo(chunkIndex: number, anchorChunkIndex: number): Frame {
    const target = this.clampChunkIndex(chunkIndex);
    const anchor = this.clampChunkIndex(anchorChunkIndex);
    let frame: Frame = IDENTITY_FRAME;
    if (target > anchor) {
      for (let i = anchor; i < target; i += 1) {
        frame = composeFrames(frame, this.getChunk(i).endDelta);
      }
    } else if (target < anchor) {
      for (let i = anchor; i > target; i -= 1) {
        frame = composeFrames(frame, invertFrame(this.getChunk(i - 1).endDelta));
      }
    }
    return frame;
  }

  /**
   * Road half-width at a station.
   *
   * Constant for the procedural route; the speed fixtures supply a
   * station-dependent profile, which is the M0.1 feasibility hypothesis
   * (wider road in later, faster regions).
   */
  halfWidthAtStation(stationMetres: number): number {
    if (this.halfWidthProvider !== undefined) {
      return this.halfWidthProvider(stationMetres);
    }
    return this.config.roadWidthMetres / 2;
  }

  /**
   * Samples the centreline at a global station, expressed in the coordinates
   * of `anchorChunkIndex`.
   */
  sampleAtStation(stationMetres: number, anchorChunkIndex: number): RouteSample {
    const station = this.clampStationMetres(stationMetres);
    const { chunkIndex, localStationMetres } = stationToChunk(
      station,
      this.config.chunkLengthMetres,
    );
    const index = this.clampChunkIndex(chunkIndex);
    const local =
      index === chunkIndex ? localStationMetres : station - index * this.config.chunkLengthMetres;
    const chunk = this.getChunk(index);
    const sample = sampleChunk(chunk, local);
    const chunkFrame = this.chunkFrameRelativeTo(index, anchorChunkIndex);
    return {
      chunkIndex: index,
      localStationMetres: local,
      position: transformPoint(chunkFrame, sample.position),
      yawRadians: chunkFrame.yawRadians + sample.yawRadians,
      pitchRadians: sample.pitchRadians,
      curvaturePerMetre: sample.curvaturePerMetre,
    };
  }

  /** Curvature at a station. Cheap: no frame composition involved. */
  curvatureAtStation(stationMetres: number): number {
    const station = this.clampStationMetres(stationMetres);
    const { chunkIndex, localStationMetres } = stationToChunk(
      station,
      this.config.chunkLengthMetres,
    );
    const index = this.clampChunkIndex(chunkIndex);
    const local =
      index === chunkIndex ? localStationMetres : station - index * this.config.chunkLengthMetres;
    return sampleChunk(this.getChunk(index), local).curvaturePerMetre;
  }
}
