/**
 * A world is one or more route SECTIONS placed in a shared coordinate frame.
 *
 * M0 and M0.1 had exactly one section: Snake Way itself. M0.2 adds
 * cross-section jumping, which needs two things the single-route model could
 * not provide:
 *
 *  1. Several pieces of road coexisting in one space, with known relative
 *     positions. A section's geometry is still generated in its own local
 *     frame; `baseFrame` places that frame in the shared world.
 *  2. A spatial query: "given a point, is there a road surface near it?" —
 *     which is what a landing is. The curvilinear chart cannot answer this,
 *     because it only describes one section.
 *
 * ---------------------------------------------------------------------------
 * Coordinate frames
 * ---------------------------------------------------------------------------
 *
 * Everything the simulation and renderer see is expressed in the ANCHOR FRAME:
 * the start frame of the anchor chunk of the anchor section. That is the same
 * floating-origin scheme as M0 (ADR-0003), extended with a section index.
 *
 *   section-local  -> chunk-local, via Route.chunkFrameRelativeTo(chunk, 0)
 *   shared world   -> section-local, via the section's baseFrame
 *   anchor frame   -> shared world, via the anchor's absolute frame
 *
 * For a SINGLE-section world the shared world frame is never needed: chunk
 * frames are composed relative to the anchor chunk directly, which is O(render
 * window) and never O(chunk index). That property is what makes station
 * 999,999 km affordable, so it is preserved exactly. The absolute-frame path
 * is used only when a world genuinely has more than one section, and the
 * multi-section worlds are small developer fixtures.
 *
 * ---------------------------------------------------------------------------
 * Production note
 * ---------------------------------------------------------------------------
 *
 * `findSurface` here is a bounded brute-force search with per-chunk
 * axis-aligned bounding boxes for rejection. That is adequate for a handful of
 * short sections. The production route needs a precomputed manifest plus a
 * spatial index; see docs/architecture/GLOBAL_ROUTE_TOPOLOGY.md.
 */

import {
  composeFrames,
  IDENTITY_FRAME,
  invertFrame,
  lateralDirection,
  transformPoint,
  type Frame,
  type Vector3Like,
} from './Frames.js';
import { sampleChunk, type RouteChunk } from './PathGenerator.js';
import type { Route, RouteSample } from './Route.js';

export interface RouteSection {
  readonly id: string;
  readonly label: string;
  readonly route: Route;
  /** The section's chunk-0 start frame, in shared world coordinates. */
  readonly baseFrame: Frame;
  /**
   * Station on the conceptual whole route that corresponds to this section's
   * station zero.
   *
   * For Snake Way itself this is 0 and the section station IS the route
   * position. The handcrafted jump fixtures use it to make "a later section"
   * meaningful, which is what lets the shortcut accounting in M0.2 §8 decide
   * whether a landing advanced or regressed the journey.
   */
  readonly routeStationOffsetMetres: number;
  /**
   * False for scenery that must not be landed on. Every section in M0.2 is
   * landable; the flag exists so the endpoint fixture's planet does not have
   * to be a section.
   */
  readonly landable: boolean;
}

/** Where the floating origin currently sits. */
export interface WorldAnchor {
  readonly sectionIndex: number;
  readonly chunkIndex: number;
}

export interface SurfaceHit {
  readonly sectionIndex: number;
  readonly stationMetres: number;
  readonly lateralMetres: number;
  /** Signed height of the queried point above the surface, metres. */
  readonly heightMetres: number;
  readonly halfWidthMetres: number;
  /** Road tangent yaw at that station, in anchor-frame coordinates. */
  readonly yawRadians: number;
  /** Centreline point at that station, in anchor-frame coordinates. */
  readonly centrelinePoint: Vector3Like;
}

export interface FindSurfaceOptions {
  /** Horizontal search radius, metres. */
  readonly radiusMetres: number;
  /**
   * Only consider surfaces whose own height is within this distance of the
   * query point vertically. Keeps a jump from snapping onto a section
   * hundreds of metres below.
   */
  readonly verticalRangeMetres: number;
  /** Chunks either side of the anchor chunk searched within the anchor section. */
  readonly anchorChunkWindow: number;
  /** Hard cap on chunks searched per section, so a long section cannot stall a frame. */
  readonly maxChunksPerSection: number;
}

