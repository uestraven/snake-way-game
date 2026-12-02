/**
 * Rendering. Reads simulation state; never writes it.
 *
 * Coordinate contract: every object in the scene is positioned in
 * ANCHOR-CHUNK-LOCAL metres. The anchor is owned by the simulation's floating
 * origin. Chunk meshes are rebuilt only when they enter the window or change
 * level of detail; their transforms are refreshed every frame from
 * `Route.chunkFrameRelativeTo`, so a rebase requires no special handling
 * beyond carrying the camera's smoothed state across it.
 *
 * M1.4-A added the visual layers — textured road with an underside, a layered
 * cloud ocean, a shader sky, a production character sprite and speed-dependent
 * effects — and a level of detail for distant road. None of them can reach the
 * simulation: this class holds a `Simulation` and reads from it, and every new
 * module below is given numbers rather than state.
 */

import {
  AmbientLight,
  CircleGeometry,
  Color,
  DirectionalLight,
  Fog,
  Group,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  Scene,
  Vector3,
  WebGLRenderer,
  type Line,
  type LineSegments,
  type Texture,
} from 'three';
import {
  DEFAULT_LIGHTING_CONFIGURATION,
  LIGHTING_CONFIGURATIONS,
  type GameConfig,
  type LightingConfigurationName,
} from '../config/GameConfig.js';
import type { Simulation } from '../core/Simulation.js';
import { lateralDirection, type Vector3Like } from '../world/Frames.js';
import { AssetLoader } from './AssetLoader.js';
import { CameraController, type CameraSettings } from './CameraController.js';
import {
  CharacterSprite,
  type CharacterAtlas,
  type CharacterSpriteDiagnostics,
} from './CharacterSprite.js';
import { CloudLayers, type CloudLayerStats } from './CloudLayers.js';
import {
  ProceduralCloudLayer,
  productionCloudSettings,
  type ProceduralCloudSettings,
  type ProceduralCloudStats,
} from './clouds/ProceduralCloudLayer.js';
import {
  createCentrelineMaterial,
  createCentrelineObject,
  createCollisionMaterial,
  createCollisionObject,
} from './DebugVisuals.js';
import type {
  DirectionalSpriteDiagnostics,
  DirectionalSpriteExperiment,
  DirectionalSpriteOptions,
} from './DirectionalSpriteExperiment.js';
import { MovementEffects } from './MovementEffects.js';
import { createPlayerView, type PlayerViewParts } from './PlayerView.js';
import {
  createRoadMaterials,
  createRoadMesh,
  type EdgeSpikeStats,
  type RoadMaterials,
} from './RoadMeshBuilder.js';
import { validateRoadUvConfig } from './RoadUv.js';
import { SkyDome } from './SkyDome.js';
import {
  createRoadSurfaceTexture,
  createScaleSideTexture,
  createUndersideTexture,
  createUvTestPatternTexture,
} from './TexturePatterns.js';

/** What the character is drawn from (M1.4-C1 §4, §9). */
export type CharacterSource = 'production' | 'placeholder' | 'primitive';

interface ChunkVisual {
  readonly group: Group;
  readonly road: Mesh;
  readonly centreline: Line;
  readonly collision: LineSegments;
  /** Tessellation stride this mesh was built with, so LOD changes rebuild it. */
  readonly stride: number;
}

function shortestAngleDelta(from: number, to: number): number {
  let delta = (to - from) % (Math.PI * 2);
  if (delta > Math.PI) {
    delta -= Math.PI * 2;
  } else if (delta < -Math.PI) {
    delta += Math.PI * 2;
  }
  return delta;
}

export interface RendererStats {
  readonly drawCalls: number;
  readonly triangles: number;
  readonly chunkVisualCount: number;
  /** Geometry and texture memory as Three.js accounts for it. */
  readonly geometries: number;
  readonly textures: number;
  readonly programs: number;
  readonly cloud: CloudLayerStats;
}

/**
 * Closest the fog's far plane ever gets inside cloud, metres.
 *
 * The road is 11 m wide and the camera sits about 8 m behind and 6 m above the
 * character, so 140 m of visibility still shows tens of metres of road ahead
 * and both of its edges. Section 7 requires road edges to stay readable in
 * fog, and a fog that closed to a few metres would be a blindfold rather than
 * weather.
 */
const CLOUD_MINIMUM_VISIBILITY_METRES = 140;

export class Renderer {
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();
  readonly cameraController: CameraController;

  private readonly simulation: Simulation;
  private config: GameConfig;
  private roadMaterials: RoadMaterials;
  private roadTextures: Texture[] = [];
  private roadAnisotropy = { requested: 1, supported: 1, applied: 1 };
  /** E04, kept so a cloud-config change can reinstall it. */
  private productionCloudTexture: Texture | null = null;
  private readonly hemisphere: HemisphereLight;
  private readonly sun: DirectionalLight;
  private warmLighting = { sky: 0xffffff, ground: 0xffffff, sun: 0xffffff };
  private lightingName: LightingConfigurationName = DEFAULT_LIGHTING_CONFIGURATION;
  /**
   * The production road textures that are installed, kept so a material
   * rebuild can put them back.
   *
   * `setConfig` rebuilds the road materials whenever ANY road config value
   * changes, and the rebuild starts from the procedural technical textures.
   * Without this the M1.4-D1 §7 and §10 repeat-distance controls -- which
   * change `visual.road` by definition -- would silently replace the
   * delivered artwork with the placeholder, and the owner would be comparing
   * brick sizes on a generated texture. The same defect class as the dropped
   * character aura in M1.4-C3.
   */
  private installedRoadTextures: {
    surface: Texture | null;
    side: Texture | null;
    underside: Texture | null;
  } = { surface: null, side: null, underside: null };
  private readonly centrelineMaterial = createCentrelineMaterial();
  private readonly collisionMaterial = createCollisionMaterial();
  /** Keyed "section:chunk", because a world may have several sections. */
  private readonly chunkVisuals = new Map<string, ChunkVisual>();
  private readonly jumpShadow: Mesh;
  private readonly player: PlayerViewParts;
  private clouds: CloudLayers;
  private sky: SkyDome;
  private effects: MovementEffects;
  private readonly characterSprite: CharacterSprite;
  /** Colours reused each frame so the cloud fog allocates nothing. */
  private readonly cloudInteriorColour: Color;
  private readonly cloudFogColour: Color;
  /**
   * The procedural golden cloud ocean (M1.4-D2-P).
   *
   * Production. Constructed eagerly in the constructor, because it IS the
   * cloud renderer now -- the E04 horizontal sheets it replaced are retired
   * from the normal path and kept only for developer comparison.
   */
  private proceduralClouds: ProceduralCloudLayer | null = null;
  /** Overrides requested before the prototype was first enabled. */
  private proceduralCloudOverrides: Partial<ProceduralCloudSettings> = {};
  private spriteExperiment: DirectionalSpriteExperiment | null = null;
  private showCentreline = false;
  private showCollision = false;
  private assetLoader: AssetLoader | null = null;
  private productionAtlases: readonly CharacterAtlas[] = [];
  private developerAtlases: readonly CharacterAtlas[] = [];
  /** What `characterSprite` currently holds, so a switch rebuilds only once. */
  private installedAtlases: readonly CharacterAtlas[] = [];
  private characterSource: CharacterSource = 'production';
  /** Seconds since the character last became grounded, for the landing pose. */
  private secondsSinceLanding = Number.POSITIVE_INFINITY;
  private wasGrounded = true;
  /**
   * Identity of the route the current chunk visuals were built from. The
   * developer speed fixtures replace the route wholesale, and chunk visuals
   * are keyed by chunk index, so stale meshes must be discarded.
   */
  private visualsWorld: unknown = null;

