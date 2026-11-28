/**
 * Loads the generated route manifest at runtime.
 *
 * The manifest is data, not code: `scripts/build-manifest.ts` produces it
 * offline and it is committed. It is loaded through a dynamic import so it
 * becomes its own chunk rather than inflating the main bundle -- the proximity
 * table is the largest single artifact the game ships, and the game is
 * playable (if not jumpable between distant road) before it arrives.
 *
 * Identity checking is the point of `verifyManifest`. A manifest built from a
 * different seed or a different generation version describes different
 * geometry, and silently using it would put shortcut gaps and collision
 * geometry in places where the road is not. Section 17 asks for the same
 * guarantee for saves; this is the same check, applied one layer earlier.
 */

import {
  DEFAULT_WORLD_SEED,
  WORLD_GENERATION_VERSION,
  type RouteConfig,
} from '../config/GameConfig.js';
import { buildForeignChunkIndex, worldIdentityHash, type RouteManifest } from './RouteManifest.js';

export interface ManifestVerification {
  readonly ok: boolean;
  readonly problems: readonly string[];
}

/**
 * Checks a manifest against the running build.
 *
 * Returns problems rather than throwing: a mismatched manifest is a reason to
 * play without cross-section collision, not a reason to fail to start. The
 * caller decides, and the HUD says which happened.
 */
export function verifyManifest(
  manifest: RouteManifest,
  worldSeed: string,
  route: RouteConfig,
): ManifestVerification {
  const problems: string[] = [];
  if (manifest.worldSeed !== worldSeed) {
    problems.push(`manifest seed "${manifest.worldSeed}" is not the running seed "${worldSeed}"`);
  }
  if (manifest.generationVersion !== WORLD_GENERATION_VERSION) {
    problems.push(
      `manifest generation version ${manifest.generationVersion} is not the running version ${WORLD_GENERATION_VERSION}`,
    );
  }
  const expectedHash = worldIdentityHash(worldSeed, WORLD_GENERATION_VERSION, route);
  if (manifest.contentHash !== expectedHash) {
    problems.push(
      `manifest world identity ${manifest.contentHash} does not match this build's ${expectedHash}`,
    );
  }
  if (manifest.chunkLengthMetres !== route.chunkLengthMetres) {
    problems.push(
      `manifest chunk length ${manifest.chunkLengthMetres} m is not the running ${route.chunkLengthMetres} m`,
    );
  }
  return { ok: problems.length === 0, problems };
}

export interface LoadedManifest {
  readonly manifest: RouteManifest;
  readonly verification: ManifestVerification;
  readonly foreignChunkIndex: ReadonlyMap<number, readonly number[]>;
}

/**
 * Loads and verifies the committed manifest.
 *
 * Resolves to null when there is no manifest to load, which is a legitimate
 * state: a fresh clone that has not run `npm run build:manifest` still plays,
 * it simply has no cross-section collision on the generated route.
 */
export async function loadRouteManifest(
  worldSeed: string = DEFAULT_WORLD_SEED,
  route?: RouteConfig,
): Promise<LoadedManifest | null> {
  let manifest: RouteManifest;
  try {
    const module = (await import('./generated/route-manifest.json')) as {
      readonly default: RouteManifest;
    };
    manifest = module.default;
  } catch {
    return null;
  }

  const verification =
    route === undefined ? { ok: true, problems: [] } : verifyManifest(manifest, worldSeed, route);

  return {
    manifest,
    verification,
    // An unverified manifest contributes no collision geometry. Using its
    // pairs anyway would place landing surfaces where this build has no road.
    foreignChunkIndex: verification.ok ? buildForeignChunkIndex(manifest) : new Map(),
  };
}