export const DEFAULT_FIND_SURFACE_OPTIONS: FindSurfaceOptions = {
  radiusMetres: 220,
  verticalRangeMetres: 400,
  anchorChunkWindow: 2,
  maxChunksPerSection: 48,
};

interface ChunkBounds {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  readonly minZ: number;
  readonly maxZ: number;
}

/** Stride used when scanning a chunk's sample table for the nearest point. */
const COARSE_SAMPLE_STRIDE = 8;

const EMPTY_CHUNK_LIST: readonly number[] = [];

export class World {
  /**
   * Chunks reachable from a given chunk despite being far away along the route.
   *
   * Empty unless a proximity table has been supplied. A world without one
   * behaves exactly as it did in M0.2 -- the developer fixtures do not need a
   * table, because their sections are short enough to search exhaustively.
   */
  private foreignChunkIndex: ReadonlyMap<number, readonly number[]> = new Map();

  readonly sections: readonly RouteSection[];

  /** Cache of chunk bounds in CHUNK-LOCAL coordinates, keyed "section:chunk". */
  private readonly boundsCache = new Map<string, ChunkBounds>();
  /** Cache of a chunk's frame within its own section, keyed "section:chunk". */
  private readonly sectionFrameCache = new Map<string, Frame>();

  /**
   * Supplies the proximity table that makes non-adjacent road collidable.
   *
   * Separate from the constructor because a world is useful without one -- the
   * developer fixtures have no table, and the production world's table is
   * loaded asynchronously as data.
   */
  setProximityIndex(index: ReadonlyMap<number, readonly number[]>): void {
    this.foreignChunkIndex = index;
  }

  /** Chunks the proximity table says are reachable from this one. */
  foreignChunksFor(chunkIndex: number): readonly number[] {
    return this.foreignChunkIndex.get(chunkIndex) ?? EMPTY_CHUNK_LIST;
  }

  constructor(sections: readonly RouteSection[]) {
    if (sections.length === 0) {
      throw new Error('A world needs at least one section');
    }
    this.sections = sections;
  }

  /** Convenience: builds a single-section world from one route. */
  static single(route: Route): World {
    return new World([
      {
        id: 'main',
        label: route.label,
        route,
        baseFrame: IDENTITY_FRAME,
        landable: true,
        routeStationOffsetMetres: 0,
      },
    ]);
  }

  get isMultiSection(): boolean {
    return this.sections.length > 1;
  }

  section(index: number): RouteSection {
    const found = this.sections[Math.min(this.sections.length - 1, Math.max(0, index))];
    if (found === undefined) {
      throw new Error(`World has no section ${index}`);
    }
    return found;
  }

  /** The route of the section the anchor is on. Used by single-section callers. */
  routeOf(sectionIndex: number): Route {
    return this.section(sectionIndex).route;
  }

  /** A chunk's start frame within its own section (relative to that section's chunk 0). */
  private frameWithinSection(sectionIndex: number, chunkIndex: number): Frame {
    const key = `${sectionIndex}:${chunkIndex}`;
    const cached = this.sectionFrameCache.get(key);
    if (cached !== undefined) {
      return cached;
    }
    const frame = this.section(sectionIndex).route.chunkFrameRelativeTo(chunkIndex, 0);
    this.sectionFrameCache.set(key, frame);
    return frame;
  }

  /** A chunk's start frame in shared world coordinates. */
  private absoluteChunkFrame(sectionIndex: number, chunkIndex: number): Frame {
    const section = this.section(sectionIndex);
    return composeFrames(section.baseFrame, this.frameWithinSection(sectionIndex, chunkIndex));
  }

  /**
   * A chunk's start frame expressed in the anchor frame.
   *
   * Within the anchor's own section this walks only the chunks between the
   * anchor and the target, which is the O(window) path M0 relied on. Across
   * sections it goes via shared world coordinates, which is O(chunk index)
   * within each section — acceptable only because multi-section worlds are
   * small developer fixtures.
   */
  chunkFrame(sectionIndex: number, chunkIndex: number, anchor: WorldAnchor): Frame {
    if (sectionIndex === anchor.sectionIndex) {
      return this.section(sectionIndex).route.chunkFrameRelativeTo(chunkIndex, anchor.chunkIndex);
    }
    const anchorAbsolute = this.absoluteChunkFrame(anchor.sectionIndex, anchor.chunkIndex);
    const targetAbsolute = this.absoluteChunkFrame(sectionIndex, chunkIndex);
    return composeFrames(invertFrame(anchorAbsolute), targetAbsolute);
  }