  constructor(canvas: HTMLCanvasElement, simulation: Simulation, config: GameConfig) {
    this.simulation = simulation;
    this.config = config;

    // Fails here, loudly, rather than seaming silently every two kilometres.
    validateRoadUvConfig(config.visual.road, config.route.chunkLengthMetres);

    this.renderer = new WebGLRenderer({
      canvas,
      antialias: config.graphics.antialias,
      powerPreference: 'high-performance',
      // The speed-aware camera pushes the far plane to tens of kilometres
      // while the near plane stays sub-metre, which is a depth range a 24-bit
      // buffer cannot resolve linearly. A logarithmic depth buffer is the
      // cheapest fix and costs a little fragment-shader work.
      logarithmicDepthBuffer: true,
    });
    this.renderer.setPixelRatio(
      Math.min(globalThis.devicePixelRatio ?? 1, config.graphics.maximumPixelRatio),
    );

    const presentation = config.presentation;
    this.scene.background = new Color(presentation.skyColour);
    this.scene.fog = new Fog(
      presentation.skyColour,
      presentation.fogNearMetres,
      presentation.fogFarMetres,
    );

    // Lighting for a cel-shaded look: a strong, flat hemisphere term so
    // surfaces read as painted rather than modelled, plus one directional
    // light to give the road's side walls a different value from its surface.
    // Section 4 rules out photorealism; the way to avoid it in a lit scene is
    // to keep the lighting ratio shallow.
    this.hemisphere = new HemisphereLight(
      presentation.skyColour,
      config.visual.clouds.shadowColour,
      1.7,
    );
    this.scene.add(this.hemisphere);
    this.scene.add(new AmbientLight(0xffffff, 0.3));
    this.sun = new DirectionalLight(0xfff3d6, 1.5);
    this.sun.position.set(220, 400, -160);
    this.scene.add(this.sun);
    this.warmLighting = {
      sky: this.hemisphere.color.getHex(),
      ground: this.hemisphere.groundColor.getHex(),
      sun: this.sun.color.getHex(),
    };
    // The lights are constructed from the warm palette so `production` can be
    // restored exactly, then the configured default is applied. Without this
    // the scene booted on configuration A whatever the default said.
    this.setLighting(DEFAULT_LIGHTING_CONFIGURATION);

    this.cloudInteriorColour = new Color(config.visual.clouds.highlightColour);
    this.cloudFogColour = new Color(presentation.skyColour);

    this.roadMaterials = this.buildRoadMaterials();

    this.sky = new SkyDome(config.visual.sky);
    this.sky.mesh.visible = config.graphics.skyDomeEnabled;
    this.scene.add(this.sky.mesh);

    this.clouds = new CloudLayers(
      config.visual.clouds,
      config.graphics.cloudLayerCount,
      config.graphics.cloudTexturePixels,
    );
    this.scene.add(this.clouds.root);
    // RETIRED from the normal production path (M1.4-D2-P §4). The E04 sheets
    // are still constructed and still hold their production artwork, so the
    // developer comparison mode can switch them back on and so nothing about
    // their loading or provenance changes -- but they are hidden, because the
    // procedural cloud ocean replaced them. The artwork itself is untouched.
    this.clouds.root.visible = false;

    // The production cloud renderer. Eager, not lazy: this is the cloud
    // renderer now, so a build that could not construct it is broken rather
    // than merely missing a research toggle.
    this.proceduralClouds = new ProceduralCloudLayer(
      this.simulation.seedWord,
      productionCloudSettings(config.visual.proceduralClouds),
    );
    this.scene.add(this.proceduralClouds.root);

    this.player = createPlayerView(config.character);
    this.scene.add(this.player.root);
    this.scene.add(this.player.groundShadow);

    this.characterSprite = new CharacterSprite(config.character, config.visual.characterSprite);
    this.scene.add(this.characterSprite.root);
    this.scene.add(this.characterSprite.shadow);

    this.effects = new MovementEffects(config.visual.effects);
    this.scene.add(this.effects.worldSpaceRoot);

    // Projected jump shadow. While airborne the character's own contact
    // shadow is hidden, so this marks the point directly below it on whatever
    // surface is beneath — which is what makes jump height and landing
    // accuracy readable at all (M0.2 §11).
    this.jumpShadow = new Mesh(
      new CircleGeometry(config.character.radiusMetres * 2.1, 24),
      new MeshBasicMaterial({ color: 0x2a1c33, transparent: true, opacity: 0.45 }),
    );
    this.jumpShadow.rotation.x = -Math.PI / 2;
    this.jumpShadow.name = 'jump-projected-shadow';
    this.jumpShadow.visible = false;
    this.scene.add(this.jumpShadow);

    const size = this.canvasSize();
    this.cameraController = new CameraController(config.camera, size.width / size.height);
    // View-space effects are parented to the camera, which is how they stay at
    // the periphery of vision instead of at a place in the world.
    this.cameraController.camera.add(this.effects.cameraSpaceRoot);
    this.scene.add(this.cameraController.camera);
    this.resize();
  }

  /**
   * Builds the three road materials with procedural technical textures.
   *
   * The textures are generated, not loaded, and are registered in the manifest
   * as `technical-placeholder`. When the art agent delivers, `setRoadTextures`
   * replaces them; nothing here silently stands in for production artwork.
   */
  private buildRoadMaterials(): RoadMaterials {
    const road = this.config.visual.road;
    this.disposeRoadTextures();
    const surface = this.config.visual.roadTestPattern
      ? createUvTestPatternTexture(256)
      : createRoadSurfaceTexture(road.surfaceColour, 256);
    const side = createScaleSideTexture(road.sideColour, road.scaleDetailColour, 256);
    const underside = createUndersideTexture(road.undersideColour, 128);
    this.roadTextures = [surface, side, underside];
    return createRoadMaterials(road, { surface, side, underside });
  }

  private disposeRoadTextures(): void {
    for (const texture of this.roadTextures) {
      texture.dispose();
    }
    this.roadTextures = [];
  }

