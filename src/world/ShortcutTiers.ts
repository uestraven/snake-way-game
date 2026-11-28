/**
 * Shortcut difficulty tiers, derived from MEASURED jump capability (M1 section 9).
 *
 * The generator uses these to decide how wide to make the gap in a formation
 * that is meant to be jumpable, and the validation pipeline uses them to
 * classify what the finished route actually offers. Both read the same table,
 * so a formation cannot claim to be "beginner" while being physically out of
 * reach.
 *
 * Where the numbers come from
 * ---------------------------
 * `npm run report:jumps` measures the implemented physics on a flat, straight,
 * wide surface, holding Space and forward -- which is what a player trying to
 * make a jump actually does. Measured horizontal range:
 *
 *     standing      14.6 m        coasting:   0.0 m
 *     walking  8    32.2 m                   12.4 m
 *     running 30    80.6 m                   46.5 m
 *     running 60   146.6 m                   93.0 m
 *     running 100  235.5 m                  159.2 m
 *
 * Each tier's maximum gap is **60% of the measured range at that tier's
 * speed**, not the full range. The 40% margin is deliberate and is the whole
 * reason these are not just the measured numbers:
 *
 *  - the measurement is on flat, straight road; a real formation has curvature
 *    at both ends, so the takeoff heading is rarely perfectly aligned;
 *  - the player chooses the takeoff point by eye, and being a few metres early
 *    costs range proportionally;
 *  - the landing has to be ON the far road, not merely level with it, and the
 *    road is 11 m wide;
 *  - a tier called "beginner" has to be makeable by someone who is not
 *    frame-perfect, or the label is a lie.
 *
 * The `precision` tier is the deliberate exception: it is allowed up to 85% of
 * the measured range at 100 m/s, because its entire purpose is to be hard.
 *
 * These bounds are asserted against a live re-measurement in
 * `tests/unit/shortcutTiers.test.ts`, so a change to jump physics fails the
 * test rather than silently making a generated shortcut unreachable.
 */

export interface ShortcutTier {
  readonly id: 'beginner' | 'intermediate' | 'fast' | 'maximum' | 'precision';
  readonly description: string;
  /** Smallest gap that belongs to this tier, metres. */
  readonly minimumGapMetres: number;
  /** Largest gap that belongs to this tier, metres. */
  readonly maximumGapMetres: number;
  /** Running speed a player needs before this tier is reachable, m/s. */
  readonly reachableFromSpeedMetresPerSecond: number;
  /** Measured range at that speed holding Space and forward, metres. */
  readonly measuredRangeAtSpeedMetres: number;
}

/**
 * The brief (section 9) names four categories: beginner, intermediate,
 * maximum-speed and difficult precision. These five refine that: `fast` is
 * split out at 60 m/s because the owner identified 60 m/s specifically as the
 * speed that was enjoyable, so it is worth having formations that become
 * reachable exactly there rather than folding it into a 48..141 m band.
 */
export const SHORTCUT_TIERS: readonly ShortcutTier[] = [
  {
    id: 'beginner',
    description: 'reachable at walking speed; teaches the mechanic',
    minimumGapMetres: 8,
    maximumGapMetres: 19,
    reachableFromSpeedMetresPerSecond: 8,
    measuredRangeAtSpeedMetres: 32.2,
  },
  {
    id: 'intermediate',
    description: 'needs the initial running speed',
    minimumGapMetres: 19,
    maximumGapMetres: 48,
    reachableFromSpeedMetresPerSecond: 30,
    measuredRangeAtSpeedMetres: 80.6,
  },
  {
    id: 'fast',
    description: 'needs the trained running speed the owner enjoyed',
    minimumGapMetres: 48,
    maximumGapMetres: 87,
    reachableFromSpeedMetresPerSecond: 60,
    measuredRangeAtSpeedMetres: 146.6,
  },
  {
    id: 'maximum',
    description: 'needs the production speed cap',
    minimumGapMetres: 87,
    maximumGapMetres: 141,
    reachableFromSpeedMetresPerSecond: 100,
    measuredRangeAtSpeedMetres: 235.5,
  },
  {
    id: 'precision',
    description: 'at the cap, with little margin; deliberately difficult',
    minimumGapMetres: 141,
    maximumGapMetres: 200,
    reachableFromSpeedMetresPerSecond: 100,
    measuredRangeAtSpeedMetres: 235.5,
  },
];

/** Safety margin applied to every tier except `precision`. */
export const TIER_SAFETY_FRACTION = 0.6;
/** The looser margin `precision` is allowed, because being hard is its point. */
export const PRECISION_TIER_FRACTION = 0.85;

/** Largest gap any tier claims is reachable, metres. */
export const MAXIMUM_REACHABLE_GAP_METRES = 200;

/**
 * The tier a gap belongs to, or null if no tier claims it is reachable.
 *
 * A null result is not a bug in the generator: incidental proximity wider than
 * any jump is expected to exist, and the validation pipeline reports it as
 * incidental rather than as a shortcut.
 */
export function shortcutTierForGap(gapMetres: number): ShortcutTier | null {
  for (const tier of SHORTCUT_TIERS) {
    if (gapMetres >= tier.minimumGapMetres && gapMetres < tier.maximumGapMetres) {
      return tier;
    }
  }
  return null;
}

/** The tier with a given id. Throws rather than returning undefined. */
export function shortcutTier(id: ShortcutTier['id']): ShortcutTier {
  const found = SHORTCUT_TIERS.find((tier) => tier.id === id);
  if (found === undefined) {
    throw new Error(`unknown shortcut tier: ${id}`);
  }
  return found;
}