  /** Centreline sample at a station on a section, in anchor-frame coordinates. */
  sampleAtStation(sectionIndex: number, stationMetres: number, anchor: WorldAnchor): RouteSample {
    const route = this.section(sectionIndex).route;
    if (sectionIndex === anchor.sectionIndex) {
      return route.sampleAtStation(stationMetres, anchor.chunkIndex);
    }
    // Sample in the section's own chunk-0 frame, then map into the anchor frame.
    const local = route.sampleAtStation(stationMetres, 0);
    const toAnchor = this.chunkFrame(sectionIndex, 0, anchor);
    const position = transformPoint(toAnchor, local.position);
    return {
      ...local,
      position,
      yawRadians: local.yawRadians + toAnchor.yawRadians,
    };
  }

  private chunkBounds(sectionIndex: number, chunkIndex: number, chunk: RouteChunk): ChunkBounds {
    const key = `${sectionIndex}:${chunkIndex}`;
    const cached = this.boundsCache.get(key);
    if (cached !== undefined) {
      return cached;
    }
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < chunk.sampleCount; i += 1) {
      const x = chunk.positionX[i] ?? 0;
      const y = chunk.positionY[i] ?? 0;
      const z = chunk.positionZ[i] ?? 0;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    const bounds: ChunkBounds = { minX, maxX, minY, maxY, minZ, maxZ };
    this.boundsCache.set(key, bounds);
    return bounds;
  }

  /** Chunk indices worth searching in a section for a query near `point`. */
  private candidateChunks(
    sectionIndex: number,
    anchor: WorldAnchor,
    options: FindSurfaceOptions,
  ): number[] {
    const route = this.section(sectionIndex).route;
    if (sectionIndex === anchor.sectionIndex) {
      const first = route.clampChunkIndex(anchor.chunkIndex - options.anchorChunkWindow);
      const last = route.clampChunkIndex(anchor.chunkIndex + options.anchorChunkWindow);
      const indices: number[] = [];
      for (let i = first; i <= last; i += 1) {
        indices.push(i);
      }
      // M1 section 12: "A physically reachable road section must not disappear
      // merely because its route station is far from the player's current
      // station." A window around the anchor is exactly that failure -- a
      // switchback's far leg can be 400 m away in space and 900 m away along
      // the route, which is inside the window, but the far side of a
      // vertically stacked deck is 2 km away along the route and would be
      // missed.
      //
      // The proximity table says which chunks those are. It is keyed by chunk
      // and holds only pairs that are close enough to land on or collide with,
      // so this adds a handful of chunks, not a search.
      for (const foreign of this.foreignChunksFor(anchor.chunkIndex)) {
        if (foreign < first || foreign > last) {
          indices.push(route.clampChunkIndex(foreign));
        }
      }
      return indices;
    }
    const count = Math.min(route.chunkCount, options.maxChunksPerSection);
    const indices: number[] = [];
    for (let i = 0; i < count; i += 1) {
      indices.push(i);
    }
    return indices;
  }

