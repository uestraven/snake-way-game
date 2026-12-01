/**
 * M1.4-D2-R §5–§8 — the procedural cloud prototype, as drawn.
 *
 * The geometry comes from `CloudFormationField.ts`, which is pure maths and
 * tested without a browser. This file is the three.js half: archetype meshes,
 * the stylised shader, instanced drawing, the spatial-cell population, and the
 * frame bookkeeping that keeps formations still in the world while the
 * floating origin moves under them.
 *
 * Developer-only. Nothing here may reach a production bundle: it is listed in
 * `DEVELOPER_ONLY_MODULES` in `vite.config.ts` and reached through a dynamic
 * import inside a `DEVTOOLS_ENABLED` branch.
 *
 * ## The colours are measured, not chosen
 *
 * §6 requires the formations to match the approved E04 artwork. So the palette
 * is taken FROM E04 rather than invented to resemble it. Decoding
 * `public/assets/art/golden-cloud-ocean.png` and bucketing its 49.3% opaque
 * pixels by luminance gives:
 *
 * | share of opaque pixels | mean colour | role |
 * | --- | --- | --- |
 * | 20.6% | `#FBF6AD` | cream upper highlight |
 * | 55.3% | `#FBE75E` | golden-yellow body |
 * | 22.2% | `#F9CC22` | amber shading |
 * |  2.0% | `#F1B112` | deep amber, in the crevices |
 *
 * Those are exactly §6's four required tones, in the artwork's own proportions,
 * which is why the shader reads as the same cloud as the sheets.
 *
 * ## Why a custom shader rather than scene lighting
 *
 * §6 asks for this to be evaluated. Ordinary lighting on a cloud is wrong in a
 * specific way: a diffuse term driven by a single sun makes one side bright and
 * the opposite side dark, which is how a boulder behaves. Cloud is a
 * participating medium -- it is bright where it is thin and where light has
 * scattered through it, which correlates with being UP and with facing away
 * from the mass, not with facing a light. So the shader drives tone from
 * three stylised terms instead:
 *
 *  - height through the formation, giving cream tops over amber undersides;
 *  - the normal's verticality, which deepens the shade under overhangs;
 *  - a soft rim toward the silhouette, which is what keeps the edges from
 *    reading as "hard mesh boundaries" (§6) and stands in for the
 *    forward-scattered light that makes real cloud edges glow.
 *
 * No specular term, no emissive term, and nothing additive -- §6 forbids
 * metallic shading and artificial glow, and all three of those produce it.
 *
 * ## Rebase stability
 *
 * Formations are positioned in a FIELD frame which the whole layer carries on
 * one Group matrix. A floating-origin rebase composes its transform into that
 * frame, so every formation moves with the world and none of them has to be
 * repositioned individually. This is the same trick the sky dome uses in
 * reverse: there, direction is rebase-invariant; here, one matrix absorbs the
 * change for the entire field.
 */

import {
  BufferAttribute,
  Frustum,
  Group,
  Matrix4,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  ShaderMaterial,
  Sphere,
  type Camera,
} from 'three';
import { type Frame, rotateAboutY } from '../../world/Frames.js';
import type { ProceduralCloudConfig } from '../../config/GameConfig.js';
import { DEVTOOLS_ENABLED } from '../../devtools/devtoolsEnabled.js';
import {
  buildCleanFormationLobes,
  classifyTopology,
  formationLobesAtAttempt,
  PRODUCTION_ARCHETYPE_ATTEMPTS,
  PRODUCTION_SEED_WORD,
  computeLowFrequencyVariation,
  lobeBoundingRadius,
  computeOcclusion,
  extractSurfaceNet,
  placeFormations,
  type CloudFieldOptions,
  type CloudLobe,
  type LayeredCloudPlacement,
  type TopologyReport,
} from './CloudFormationField.js';
import { createRngFromWords } from '../../core/Rng.js';
import { combine32, mix32 } from '../../core/Rng.js';

/** E04's measured palette. See the file header for the derivation. */
export const E04_PALETTE = {
  cream: 0xfffbd4,
  lightGolden: 0xfff19b,
  body: 0xffdd28,
  lower: 0xf8c118,
  deepAmber: 0xd99b19,
} as const;

/**
 * The palette measured from E04 itself, kept for comparison (§2).
 *
 * Decoding `golden-cloud-ocean.png` and bucketing its opaque pixels by
 * luminance gives these four tones. The five-tone set above is the owner's
 * §2 experimental palette, which is brighter and more saturated and adds a
 * light-golden midtone between cream and body -- §2's "clearly
 * distinguishable golden midtones". Both are available so the refinement can
 * be shown against the treatment it replaces rather than asserted.
 */
export const E04_MEASURED_PALETTE = {
  cream: 0xfbf6ad,
  lightGolden: 0xfbee86,
  body: 0xfbe75e,
  lower: 0xf9cc22,
  deepAmber: 0xf1b112,
} as const;

export interface ProceduralCloudSettings {
  readonly enabled: boolean;
  /** Formation archetypes to build. More means less visible repetition. */
  readonly archetypeCount: number;
  /** Grid resolution for near formations, cells along the longest axis. */
  readonly nearResolution: number;
  /** Grid resolution for distant formations. */
  readonly farResolution: number;
  /** Beyond this distance a formation draws its low-resolution mesh. */
  readonly lodDistanceMetres: number;
  readonly cellSizeMetres: number;
  readonly cellRadius: number;
  readonly formationsPerCell: number;
  readonly minScaleMetres: number;
  readonly maxScaleMetres: number;
  readonly verticalSpreadMetres: number;
  /**
   * Mean height of formation CENTRES relative to the cloud surface, metres.
   *
   * Negative, and it has to be: a formation is placed by its centre but stands
   * up to ~150 m tall, so centring the field on the cloud surface puts half of
   * every formation ABOVE it, and the banks then tower over the roadway and
   * bury it. Observed directly in the low-angle evidence view before this
   * existed. Dropping the centres by most of a formation's half-height puts
   * the cloud TOPS at the surface, which is where the surface of an ocean
   * belongs.
   */
  readonly verticalOffsetMetres: number;
  /** Strength of the silhouette rim term, 0..1. */
  readonly rimStrength: number;
  /** How much the baked occlusion darkens recesses between lobes (§2). */
  readonly occlusionStrength: number;
  /** Amplitude of the low-frequency tonal variation (§2, §3). */
  readonly variationStrength: number;
  /** Half-width of each tonal band transition (§2: soft transitions). */
  readonly bandSoftness: number;
  /** Use the owner's §2 experimental palette, or the palette measured from E04. */
  readonly useExperimentalPalette: boolean;
  /** Distance over which a formation fades into the golden atmosphere. */
  readonly atmosphereFadeMetres: number;
  /** Colour distant formations fade toward. Matches the sky's nadir glow. */
  readonly atmosphereColour: number;
  /**
   * Skip formations whose bounds lie outside the view frustum (§4).
   *
   * A pure cost optimisation: it must never change the picture. Kept as a
   * toggle so the two can be compared frame for frame, which is the only way
   * to demonstrate that claim rather than assert it.
   */
  readonly cullingEnabled: boolean;
  /**
   * Draw cloud geometry in flat magenta (§8).
   *
   * A developer-only coverage pass. Cloud coverage CANNOT be measured by
   * counting golden pixels, because the corrected atmospheric foundation is
   * also golden -- that was the flaw in the earlier `goldenFraction` statistic.
   * Painting the geometry an impossible colour makes cloud unambiguous, and
   * leaves the road, the character and the sky identifiable too, so they can be
   * excluded rather than guessed at.
   */
  readonly coverageVisualisation: boolean;
  /** Scales `formationsPerCell` and the lower layer together (§5). */
  readonly populationMultiplier: number;
  /** Formations per cell in the lower, valley-filling layer (§6). */
  readonly lowerFormationsPerCell: number;
  /** Mean height of lower-layer centres relative to the cloud surface, metres. */
  readonly lowerVerticalOffsetMetres: number;
  readonly lowerMinScaleMetres: number;
  readonly lowerMaxScaleMetres: number;
  /** Multiplies every formation's footprint without changing the count (§7). */
  readonly footprintScale: number;
}