  /**
   * Installs production road artwork, replacing the technical textures.
   *
   * Null for a slot keeps the technical texture for that slot, so a partial
   * delivery (a surface but no scales) integrates without waiting for the
   * rest. The caller is the asset loader, which has already validated the
   * files against their specification.
   */
  setRoadTextures(textures: {
    readonly surface?: Texture | null;
    readonly side?: Texture | null;
    readonly underside?: Texture | null;
  }): void {
    // REPEAT STAYS (1,1) FOR EVERY ROAD TEXTURE (M1.4-D1 §6).
    //
    // The mesh UVs already carry the physical density: `longitudinalV` is
    // `localStation / tileLengthMetres`, so V counts tiles, and `lateralU`
    // already multiplies by `surfaceWidthRepeats`. A sampler repeat on top of
    // that applies the density twice -- "do not apply a second texture repeat
    // multiplier if the density is already established by the mesh UVs".
    //
    // This previously read `repeat.set(road.surfaceWidthRepeats, 1)`, which is
    // the double application. It was invisible only because the value is 1;
    // setting it to 2 would have given 4 repeats across the road.
    if (textures.surface !== undefined && textures.surface !== null) {
      textures.surface.repeat.set(1, 1);
      this.roadMaterials.surface.map = textures.surface;
      this.roadMaterials.surface.needsUpdate = true;
      this.installedRoadTextures.surface = textures.surface;
    }
    if (textures.side !== undefined && textures.side !== null) {
      this.roadMaterials.side.map = textures.side;
      this.roadMaterials.side.needsUpdate = true;
      this.installedRoadTextures.side = textures.side;
    }
    if (textures.underside !== undefined && textures.underside !== null) {
      this.roadMaterials.underside.map = textures.underside;
      this.roadMaterials.underside.needsUpdate = true;
      this.installedRoadTextures.underside = textures.underside;
    }
    this.applyRoadTextureFiltering();
    this.invalidateChunks();
  }

  /**
   * Applies anisotropic filtering to whichever road textures are installed.
   *
   * Here rather than in the loader because the hardware limit is only known
   * to the renderer: `capabilities.getMaxAnisotropy()` is a property of the
   * live WebGL context. The configured value is a REQUEST and is clamped, and
   * `appliedRoadAnisotropy` reports what was actually set, so §12's
   * "evaluate anisotropic filtering levels supported by the available
   * hardware" can be answered with a measurement instead of a config value.
   */
  private applyRoadTextureFiltering(): void {
    const requested = Math.max(1, this.config.graphics.textureAnisotropy);
    const supported = this.renderer.capabilities.getMaxAnisotropy();
    const applied = Math.min(requested, supported);
    this.roadAnisotropy = { requested, supported, applied };
    for (const material of this.roadMaterials.all) {
      const map = material.map;
      if (map === null) {
        continue;
      }
      if (map.anisotropy !== applied) {
        map.anisotropy = applied;
        map.needsUpdate = true;
      }
    }
  }

  /** Re-applies whatever production road textures are installed. */
  private reinstallRoadTextures(): void {
    const installed = this.installedRoadTextures;
    // §18 enable/disable. A disabled slot keeps its MATERIAL and drops only
    // the map, so the geometry, the vertex-colour rim and the lighting are
    // untouched and the comparison isolates the texture.
    const road = this.config.visual.road;
    if (!road.surfaceTextureEnabled) {
      this.roadMaterials.surface.map = null;
      this.roadMaterials.surface.needsUpdate = true;
    }
    if (!road.sideTextureEnabled) {
      this.roadMaterials.side.map = null;
      this.roadMaterials.side.needsUpdate = true;
    }
    if (installed.surface !== null && road.surfaceTextureEnabled) {
      installed.surface.repeat.set(1, 1);
      this.roadMaterials.surface.map = installed.surface;
      this.roadMaterials.surface.needsUpdate = true;
    }
    if (installed.side !== null && road.sideTextureEnabled) {
      this.roadMaterials.side.map = installed.side;
      this.roadMaterials.side.needsUpdate = true;
    }
    if (installed.underside !== null) {
      this.roadMaterials.underside.map = installed.underside;
      this.roadMaterials.underside.needsUpdate = true;
    }
    this.applyRoadTextureFiltering();
  }

  /** Which road slots are drawing DELIVERED artwork rather than a placeholder. */
  get roadTextureSources(): {
    readonly surface: 'production' | 'placeholder';
    readonly side: 'production' | 'placeholder';
    readonly underside: 'production' | 'placeholder';
  } {
    const material = this.roadMaterials;
    const installed = this.installedRoadTextures;
    const describe = (
      map: Texture | null,
      production: Texture | null,
    ): 'production' | 'placeholder' =>
      production !== null && map === production ? 'production' : 'placeholder';
    return {
      surface: describe(material.surface.map, installed.surface),
      side: describe(material.side.map, installed.side),
      underside: describe(material.underside.map, installed.underside),
    };
  }

  /**
   * Swaps the scene's tinted lights for white ones (M1.4-D1 §18).
   *
   * "Neutral lighting/material inspection", and it answers a measured
   * question rather than being a convenience. Snake Way is lit by a
   * hemisphere light whose GROUND colour is the warm cloud shadow
   * (0xd5a35d) and a cream directional light (0xfff3d6). The side wall's
   * normals point horizontally, so they receive roughly the midpoint of sky
   * and ground -- and the delivered blue-gray E02, whose own red-minus-blue
   * is -24, renders at +4. The cool identity the owner explicitly chose does
   * not survive the lighting.
   *
   * This does NOT change the production lighting. It exists so the owner can
   * see the artwork's own colour beside the lit version and decide, because
   * retuning scene lights affects the road, the character and the clouds
   * together and is an art-direction call rather than a material one.
   */
  setLighting(name: LightingConfigurationName): void {
    const configuration = LIGHTING_CONFIGURATIONS[name];
    this.lightingName = name;
    // Null means "whatever production uses", which is itself derived from the
    // presentation palette -- so `production` restores exactly, rather than
    // restoring a copy of the numbers.
    this.hemisphere.color.set(configuration.hemisphereSky ?? this.warmLighting.sky);
    this.hemisphere.groundColor.set(configuration.hemisphereGround ?? this.warmLighting.ground);
    this.sun.color.set(configuration.sun);
    this.hemisphere.intensity = configuration.hemisphereIntensity;
    this.sun.intensity = configuration.sunIntensity;
  }

  get lightingConfiguration(): LightingConfigurationName {
    return this.lightingName;
  }

  /** What anisotropy was requested, what the hardware allows, what was set. */
  get appliedRoadAnisotropy(): {
    readonly requested: number;
    readonly supported: number;
    readonly applied: number;
  } {
    return this.roadAnisotropy;
  }

  /**
   * Installs the E04 golden cloud ocean, rebuilding the sheets (M1.4-D2 §7).
   *
   * The sheets are rebuilt rather than re-mapped because each one clones the
   * source texture to get its own repeat and offset, and the blending mode
   * also depends on whether production artwork is present -- E04 is bright
   * enough that the placeholder's additive stacking would saturate it.
   */
  setCloudTexture(texture: Texture | null): void {
    this.productionCloudTexture = texture;
    this.rebuildClouds();
  }

  /** Whether the sheets are drawing E04 or the procedural placeholder. */
  get cloudTextureSource(): 'production' | 'placeholder' {
    return this.clouds.textureSource;
  }

  private rebuildClouds(): void {
    this.scene.remove(this.clouds.root);
    this.clouds.dispose();
    this.clouds = new CloudLayers(
      this.config.visual.clouds,
      this.config.graphics.cloudLayerCount,
      this.config.graphics.cloudTexturePixels,
      this.config.visual.clouds.useProductionTexture ? this.productionCloudTexture : null,
    );
    this.scene.add(this.clouds.root);
    // A rebuild must not resurrect the retired sheets. This is the same class
    // of defect as the M1.4-C3 aura and the M1.4-D1 road materials: a rebuild
    // that starts from defaults and forgets what the caller had set.
    this.clouds.root.visible = this.cloudSheetsRequested;
  }

