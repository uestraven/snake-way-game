/**
 * Runtime asset inventory (M1.4-E05-D review §5).
 *
 * The review asks for "explicit runtime asset inventory validation" as a
 * future improvement. It is fifteen lines, so it is a test rather than an
 * aspiration.
 *
 * What it prevents is specific and just happened: E05's integration moved
 * seven reference images out of `public/assets/art/` and repointed a manifest
 * entry at a new filename. Nothing in the build would have complained if one
 * of those moves had taken a *runtime* asset with it — the engine fetches
 * manifest filenames at load time, so a missing integrated asset is a blank
 * texture in the running game and silence everywhere else.
 *
 * The rule is deliberately narrow: an asset the manifest calls `integrated`
 * must exist on disk. Entries marked `missing` or `technical-placeholder` are
 * *expected* to be absent — that is what those statuses mean — so asserting
 * their presence would make the manifest's own honesty a test failure.
 */

import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import manifest from '../../public/assets/production-assets.json' with { type: 'json' };

interface ManifestAsset {
  readonly id: string;
  readonly filename: string;
  readonly integrationStatus: string;
  readonly widthPixels?: number;
  readonly heightPixels?: number;
}

const ASSETS = (manifest as { assets: ManifestAsset[] }).assets;
const ASSET_ROOT = 'public/assets';

describe('runtime asset inventory', () => {
  it('has assets to check', () => {
    expect(ASSETS.length).toBeGreaterThan(10);
  });

  it('every integrated asset exists on disk', () => {
    const integrated = ASSETS.filter((a) => a.integrationStatus === 'integrated');
    expect(integrated.length).toBeGreaterThan(0);
    const absent = integrated
      .filter((a) => !existsSync(join(ASSET_ROOT, a.filename)))
      .map((a) => `${a.id} -> ${a.filename}`);
    expect(absent, 'integrated assets missing from disk').toEqual([]);
  });

  it('does not claim an integration for a file that is not there', () => {
    // The converse, which is the failure mode that actually bites: a manifest
    // entry repointed at a filename nobody delivered reads as integrated and
    // renders as nothing.
    for (const asset of ASSETS) {
      const onDisk = existsSync(join(ASSET_ROOT, asset.filename));
      if (!onDisk) {
        expect(
          ['missing', 'technical-placeholder', 'not-submitted'],
          `${asset.id} is absent, so its status must say so (is "${asset.integrationStatus}")`,
        ).toContain(asset.integrationStatus);
      }
    }
  });

  it('keeps the E05 celestial horizon entry pointing at the delivered file', () => {
    const horizon = ASSETS.find((a) => a.id === 'sky-horizon-band');
    expect(horizon, 'sky-horizon-band must exist in the manifest').toBeDefined();
    expect(horizon?.filename).toBe('art/celestial-horizon.png');
    expect(horizon?.integrationStatus).toBe('integrated');
    expect(existsSync(join(ASSET_ROOT, horizon?.filename ?? ''))).toBe(true);
    // The dimensions the sky shader's mapping assumes.
    expect(horizon?.widthPixels).toBe(2048);
    expect(horizon?.heightPixels).toBe(512);
  });

  it('holds no reference artwork FILE under the runtime asset root', () => {
    // Checked against the FILESYSTEM, not the manifest.
    //
    // The first version of this asserted that no manifest entry had a
    // reference-shaped filename, and that was wrong: the manifest legitimately
    // documents `goku-master-reference.png` for the art agent, with
    // `integrationStatus: missing` and a usage note saying it is never loaded
    // by the engine. Describing an asset is not shipping it.
    //
    // What must not happen is a reference-shaped file being PRESENT under
    // `public/assets/`, because that directory is copied verbatim into the
    // bundle. The build guard in `scripts/check-production-build.mjs` catches
    // it there; this catches it on every commit instead of only when the
    // production check runs.
    const offenders: string[] = [];
    const walk = (directory: string): void => {
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const full = join(directory, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (/-preview\.|-concept\.|-mockup\.|reference[^/]*\./i.test(entry.name)) {
          offenders.push(full);
        }
      }
    };
    walk(ASSET_ROOT);
    expect(offenders, 'reference artwork must live in docs/art/source/').toEqual([]);
  });
});