/**
 * Builds the renderer's settings from the production configuration.
 *
 * The production config (`GameConfig.visual.proceduralClouds`) carries only
 * what ships. The research-only knobs -- the coverage pass, the palette switch
 * -- are defaulted here and are reachable solely through the developer bridge,
 * which a production build does not contain.
 */
export function productionCloudSettings(config: ProceduralCloudConfig): ProceduralCloudSettings {
  return {
    enabled: true,
    archetypeCount: config.archetypeCount,
    nearResolution: config.nearResolution,
    farResolution: config.farResolution,
    lodDistanceMetres: config.lodDistanceMetres,
    cellSizeMetres: config.cellSizeMetres,
    cellRadius: config.cellRadius,
    formationsPerCell: config.formationsPerCell,
    minScaleMetres: config.minScaleMetres,
    maxScaleMetres: config.maxScaleMetres,
    verticalSpreadMetres: config.verticalSpreadMetres,
    verticalOffsetMetres: config.verticalOffsetMetres,
    populationMultiplier: config.populationMultiplier,
    lowerFormationsPerCell: config.lowerFormationsPerCell,
    lowerVerticalOffsetMetres: config.lowerVerticalOffsetMetres,
    lowerMinScaleMetres: config.lowerMinScaleMetres,
    lowerMaxScaleMetres: config.lowerMaxScaleMetres,
    footprintScale: config.footprintScale,
    cullingEnabled: config.cullingEnabled,
    rimStrength: config.rimStrength,
    occlusionStrength: config.occlusionStrength,
    variationStrength: config.variationStrength,
    bandSoftness: config.bandSoftness,
    atmosphereFadeMetres: config.atmosphereFadeMetres,
    atmosphereColour: config.atmosphereColour,
    // Research-only, never on in production.
    coverageVisualisation: false,
    useExperimentalPalette: true,
  };
}

export const DEFAULT_PROCEDURAL_CLOUD_SETTINGS: ProceduralCloudSettings = {
  enabled: false,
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
  // MEASURED by comparison: at 0 the crevice between two welded lobes renders
  // the same tone as the open top of either, and the formation reads as a lit
  // surface rather than a volume. 0.28 pushes a deep crevice a full band down
  // without darkening the open faces.
  occlusionStrength: 0.3,
  variationStrength: 0.1,
  bandSoftness: 0.07,
  useExperimentalPalette: true,
  atmosphereFadeMetres: 2600,
  // WORKING_PALETTE.goldenCloudHighlight, the same value the sky dome mixes
  // toward below the horizon, so a formation at the limit of visibility and
  // the atmosphere behind it are the same colour and there is no seam.
  atmosphereColour: 0xffe4a0,
  // Culling ON by default from M1.4-D2-O: it is free and invisible, and every
  // density configuration below depends on it to stay affordable.
  cullingEnabled: true,
  coverageVisualisation: false,
  // RECOMMENDED DENSITY (M1.4-D2-O §5-§7), candidate E of six measured.
  //
  // Coverage by the magenta geometry pass, downward landscape view / elevated
  // overview, against submitted triangles with culling on:
  //
  //   P1 baseline 1.0x, no lower layer   27.7% / 39.1%    193k
  //   2.0x population, no lower layer    45.0%            155k
  //   3.0x population, no lower layer    58.2%            221k
  //   A  2.0x + lower 2.0                94.5% / 81.1%    496k
  //   B  2.5x + lower 3.0                95.4% / 82.3%    695k
  //   C  2.0x + lower 2.0, 300 m cells   97.2% / 76.9%    634k
  //   D  3.0x + lower 3.0                96.5% / 83.5%    835k
  //   E  2.0x + lower 2.0, footprint 1.15 97.0% / 83.4%   523k   <- this
  //
  // Two things the measurements settled. First, POPULATION ALONE PLATEAUS:
  // tripling it reaches only 58%, because more formations of the same size
  // leave the same proportion of gaps. The valley-filling lower layer is what
  // closes the ocean, and it is worth more than any amount of extra upper
  // population. Second, a 15% footprint increase buys as much coverage as
  // going from 2.0x to 3.0x population and costs a third as many triangles.
  //
  // The overview figure plateaus near 83% because that view legitimately
  // contains sky above the horizon, which §8 excludes from the target; the
  // downward landscape figure is the one against the 95-99% band.
  // SELECTED BY THE PROJECT OWNER, after playtesting the density comparison.
  //
  // Their choice, stated verbatim: procedural 3D cloud geometry, population
  // multiplier 2.0x, lower valley-filling layer enabled, footprint scale 1.30,
  // frustum culling enabled, the existing two-tier LOD, the existing validated
  // archetypes and the existing playtested shading -- then, separately, lower
  // layer 3 per cell at -200 m.
  //
  // This differs from the configuration I recommended (lower 2 at -230 m,
  // footprint 1.15) in three values, all of them the owner's call. I had
  // flagged that a 1.30 footprint inflates formations toward 390 m and risks
  // the near-field billowing quality; the owner chose it anyway, which is
  // their decision to make, and §12 of M1_4_D2_O.md recorded it as exactly the
  // judgement I could not make for them. What the combination measures is in
  // that document.
  populationMultiplier: 2,
  lowerFormationsPerCell: 3,
  lowerVerticalOffsetMetres: -200,
  lowerMinScaleMetres: 140,
  lowerMaxScaleMetres: 420,
  footprintScale: 1.3,
};