  /**
   * Finds the road surface nearest to `point` (given in anchor-frame
   * coordinates), or null if none is within range.
   *
   * "Nearest" means: inside the road's lateral bounds, within the vertical
   * range, and with the smallest absolute height difference — preferring a
   * surface the point is above over one it is below.
   */
  findSurface(
    point: Vector3Like,
    anchor: WorldAnchor,
    options: FindSurfaceOptions = DEFAULT_FIND_SURFACE_OPTIONS,
  ): SurfaceHit | null {
    let best: SurfaceHit | null = null;
    let bestScore = Number.POSITIVE_INFINITY;

    for (let sectionIndex = 0; sectionIndex < this.sections.length; sectionIndex += 1) {
      const section = this.sections[sectionIndex];
      if (section === undefined || !section.landable) {
        continue;
      }
      const route = section.route;

      for (const chunkIndex of this.candidateChunks(sectionIndex, anchor, options)) {
        const chunk = route.getChunk(chunkIndex);
        const frame = this.chunkFrame(sectionIndex, chunkIndex, anchor);
        // Bring the query point into chunk-local coordinates once per chunk.
        const local = transformPoint(invertFrame(frame), point);
        const bounds = this.chunkBounds(sectionIndex, chunkIndex, chunk);
        const halfWidth = route.halfWidthAtStation(chunkIndex * route.config.chunkLengthMetres);
        const margin = halfWidth + options.radiusMetres;

        if (
          local.x < bounds.minX - margin ||
          local.x > bounds.maxX + margin ||
          local.z < bounds.minZ - margin ||
          local.z > bounds.maxZ + margin ||
          local.y < bounds.minY - options.verticalRangeMetres ||
          local.y > bounds.maxY + options.verticalRangeMetres
        ) {
          continue;
        }

        // Coarse scan for the nearest sample in the horizontal plane, then
        // refine within one coarse stride.
        let bestIndex = 0;
        let bestDistanceSquared = Number.POSITIVE_INFINITY;
        for (let i = 0; i < chunk.sampleCount; i += COARSE_SAMPLE_STRIDE) {
          const dx = local.x - (chunk.positionX[i] ?? 0);
          const dz = local.z - (chunk.positionZ[i] ?? 0);
          const d = dx * dx + dz * dz;
          if (d < bestDistanceSquared) {
            bestDistanceSquared = d;
            bestIndex = i;
          }
        }
        const from = Math.max(0, bestIndex - COARSE_SAMPLE_STRIDE);
        const to = Math.min(chunk.sampleCount - 1, bestIndex + COARSE_SAMPLE_STRIDE);
        for (let i = from; i <= to; i += 1) {
          const dx = local.x - (chunk.positionX[i] ?? 0);
          const dz = local.z - (chunk.positionZ[i] ?? 0);
          const d = dx * dx + dz * dz;
          if (d < bestDistanceSquared) {
            bestDistanceSquared = d;
            bestIndex = i;
          }
        }

        if (Math.sqrt(bestDistanceSquared) > options.radiusMetres + halfWidth) {
          continue;
        }

        // Refine to a sub-sample station by projecting onto the local tangent.
        const localStation = bestIndex * chunk.sampleSpacingMetres;
        const sample = sampleChunk(chunk, localStation);
        const forwardX = Math.cos(sample.yawRadians);
        const forwardZ = -Math.sin(sample.yawRadians);
        const offsetX = local.x - sample.position.x;
        const offsetZ = local.z - sample.position.z;
        const along = offsetX * forwardX + offsetZ * forwardZ;
        // A point that lies beyond this chunk's own station span belongs to a
        // NEIGHBOURING chunk, and the neighbour will report it correctly.
        // Without this rejection the clamp below would manufacture a hit at
        // this chunk's end: a character landing 13 m past a chunk boundary was
        // snapped 13 m backwards onto the previous chunk's final sample.
        const candidateLocalStation = localStation + along;
        const stationTolerance = chunk.sampleSpacingMetres;
        if (
          candidateLocalStation < -stationTolerance ||
          candidateLocalStation > chunk.lengthMetres + stationTolerance
        ) {
          continue;
        }
        const refinedLocalStation = Math.min(
          chunk.lengthMetres,
          Math.max(0, candidateLocalStation),
        );
        const refined = sampleChunk(chunk, refinedLocalStation);
        const refinedLateralDir = lateralDirection(refined.yawRadians);
        const refinedOffsetX = local.x - refined.position.x;
        const refinedOffsetZ = local.z - refined.position.z;
        const lateral = refinedOffsetX * refinedLateralDir.x + refinedOffsetZ * refinedLateralDir.z;
        const height = local.y - refined.position.y;

        const station = route.clampStationMetres(
          chunkIndex * route.config.chunkLengthMetres + refinedLocalStation,
        );
        const surfaceHalfWidth = route.halfWidthAtStation(station);
        if (Math.abs(lateral) > surfaceHalfWidth) {
          continue;
        }
        if (Math.abs(height) > options.verticalRangeMetres) {
          continue;
        }

        // Prefer a surface below the point (height >= 0) over one above it.
        const score = height >= 0 ? height : Math.abs(height) * 4 + 1000;
        if (score < bestScore) {
          bestScore = score;
          const centrelineWorld = transformPoint(frame, refined.position);
          best = {
            sectionIndex,
            stationMetres: station,
            lateralMetres: lateral,
            heightMetres: height,
            halfWidthMetres: surfaceHalfWidth,
            yawRadians: frame.yawRadians + refined.yawRadians,
            centrelinePoint: centrelineWorld,
          };
        }
      }
    }

    return best;
  }

  /** Drops cached frames and bounds. Called when the anchor section changes. */
  invalidateCaches(): void {
    this.boundsCache.clear();
    this.sectionFrameCache.clear();
  }
}
