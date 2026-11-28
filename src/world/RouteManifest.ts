/**
 * The route manifest and proximity table (M1 section 6).
 *
 * The problem
 * -----------
 * ADR-0001 generates the route as a curvature profile in arc length, which
 * makes station exact and chunk reconstruction O(1), and pays for it by
 * leaving absolute world position available only by dead reckoning -- walking
 * the chunks from zero. Through M0.2 that was acceptable because nothing
 * needed absolute position: chunks are drawn relative to a nearby anchor, and
 * the authoritative journey coordinate is station.
 *
 * M1 needs it for five separate things (section 6): detecting whether the road
 * passes through itself, placing landmarks, answering "what road is near this
 * point" for a non-adjacent section, validating the whole route offline, and
 * giving a save a stable identity. All five are the same missing fact.
 *
 * The answer: precompute, offline, and ship the result as data
 * -----------------------------------------------------------
 * Two artifacts, both built by `scripts/build-manifest.ts` and both pure
 * functions of (seed, generation version):
 *
 *  - **the manifest**: absolute frames for every Nth chunk. Position for any
 *    chunk is then the nearest anchor plus at most N-1 chunk compositions,
 *    which is O(N) rather than O(index). N is a measured trade-off between
 *    file size and reconstruction cost, reported by the builder.
 *  - **the proximity table**: every pair of non-adjacent chunks whose road
 *    comes close enough to matter, with the measured gap and a classification.
 *    This is what the runtime actually needs for cross-section collision, and
 *    it is small because the route is a one-dimensional object sprawling
 *    through three dimensions -- almost no pair qualifies.
 *
 * The proximity table replaces the general spatial index that
 * `GLOBAL_ROUTE_TOPOLOGY.md` proposed in M0.2. A hash grid over 500,000 chunk
 * bounding boxes answers "what is near this point" for an arbitrary point, but
 * the runtime never asks that: it asks "what else is near the chunk I am on",
 * which is a lookup keyed by chunk index. The grid is still built -- offline,
 * inside the builder, to FIND the pairs -- but it does not need to ship, which
 * takes the runtime artifact from megabytes to kilobytes.
 *
 * Accuracy, stated plainly
 * ------------------------
 * Absolute positions come from composing up to 500,000 frames, each of which
 * is itself a numerically integrated chunk. Composition is exact in Float64 to
 * ~1e-13 relative, but a systematic per-chunk heading bias accumulates. M0.2
 * recorded that quantifying this bias was required work before the manifest
 * could be used for collision rather than diagnostics; `scripts/manifest-bias.ts`
 * does that, and the measured figure is in the validation report. Where the
 * bias matters, the proximity table's gaps are re-measured LOCALLY -- between
 * two chunks using a frame composed over the short way round, not through the
 * global origin -- so a shortcut's gap does not inherit 500,000 chunks of
 * accumulated error.
 */

import type { RouteConfig } from '../config/GameConfig.js';
import { composeFrames, type Frame } from './Frames.js';
import {
  MAXIMUM_REACHABLE_GAP_METRES,
  shortcutTierForGap,
  type ShortcutTier,
} from './ShortcutTiers.js';

/** Absolute frame of one anchor chunk. */
export interface ManifestAnchor {
  readonly chunkIndex: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yawRadians: number;
}

/**
 * How two nearby pieces of road relate (M1 section 11's five categories).
 *
 * The distinction between the first two is the one that matters most: a road
 * that passes OVER itself with clearance is correct and intended
 * (`vertical-stack` formations do it deliberately), while a road that passes
 * THROUGH itself is broken. A validator that cannot tell them apart either
 * reports thousands of false failures or hides real ones.
 */
export type ProximityClass =
  'intersection' | 'overpass' | 'intentional' | 'reachable' | 'incidental';

export interface ProximityPair {
  readonly chunkA: number;
  readonly chunkB: number;
  /** Closest distance between road EDGES, metres. Negative means overlap. */
  readonly gapMetres: number;
  /** Vertical separation of the centrelines at the closest approach, metres. */
  readonly verticalSeparationMetres: number;
  readonly classification: ProximityClass;
  readonly tierId: ShortcutTier['id'] | null;
  /** Route distance skipped by crossing here, metres. */
  readonly routeSeparationMetres: number;
}