  /**
   * Whether a developer has asked for the retired E04 sheets.
   *
   * False in production and unreachable from it. Held separately from the
   * group's `visible` flag so a cloud rebuild cannot lose it.
   */
  private cloudSheetsRequested = false;

  /** Installs the art agent's painted horizon band, or removes it with null. */
  setSkyOverlay(texture: Texture | null): void {
    this.sky.setHorizonOverlay(texture);
    // Re-apply the band parameters after an install: `setHorizonOverlay` only
    // knows about the texture, and `uHasOverlay` has to agree with BOTH the
    // texture's presence and the configured `enabled` flag.
    this.sky.applyHorizonConfig(this.config.visual.sky.horizon);
  }

  /** What the E05 band is actually doing. Developer diagnostic, read-only. */
  get celestialHorizon(): Renderer['sky']['horizonDiagnostics'] {
    return this.sky.horizonDiagnostics;
  }

  /**
   * Installs a character delivery. An empty list restores the placeholder.
   *
   * Switching to artwork hides the primitive placeholder; switching away shows
   * it again. There is never a frame with both, and never a frame with
   * neither.
   */
  setCharacterAtlases(atlases: readonly CharacterAtlas[]): void {
    this.productionAtlases = atlases;
    this.applyCharacterSource();
  }

  /**
   * Switches what the character is drawn from (M1.4-C1 §4, §9).
   *
   * `production` is the delivered artwork; `placeholder` is the labelled
   * developer atlas, installed through the same production code path;
   * `primitive` is M0's capsule and cone. §4 requires the placeholder to be
   * retained as a comparison option rather than deleted, and the only way to
   * judge whether real artwork is an improvement is to put the two side by
   * side at the same camera.
   *
   * Switching source changes nothing but what is drawn: the character's
   * position, collision capsule and physical dimensions are read from
   * `character.heightMetres` and the simulation, neither of which this
   * touches.
   */
  setCharacterSource(source: CharacterSource): void {
    this.characterSource = source;
    this.applyCharacterSource();
  }

  get characterSourceName(): CharacterSource {
    return this.characterSource;
  }

  /** Installs the developer placeholder atlas, for the `placeholder` source. */
  setDeveloperCharacterAtlases(atlases: readonly CharacterAtlas[]): void {
    this.developerAtlases = atlases;
    this.applyCharacterSource();
  }

  private applyCharacterSource(): void {
    const wanted =
      this.characterSource === 'placeholder' ? this.developerAtlases : this.productionAtlases;
    // Only rebuild when the set actually changes: `setAtlases` disposes and
    // recreates geometry, and this is reachable from a per-frame config apply.
    if (wanted !== this.installedAtlases) {
      this.characterSprite.setAtlases(wanted);
      this.installedAtlases = wanted;
    }
    const useSprite = this.characterSource !== 'primitive' && wanted.length > 0;
    this.characterSprite.setVisible(useSprite);
    const usingSprite = this.characterSprite.visible;
    this.player.root.visible = !usingSprite;
    this.player.groundShadow.visible = !usingSprite;
  }

  /**
   * Whether the engine is drawing a halo on top of the artwork's own.
   *
   * Must be false whenever an atlas bakes one in (§4). There is no engine halo
   * implementation at all today, so this is false by construction; it is
   * exposed so a test can assert it and so adding one later cannot silently
   * double up.
   */
  get drawsDuplicateHalo(): boolean {
    return this.characterSprite.haloIsBaked && this.characterSprite.drawsEngineHalo;
  }

  get characterHaloIsBaked(): boolean {
    return this.characterSprite.haloIsBaked;
  }

  /**
   * The character's drawn height in SCREEN PIXELS (M1.4-C1-V §8).
   *
   * Projects the body's world-space top and bottom through the live camera, so
   * the figure includes perspective and the foreshortening a vertical billboard
   * suffers under a camera looking down at it. That foreshortening is the
   * reason this cannot be computed from the config: at 35° it costs 18%.
   *
   * Null when there is no artwork or the viewport has no height.
   */
  characterScreenHeightPixels(): number | null {
    const extent = this.characterSprite.bodyWorldExtent();
    if (extent === null) {
      return null;
    }
    const { height } = this.canvasSize();
    if (height <= 0) {
      return null;
    }
    const camera = this.cameraController.camera;
    const bottom = new Vector3(extent.bottom.x, extent.bottom.y, extent.bottom.z).project(camera);
    const top = new Vector3(extent.top.x, extent.top.y, extent.top.z).project(camera);
    // NDC spans -1..1 over the viewport, so half the height per unit.
    return (Math.abs(top.y - bottom.y) * height) / 2;
  }

  /** The drawn size of the installed character artwork, or null if none. */
  get characterQuadMetrics(): {
    readonly quadHeightMetres: number;
    readonly bodyHeightMetres: number;
  } | null {
    return this.characterSprite.quadMetrics;
  }

  /**
   * Which atlas file the character is currently drawn from.
   *
   * Exposed so the §8 aura comparison can be told apart by evidence rather
   * than by eye: the independent approach draws from A06, the composited one
   * from A07, and they look similar enough that a screenshot alone would not
   * prove which was active.
   */
  get activeCharacterAtlasId(): string {
    return this.characterSprite.activeAtlasId;
  }

  get characterSpriteDiagnostics(): CharacterSpriteDiagnostics {
    return this.characterSprite.lastDiagnostics;
  }

  get hasCharacterArtwork(): boolean {
    return this.characterSprite.hasArtwork;
  }

  /**
   * Developer-only (M1.4-D2-R §5): the procedural 3D cloud prototype.
   *
   * Dynamically imported inside the caller's `DEVTOOLS_ENABLED` branch, so the
   * isosurface extractor and its shader form a chunk a production build never
   * pulls in.
   */
  /**
   * Developer override of the production cloud configuration.
   *
   * PRODUCTION builds construct the cloud field in the constructor from
   * `GameConfig.visual.proceduralClouds`; this exists only so the developer
   * bridge and panel can vary it for comparisons. It is still async because
   * its callers were written against the research version, and because
   * changing tessellation rebuilds the archetypes.
   */
  async setProceduralClouds(overrides: Partial<ProceduralCloudSettings>): Promise<void> {
    const clouds = this.proceduralClouds;
    if (clouds === null) {
      this.proceduralCloudOverrides = { ...this.proceduralCloudOverrides, ...overrides };
      return;
    }
    clouds.setSettings({ ...clouds.currentSettings, ...overrides });
    return Promise.resolve();
  }

  get proceduralCloudStats(): ProceduralCloudStats | null {
    return this.proceduralClouds?.stats ?? null;
  }

  get proceduralCloudSettings(): ProceduralCloudSettings | null {
    return this.proceduralClouds?.currentSettings ?? null;
  }

  /**
   * Hides the E04 sheets without unloading them (M1.4-D2-R §9).
   *
   * Configuration A is the procedural formations against the corrected golden
   * atmosphere ALONE; configuration B adds the distant sheets back. Hiding
   * rather than reconfiguring means the sheets keep their installed production
   * texture, so switching back cannot silently restore a placeholder -- the
   * defect `assetRetention.spec.ts` exists to catch.
   */
  setCloudSheetsVisible(visible: boolean): void {
    this.cloudSheetsRequested = visible;
    this.clouds.root.visible = visible;
  }

