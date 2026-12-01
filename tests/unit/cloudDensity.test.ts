/**
 * M1.4-D2-O §14 — cloud density, layering and culling bounds, without a
 * browser.
 *
 * The browser suite proves culling does not change the picture and measures
 * coverage. What is here is the part that can be stated as arithmetic: that the
 * two cloud layers are independent, that density configuration behaves
 * monotonically, that placement stays deterministic under every new knob, and
 * that the culling bound is CONSERVATIVE — the last of these being the one
 * whose failure mode is a visible pop at the screen edge.
 */

import { describe, expect, it } from 'vitest';
import {
  buildCleanFormationLobes,
  buildFormationLobes,
  densityAt,
  extractSurfaceNet,
  ISO_LEVEL,
  lobeBoundingRadius,
  placeFormations,
  type CloudFieldOptions,
} from '../../src/rendering/clouds/CloudFormationField.js';
import { createRngFromWords } from '../../src/core/Rng.js';

function rng(seed: number): ReturnType<typeof createRngFromWords> {
  return createRngFromWords(seed, seed ^ 0x9e3779b9, seed + 0x85ebca6b, seed * 2 + 1);
}

const BASE: CloudFieldOptions = {
  worldSeedWord: 0x4b1d7a21,
  cellSizeMetres: 360,
  cellRadius: 4,
  formationsPerCell: 3,
  archetypeCount: 8,
  minScaleMetres: 70,
  maxScaleMetres: 300,
  verticalSpreadMetres: 32,
};

describe('the culling bound is conservative', () => {
  it('contains every lobe of the formation', () => {
    // The bound is a sphere about the formation's own origin, so it must reach
    // past the furthest point of the furthest lobe.
    for (let seed = 1; seed <= 24; seed += 1) {
      const lobes = buildFormationLobes(rng(seed));
      const radius = lobeBoundingRadius(lobes);
      for (const lobe of lobes) {
        const reach = Math.hypot(lobe.x, lobe.y, lobe.z) + lobe.radius;
        expect(radius, `formation ${seed}`).toBeGreaterThanOrEqual(reach - 1e-9);
      }
    }
  });

  it('contains every vertex of the extracted mesh', () => {
    // The assertion that actually matters: the bound is used against the MESH,
    // and a bound derived from the lobes would be wrong if the isosurface
    // could bulge outside their union. It cannot -- density is zero beyond
    // every lobe's radius, so the surface is strictly inside the support --
    // and this measures that rather than trusting it.
    for (let seed = 1; seed <= 12; seed += 1) {
      const lobes = buildFormationLobes(rng(seed));
      const radius = lobeBoundingRadius(lobes);
      const mesh = extractSurfaceNet(lobes, 28);
      let worst = 0;
      for (let vertex = 0; vertex < mesh.vertexCount; vertex += 1) {
        worst = Math.max(
          worst,
          Math.hypot(
            mesh.positions[vertex * 3] ?? 0,
            mesh.positions[vertex * 3 + 1] ?? 0,
            mesh.positions[vertex * 3 + 2] ?? 0,
          ),
        );
      }
      expect(worst, `formation ${seed} furthest vertex against its bound`).toBeLessThanOrEqual(
        radius,
      );
    }
  });

  it('is not wastefully loose', () => {
    // A bound ten times too big would also be conservative and would cull
    // nothing. The furthest vertex should be a substantial fraction of the
    // bound, or the culling is not doing its job.
    for (let seed = 1; seed <= 12; seed += 1) {
      const lobes = buildFormationLobes(rng(seed));
      const radius = lobeBoundingRadius(lobes);
      const mesh = extractSurfaceNet(lobes, 28);
      let worst = 0;
      for (let vertex = 0; vertex < mesh.vertexCount; vertex += 1) {
        worst = Math.max(
          worst,
          Math.hypot(
            mesh.positions[vertex * 3] ?? 0,
            mesh.positions[vertex * 3 + 1] ?? 0,
            mesh.positions[vertex * 3 + 2] ?? 0,
          ),
        );
      }
      // The isosurface of an isolated lobe sits at 0.454 of its radius, so a
      // formation whose extent is set by one outlying lobe can legitimately
      // fall well inside its bound. 0.45 is the floor that still rules out an
      // absurdly loose bound.
      expect(worst / radius, `formation ${seed} tightness`).toBeGreaterThan(0.45);
    }
  });

  it('is a bound on the surface, not merely on the lobe centres', () => {
    // Guards the specific mistake of using max(|centre|) and forgetting the
    // lobe radius, which would cut the bound by roughly a lobe and cull
    // formations that are half on screen.
    const lobes = [{ x: 1, y: 0, z: 0, radius: 0.5 }];
    expect(lobeBoundingRadius(lobes)).toBeCloseTo(1.5, 10);
    // And the surface really does extend past |centre| = 1.0, which is what
    // makes the radius term necessary rather than decorative. An isolated
    // lobe's surface sits at 0.454 of its radius, so for this lobe it is at
    // x = 1.227; 1.2 is inside it and 1.3 is outside.
    expect(densityAt(lobes, 1.2, 0, 0)).toBeGreaterThan(ISO_LEVEL);
    expect(densityAt(lobes, 1.3, 0, 0)).toBeLessThan(ISO_LEVEL);
  });
});

