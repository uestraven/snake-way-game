/**
 * The cached archetype attempt indices must stay correct (M1.4-D2-P §5).
 *
 * Production skips the topology-rejection loop by using a precomputed list of
 * which candidate to accept for each archetype — 236 ms of the measured 458 ms
 * archetype build was spent extracting candidates purely to test them and then
 * discarding the meshes.
 *
 * The risk that creates is specific: if the lobe generator ever changes, the
 * cached indices go stale and production would build a DEFECTIVE archetype
 * without noticing, because it no longer checks. That is what this file
 * prevents. It is the guard that makes the optimisation safe, so it asserts
 * both halves of the claim:
 *
 *  - the cached index really does yield a clean archetype;
 *  - and for the archetypes that needed more than one attempt, the earlier
 *    candidates really are defective — otherwise the cached index is not the
 *    one the rejection loop would have chosen, and the shipped archetype is
 *    not the approved one.
 */

import { describe, expect, it } from 'vitest';
import {
  buildFormationLobes,
  classifyTopology,
  extractSurfaceNet,
  formationLobesAtAttempt,
  PRODUCTION_ARCHETYPE_ATTEMPTS,
  PRODUCTION_SEED_WORD,
} from '../../src/rendering/clouds/CloudFormationField.js';
import { combine32, createRngFromWords, hashSeedString, mix32 } from '../../src/core/Rng.js';
import { DEFAULT_CONFIG, DEFAULT_WORLD_SEED } from '../../src/config/GameConfig.js';

/** The production resolutions the cache is keyed to. */
const RESOLUTIONS = [
  DEFAULT_CONFIG.visual.proceduralClouds.nearResolution,
  DEFAULT_CONFIG.visual.proceduralClouds.farResolution,
] as const;

/** Reproduces the archetype stream exactly as the renderer derives it. */
function archetypeRng(index: number): ReturnType<typeof createRngFromWords> {
  const key = combine32(PRODUCTION_SEED_WORD, mix32(0xc10d + index));
  return createRngFromWords(key, mix32(key), combine32(key, index), mix32(key + index));
}

function isClean(lobes: ReturnType<typeof buildFormationLobes>): boolean {
  return RESOLUTIONS.every((resolution) => {
    const report = classifyTopology(extractSurfaceNet(lobes, resolution));
    return (
      report.openEdges === 0 &&
      report.nonManifoldEdges === 0 &&
      report.degenerateTriangles === 0 &&
      report.components === 1
    );
  });
}

describe('the cached archetype attempts match the production world', () => {
  it('is keyed to the actual production seed', () => {
    // If the world seed changes, the cache is for the wrong world and the
    // renderer must fall back to full rejection. That fallback is keyed on
    // this equality, so the equality itself is asserted.
    expect(PRODUCTION_SEED_WORD).toBe(hashSeedString(DEFAULT_WORLD_SEED));
  });

  it('is keyed to the production resolutions', () => {
    // The accepted index depends on the resolutions a candidate is tested at,
    // so the cache is only valid for these two.
    expect(RESOLUTIONS[0]).toBe(36);
    expect(RESOLUTIONS[1]).toBe(16);
  });

  it('has one entry per archetype', () => {
    expect(PRODUCTION_ARCHETYPE_ATTEMPTS).toHaveLength(
      DEFAULT_CONFIG.visual.proceduralClouds.archetypeCount,
    );
  });

  it('yields a topologically clean archetype for every entry', () => {
    // The half of the claim that protects the player: what production builds
    // is clean.
    for (let index = 0; index < PRODUCTION_ARCHETYPE_ATTEMPTS.length; index += 1) {
      const attempts = PRODUCTION_ARCHETYPE_ATTEMPTS[index] ?? 1;
      const lobes = formationLobesAtAttempt(archetypeRng(index), attempts);
      expect(isClean(lobes), `archetype ${index} at attempt ${attempts}`).toBe(true);
    }
  });

  it('skips exactly the candidates the rejection loop would have skipped', () => {
    // The half of the claim that protects the APPROVED LOOK: an index that
    // merely happens to be clean is not necessarily the one the rejection loop
    // picked, and a different index is a different formation — a silhouette
    // the owner never approved. So for every archetype that needed more than
    // one attempt, the candidates before it must genuinely be defective.
    let checkedSkips = 0;
    for (let index = 0; index < PRODUCTION_ARCHETYPE_ATTEMPTS.length; index += 1) {
      const attempts = PRODUCTION_ARCHETYPE_ATTEMPTS[index] ?? 1;
      if (attempts === 1) {
        continue;
      }
      const rng = archetypeRng(index);
      for (let attempt = 1; attempt < attempts; attempt += 1) {
        const skipped = buildFormationLobes(rng);
        expect(
          isClean(skipped),
          `archetype ${index} candidate ${attempt} should be defective`,
        ).toBe(false);
        checkedSkips += 1;
      }
    }
    // Two archetypes needed a second attempt when this was measured. If that
    // ever becomes zero the loop above tests nothing, so it is asserted.
    expect(checkedSkips).toBeGreaterThan(0);
  });

  it('produces the same lobes as the rejection loop it replaces', () => {
    // The strongest statement: the fast path and the slow path agree. This is
    // what makes the optimisation invisible rather than merely plausible.
    for (let index = 0; index < PRODUCTION_ARCHETYPE_ATTEMPTS.length; index += 1) {
      const attempts = PRODUCTION_ARCHETYPE_ATTEMPTS[index] ?? 1;
      const fast = formationLobesAtAttempt(archetypeRng(index), attempts);
      // The slow path, replayed by hand: draw candidates until one is clean.
      const rng = archetypeRng(index);
      let slow = buildFormationLobes(rng);
      let guard = 0;
      while (!isClean(slow) && guard < 24) {
        slow = buildFormationLobes(rng);
        guard += 1;
      }
      expect(fast, `archetype ${index}`).toEqual(slow);
    }
  });
});