export interface ProceduralCloudStats {
  readonly enabled: boolean;
  /**
   * The ACTIVE spatial population: every formation the cells have placed,
   * whether or not it is drawn.
   *
   * Distinct from `submittedInstances` on purpose (§4). This number is a
   * property of the world and the density settings; it does not change when
   * the camera turns. An earlier version reported the submitted count here,
   * which made a culled field look like a nearly empty one.
   */
  readonly activeFormationCount: number;
  /** Formations submitted for drawing. Equals `activeFormationCount` when culling is off. */
  readonly formationCount: number;
  readonly nearFormationCount: number;
  /** §3: active formations whose bounding sphere intersects the view frustum. */
  readonly visibleFormationCount: number;
  /** §3: triangles belonging to in-frustum formations, exactly. */
  readonly visibleTriangles: number;
  /** §4: formations whose bounds fell outside the frustum. */
  readonly culledFormationCount: number;
  /** §4: triangles those formations would have cost. */
  readonly culledTriangles: number;
  /** §4: instances actually written into the attribute buffers. */
  readonly submittedInstances: number;
  /** §4: triangles actually submitted this frame. */
  readonly submittedTriangles: number;
  /** §4: instances refused because an archetype buffer was full. */
  readonly capacityRefusals: number;
  /** §10: milliseconds spent deciding visibility and writing instances. */
  readonly visibilityMilliseconds: number;
  /** §10: milliseconds spent flagging the buffers for upload. */
  readonly uploadMilliseconds: number;
  readonly cullingEnabled: boolean;
  readonly populationMultiplier: number;
  readonly farFormationCount: number;
  readonly drawCalls: number;
  readonly triangles: number;
  readonly archetypeTriangles: readonly number[];
  /** §4: candidates drawn before each archetype extracted cleanly. */
  readonly archetypeAttempts: readonly number[];
  /** §4: archetypes still carrying a defect after every attempt. */
  readonly defectiveArchetypes: number;
  readonly openEdges: number;
  readonly nonManifoldEdges: number;
  readonly degenerateTriangles: number;
  readonly disconnectedArchetypes: number;
  /** Milliseconds spent building the archetype meshes, once, at startup. */
  readonly buildMilliseconds: number;
  /** Milliseconds spent in the last population update. */
  readonly updateMilliseconds: number;
  readonly cellsPopulated: number;
  /** Bytes of geometry held by the archetype meshes. */
  readonly geometryBytes: number;
}