export interface RouteManifest {
  readonly generationVersion: number;
  readonly worldSeed: string;
  readonly chunkCount: number;
  readonly chunkLengthMetres: number;
  readonly strideChunks: number;
  readonly anchors: readonly ManifestAnchor[];
  readonly proximityPairs: readonly ProximityPair[];
  /**
   * Identity of this manifest's world, for save compatibility (section 17).
   *
   * A save records this. If the recorded hash does not match the running
   * build's, the geometry a save's station refers to may have moved, and the
   * save must not be loaded silently -- see `SAVE_STATE_CONTRACT.md`.
   */
  readonly contentHash: string;
  /** Measured dead-reckoning bias, metres per chunk composed. */
  readonly estimatedBiasMetresPerChunk: number;
}

/**
 * Minimum vertical clearance for an overpass to be safe, metres.
 *
 * Road slab thickness plus character height plus headroom. Below this the two
 * surfaces interfere even though their centrelines do not coincide: the
 * character would clip the underside of the deck above.
 */
export const MINIMUM_OVERPASS_CLEARANCE_METRES = 6;

/**
 * Centre-to-centre distance below which two non-adjacent chunks are examined.
 *
 * Wide enough to catch every reachable gap plus a margin, so that a pair just
 * outside jump range is still reported as incidental rather than missed. This
 * is the broad phase; the narrow phase measures the true centreline distance.
 */
export const PROXIMITY_SEARCH_RADIUS_METRES = MAXIMUM_REACHABLE_GAP_METRES + 120;

/**
 * Classifies a measured approach.
 *
 * Deliberately ordered: an intersection is an intersection whatever else is
 * true of it, and an overpass is checked before reachability so that a
 * vertically stacked deck is not reported as a horizontal shortcut.
 */
export function classifyProximity(options: {
  readonly gapMetres: number;
  readonly verticalSeparationMetres: number;
  readonly intendedByFormation: boolean;
}): { readonly classification: ProximityClass; readonly tierId: ShortcutTier['id'] | null } {
  const { gapMetres, verticalSeparationMetres, intendedByFormation } = options;

  if (gapMetres < 0) {
    // The road slabs overlap in plan. Safe only if one is clearly above the
    // other; otherwise it is a genuine intersection.
    if (verticalSeparationMetres >= MINIMUM_OVERPASS_CLEARANCE_METRES) {
      return { classification: 'overpass', tierId: null };
    }
    return { classification: 'intersection', tierId: null };
  }

  const tier = shortcutTierForGap(gapMetres);
  if (tier === null) {
    return { classification: 'incidental', tierId: null };
  }
  return {
    classification: intendedByFormation ? 'intentional' : 'reachable',
    tierId: tier.id,
  };
}

/** Index of the anchor at or before a chunk. */
export function anchorIndexForChunk(manifest: RouteManifest, chunkIndex: number): number {
  const stride = Math.max(1, manifest.strideChunks);
  return Math.min(manifest.anchors.length - 1, Math.max(0, Math.floor(chunkIndex / stride)));
}

export function anchorFrame(anchor: ManifestAnchor): Frame {
  return { x: anchor.x, y: anchor.y, z: anchor.z, yawRadians: anchor.yawRadians };
}

/**
 * Absolute frame of a chunk, reconstructed from the nearest anchor.
 *
 * `chunkDelta` supplies one chunk's end-to-start frame delta, which the caller
 * takes from `Route`. Keeping that a parameter is what stops this module from
 * depending on `Route` and creating a cycle (Route needs the manifest for
 * landmark queries).
 */
