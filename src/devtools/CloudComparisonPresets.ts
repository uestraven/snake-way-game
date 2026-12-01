/**
 * Developer-only cloud comparison presets (M1.4-D2-P §3).
 *
 * These are research artefacts, not production configuration. The production
 * values live in `GameConfig.visual.proceduralClouds`; what is here is the
 * EARLIER approved baseline, kept so a developer can put the two side by side.
 *
 * It lives in `src/devtools/` and is listed in `DEVELOPER_ONLY_MODULES`
 * because its export names survive minification: when the cloud renderer was
 * promoted to production, `P1_PLAYTEST_SETTINGS` started leaking into the
 * bundle as a retained namespace property, which the production check caught.
 */

import type { ProceduralCloudSettings } from '../rendering/clouds/ProceduralCloudLayer.js';

/**
 * The EXACT configuration the project owner playtested and approved (M1.4-D2-O
 * §3, AC02).
 *
 * Frozen here so the approved look stays selectable no matter what the
 * defaults become. The owner's verdict on this configuration was "almost
 * perfect ... however, there needs to be more of them", so what follows in
 * this milestone changes coverage and cost, not appearance -- and this
 * constant is what any such change has to be comparable against.
 *
 * PALETTE: `useExperimentalPalette: true`, i.e. the five-tone experimental set
 * (cream #FFFBD4, light golden #FFF19B, body #FFDD28, lower #F8C118, deep
 * amber #D99B19) -- NOT the four-tone palette measured from E04. §3 asks for
 * this to be recorded explicitly, because it is the one thing about the
 * approved look that cannot be read off the geometry.
 */
export const P1_PLAYTEST_SETTINGS: ProceduralCloudSettings = {
  enabled: true,
  archetypeCount: 8,
  nearResolution: 36,
  farResolution: 16,
  lodDistanceMetres: 1400,
  cellSizeMetres: 360,
  cellRadius: 6,
  formationsPerCell: 3.0,
  minScaleMetres: 70,
  maxScaleMetres: 300,
  verticalSpreadMetres: 32,
  verticalOffsetMetres: -80,
  rimStrength: 0.4,
  occlusionStrength: 0.3,
  variationStrength: 0.1,
  bandSoftness: 0.07,
  useExperimentalPalette: true,
  atmosphereFadeMetres: 2600,
  atmosphereColour: 0xffe4a0,
  // Added after the playtest. Both are off in the approved baseline so that
  // selecting it reproduces exactly what was approved: culling is a cost
  // optimisation that must not change the picture, and the lower layer is new
  // coverage that by definition does.
  cullingEnabled: false,
  coverageVisualisation: false,
  populationMultiplier: 1,
  lowerFormationsPerCell: 0,
  lowerVerticalOffsetMetres: -230,
  lowerMinScaleMetres: 140,
  lowerMaxScaleMetres: 420,
  footprintScale: 1,
};

/**
 * The owner-selected production cloud configuration (M1.4-D2-O, post-playtest).
 *
 * Identical to the defaults above, named so that the selection is findable and
 * cannot be mistaken for a tuning value someone was experimenting with. Kept
 * alongside {@link P1_PLAYTEST_SETTINGS}, which remains the earlier approved
 * baseline for comparison.
 */
export const SELECTED_CLOUD_CONFIGURATION: Readonly<
  Pick<
    ProceduralCloudSettings,
    | 'populationMultiplier'
    | 'lowerFormationsPerCell'
    | 'lowerVerticalOffsetMetres'
    | 'footprintScale'
    | 'cullingEnabled'
  >
> = {
  populationMultiplier: 2,
  lowerFormationsPerCell: 3,
  lowerVerticalOffsetMetres: -200,
  footprintScale: 1.3,
  cullingEnabled: true,
};