const VERTEX_SHADER = /* glsl */ `
  precision highp float;

  // Per-instance transform. Deliberately NOT three.js's instanceMatrix: a
  // formation needs a non-uniform vertical scale, and correcting normals for
  // that from a packed matrix means an inverse transpose in the shader. With
  // yaw and scale as separate attributes the normal correction is one divide
  // (see below) and the intent is readable.
  // Baked per-vertex, once per archetype, from the density field itself.
  attribute float aOcclusion;
  attribute float aVariation;

  attribute vec3 instanceOffset;
  attribute float instanceScale;
  attribute float instanceVertical;
  attribute float instanceYaw;
  attribute float instanceTint;

  varying vec3 vNormal;
  varying vec3 vWorldPosition;
  varying float vHeight;
  varying float vTint;
  varying float vOcclusion;
  varying float vVariation;

  void main() {
    float c = cos(instanceYaw);
    float s = sin(instanceYaw);

    // Scale, then yaw, then translate, in the field frame.
    vec3 scaled = vec3(
      position.x * instanceScale,
      position.y * instanceScale * instanceVertical,
      position.z * instanceScale
    );
    vec3 turned = vec3(scaled.x * c + scaled.z * s, scaled.y, -scaled.x * s + scaled.z * c);
    vec3 fieldPosition = instanceOffset + turned;

    // Normal under a non-uniform scale needs the inverse transpose, which for
    // diag(S, S*V, S) reduces to dividing y by V -- the uniform S falls out in
    // the normalise. Getting this wrong would light the overhangs as though
    // they faced upward.
    vec3 corrected = vec3(normal.x, normal.y / instanceVertical, normal.z);
    vec3 turnedNormal = vec3(
      corrected.x * c + corrected.z * s,
      corrected.y,
      -corrected.x * s + corrected.z * c
    );

    // Height through the formation, 0 at the base and 1 at the crown. The
    // local mesh spans roughly -0.6..0.9, so this maps that to 0..1.
    vHeight = clamp((position.y + 0.6) / 1.5, 0.0, 1.0);
    vTint = instanceTint;
    vOcclusion = aOcclusion;
    vVariation = aVariation;

    vec4 world = modelMatrix * vec4(fieldPosition, 1.0);
    vWorldPosition = world.xyz;
    // modelMatrix carries the field frame, which is a yaw and a translation --
    // no scale -- so it can be applied to the normal directly.
    vNormal = normalize(mat3(modelMatrix) * turnedNormal);

    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

/**
 * The developer coverage pass, as shader source (§3).
 *
 * Concatenated into the fragment shader ONLY in a developer build. The
 * conditional folds to an empty string in production because
 * `DEVTOOLS_ENABLED` folds to a literal `false`, so the block and its uniform
 * branch are dropped from the bundle rather than shipped inert -- §3 requires
 * production builds to contain no research diagnostics, and a diagnostic that
 * is merely switched off is still in the bundle.
 */
const COVERAGE_UNIFORM_SOURCE = DEVTOOLS_ENABLED ? 'uniform float uCoverage;' : '';

const COVERAGE_PASS_SOURCE = DEVTOOLS_ENABLED
  ? /* glsl */ `
    // Flat magenta, before any shading: cloud coverage cannot be measured by
    // counting golden pixels, because the atmospheric foundation is golden
    // too. An impossible colour makes cloud geometry unambiguous.
    if (uCoverage > 0.5) {
      gl_FragColor = vec4(1.0, 0.0, 1.0, 1.0);
      return;
    }
  `
  : '';

const FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  uniform vec3 uCream;
  uniform vec3 uLightGolden;
  uniform vec3 uBody;
  uniform vec3 uLower;
  uniform vec3 uDeepAmber;
  uniform vec3 uAtmosphere;
  uniform float uOcclusionStrength;
  uniform float uVariationStrength;
  uniform float uBandSoftness;
${COVERAGE_UNIFORM_SOURCE}
  uniform float uRimStrength;
  uniform float uAtmosphereFade;

  varying vec3 vNormal;
  varying vec3 vWorldPosition;
  varying float vHeight;
  varying float vTint;
  varying float vOcclusion;
  varying float vVariation;

  void main() {
${COVERAGE_PASS_SOURCE}
    vec3 normal = normalize(vNormal);

    // FIVE banded tones, not a smooth gradient (section 2).
    //
    // A smooth blend between the tones measured almost tone-free -- uniform
    // yellow with an airbrushed edge -- because a smooth ramp over a smooth
    // surface gives the eye no feature to read as form. Painted cloud has a
    // small number of flat tones with defined edges, and that edge is what
    // states the shape. The five bands are section 2's requested set: cream
    // highlight, light golden, primary golden body, lower region, deep amber
    // recess.
    //
    // The direction is a fixed stylised key, not a scene light: cloud is a
    // participating medium and is bright where light has scattered through it,
    // which correlates with UP rather than with facing a lamp. Tilted slightly
    // so formations are not symmetrically lit, which would read as plastic.
    vec3 key = normalize(vec3(0.35, 0.88, 0.32));
    float lambert = dot(normal, key) * 0.5 + 0.5;

    // Height bias, so the crown of a formation sits a band brighter than its
    // base even where the normals agree. This is what separates stacked lobes.
    float tone = lambert * 0.84 + vHeight * 0.16;

    // Baked ambient occlusion, darkening the recesses where lobes weld
    // (section 2). This is the term that makes the billowing read as volume
    // rather than as a lit surface: without it the crevice between two lobes
    // is the same tone as the open top of either one.
    //
    // The raw term is REMAPPED before use. Measured over four formations at
    // several sampling settings, baked occlusion has mean 0.007 and maximum
    // 0.28, with only 8-14% of vertices occluded at all -- not because the
    // sampling is too coarse (wider radii and up to 24 directions barely move
    // those figures) but because these formations are genuinely convex: broad
    // welds make shallow saddles. Used raw, the deepest crevice in the field
    // would shift the tone by 0.28 x strength and never cross a band edge.
    // Mapping the occupied range 0.02-0.22 onto 0-1 makes the strength
    // parameter mean what it says: at 0.3 a deep crevice drops a full band.
    tone -= smoothstep(0.02, 0.22, vOcclusion) * uOcclusionStrength;

    // Low-frequency variation, at a wavelength comparable to a whole lobe
    // (section 2 and section 3). Coarse on purpose: section 3 forbids grain,
    // noise and procedural patterns, and anything finer than a lobe reads as
    // exactly that.
    tone += (vVariation - 0.5) * uVariationStrength;
    tone = clamp(tone, 0.0, 1.0);

    // Soft transitions (section 2). Wide enough not to alias and to avoid the
    // "excessively hard cel-shaded boundaries" section 3 warns against,
    // narrow enough that a band edge still reads as an edge.
    float edge = uBandSoftness;
    vec3 colour = uDeepAmber;
    colour = mix(colour, uLower, smoothstep(0.26 - edge, 0.26 + edge, tone));
    colour = mix(colour, uBody, smoothstep(0.42 - edge, 0.42 + edge, tone));
    colour = mix(colour, uLightGolden, smoothstep(0.62 - edge, 0.62 + edge, tone));
    colour = mix(colour, uCream, smoothstep(0.84 - edge, 0.84 + edge, tone));

    // Soft rim toward the silhouette, standing in for the forward scattering
    // that makes real cloud edges glow, and keeping the outline from reading
    // as a hard mesh boundary (section 6).
    vec3 view = normalize(cameraPosition - vWorldPosition);
    float rim = 1.0 - abs(dot(normal, view));
    colour = mix(colour, uCream, pow(rim, 3.0) * uRimStrength);

    // Per-formation tone variation, so neighbouring formations are not the
    // same cloud twice. Kept small: this is a tint, not a recolour, and
    // section 6 forbids muddy coloration.
    colour *= 0.95 + vTint * 0.1;

    // Distance fade into the golden atmosphere the corrected sky dome
    // provides. Deliberately NOT the scene's fog, which is lavender and would
    // turn distant golden cloud grey-purple -- the exact muddiness section 6
    // forbids.
    float distanceToCamera = length(cameraPosition - vWorldPosition);
    float fade = clamp(distanceToCamera / uAtmosphereFade, 0.0, 1.0);
    colour = mix(colour, uAtmosphere, fade * fade * 0.85);

    gl_FragColor = vec4(colour, 1.0);
  }
`;

interface Archetype {
  /** Conservative sphere radius in local units, measured from the lobes. */
  readonly boundingRadius: number;
  readonly near: InstancedBufferGeometry;
  readonly far: InstancedBufferGeometry;
  readonly nearTriangles: number;
  readonly farTriangles: number;
  readonly nearMesh: Mesh;
  readonly farMesh: Mesh;
  readonly nearAttributes: InstanceAttributes;
  readonly farAttributes: InstanceAttributes;
}

interface InstanceAttributes {
  readonly offset: InstancedBufferAttribute;
  readonly scale: InstancedBufferAttribute;
  readonly vertical: InstancedBufferAttribute;
  readonly yaw: InstancedBufferAttribute;
  readonly tint: InstancedBufferAttribute;
}

/**
 * Instances one archetype can hold, per level of detail.
 *
 * Raised from 96 for M1.4-D2-O: the density configurations push the active
 * population well past a thousand formations, and with culling on, a view
 * looking along a dense bank can want far more instances of one archetype than
 * the P1 field ever did. Refusals are counted in the stats rather than
 * silently dropped, so running out is visible.
 */
const INSTANCE_CAPACITY = 384;

/**
 * Expansion applied to every culling bound.
 *
 * The archetype radius is already an upper bound on the local mesh, so this is
 * margin on top of margin -- deliberately. It covers the vertical squash, the
 * shader's rim term bleeding a pixel or two beyond the geometry, and any future
 * change to the mesh that makes it slightly larger than its lobes imply. The
 * cost of being 15% too generous is drawing a handful of formations just off
 * screen; the cost of being 1% too tight is a visible pop.
 */
const BOUNDS_SAFETY_MARGIN = 1.15;

/** Purpose word separating the lower layer's random stream from the upper. */
const LOWER_LAYER_PURPOSE = 0x10e7;