export function absoluteChunkFrame(
  manifest: RouteManifest,
  chunkIndex: number,
  chunkDelta: (index: number) => Frame,
): Frame {
  const index = Math.min(manifest.chunkCount - 1, Math.max(0, Math.floor(chunkIndex)));
  const anchorAt = anchorIndexForChunk(manifest, index);
  const anchor = manifest.anchors[anchorAt];
  if (anchor === undefined) {
    throw new Error(`manifest has no anchor ${anchorAt}`);
  }
  let frame = anchorFrame(anchor);
  for (let i = anchor.chunkIndex; i < index; i += 1) {
    frame = composeFrames(frame, chunkDelta(i));
  }
  return frame;
}

/** Proximity pairs involving a chunk. Linear in the table, which is small. */
export function pairsForChunk(
  manifest: RouteManifest,
  chunkIndex: number,
): readonly ProximityPair[] {
  return manifest.proximityPairs.filter(
    (pair) => pair.chunkA === chunkIndex || pair.chunkB === chunkIndex,
  );
}

/**
 * The chunks a given chunk should load collision geometry for, besides its own
 * neighbours.
 *
 * This is the whole runtime purpose of the table. Section 12: "A physically
 * reachable road section must not disappear merely because its route station
 * is far from the player's current station."
 */
export function foreignChunksNear(manifest: RouteManifest, chunkIndex: number): readonly number[] {
  const found = new Set<number>();
  for (const pair of manifest.proximityPairs) {
    if (pair.classification === 'incidental') {
      continue;
    }
    if (pair.chunkA === chunkIndex) {
      found.add(pair.chunkB);
    } else if (pair.chunkB === chunkIndex) {
      found.add(pair.chunkA);
    }
  }
  return [...found].sort((a, b) => a - b);
}

/**
 * Builds an index from chunk index to foreign chunks, once.
 *
 * `foreignChunksNear` is linear in the table; at streaming time it is called
 * every time the anchor chunk changes, so the table is inverted up front.
 */
export function buildForeignChunkIndex(
  manifest: RouteManifest,
): ReadonlyMap<number, readonly number[]> {
  const index = new Map<number, number[]>();
  const add = (from: number, to: number): void => {
    const existing = index.get(from);
    if (existing === undefined) {
      index.set(from, [to]);
    } else if (!existing.includes(to)) {
      existing.push(to);
    }
  };
  for (const pair of manifest.proximityPairs) {
    if (pair.classification === 'incidental') {
      continue;
    }
    add(pair.chunkA, pair.chunkB);
    add(pair.chunkB, pair.chunkA);
  }
  return index;
}

/** Counts by classification, for the validation report. */
export function proximitySummary(
  manifest: RouteManifest,
): Readonly<Record<ProximityClass, number>> {
  const counts: Record<ProximityClass, number> = {
    intersection: 0,
    overpass: 0,
    intentional: 0,
    reachable: 0,
    incidental: 0,
  };
  for (const pair of manifest.proximityPairs) {
    counts[pair.classification] += 1;
  }
  return counts;
}

/**
 * Stable identity for a generated world.
 *
 * Deliberately NOT a hash of the manifest file's bytes: anchor positions carry
 * accumulated floating-point error, so a harmless change to the integrator
 * would change every byte and invalidate every save. It hashes the inputs that
 * determine the geometry instead -- seed, generation version, and the route
 * parameters the generator reads. Section 17: "A future save must never
 * silently load into a materially different world."
 */
export function worldIdentityHash(
  worldSeed: string,
  generationVersion: number,
  route: RouteConfig,
): string {
  const parts = [
    worldSeed,
    `v${generationVersion}`,
    `chunk=${route.chunkLengthMetres}`,
    `sample=${route.sampleSpacingMetres}`,
    `width=${route.roadWidthMetres}`,
    `thickness=${route.roadThicknessMetres}`,
    `minRadius=${route.minimumCurveRadiusMetres}`,
    `grade=${route.maximumGrade}`,
  ].join('|');

  // FNV-1a, 64 bits as two 32-bit halves. A cryptographic hash would be
  // overkill: this detects accidental mismatch, not tampering.
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < parts.length; i += 1) {
    const code = parts.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ ((code << 3) | (i & 7)), 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}
