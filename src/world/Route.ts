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
import { buildChunk, sampleChunk, type RouteChunk } from './PathGenerator.js';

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

export class Route {
  readonly worldSeed: string;
  readonly worldSeedWord: number;
  readonly config: RouteConfig;
  readonly lengthMetres: number = ROUTE_LENGTH_METRES;
  readonly chunkCount: number;

  private readonly cache = new Map<number, RouteChunk>();
  private chunkBuildCount = 0;

  constructor(worldSeed: string, config: RouteConfig) {
    this.worldSeed = worldSeed;
    this.worldSeedWord = hashSeedString(worldSeed);
    this.config = config;
    this.chunkCount = Math.ceil(ROUTE_LENGTH_METRES / config.chunkLengthMetres);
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
    const chunk = buildChunk(this.worldSeedWord, index, this.config);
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

  /** Road half-width at a station. Constant in M0; kept as a function of station. */
  halfWidthAtStation(_stationMetres: number): number {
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