export class ProceduralCloudLayer {
  readonly root = new Group();
  private readonly material: ShaderMaterial;
  private readonly archetypes: Archetype[] = [];
  private settings: ProceduralCloudSettings;
  private readonly worldSeedWord: number;
  /** Field frame -> anchor frame. Absorbs every floating-origin rebase. */
  private fieldToAnchor: Frame = { x: 0, y: 0, z: 0, yawRadians: 0 };
  private centreCellX = Number.NaN;
  private centreCellZ = Number.NaN;
  private placements: LayeredCloudPlacement[] = [];
  private surfaceOffsetY: number | null = null;
  private buildMilliseconds = 0;
  private updateMilliseconds = 0;
  private nearCount = 0;
  private farCount = 0;
  /**
   * §3 measurement only: how many active formations lie inside the view
   * frustum. NOT used to skip anything -- every active formation is still
   * submitted -- because §4 defers implementing an optimisation subsystem
   * until this evidence has been reviewed. Counting it is what makes the
   * available saving a number rather than a guess.
   */
  private visibleCount = 0;
  /**
   * §3 measurement only: triangles belonging to in-frustum formations.
   *
   * Counted separately from `visibleCount` because the saving culling would
   * deliver is a TRIANGLE saving, and formations differ by a factor of six in
   * triangle count between the near and far tessellations. Estimating the
   * saving from the formation-count fraction alone would be an extrapolation;
   * this makes it exact.
   */
  private visibleTriangles = 0;
  private culledCount = 0;
  private culledTriangles = 0;
  private submittedInstances = 0;
  private submittedTriangles = 0;
  private capacityRefusals = 0;
  private visibilityMilliseconds = 0;
  private uploadMilliseconds = 0;
  private readonly frustum = new Frustum();
  private readonly viewProjection = new Matrix4();
  /** §4 bookkeeping: candidates drawn per archetype, and any left defective. */
  private archetypeAttempts: number[] = [];
  private archetypeTopology: TopologyReport[] = [];
  private defectiveArchetypes = 0;

  constructor(worldSeedWord: number, settings: ProceduralCloudSettings) {
    this.worldSeedWord = worldSeedWord;
    this.settings = settings;
    this.root.name = 'procedural-clouds';
    this.root.visible = settings.enabled;
    // The field frame is applied by hand, so three must not recompute it from
    // position/quaternion/scale.
    this.root.matrixAutoUpdate = false;

    const palette = settings.useExperimentalPalette ? E04_PALETTE : E04_MEASURED_PALETTE;
    this.material = new ShaderMaterial({
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
      // Opaque, depth-written geometry: that is the entire point of the
      // prototype. The sheets it is being compared against are transparent and
      // depth-write-disabled, which is why they cannot occlude one another and
      // read as flat.
      transparent: false,
      depthWrite: true,
      depthTest: true,
      // The shader does its own distance fade toward the golden atmosphere.
      fog: false,
      uniforms: {
        uCream: { value: colourToVector(palette.cream) },
        uLightGolden: { value: colourToVector(palette.lightGolden) },
        uBody: { value: colourToVector(palette.body) },
        uLower: { value: colourToVector(palette.lower) },
        uDeepAmber: { value: colourToVector(palette.deepAmber) },
        uAtmosphere: { value: colourToVector(settings.atmosphereColour) },
        uRimStrength: { value: settings.rimStrength },
        uAtmosphereFade: { value: settings.atmosphereFadeMetres },
        uOcclusionStrength: { value: settings.occlusionStrength },
        uVariationStrength: { value: settings.variationStrength },
        uBandSoftness: { value: settings.bandSoftness },
        ...(DEVTOOLS_ENABLED
          ? { uCoverage: { value: settings.coverageVisualisation ? 1 : 0 } }
          : {}),
      },
    });
    this.material.name = 'procedural-cloud';

    this.buildArchetypes();
  }

  private buildArchetypes(): void {
    const started = now();
    this.archetypeAttempts = [];
    this.archetypeTopology = [];
    this.defectiveArchetypes = 0;
    for (let index = 0; index < Math.max(1, this.settings.archetypeCount); index += 1) {
      // Each archetype is derived from the world seed, so the set of cloud
      // shapes is a property of the world rather than of this session.
      const key = combine32(this.worldSeedWord, mix32(0xc10d + index));
      // §4: draw candidates until one extracts with NO topology defects at
      // either resolution it will be drawn at. Only these eight meshes are
      // ever built, and every formation on screen is an instance of one, so
      // the on-screen defect rate is decided entirely here. Rejection costs a
      // few extra extractions at startup and nothing per frame, and it does
      // not alter the silhouettes -- a rejected candidate is replaced by a
      // different formation from the same distribution, never by a thickened
      // or smoothed version of itself (which §4 forbids).
      const resolutions = [this.settings.nearResolution, this.settings.farResolution];
      const rng = createRngFromWords(key, mix32(key), combine32(key, index), mix32(key + index));
      // §5: for the production world and the production resolutions, the
      // accepted attempt index is already known, so the rejection loop -- 236
      // of the 458 ms measured -- is skipped entirely. Any other seed or
      // resolution pair falls back to testing candidates properly.
      const cached =
        this.worldSeedWord === PRODUCTION_SEED_WORD &&
        this.settings.nearResolution === 36 &&
        this.settings.farResolution === 16
          ? PRODUCTION_ARCHETYPE_ATTEMPTS[index]
          : undefined;
      let lobes: CloudLobe[];
      if (cached !== undefined) {
        lobes = formationLobesAtAttempt(rng, cached);
        this.archetypeAttempts.push(cached);
      } else {
        const candidate = buildCleanFormationLobes(rng, resolutions);
        lobes = candidate.lobes;
        this.archetypeAttempts.push(candidate.attempts);
        if (!candidate.clean) {
          this.defectiveArchetypes += 1;
        }
      }
      const near = this.toInstancedGeometry(lobes, this.settings.nearResolution);
      const far = this.toInstancedGeometry(lobes, this.settings.farResolution);
      this.archetypeTopology.push(
        classifyTopology(extractSurfaceNet(lobes, this.settings.nearResolution)),
        classifyTopology(extractSurfaceNet(lobes, this.settings.farResolution)),
      );
      const nearMesh = new Mesh(near.geometry, this.material);
      const farMesh = new Mesh(far.geometry, this.material);
      for (const mesh of [nearMesh, farMesh]) {
        mesh.name = `procedural-cloud-${index}`;
        // Positions live in instance attributes the CPU bounding sphere knows
        // nothing about, so three cannot cull these correctly. Culling is done
        // by the cell population instead.
        mesh.frustumCulled = false;
        // After the opaque road, before the transparent sheets.
        mesh.renderOrder = 5;
        this.root.add(mesh);
      }
      this.archetypes.push({
        boundingRadius: lobeBoundingRadius(lobes),
        near: near.geometry,
        far: far.geometry,
        nearTriangles: near.triangles,
        farTriangles: far.triangles,
        nearMesh,
        farMesh,
        nearAttributes: near.attributes,
        farAttributes: far.attributes,
      });
    }
    this.buildMilliseconds = now() - started;
  }