  get cloudSheetsVisible(): boolean {
    return this.clouds.root.visible;
  }

  get skyHasOverlay(): boolean {
    return this.sky.hasHorizonOverlay;
  }

  /**
   * Whether the sky dome is actually DRAWN -- not merely flagged visible.
   *
   * This used to return `mesh.visible` alone, and so reported `true` through
   * the whole of M1.4-A, D1 and D2 while the dome sat at 9000 m against a
   * 4000 m far plane and every one of its triangles was clipped. A flag that
   * cannot distinguish "visible" from "drawn" is worse than no flag, because
   * it was the signal that said the sky was fine. The radius check is the part
   * that found the defect, so it is the part that is asserted here.
   */
  get skyDomeVisible(): boolean {
    return this.sky.mesh.visible && this.sky.radiusMetres < this.cameraController.camera.far;
  }

  setAssetLoader(loader: AssetLoader | null): void {
    this.assetLoader = loader;
  }

  /** Assets that were delivered and refused. Never counts absent artwork. */
  get assetFailures(): number {
    return this.assetLoader?.genuineFailures.length ?? 0;
  }

  /**
   * Distance between the sky dome's centre and the camera, metres.
   *
   * Must be zero, always, including on the frame a floating-origin rebase
   * lands. Section 8 requires the sky to be "stable during floating-origin
   * rebasing", and this is that requirement as a number: a sky positioned in
   * world coordinates would read 2,000 m here the moment the anchor advanced.
   */
  get skyCameraOffsetMetres(): number {
    return this.sky.mesh.position.distanceTo(this.cameraController.camera.position);
  }

  /** The fog's current near and far planes, for the cloud-transition test. */
  get fogPlanes(): { readonly near: number; readonly far: number } {
    const fog = this.scene.fog;
    return fog instanceof Fog ? { near: fog.near, far: fog.far } : { near: 0, far: 0 };
  }

  /**
   * Enables or disables the M0.1 directional-sprite experiment.
   *
   * Developer-only. When enabled, the primitive placeholder is hidden and a
   * billboarded debug atlas is drawn instead.
   */
  async setSpriteExperimentEnabled(
    enabled: boolean,
    options?: DirectionalSpriteOptions,
  ): Promise<void> {
    if (enabled) {
      // Dynamic import so the experiment (and its procedural debug atlas) is
      // a separate chunk that a production build never pulls in.
      const module = await import('./DirectionalSpriteExperiment.js');
      const resolved = options ?? module.DEFAULT_SPRITE_OPTIONS;
      if (
        this.spriteExperiment === null ||
        this.spriteExperiment.lastDiagnostics.directionCount !== resolved.directionCount
      ) {
        if (this.spriteExperiment !== null) {
          this.scene.remove(this.spriteExperiment.root);
          this.scene.remove(this.spriteExperiment.shadowMesh);
          this.spriteExperiment.dispose();
        }
        this.spriteExperiment = new module.DirectionalSpriteExperiment(
          this.config.character,
          resolved,
        );
        this.scene.add(this.spriteExperiment.root);
        this.scene.add(this.spriteExperiment.shadowMesh);
      }
      this.spriteExperiment.setVisible(true);
    } else if (this.spriteExperiment !== null) {
      this.spriteExperiment.setVisible(false);
    }
    const hidePrimitive = enabled || this.characterSprite.visible;
    this.player.root.visible = !hidePrimitive;
    this.player.groundShadow.visible = !hidePrimitive;
  }

  get spriteExperimentEnabled(): boolean {
    return this.spriteExperiment?.visible ?? false;
  }

  get spriteDiagnostics(): DirectionalSpriteDiagnostics | null {
    return this.spriteExperiment?.lastDiagnostics ?? null;
  }

  get cameraSettings(): CameraSettings {
    return this.cameraController.settings;
  }

  get stats(): RendererStats {
    const info = this.renderer.info;
    return {
      drawCalls: info.render.calls,
      triangles: info.render.triangles,
      chunkVisualCount: this.chunkVisuals.size,
      geometries: info.memory.geometries,
      textures: info.memory.textures,
      programs: info.programs?.length ?? 0,
      cloud: this.clouds.stats,
    };
  }

  /**
   * Edge-spike totals across every live chunk mesh (M1.5 §13, §18).
   *
   * Summed from the geometry's own `userData` rather than recomputed, so the
   * figure reports what was actually built -- including the distant chunks
   * that carry no spikes at all. `detailedChunks` is the part that makes the
   * level-of-detail rule observable: if it ever equals the chunk count, the
   * LOD omission has stopped working and the cost is being paid everywhere.
   */
  get edgeSpikeStats(): {
    readonly spikeCount: number;
    readonly triangleCount: number;
    readonly vertexCount: number;
    readonly detailedChunks: number;
    readonly chunkCount: number;
    readonly lipSegments: number;
    readonly lipTriangleCount: number;
    readonly lipVertexCount: number;
    /** Chunks carrying continuous lip. Equals chunkCount when the lip is on. */
    readonly lipChunks: number;
  } {
    let spikeCount = 0;
    let triangleCount = 0;
    let vertexCount = 0;
    let detailedChunks = 0;
    let lipSegments = 0;
    let lipTriangleCount = 0;
    let lipVertexCount = 0;
    let lipChunks = 0;
    for (const visual of this.chunkVisuals.values()) {
      const stats = visual.road.geometry.userData['edgeSpikes'] as EdgeSpikeStats | undefined;
      if (stats === undefined) {
        continue;
      }
      spikeCount += stats.spikeCount;
      triangleCount += stats.triangleCount;
      vertexCount += stats.vertexCount;
      if (stats.detailed) {
        detailedChunks += 1;
      }
      lipSegments += stats.lipSegments;
      lipTriangleCount += stats.lipTriangleCount;
      lipVertexCount += stats.lipVertexCount;
      if (stats.lipTriangleCount > 0) {
        lipChunks += 1;
      }
    }
    return {
      spikeCount,
      triangleCount,
      vertexCount,
      detailedChunks,
      chunkCount: this.chunkVisuals.size,
      lipSegments,
      lipTriangleCount,
      lipVertexCount,
      lipChunks,
    };
  }