describe('layer independence', () => {
  it('gives the two layers different formations in the same cells', () => {
    // The upper and lower layers occupy the same cells. If they shared a
    // random stream they would place formations on top of each other and the
    // lower layer would add nothing.
    const upper = placeFormations(BASE, 0, 0);
    const lower = placeFormations(BASE, 0, 0, 0x10e7);
    expect(lower).toHaveLength(upper.length);
    const samePosition = lower.filter((placement, index) => {
      const other = upper[index];
      return other !== undefined && placement.x === other.x && placement.z === other.z;
    });
    expect(samePosition).toHaveLength(0);
  });

  it('leaves the upper layer untouched when the lower layer changes', () => {
    // The property that makes a density comparison meaningful: changing the
    // lower layer's density must not reshuffle the upper layer, or two
    // configurations would differ in ways beyond the one being compared.
    const upper = placeFormations(BASE, 3, -2);
    const upperAgain = placeFormations(BASE, 3, -2);
    expect(upperAgain).toEqual(upper);
    // A different lower-layer density, same purpose word, must not disturb it.
    placeFormations({ ...BASE, formationsPerCell: 9 }, 3, -2, 0x10e7);
    expect(placeFormations(BASE, 3, -2)).toEqual(upper);
  });

  it('is deterministic per purpose word', () => {
    expect(placeFormations(BASE, 1, 1, 0x10e7)).toEqual(placeFormations(BASE, 1, 1, 0x10e7));
    expect(placeFormations(BASE, 1, 1, 7)).not.toEqual(placeFormations(BASE, 1, 1, 0x10e7));
  });
});

describe('density configuration', () => {
  it('scales the population with the multiplier', () => {
    const cells = (BASE.cellRadius * 2 + 1) ** 2;
    for (const multiplier of [1, 1.5, 2, 2.5, 3] as const) {
      const placements = placeFormations(
        { ...BASE, formationsPerCell: BASE.formationsPerCell * multiplier },
        0,
        0,
      );
      // A fractional mean becomes a per-cell probability, so the count is not
      // exact at 1.5x and 2.5x. The bound is the whole part times the cells,
      // and at most one extra per cell.
      const perCell = BASE.formationsPerCell * multiplier;
      expect(placements.length).toBeGreaterThanOrEqual(Math.floor(perCell) * cells);
      expect(placements.length).toBeLessThanOrEqual(Math.ceil(perCell) * cells);
    }
  });

  it('increases the population monotonically', () => {
    let previous = 0;
    for (const multiplier of [1, 1.5, 2, 2.5, 3] as const) {
      const count = placeFormations(
        { ...BASE, formationsPerCell: BASE.formationsPerCell * multiplier },
        0,
        0,
      ).length;
      expect(count).toBeGreaterThan(previous);
      previous = count;
    }
  });

  it('keeps placement deterministic at every density', () => {
    for (const multiplier of [1, 2, 3] as const) {
      const options = { ...BASE, formationsPerCell: BASE.formationsPerCell * multiplier };
      expect(placeFormations(options, 5, 5)).toEqual(placeFormations(options, 5, 5));
    }
  });

  it('still populates a bounded window at the highest density', () => {
    // §4 and §8: the active population must stay a function of the cell
    // window, not of distance travelled.
    const dense = placeFormations({ ...BASE, formationsPerCell: 9, cellRadius: 6 }, 0, 0);
    const cells = (6 * 2 + 1) ** 2;
    expect(dense.length).toBeLessThanOrEqual(cells * 9);
  });

  it('does not collapse onto a grid as density rises', () => {
    // §7 forbids an artificial grid. At high density the within-cell offsets
    // must still cover the cell rather than clustering.
    const dense = placeFormations({ ...BASE, formationsPerCell: 9, cellRadius: 6 }, 0, 0);
    const offsets = dense.map((placement) => {
      const fraction = placement.x / BASE.cellSizeMetres;
      return fraction - Math.floor(fraction);
    });
    const low = offsets.filter((value) => value < 0.5).length;
    expect(low / offsets.length).toBeGreaterThan(0.4);
    expect(low / offsets.length).toBeLessThan(0.6);
    // And no two formations share a position, which a grid would produce.
    const unique = new Set(dense.map((placement) => `${placement.x}:${placement.z}`));
    expect(unique.size).toBe(dense.length);
  });

  it('keeps the lower layer larger than the upper, as valley fill', () => {
    // §6: the lower layer exists to fill the gaps between upper tops, so its
    // formations are drawn from a larger size range.
    const lower = placeFormations(
      { ...BASE, minScaleMetres: 140, maxScaleMetres: 420 },
      0,
      0,
      0x10e7,
    );
    const upper = placeFormations(BASE, 0, 0);
    const mean = (values: number[]): number =>
      values.reduce((total, value) => total + value, 0) / Math.max(1, values.length);
    expect(mean(lower.map((p) => p.scaleMetres))).toBeGreaterThan(
      mean(upper.map((p) => p.scaleMetres)),
    );
  });
});

describe('archetype topology survives the density work', () => {
  it('still rejects defective archetypes', () => {
    // AC01: the approved appearance depends on these eight meshes, and nothing
    // in this milestone may have disturbed the guarantee that they are clean.
    for (let seed = 1; seed <= 8; seed += 1) {
      const result = buildCleanFormationLobes(rng(seed), [36, 16]);
      expect(result.clean, `archetype ${seed}`).toBe(true);
    }
  });
});