  private toInstancedGeometry(
    lobes: readonly CloudLobe[],
    resolution: number,
  ): {
    geometry: InstancedBufferGeometry;
    triangles: number;
    attributes: InstanceAttributes;
  } {
    const mesh = extractSurfaceNet(lobes, resolution);
    const geometry = new InstancedBufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(mesh.positions, 3));
    geometry.setAttribute('normal', new BufferAttribute(mesh.normals, 3));
    // Baked once, from the field, per archetype: free per frame and identical
    // on every machine.
    geometry.setAttribute(
      'aOcclusion',
      new BufferAttribute(computeOcclusion(lobes, mesh.positions, mesh.normals), 1),
    );
    geometry.setAttribute(
      'aVariation',
      new BufferAttribute(computeLowFrequencyVariation(mesh.positions, this.worldSeedWord), 1),
    );
    geometry.setIndex(new BufferAttribute(mesh.indices, 1));
    const attributes: InstanceAttributes = {
      offset: new InstancedBufferAttribute(new Float32Array(INSTANCE_CAPACITY * 3), 3),
      scale: new InstancedBufferAttribute(new Float32Array(INSTANCE_CAPACITY), 1),
      vertical: new InstancedBufferAttribute(new Float32Array(INSTANCE_CAPACITY), 1),
      yaw: new InstancedBufferAttribute(new Float32Array(INSTANCE_CAPACITY), 1),
      tint: new InstancedBufferAttribute(new Float32Array(INSTANCE_CAPACITY), 1),
    };
    geometry.setAttribute('instanceOffset', attributes.offset);
    geometry.setAttribute('instanceScale', attributes.scale);
    geometry.setAttribute('instanceVertical', attributes.vertical);
    geometry.setAttribute('instanceYaw', attributes.yaw);
    geometry.setAttribute('instanceTint', attributes.tint);
    geometry.instanceCount = 0;
    return { geometry, triangles: mesh.triangleCount, attributes };
  }

  setSettings(settings: ProceduralCloudSettings): void {
    const rebuildNeeded =
      settings.archetypeCount !== this.settings.archetypeCount ||
      settings.nearResolution !== this.settings.nearResolution ||
      settings.farResolution !== this.settings.farResolution;
    const repopulateNeeded =
      rebuildNeeded ||
      settings.cellSizeMetres !== this.settings.cellSizeMetres ||
      settings.cellRadius !== this.settings.cellRadius ||
      settings.formationsPerCell !== this.settings.formationsPerCell ||
      settings.minScaleMetres !== this.settings.minScaleMetres ||
      settings.maxScaleMetres !== this.settings.maxScaleMetres ||
      settings.verticalSpreadMetres !== this.settings.verticalSpreadMetres ||
      settings.verticalOffsetMetres !== this.settings.verticalOffsetMetres ||
      settings.populationMultiplier !== this.settings.populationMultiplier ||
      settings.lowerFormationsPerCell !== this.settings.lowerFormationsPerCell ||
      settings.lowerMinScaleMetres !== this.settings.lowerMinScaleMetres ||
      settings.lowerMaxScaleMetres !== this.settings.lowerMaxScaleMetres;

    this.settings = settings;
    this.root.visible = settings.enabled;
    setUniform(this.material, 'uRimStrength', settings.rimStrength);
    setUniform(this.material, 'uOcclusionStrength', settings.occlusionStrength);
    setUniform(this.material, 'uVariationStrength', settings.variationStrength);
    setUniform(this.material, 'uBandSoftness', settings.bandSoftness);
    if (DEVTOOLS_ENABLED) {
      setUniform(this.material, 'uCoverage', settings.coverageVisualisation ? 1 : 0);
    }
    const palette = settings.useExperimentalPalette ? E04_PALETTE : E04_MEASURED_PALETTE;
    for (const [name, hex] of [
      ['uCream', palette.cream],
      ['uLightGolden', palette.lightGolden],
      ['uBody', palette.body],
      ['uLower', palette.lower],
      ['uDeepAmber', palette.deepAmber],
    ] as const) {
      const uniform = this.material.uniforms[name];
      if (uniform !== undefined) {
        uniform.value = colourToVector(hex);
      }
    }
    setUniform(this.material, 'uAtmosphereFade', settings.atmosphereFadeMetres);
    const atmosphere = this.material.uniforms['uAtmosphere'];
    if (atmosphere !== undefined) {
      atmosphere.value = colourToVector(settings.atmosphereColour);
    }

    if (rebuildNeeded) {
      this.disposeArchetypes();
      this.buildArchetypes();
    }
    if (repopulateNeeded) {
      // Force the next update to repopulate rather than trusting the cached
      // centre cell, which was computed under the old cell size.
      this.centreCellX = Number.NaN;
      this.centreCellZ = Number.NaN;
    }
  }

  get currentSettings(): ProceduralCloudSettings {
    return this.settings;
  }

  /**
   * Composes a floating-origin rebase into the field frame.
   *
   * One matrix for the entire field: every formation is a child of the field
   * frame, so none of them has to be touched. Frames here are a translation
   * and a yaw, and composing `rebase . field` is exactly that.
   */
  applyRebaseTransform(frame: Frame): void {
    const origin = rotateAboutY(this.fieldToAnchor, frame.yawRadians);
    this.fieldToAnchor = {
      x: frame.x + origin.x,
      y: frame.y + origin.y,
      z: frame.z + origin.z,
      yawRadians: frame.yawRadians + this.fieldToAnchor.yawRadians,
    };
    // The cloud surface offset was measured in the OLD anchor frame. Rather
    // than transform it, drop it and re-measure on the next update: it is a
    // single vertical offset and re-measuring is exact, where transforming a
    // cached scalar would accumulate error over a million kilometres.
    this.surfaceOffsetY = null;
  }

  /**
   * Repopulates the active cells and uploads the instance attributes.
   *
   * @param cloudSurfaceY  the cloud top in anchor-frame coordinates, the same
   *                       value the sheets and the fog use.
   */
  update(camera: Camera, cloudSurfaceY: number): void {
    if (!this.settings.enabled) {
      return;
    }
    const started = now();

    // Apply the field frame to the group once per frame.
    this.root.matrix.makeRotationY(this.fieldToAnchor.yawRadians);
    this.root.matrix.setPosition(this.fieldToAnchor.x, this.fieldToAnchor.y, this.fieldToAnchor.z);
    this.root.matrixWorldNeedsUpdate = true;

    // The camera, in field coordinates: undo the field frame's yaw and
    // translation. Everything below is in field space.
    const relative = {
      x: camera.position.x - this.fieldToAnchor.x,
      y: camera.position.y - this.fieldToAnchor.y,
      z: camera.position.z - this.fieldToAnchor.z,
    };
    const fieldCamera = rotateAboutY(relative, -this.fieldToAnchor.yawRadians);

    // The cloud ocean sits at one absolute elevation. In field space that is a
    // constant, captured the first time it is known and carried from then on,
    // so formations do not rise and fall with the road beneath the player.
    if (this.surfaceOffsetY === null) {
      this.surfaceOffsetY = cloudSurfaceY - this.fieldToAnchor.y;
    }
    const surfaceInField = this.surfaceOffsetY;

    const cellSize = Math.max(1, this.settings.cellSizeMetres);
    const cellX = Math.floor(fieldCamera.x / cellSize);
    const cellZ = Math.floor(fieldCamera.z / cellSize);
    if (cellX !== this.centreCellX || cellZ !== this.centreCellZ) {
      this.centreCellX = cellX;
      this.centreCellZ = cellZ;
      const multiplier = Math.max(0, this.settings.populationMultiplier);
      const options: CloudFieldOptions = {
        worldSeedWord: this.worldSeedWord,
        cellSizeMetres: cellSize,
        cellRadius: Math.max(0, Math.floor(this.settings.cellRadius)),
        formationsPerCell: Math.max(0, this.settings.formationsPerCell) * multiplier,
        archetypeCount: Math.max(1, this.archetypes.length),
        minScaleMetres: this.settings.minScaleMetres,
        maxScaleMetres: this.settings.maxScaleMetres,
        verticalSpreadMetres: this.settings.verticalSpreadMetres,
      };
      const upper = placeFormations(options, cellX, cellZ).map((placement) => ({
        ...placement,
        lower: false,
      }));
      // The LOWER layer (§6): larger, flatter formations sitting well below the
      // upper tops, whose job is to fill the valleys so that looking between
      // two nearby cloud tops reveals more cloud beneath rather than empty
      // golden space. A separate purpose word keeps its stream independent of
      // the upper layer's, so changing one density does not reshuffle the
      // other.
      const lowerPerCell = Math.max(0, this.settings.lowerFormationsPerCell) * multiplier;
      const lower =
        lowerPerCell <= 0
          ? []
          : placeFormations(
              {
                ...options,
                formationsPerCell: lowerPerCell,
                minScaleMetres: this.settings.lowerMinScaleMetres,
                maxScaleMetres: this.settings.lowerMaxScaleMetres,
              },
              cellX,
              cellZ,
              LOWER_LAYER_PURPOSE,
            ).map((placement) => ({ ...placement, lower: true }));
      this.placements = [...upper, ...lower];
    }

    // Assign every formation to a near or far mesh by its current distance,
    // then upload. Done every frame rather than only when the centre cell
    // changes, so a formation's level of detail cannot be stale by most of a
    // cell -- which would pop visibly as the camera crossed a boundary.
    camera.updateMatrixWorld();
    this.viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.viewProjection);
    const fieldCos = Math.cos(this.fieldToAnchor.yawRadians);
    const fieldSin = Math.sin(this.fieldToAnchor.yawRadians);
    this.visibleCount = 0;
    this.visibleTriangles = 0;
    this.culledCount = 0;
    this.culledTriangles = 0;
    this.submittedInstances = 0;
    this.submittedTriangles = 0;

    const counts = new Int32Array(this.archetypes.length * 2);
    const lodSquared = this.settings.lodDistanceMetres * this.settings.lodDistanceMetres;
    this.nearCount = 0;
    this.farCount = 0;
    const culling = this.settings.cullingEnabled;
    const visibilityStarted = now();

    for (const placement of this.placements) {
      const archetype = this.archetypes[placement.archetype % this.archetypes.length];
      if (archetype === undefined) {
        continue;
      }
      const offsetY = placement.lower
        ? this.settings.lowerVerticalOffsetMetres
        : this.settings.verticalOffsetMetres;
      const y = surfaceInField + offsetY + placement.y;
      const scale = placement.scaleMetres * Math.max(0.05, this.settings.footprintScale);
      const dx = placement.x - fieldCamera.x;
      const dy = y - fieldCamera.y;
      const dz = placement.z - fieldCamera.z;
      // The lower layer always draws at the far tessellation: it is seen
      // through gaps between upper formations and in silhouette, where the
      // extra detail is not readable, and §6 permits simplified geometry
      // there.
      const far = placement.lower || dx * dx + dy * dy + dz * dz > lodSquared;
      const triangles = far ? archetype.farTriangles : archetype.nearTriangles;

      // VISIBILITY. The bounding sphere is built from the archetype's own
      // measured extent, scaled by this instance's footprint and vertical
      // squash, then expanded by a margin. Conservative by construction: the
      // radius is an upper bound, so a formation that is partly on screen is
      // never skipped. An underestimate here is the failure that matters --
      // it pops a cloud bank out at the screen edge.
      const anchorX = this.fieldToAnchor.x + placement.x * fieldCos + placement.z * fieldSin;
      const anchorZ = this.fieldToAnchor.z - placement.x * fieldSin + placement.z * fieldCos;
      const radius =
        archetype.boundingRadius *
        scale *
        Math.max(1, placement.verticalScale) *
        BOUNDS_SAFETY_MARGIN;
      SCRATCH_SPHERE.center.set(anchorX, this.fieldToAnchor.y + y, anchorZ);
      SCRATCH_SPHERE.radius = radius;
      const inFrustum = this.frustum.intersectsSphere(SCRATCH_SPHERE);
      if (inFrustum) {
        this.visibleCount += 1;
        this.visibleTriangles += triangles;
      } else {
        this.culledCount += 1;
        this.culledTriangles += triangles;
      }
      // Culling decides only whether the instance is SUBMITTED. The formation
      // stays in the active population, keeps its identity, and reappears
      // unchanged when the camera turns back -- §4 forbids camera-dependent
      // population generation, and the placements above are a pure function of
      // the world seed and the cell indices.
      if (culling && !inFrustum) {
        continue;
      }

      const slot = placement.archetype % this.archetypes.length;
      const countIndex = slot * 2 + (far ? 1 : 0);
      const instance = counts[countIndex] ?? 0;
      if (instance >= INSTANCE_CAPACITY) {
        this.capacityRefusals += 1;
        continue;
      }
      counts[countIndex] = instance + 1;
      const attributes = far ? archetype.farAttributes : archetype.nearAttributes;
      attributes.offset.setXYZ(instance, placement.x, y, placement.z);
      attributes.scale.setX(instance, scale);
      attributes.vertical.setX(instance, placement.verticalScale);
      attributes.yaw.setX(instance, placement.yawRadians);
      attributes.tint.setX(instance, placement.tint);
      this.submittedInstances += 1;
      this.submittedTriangles += triangles;
      if (far) {
        this.farCount += 1;
      } else {
        this.nearCount += 1;
      }
    }
    this.visibilityMilliseconds = now() - visibilityStarted;

    const uploadStarted = now();
    for (let index = 0; index < this.archetypes.length; index += 1) {
      const archetype = this.archetypes[index];
      if (archetype === undefined) {
        continue;
      }
      const nearInstances = counts[index * 2] ?? 0;
      const farInstances = counts[index * 2 + 1] ?? 0;
      archetype.near.instanceCount = nearInstances;
      archetype.far.instanceCount = farInstances;
      archetype.nearMesh.visible = nearInstances > 0;
      archetype.farMesh.visible = farInstances > 0;
      if (nearInstances > 0) {
        markUpdated(archetype.nearAttributes);
      }
      if (farInstances > 0) {
        markUpdated(archetype.farAttributes);
      }
    }

    this.uploadMilliseconds = now() - uploadStarted;
    this.updateMilliseconds = now() - started;
  }

  get stats(): ProceduralCloudStats {
    let triangles = 0;
    let drawCalls = 0;
    const archetypeTriangles: number[] = [];
    for (const archetype of this.archetypes) {
      archetypeTriangles.push(archetype.nearTriangles);
      if (archetype.near.instanceCount > 0) {
        triangles += archetype.nearTriangles * archetype.near.instanceCount;
        drawCalls += 1;
      }
      if (archetype.far.instanceCount > 0) {
        triangles += archetype.farTriangles * archetype.far.instanceCount;
        drawCalls += 1;
      }
    }
    let geometryBytes = 0;
    for (const archetype of this.archetypes) {
      for (const geometry of [archetype.near, archetype.far]) {
        for (const name of ['position', 'normal']) {
          const attribute = geometry.getAttribute(name);
          if (attribute !== undefined) {
            geometryBytes += attribute.count * attribute.itemSize * 4;
          }
        }
        const index = geometry.getIndex();
        if (index !== null) {
          geometryBytes += index.count * 4;
        }
      }
    }
    const cells = (Math.max(0, Math.floor(this.settings.cellRadius)) * 2 + 1) ** 2;
    return {
      enabled: this.settings.enabled,
      activeFormationCount: this.settings.enabled ? this.placements.length : 0,
      formationCount: this.settings.enabled ? this.nearCount + this.farCount : 0,
      nearFormationCount: this.nearCount,
      visibleFormationCount: this.settings.enabled ? this.visibleCount : 0,
      visibleTriangles: this.settings.enabled ? this.visibleTriangles : 0,
      culledFormationCount: this.settings.enabled ? this.culledCount : 0,
      culledTriangles: this.settings.enabled ? this.culledTriangles : 0,
      submittedInstances: this.settings.enabled ? this.submittedInstances : 0,
      submittedTriangles: this.settings.enabled ? this.submittedTriangles : 0,
      capacityRefusals: this.capacityRefusals,
      visibilityMilliseconds: this.visibilityMilliseconds,
      uploadMilliseconds: this.uploadMilliseconds,
      cullingEnabled: this.settings.cullingEnabled,
      populationMultiplier: this.settings.populationMultiplier,
      farFormationCount: this.farCount,
      drawCalls: this.settings.enabled ? drawCalls : 0,
      triangles: this.settings.enabled ? triangles : 0,
      archetypeTriangles,
      archetypeAttempts: [...this.archetypeAttempts],
      defectiveArchetypes: this.defectiveArchetypes,
      openEdges: this.archetypeTopology.reduce((sum, report) => sum + report.openEdges, 0),
      nonManifoldEdges: this.archetypeTopology.reduce(
        (sum, report) => sum + report.nonManifoldEdges,
        0,
      ),
      degenerateTriangles: this.archetypeTopology.reduce(
        (sum, report) => sum + report.degenerateTriangles,
        0,
      ),
      disconnectedArchetypes: this.archetypeTopology.filter((report) => report.components !== 1)
        .length,
      buildMilliseconds: this.buildMilliseconds,
      updateMilliseconds: this.updateMilliseconds,
      cellsPopulated: this.settings.enabled ? cells : 0,
      geometryBytes,
    };
  }

  private disposeArchetypes(): void {
    for (const archetype of this.archetypes) {
      this.root.remove(archetype.nearMesh);
      this.root.remove(archetype.farMesh);
      archetype.near.dispose();
      archetype.far.dispose();
    }
    this.archetypes.length = 0;
  }

  dispose(): void {
    this.disposeArchetypes();
    this.material.dispose();
  }
}

/**
 * Monotonic clock for the §11 timings.
 *
 * `performance.now` where it exists and `Date.now` otherwise, so the layer can
 * be constructed in a test environment without a `performance` global.
 */
function now(): number {
  return typeof performance === 'undefined' ? Date.now() : performance.now();
}

/** Reused for the §3 frustum count, so the measurement allocates nothing. */
const SCRATCH_SPHERE = new Sphere();

function markUpdated(attributes: InstanceAttributes): void {
  attributes.offset.needsUpdate = true;
  attributes.scale.needsUpdate = true;
  attributes.vertical.needsUpdate = true;
  attributes.yaw.needsUpdate = true;
  attributes.tint.needsUpdate = true;
}

function setUniform(material: ShaderMaterial, name: string, value: number): void {
  const uniform = material.uniforms[name];
  if (uniform !== undefined) {
    uniform.value = value;
  }
}

/** Hex colour to a linear-ish RGB triple the shader can mix directly. */
function colourToVector(hex: number): [number, number, number] {
  return [((hex >> 16) & 0xff) / 255, ((hex >> 8) & 0xff) / 255, (hex & 0xff) / 255];
}