  setConfig(config: GameConfig): void {
    const previous = this.config;
    this.config = config;
    this.cameraController.setConfig(config.camera);
    if (!config.camera.speedAware) {
      this.cameraController.setFieldOfView(config.camera.fieldOfViewDegrees);
    }
    this.applyPresentation(config);

    if (
      previous.visual.road !== config.visual.road ||
      previous.visual.roadTestPattern !== config.visual.roadTestPattern
    ) {
      validateRoadUvConfig(config.visual.road, config.route.chunkLengthMetres);
      this.roadMaterials.dispose();
      this.roadMaterials = this.buildRoadMaterials();
      // Put the delivered artwork back. The rebuild above starts from the
      // procedural technical textures, so without this a road config change
      // would uninstall E01 and E02.
      this.reinstallRoadTextures();
      this.invalidateChunks();
    }

    // M1.5: the edge spikes are baked into the chunk geometry, so any change
    // to them has to rebuild the chunks that carry them.
    if (previous.visual.serpentEdge !== config.visual.serpentEdge) {
      this.invalidateChunks();
    }

    if (previous.graphics.textureAnisotropy !== config.graphics.textureAnisotropy) {
      this.applyRoadTextureFiltering();
    }

    if (
      previous.graphics.cloudLayerCount !== config.graphics.cloudLayerCount ||
      previous.graphics.cloudTexturePixels !== config.graphics.cloudTexturePixels ||
      previous.visual.clouds !== config.visual.clouds
    ) {
      // Through `rebuildClouds`, so E04 is reinstalled. Rebuilding inline here
      // is what dropped E01 and E02 on a road config change in M1.4-D1, and
      // the cloud path had exactly the same shape.
      this.rebuildClouds();
    }

    if (previous.visual.characterSprite !== config.visual.characterSprite) {
      // Rebuilds the quads, the sampler and the contact shadow from the new
      // values. The installed atlases are kept, so this is a visual rebuild
      // and not a reload.
      this.characterSprite.setConfig(config.visual.characterSprite);
      this.applyCharacterSource();
    }

    this.sky.applyConfig(config.visual.sky);
    this.sky.mesh.visible = config.graphics.skyDomeEnabled;

    if (previous.visual.effects !== config.visual.effects) {
      this.scene.remove(this.effects.worldSpaceRoot);
      this.cameraController.camera.remove(this.effects.cameraSpaceRoot);
      this.effects.dispose();
      this.effects = new MovementEffects(config.visual.effects);
      this.scene.add(this.effects.worldSpaceRoot);
      this.cameraController.camera.add(this.effects.cameraSpaceRoot);
    }
    this.effects.worldSpaceRoot.visible = config.graphics.effectsEnabled;
    this.effects.cameraSpaceRoot.visible = config.graphics.effectsEnabled;

    this.renderer.setPixelRatio(
      Math.min(globalThis.devicePixelRatio ?? 1, config.graphics.maximumPixelRatio),
    );
    if (previous.graphics.nearMeshSampleStride !== config.graphics.nearMeshSampleStride) {
      this.invalidateChunks();
    }
  }

  /**
   * Thickens the fog as the camera descends below the cloud surface.
   *
   * `altitudeAboveCloud` is the camera's height above the cloud top, metres;
   * negative means inside. The fog's far plane closes from its configured
   * value to a fraction of it over `cloudFogDepthMetres`, and the fog colour
   * moves from the sky colour to the cloud colour, so being inside the cloud
   * looks like being inside the cloud rather than like the sky having shrunk.
   *
   * Section 7 requires road edges to stay readable in fog, so the closest the
   * far plane ever gets is bounded well beyond the road's width -- the player
   * can always see the edge they are about to run off.
   */
  private updateCloudFog(altitudeAboveCloud: number): void {
    const fog = this.scene.fog;
    if (!(fog instanceof Fog)) {
      return;
    }
    const presentation = this.config.presentation;
    const depth = Math.max(0, -altitudeAboveCloud);
    const t = Math.min(1, depth / Math.max(1, presentation.cloudFogDepthMetres));
    const clearFar = presentation.fogFarMetres;
    const cloudFar = Math.max(CLOUD_MINIMUM_VISIBILITY_METRES, clearFar * 0.12);
    fog.far = clearFar + (cloudFar - clearFar) * t;
    fog.near = Math.min(presentation.fogNearMetres, fog.far * 0.25);
    this.cloudFogColour.setHex(presentation.skyColour);
    this.cloudFogColour.lerp(this.cloudInteriorColour, t);
    fog.color.copy(this.cloudFogColour);
    // The sky dome covers the background when it is enabled, so the clear
    // colour only shows when it is not; keeping it in step with the fog means
    // the low preset still transitions into cloud smoothly.
    this.scene.background = this.cloudFogColour;
    // Fade the sky out as the cloud closes in, or the dome's clear lavender
    // would show through a fog that is supposed to be opaque.
    this.sky.mesh.visible = this.config.graphics.skyDomeEnabled && t < 0.85;
  }

  /** Reapplies sky, fog and cloud-layer settings after a config change. */
  private applyPresentation(config: GameConfig): void {
    const presentation = config.presentation;
    this.scene.background = new Color(presentation.skyColour);
    this.scene.fog = new Fog(
      presentation.skyColour,
      presentation.fogNearMetres,
      presentation.fogFarMetres,
    );
    this.cloudInteriorColour.setHex(config.visual.clouds.highlightColour);
    // E05 band parameters follow the config, so a developer change or a
    // preset switch reaches the shader through the one path that every
    // config change already goes down. `applyConfig` is NOT repeated here --
    // `setConfig` calls it a few lines later, and the gradient colours do not
    // need setting twice.
    this.sky.applyHorizonConfig(config.visual.sky.horizon);
  }

  setCentrelineVisible(visible: boolean): void {
    this.showCentreline = visible;
    for (const visual of this.chunkVisuals.values()) {
      visual.centreline.visible = visible;
    }
  }

  setCollisionVisible(visible: boolean): void {
    this.showCollision = visible;
    for (const visual of this.chunkVisuals.values()) {
      visual.collision.visible = visible;
    }
  }

  get centrelineVisible(): boolean {
    return this.showCentreline;
  }

  get collisionVisible(): boolean {
    return this.showCollision;
  }

  /** Forces every chunk mesh to be rebuilt. Used when route config changes. */
  invalidateChunks(): void {
    for (const [index, visual] of this.chunkVisuals) {
      this.scene.remove(visual.group);
      this.disposeVisual(visual);
      this.chunkVisuals.delete(index);
    }
  }

  private canvasSize(): { width: number; height: number } {
    const canvas = this.renderer.domElement;
    const width = canvas.clientWidth || canvas.width || 1;
    const height = canvas.clientHeight || canvas.height || 1;
    return { width, height };
  }

  resize(): void {
    const { width, height } = this.canvasSize();
    this.renderer.setSize(width, height, false);
    this.cameraController.setAspect(width / height);
  }

  private disposeVisual(visual: ChunkVisual): void {
    visual.road.geometry.dispose();
    visual.centreline.geometry.dispose();
    visual.collision.geometry.dispose();
  }

  /**
   * Tessellation stride for a chunk at a given distance (section 9).
   *
   * Distant road is drawn with fewer rows, which is the only one of the three
   * costs of distant geometry that can be reduced without changing what is
   * drawn: the chunk still exists, is still in its true world position, and
   * still has the same width and elevation. Section 9 forbids "fake decorative
   * roads", and a coarser tessellation of the real road is the opposite of a
   * fake one.
   */
  private strideForDistance(chunkDistance: number): number {
    const graphics = this.config.graphics;
    return chunkDistance > graphics.lodDistanceChunks
      ? Math.max(1, graphics.farMeshSampleStride)
      : Math.max(1, graphics.nearMeshSampleStride);
  }

