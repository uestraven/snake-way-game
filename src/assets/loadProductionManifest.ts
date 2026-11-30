/**
 * Fetching and checking the production asset manifest (M1.4-A section 15).
 *
 * The manifest is a JSON file rather than a TypeScript constant on purpose:
 * the art agent has to be able to read and amend it, and a `.ts` file full of
 * engine types is a worse document than a flat list of requirements. The cost
 * of that choice is that the file can be wrong at runtime, so it is parsed
 * defensively and validated before anything acts on it.
 *
 * A bad or missing manifest is **not fatal**. The game renders with its
 * technical placeholders, the HUD reports the problem, and the reason is kept
 * for the report. A game that refused to start because an art manifest had a
 * typo would be a worse failure than one that started without artwork.
 */

import {
  validateManifest,
  type ManifestProblem,
  type ProductionAssetManifest,
} from './AssetManifest.js';

export interface ManifestLoadSuccess {
  readonly ok: true;
  readonly manifest: ProductionAssetManifest;
  /** Non-fatal problems, reported rather than thrown. */
  readonly problems: readonly ManifestProblem[];
}

export interface ManifestLoadFailure {
  readonly ok: false;
  readonly reason: 'fetch-failed' | 'parse-failed' | 'shape-invalid';
  readonly detail: string;
}

export type ManifestLoadResult = ManifestLoadSuccess | ManifestLoadFailure;

/**
 * Checks the parsed JSON has the shape the types claim.
 *
 * Narrow rather than exhaustive: this establishes that `assets` is an array of
 * objects with the fields `validateManifest` reads. The detailed per-asset
 * checks are that function's job, and doing them here as well would mean two
 * places to keep in step.
 */
function hasManifestShape(value: unknown): value is ProductionAssetManifest {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate = value as { manifestVersion?: unknown; assets?: unknown };
  if (typeof candidate.manifestVersion !== 'number' || !Array.isArray(candidate.assets)) {
    return false;
  }
  return candidate.assets.every((asset) => {
    if (typeof asset !== 'object' || asset === null) {
      return false;
    }
    const entry = asset as Record<string, unknown>;
    return (
      typeof entry['id'] === 'string' &&
      typeof entry['filename'] === 'string' &&
      typeof entry['kind'] === 'string' &&
      typeof entry['widthPixels'] === 'number' &&
      typeof entry['heightPixels'] === 'number' &&
      typeof entry['integrationStatus'] === 'string' &&
      typeof entry['approvalStatus'] === 'string' &&
      Array.isArray(entry['acceptanceCriteria'])
    );
  });
}

/** Parses manifest text. Separated from fetching so tests need no network. */
export function parseProductionManifest(text: string): ManifestLoadResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return {
      ok: false,
      reason: 'parse-failed',
      detail: error instanceof Error ? error.message : String(error),
    };
  }
  if (!hasManifestShape(parsed)) {
    return {
      ok: false,
      reason: 'shape-invalid',
      detail: 'the manifest is not an object with a numeric manifestVersion and an array of assets',
    };
  }
  return { ok: true, manifest: parsed, problems: validateManifest(parsed) };
}

/** Fetches and parses the manifest. Never throws. */
export async function loadProductionManifest(url: string): Promise<ManifestLoadResult> {
  let text: string;
  try {
    const response = await fetch(url);
    if (!response.ok) {
      return { ok: false, reason: 'fetch-failed', detail: `${url}: HTTP ${response.status}` };
    }
    text = await response.text();
  } catch (error) {
    return {
      ok: false,
      reason: 'fetch-failed',
      detail: `${url}: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
  return parseProductionManifest(text);
}