  private syncChunkVisuals(): void {
    const world = this.simulation.world;
    if (world !== this.visualsWorld) {
      this.invalidateChunks();
      this.visualsWorld = world;
    }
    const anchor = this.simulation.anchor;
    const wanted = new Set<string>();

    for (let sectionIndex = 0; sectionIndex < world.sections.length; sectionIndex += 1) {
      const section = world.section(sectionIndex);
      const route = section.route;
      // Within the anchor's section the window follows the player; other
      // sections are short developer fixtures and are drawn whole, capped so a
      // misconfigured fixture cannot stall a frame.
      const isAnchorSection = sectionIndex === anchor.sectionIndex;
      const first = isAnchorSection
        ? route.clampChunkIndex(anchor.chunkIndex - this.config.render.chunksBehind)
        : 0;
      const last = isAnchorSection
        ? route.clampChunkIndex(anchor.chunkIndex + this.config.render.chunksAhead)
        : Math.min(route.chunkCount - 1, 31);

      for (let index = first; index <= last; index += 1) {
        const key = `${sectionIndex}:${index}`;
        wanted.add(key);
        const distance = isAnchorSection ? Math.abs(index - anchor.chunkIndex) : 0;
        const stride = this.strideForDistance(distance);
        let visual = this.chunkVisuals.get(key);
        if (visual !== undefined && visual.stride !== stride) {
          // The chunk has crossed the level-of-detail boundary. Rebuild it:
          // keeping the coarse mesh would leave the road visibly faceted
          // underfoot, and keeping the fine one would defeat the LOD.
          this.scene.remove(visual.group);
          this.disposeVisual(visual);
          this.chunkVisuals.delete(key);
          visual = undefined;
        }
        if (visual === undefined) {
          const chunk = route.getChunk(index);
          const chunkStart = index * route.config.chunkLengthMetres;
          const halfWidth = route.halfWidthAtStation(chunkStart);
          const group = new Group();
          group.name = `chunk-${key}`;
          const roadConfig = this.config.visual.road;
          const road = createRoadMesh(
            chunk,
            {
              halfWidthMetres: halfWidth,
              thicknessMetres: Math.max(
                roadConfig.minimumThicknessMetres,
                this.config.route.roadThicknessMetres * roadConfig.thicknessScale,
                halfWidth * 0.18,
              ),
              sampleStride: stride,
              presentation: this.config.presentation,
              uv: roadConfig,
              chunkStartStationMetres: chunkStart,
              // §16: fewer radial segments on distant chunks. Keyed to the
              // same `stride` decision the surface tessellation already
              // uses, so the body and the roadway change detail together
              // and no LOD transition shows one without the other.
              bodySegments:
                stride === this.config.graphics.nearMeshSampleStride
                  ? this.config.graphics.bodySegments
                  : this.config.graphics.farBodySegments,
              serpentEdge: this.config.visual.serpentEdge,
            },
            this.roadMaterials,
          );
          const centreline = createCentrelineObject(
            chunk,
            this.config.render.meshSampleStride,
            this.centrelineMaterial,
          );
          const collision = createCollisionObject(
            chunk,
            halfWidth,
            this.config.render.meshSampleStride,
            this.collisionMaterial,
          );
          centreline.visible = this.showCentreline;
          collision.visible = this.showCollision;
          group.add(road, centreline, collision);
          this.scene.add(group);
          visual = { group, road, centreline, collision, stride };
          this.chunkVisuals.set(key, visual);
        }

        const frame = world.chunkFrame(sectionIndex, index, anchor);
        visual.group.position.set(frame.x, frame.y, frame.z);
        visual.group.rotation.set(0, frame.yawRadians, 0);
      }
    }

    for (const [key, visual] of this.chunkVisuals) {
      if (!wanted.has(key)) {
        this.scene.remove(visual.group);
        this.disposeVisual(visual);
        this.chunkVisuals.delete(key);
      }
    }
  }

  /**
   * Simulated seconds elapsed, tracked from the simulation's tick count.
   *
   * The character animation advances on THIS rather than on wall-clock time
   * (M1.4-C2 §7). A paused simulation runs no steps, so the tick does not
   * move and the animation freezes; a backgrounded tab runs no frames at all.
   * Reading the tick needs no new plumbing and cannot get out of step with the
   * simulation, which a separately accumulated clock could.
   */
  private lastSimulationTick = 0;

  render(interpolationAlpha: number, frameDeltaSeconds: number): void {
    let rebased = false;
    for (const frame of this.simulation.drainRebaseTransforms()) {
      this.cameraController.applyRebaseTransform(frame);
      // The procedural cloud field carries the rebase on a single frame, so
      // formations stay put in the world rather than sliding with the origin.
      this.proceduralClouds?.applyRebaseTransform(frame);
      rebased = true;
    }
    if (rebased) {
      // The flight trail holds anchor-frame points, which a rebase
      // invalidates. Clearing it loses a trail; keeping it would draw a ribbon
      // stretching back to wherever the old origin now is.
      this.effects.clearTrail();
    }
    if (this.simulation.consumeCameraSnapRequest()) {
      this.cameraController.requestSnap();
    }

    this.syncChunkVisuals();

    const previous = this.simulation.previousPose;
    const current = this.simulation.currentPose;
    const alpha = Math.min(1, Math.max(0, interpolationAlpha));
    const x = previous.x + (current.x - previous.x) * alpha;
    const y = previous.y + (current.y - previous.y) * alpha;
    const z = previous.z + (current.z - previous.z) * alpha;
    const yaw =
      previous.yawRadians + shortestAngleDelta(previous.yawRadians, current.yawRadians) * alpha;

    const tick = this.simulation.state.tick;
    const fixedStep = 1 / this.config.simulation.fixedStepHz;
    // Clamped at zero: a restored save or a developer jump can move the tick
    // backwards, and a negative delta would run the animation in reverse.
    const simulatedDeltaSeconds = Math.max(0, (tick - this.lastSimulationTick) * fixedStep);
    this.lastSimulationTick = tick;

    const spriteActive = this.spriteExperiment?.visible === true;
    const productionSpriteActive = this.characterSprite.visible;
    this.player.root.position.set(x, y, z);
    this.player.root.rotation.set(0, yaw, 0);
    this.player.root.visible = !spriteActive && !productionSpriteActive;

    // Ground shadow sits on the road surface directly beneath the character.
    const playerState = this.simulation.state.player;
    const world = this.simulation.world;
    const route = this.simulation.route;
    const anchor = this.simulation.anchor;
    // Also at the interpolated station: the ground shadow sits directly under
    // the character, so sampling it a whole simulation step away makes it
    // shimmer against a character that is moving smoothly. Same cause as the
    // look-ahead jitter below, same fix.
    const beneathStation =
      previous.stationMetres + (current.stationMetres - previous.stationMetres) * alpha;
    const beneath = world.sampleAtStation(playerState.sectionIndex, beneathStation, anchor);
    const lateral = lateralDirection(beneath.yawRadians);
    const grounded = playerState.grounded;
    const onRoad =
      grounded &&
      Math.abs(playerState.lateralMetres) <= route.halfWidthAtStation(playerState.stationMetres);
    const shadowX = beneath.position.x + lateral.x * playerState.lateralMetres;
    const shadowY = beneath.position.y + 0.03;
    const shadowZ = beneath.position.z + lateral.z * playerState.lateralMetres;
    this.player.groundShadow.position.set(shadowX, shadowY, shadowZ);
    this.player.groundShadow.visible = !spriteActive && !productionSpriteActive && onRoad;

    if (grounded && !this.wasGrounded) {
      this.secondsSinceLanding = 0;
    } else if (grounded) {
      this.secondsSinceLanding += frameDeltaSeconds;
    } else {
      this.secondsSinceLanding = Number.POSITIVE_INFINITY;
    }
    this.wasGrounded = grounded;

    // While airborne, project a shadow onto whatever surface is below. This
    // is the only cue that tells the player where they are going to land.
    if (grounded) {
      this.jumpShadow.visible = false;
    } else {
      const hit = this.simulation.nearestSurface();
      if (hit === null) {
        this.jumpShadow.visible = false;
      } else {
        const hitLateral = lateralDirection(hit.yawRadians);
        this.jumpShadow.position.set(
          hit.centrelinePoint.x + hitLateral.x * hit.lateralMetres,
          hit.centrelinePoint.y + 0.06,
          hit.centrelinePoint.z + hitLateral.z * hit.lateralMetres,
        );
        // Shrink with height, so the apex reads as higher than the takeoff.
        const scale = 1 / (1 + Math.max(0, hit.heightMetres) * 0.02);
        this.jumpShadow.scale.setScalar(Math.max(0.3, scale));
        this.jumpShadow.visible = true;
      }
    }

    const speed = Math.abs(playerState.speedMetresPerSecond);
    // Sampled at the INTERPOLATED station, not the authoritative one.
    //
    // This is the fix for a vibration the owner reported at top speed. The
    // camera was given an interpolated character pose but a look-ahead point
    // sampled at `playerState.stationMetres`, which advances only on a
    // simulation step -- 5 m at 300 m/s and a 60 Hz fixed step. Render frames
    // do not align with simulation steps, so the look-ahead point snapped
    // forward irregularly while the character moved smoothly, and the camera
    // aims at a BLEND of the two. The blended target therefore jittered every
    // frame by a fraction of a step of travel, which reads as the whole screen
    // vibrating because the aim is what the whole screen is relative to.
    //
    // The error is proportional to speed, which is why it only shows up fast.
    const interpolatedStation =
      previous.stationMetres + (current.stationMetres - previous.stationMetres) * alpha;
    const lookAheadSample = world.sampleAtStation(
      playerState.sectionIndex,
      interpolatedStation + this.cameraController.lookAheadMetresFor(speed),
      anchor,
    );
    const lookAheadPoint: Vector3Like = lookAheadSample.position;

    this.cameraController.update(
      { ...current, x, y, z, yawRadians: yaw },
      lookAheadPoint,
      frameDeltaSeconds,
      speed,
    );

    // ---- the cloud surface (M1.2 section 8, M1.4-A section 7) --------------
    //
    // On the generated route the cloud top sits at a FIXED ABSOLUTE ELEVATION,
    // so the road passes above and below it. Placing it at a fixed offset
    // below the road -- which is what this did until M1.2 -- made the clouds
    // follow the player, so the road could never dip beneath them.
    //
    // The sheets are still positioned in anchor-frame coordinates, so the
    // absolute elevation is converted by DIFFERENCE: the road under the player
    // is at `beneath.position.y` in this frame and at `roadElevation` in
    // absolute terms, so the cloud surface is that far from the road.
    const roadElevation = this.simulation.roadElevationMetres;
    const cloudSurfaceY =
      roadElevation === null
        ? beneath.position.y + this.config.presentation.cloudLayerOffsetMetres
        : beneath.position.y +
          (this.config.presentation.cloudSurfaceElevationMetres - roadElevation);
    const camera = this.cameraController.camera;
    this.clouds.update(cloudSurfaceY, camera.position.x, camera.position.z, frameDeltaSeconds);
    this.proceduralClouds?.update(camera, cloudSurfaceY);
    this.sky.update(camera);

    // Fog thickens with depth below the cloud surface rather than switching
    // on, so visibility transitions are gradual (section 7) and the road's
    // edges stay readable -- which is what makes a cloud-covered section fair
    // to navigate rather than a blindfold.
    this.updateCloudFog(camera.position.y - cloudSurfaceY);

    if (this.config.graphics.effectsEnabled) {
      this.effects.update({
        speedMetresPerSecond: playerState.speedMetresPerSecond,
        flying: playerState.flying,
        braking: this.simulation.currentIntent.wantsBrake,
        grounded,
        characterPosition: { x, y, z },
        deltaSeconds: frameDeltaSeconds,
        camera,
      });
    }

    // After the camera update, so the billboard faces the camera's current
    // position rather than last frame's.
    if (productionSpriteActive) {
      this.characterSprite.update({
        position: { x, y, z },
        characterYawRadians: yaw,
        movement: {
          speedMetresPerSecond: playerState.speedMetresPerSecond,
          grounded,
          flying: playerState.flying,
          braking: this.simulation.currentIntent.wantsBrake,
          secondsSinceLanding: this.secondsSinceLanding,
          walkSpeedMetresPerSecond: this.config.movement.walkSpeedMetresPerSecond,
          // The AUTHORITATIVE vertical velocity, read straight from the
          // simulation (M1.4-C3 §10 forbids altering simulation velocity to
          // simplify animation selection, and a renderer-side estimate would
          // be a second source of truth).
          //
          // Two fields hold it, depending on the airborne integrator: the
          // Cartesian airborne mode tracks `airVelocityY`, everything else
          // uses `verticalSpeedMetresPerSecond`. The same expression is used
          // by the collision probe, so the animation and the probe cannot
          // disagree about which way the character is moving.
          verticalSpeedMetresPerSecond: playerState.airborneCartesian
            ? playerState.airVelocityY
            : playerState.verticalSpeedMetresPerSecond,
          // The AUTHORITATIVE accelerated-flight state, added by owner
          // request during M1.4-D2. It was hardcoded false while the mechanic
          // was deferred; now that Shift genuinely raises the flight ceiling
          // to 1,000 km/h, the ki field is drawn for a state the simulation
          // actually holds -- which is what §9 required of it, rather than
          // being driven from the input in the renderer.
          flightAccelerated: playerState.flightAccelerated,
        },
        deltaSeconds: simulatedDeltaSeconds,
        camera,
        contactShadow:
          this.config.visual.effects.contactShadowEnabled && onRoad
            ? { x: shadowX, y: shadowY, z: shadowZ }
            : null,
        // `heightMetres` is height above the ROAD SURFACE, zero when
        // grounded -- which is exactly the quantity the shadow fade wants.
        altitudeMetres: playerState.heightMetres,
      });
    }
    if (this.spriteExperiment !== null && spriteActive) {
      this.spriteExperiment.update({
        position: { x, y, z },
        characterYawRadians: yaw,
        speedMetresPerSecond: playerState.speedMetresPerSecond,
        walkSpeedMetresPerSecond: this.config.movement.walkSpeedMetresPerSecond,
        grounded: playerState.grounded,
        deltaSeconds: frameDeltaSeconds,
        camera,
      });
    }

    this.renderer.render(this.scene, camera);
  }

  dispose(): void {
    if (this.proceduralClouds !== null) {
      this.scene.remove(this.proceduralClouds.root);
      this.proceduralClouds.dispose();
      this.proceduralClouds = null;
    }

    this.invalidateChunks();
    this.spriteExperiment?.dispose();
    this.characterSprite.dispose();
    this.clouds.dispose();
    this.sky.dispose();
    this.effects.dispose();
    this.roadMaterials.dispose();
    this.disposeRoadTextures();
    this.centrelineMaterial.dispose();
    this.collisionMaterial.dispose();
    this.assetLoader?.dispose();
    this.renderer.dispose();
  }
}
