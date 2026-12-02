/**
 * Entry point. Wires the simulation, renderer, input and developer tools, and
 * drives the fixed-timestep loop from requestAnimationFrame.
 *
 * Division of responsibility: everything the simulation needs is computed from
 * fixed steps and the input snapshot. The render loop may run at any rate; it
 * only decides how often `FixedTimestepLoop.advance` is called.
 *
 * Developer-tools isolation (M0.1 §11): the developer panel, the speed
 * fixtures and the `window.__snakeWay` debug bridge are all behind
 * `DEVTOOLS_ENABLED`, which a production build replaces with a literal
 * `false`. The developer module is reached through a DYNAMIC import inside
 * that branch, so the bundler drops it entirely rather than merely never
 * calling it. `npm run check:production` asserts that.
 */

import {
  cloneConfig,
  DEFAULT_CONFIG,
  DEFAULT_WORLD_SEED,
  ROUTE_LENGTH_METRES,
  WORLD_GENERATION_VERSION,
  withGraphicsPreset,
  type GameConfig,
  type GraphicsPresetName,
  SKY_PALETTE_ANIME,
  SKY_PALETTE_APPROVED,
} from './config/GameConfig.js';
import { FixedTimestepLoop } from './core/GameLoop.js';
import { InputManager } from './core/InputManager.js';
import { Simulation } from './core/Simulation.js';
import { DEVTOOLS_ENABLED } from './devtools/devtoolsEnabled.js';
import { hashSeedString } from './core/Rng.js';
import { steeringSensitivityAt } from './player/PlayerPhysics.js';
import { experienceForMaxRunSpeed, maxRunSpeedForExperience } from './core/Progression.js';
import { formationForStation } from './world/Formations.js';
import { loadRouteManifest } from './world/RouteManifestLoader.js';
import { loadProductionManifest } from './assets/loadProductionManifest.js';
import { AssetLoader, browserImageDecoder } from './rendering/AssetLoader.js';
import { Renderer } from './rendering/Renderer.js';
import {
  describeVisualAssets,
  integrateVisualAssets,
  type VisualAssetReport,
} from './rendering/VisualAssetIntegration.js';
import { Hud } from './ui/Hud.js';
import { GameMenus, type SaveSummary, type StorageReport } from './ui/Menus.js';
import { SaveIndicator } from './ui/SaveIndicator.js';
import { IndexedDbSaveRepository } from './persistence/IndexedDbSaveRepository.js';
import { InMemorySaveRepository, type SaveRepository } from './persistence/SaveRepository.js';
import { SaveManager } from './persistence/SaveManager.js';
import { SessionCoordinator } from './persistence/SessionCoordinator.js';
import { SessionOwnership } from './persistence/SessionOwnership.js';
import { assessCompatibility, migrateSaveRecord } from './persistence/SaveCompatibility.js';
import { describeProblems, validateSaveRecord } from './persistence/SaveValidator.js';
import { restoreSave } from './persistence/SaveSerializer.js';
import {
  buildSaveFile,
  compareToCurrent,
  parseSaveFile,
  serialiseSaveFile,
  suggestedFilename,
} from './persistence/SaveTransfer.js';
import type { SaveRecord, SaveWorldIdentity } from './persistence/SaveSchema.js';
import { worldIdentityHash } from './world/RouteManifest.js';
import { bodyDepthMetres } from './rendering/RoadMeshBuilder.js';

/** Test and tooling bridge. Read-only use only; not a gameplay API. */
export interface SnakeWayDebugBridge {
  readonly simulation: Simulation;
  readonly renderer: Renderer;
  readonly loop: FixedTimestepLoop;
  readonly input: InputManager;
  getConfig(): GameConfig;
  isPaused(): boolean;
  setPaused(paused: boolean): void;
  snapshot(): Record<string, unknown>;
  /**
   * Sets stamina directly, for tests that need an empty or full bar.
   *
   * A write, unlike everything else on this bridge, and deliberately narrow:
   * the alternative is a test that runs for 16 simulated minutes to empty the
   * bar by running. It is developer-only code and a production build does not
   * contain it.
   */
  setStamina(units: number): void;
  /** DEVELOPER ONLY: hold stamina at maximum, so a long evaluation is not interrupted. */
  setInfiniteStamina(enabled: boolean): void;
  infiniteStamina(): boolean;
  /**
   * Visual state and measured frame timing, for the M1.4-A browser tests.
   *
   * Read-only, except for the three setters below, which exist because the
   * things section 17 asks to be tested -- a preset change, a UV test pattern,
   * the character pipeline -- are not otherwise reachable from a test.
   */
  visuals(): {
    readonly graphicsPreset: string;
    readonly drawCalls: number;
    readonly triangles: number;
    readonly geometries: number;
    readonly textures: number;
    readonly programs: number;
    readonly chunkMeshes: number;
    readonly cloudSheets: number;
    readonly cloudTexturePixels: number;
    readonly cloudTextureBytes: number;
    readonly skyDomeVisible: boolean;
    readonly skyHasOverlay: boolean;
    readonly hasCharacterArtwork: boolean;
    readonly characterAtlasCount: number;
    readonly characterDirectionCount: number;
    readonly characterDirectionIndex: number;
    readonly characterDirectionErrorDegrees: number;
    readonly characterDirectionCoarse: boolean;
    readonly characterDrawnState: string;
    readonly characterRequestedState: string;
    readonly characterStateSubstituted: boolean;
    readonly characterCyclesPerSecond: number;
    readonly assetStatus: string;
    readonly assetFailures: number;
    readonly skyCameraOffsetMetres: number;
    readonly fogNearMetres: number;
    readonly fogFarMetres: number;
    readonly hudVisible: boolean;
    readonly roadTestPattern: boolean;
    readonly frames: number;
    readonly simulationMedianMs: number;
    readonly simulationP95Ms: number;
    readonly renderMedianMs: number;
    readonly renderP95Ms: number;
    readonly frameIntervalMedianMs: number;
    readonly frameIntervalP95Ms: number;
  };
  setGraphicsPreset(preset: GraphicsPresetName): void;
  setRoadTestPattern(enabled: boolean): void;
  setHudVisible(visible: boolean): void;
  /**
   * M1.4-C1 character inspection. All developer-only, all rendering-only.
   *
   * `setCharacterSource` switches between the delivered artwork, the labelled
   * developer placeholder and M0's primitive, so the three can be compared at
   * the same camera (§4, §9). `inspectCharacter` orbits the camera to present
   * a chosen relative view, because the production camera sits behind the
   * character's heading and cannot show the front at all. `goToLocation`
   * jumps to one of the six measured route locations.
   *
   * Every one of these is a developer operation and suspends saving.
   */
  setCharacterSource(source: 'production' | 'placeholder' | 'primitive'): Promise<void>;
  inspectCharacter(
    options: {
      readonly relativeDegrees: number;
      readonly distanceMetres?: number;
      readonly heightMetres?: number;
    } | null,
  ): void;
  goToLocation(id: string): Promise<boolean>;
  characterInspection(): {
    readonly source: string;
    readonly inspecting: boolean;
    readonly haloBaked: boolean;
    readonly drawsDuplicateHalo: boolean;
    readonly quadHeightMetres: number | null;
    readonly drawnBodyHeightMetres: number | null;
    readonly atlasCount: number;
  };
  /**
   * Grants the experience needed to reach a given max run speed.
   *
   * Developer-only and it suspends saving. Exists because evaluating the
   * camera at 300 m/s otherwise means running for hours: the speed ceiling is
   * earned, by design (R08), and this is the only way to reach the top of it
   * in a test.
   */
  setExperienceForSpeed(speedMetresPerSecond: number): void;
  /**
   * M1.4-C2 animation controls. Developer-only, rendering-only.
   *
   * `framesPerSecond` overrides the §6 speed curve with a fixed rate, which is
   * what §5's 6 / 9 / 12.5 / 15 / 18 FPS comparison needs. `paused` freezes
   * the cycle and `frame` forces an index, so together they are the
   * step-one-frame control. Null on any field restores normal playback.
   */
  setAnimation(options: {
    readonly framesPerSecond?: number | null;
    readonly paused?: boolean;
    readonly frame?: number | null;
    readonly runThresholdMetresPerSecond?: number;
    readonly runThresholdHysteresisMetresPerSecond?: number;
    /**
     * M1.4-C3 §14: force one animation state for inspection.
     *
     * The only way to see A07 at all -- §9 defers the accelerated-flight
     * mechanic to M2, so no authoritative state selects it.
     */
    readonly state?:
      | 'idle'
      | 'walk'
      | 'run'
      | 'brake'
      | 'ascend'
      | 'descend'
      | 'airborne'
      | 'flight'
      | 'flight-accelerated'
      | null;
    /** Swap the independent aura for the composited A07 atlas (§8). */
    readonly compositedAura?: boolean;
    /** Override the aura's own frame rate; null restores its metadata rate. */
    readonly auraFramesPerSecond?: number | null;
    readonly apexToleranceMetresPerSecond?: number;
    readonly contactShadowAltitudeFadeMetres?: number;
  }): void;
  animation(): {
    readonly drawnState: string;
    readonly requestedState: string;
    readonly substituted: boolean;
    readonly frame: number;
    readonly frameCount: number;
    readonly framesPerSecond: number;
    readonly paused: boolean;
    readonly atlasCount: number;
    readonly speedMetresPerSecond: number;
    /** Whether the active sequence loops, from its metadata (§5). */
    readonly loops: boolean;
    /** A one-shot has reached and is holding its final frame (§5). */
    readonly holdingFinalFrame: boolean;
    readonly auraVisible: boolean;
    readonly auraInstalled: boolean;
    /** Must stay false: the ki field drawn twice (§8, §11). */
    readonly drawsDuplicateAura: boolean;
    readonly compositedAura: boolean;
    readonly forcedState: string | null;
    readonly verticalSpeedMetresPerSecond: number;
    readonly altitudeMetres: number;
    readonly flightSpeedMetresPerSecond: number;
    readonly flightAccelerated: boolean;
    /** The active atlas, so the aura comparison can be told apart on sight. */
    readonly atlasId: string;
  };
  setSpriteTuning(options: {
    readonly quadHeightScale?: number;
    readonly verticalOffsetMetres?: number;
    readonly contactShadowScale?: number;
    readonly contactShadowOpacity?: number;
    readonly contactShadowSoftness?: number;
    readonly pixelated?: boolean;
    readonly alphaTest?: number;
  }): void;
  /**
   * M1.4-C1-V camera trial. Developer-only, rendering-only, never persisted.
   *
   * `depressionDegrees` is the line of sight to the character's mid-height,
   * not the camera's elevation. Null restores the production camera.
   */
  setCameraTrial(
    trial: {
      /** Line of sight to the character's mid-height. */
      readonly depressionDegrees?: number;
      /**
       * Camera height above the character's feet, as an alternative to
       * `depressionDegrees`.
       *
       * Accepted because "distance and height" is how a camera is naturally
       * described — it is what the production config uses — while the angle is
       * what the artwork cares about. Giving one derives the other, and the
       * report prints both so they cannot drift apart in conversation.
       */
      readonly heightMetres?: number;
      readonly distanceMetres?: number;
      readonly fieldOfViewDegrees?: number;
    } | null,
  ): void;
  /**
   * Toggles the M0.1 speed-aware camera, which is OFF for the main route.
   *
   * Developer-only. Exposed so the high-speed camera behaviour can be
   * measured rather than argued about: it pulls the camera back, narrows the
   * field of view and extends the look-ahead with speed, which is the shape of
   * the fix for the character shrinking at speed.
   */
  setCameraSpeedAware(enabled: boolean): void;
  /**
   * Camera response trial for high speed (M1.4-C1-V follow-up).
   *
   * The character shrinking at speed is not a depression problem: it is the
   * camera's position smoothing lagging a fast subject by
   * `speed * halfLife / ln 2`, which is 52 m at 300 m/s. These presets exist
   * so the alternatives can be compared mid-run rather than argued about.
   *
   * - `shipping` — the production camera, 120 ms smoothing, speed-aware off.
   * - `speed-aware` — M0.1's full package, rescaled from its 27,778 m/s
   *   reference (100,000 km/h, calibrated for the speed fixtures) to 300 m/s,
   *   where it is otherwise only 1% engaged. Pulls back 3x, up 2.6x, narrows
   *   to 34 degrees, 50 ms smoothing.
   * - `responsive` — the production FRAMING kept exactly, with only the
   *   smoothing shortened to 50 ms at speed. Changes far less and measures
   *   about the same, because speed-aware's pull-back cancels its own narrower
   *   field of view.
   * - `responsive-30` — the same with 30 ms, for comparison.
   *
   * Developer-only, never persisted, and it suspends saving.
   */
  setCameraResponse(preset: 'shipping' | 'speed-aware' | 'responsive' | 'responsive-30'): void;
  /**
   * M1.4-D1 §18 — road material inspection. Rendering-only.
   *
   * Changing a tile length changes the MESH UVs, which is the architecturally
   * correct place: `longitudinalV` is `localStation / tileLengthMetres`, so
   * the density lives in the geometry and no sampler repeat is applied on top.
   */
  setRoadMaterials(options: {
    readonly surfaceTileLengthMetres?: number;
    readonly sideTileLengthMetres?: number;
    readonly sideHeightRepeats?: number | null;
    readonly sideTextureFlipped?: boolean;
    readonly surfaceTextureEnabled?: boolean;
    readonly sideTextureEnabled?: boolean;
    readonly sideWallTopShade?: number;
    readonly sideWallBaseShade?: number;
    readonly anisotropy?: number;
    /** §20 geometry controls. Rendering only. */
    readonly bodyProfile?: 'rectangular' | 'rounded';
    readonly bodyDepthFraction?: number;
    readonly bodySegments?: number;
    readonly ventralArcFraction?: number;
  }): void;
  /**
   * §2: select one of the three lighting configurations for evaluation.
   *
   * `production` is what ships. `neutral` is white, for seeing an artwork's
   * own colour. `balanced` keeps E02's cool blue-gray while retaining warm
   * celestial illumination.
   */
  /** M1.4-D2 §24: cloud inspection. Rendering only. */
  setClouds(options: {
    readonly useProductionTexture?: boolean;
    readonly tileMetres?: number;
    readonly topOpacity?: number;
    readonly driftMetresPerSecond?: number;
    readonly layerSpacingMetres?: number;
  }): void;
  clouds(): {
    readonly textureSource: string;
    readonly tileMetres: number;
    readonly tileGrowth: number;
    readonly layerCount: number;
    readonly topOpacity: number;
    readonly driftMetresPerSecond: number;
    readonly layerRepeatsMetres: readonly number[];
  };
  /** M1.4-D2-R §5: the developer-only procedural 3D cloud prototype. */
  setProceduralClouds(options: {
    readonly enabled?: boolean;
    readonly archetypeCount?: number;
    readonly nearResolution?: number;
    readonly farResolution?: number;
    readonly lodDistanceMetres?: number;
    readonly cellSizeMetres?: number;
    readonly cellRadius?: number;
    readonly formationsPerCell?: number;
    readonly minScaleMetres?: number;
    readonly maxScaleMetres?: number;
    readonly verticalSpreadMetres?: number;
    readonly verticalOffsetMetres?: number;
    readonly rimStrength?: number;
    readonly occlusionStrength?: number;
    readonly variationStrength?: number;
    readonly bandSoftness?: number;
    readonly useExperimentalPalette?: boolean;
    readonly cullingEnabled?: boolean;
    readonly coverageVisualisation?: boolean;
    readonly populationMultiplier?: number;
    readonly lowerFormationsPerCell?: number;
    readonly lowerVerticalOffsetMetres?: number;
    readonly lowerMinScaleMetres?: number;
    readonly lowerMaxScaleMetres?: number;
    readonly footprintScale?: number;
    readonly atmosphereFadeMetres?: number;
  }): Promise<void>;
  proceduralClouds(): {
    readonly enabled: boolean;
    readonly activeFormationCount: number;
    readonly formationCount: number;
    readonly nearFormationCount: number;
    readonly visibleFormationCount: number;
    readonly visibleTriangles: number;
    readonly culledFormationCount: number;
    readonly culledTriangles: number;
    readonly submittedInstances: number;
    readonly submittedTriangles: number;
    readonly capacityRefusals: number;
    readonly visibilityMilliseconds: number;
    readonly uploadMilliseconds: number;
    readonly cullingEnabled: boolean;
    readonly populationMultiplier: number;
    readonly farFormationCount: number;
    readonly drawCalls: number;
    readonly triangles: number;
    readonly archetypeTriangles: readonly number[];
    readonly archetypeAttempts: readonly number[];
    readonly defectiveArchetypes: number;
    readonly openEdges: number;
    readonly nonManifoldEdges: number;
    readonly degenerateTriangles: number;
    readonly disconnectedArchetypes: number;
    readonly buildMilliseconds: number;
    readonly updateMilliseconds: number;
    readonly cellsPopulated: number;
    readonly geometryBytes: number;
    readonly cellSizeMetres: number;
    readonly cellRadius: number;
    readonly formationsPerCell: number;
    readonly lodDistanceMetres: number;
  } | null;
  /** M1.4-D2-O §3/AC02: restore the exact configuration the owner approved. */
  restoreP1Baseline(): Promise<void>;
  /** M1.4-D2-R §9: hide the E04 sheets to isolate configuration A. */
  setCloudSheetsVisible(visible: boolean): void;
  cloudSheetsVisible(): boolean;
  /** M1.5 §13: the serpent edge spikes. Developer-only. */
  setSerpentEdge(options: {
    readonly enabled?: boolean;
    readonly spikeHeightMetres?: number;
    readonly spikeSpacingMetres?: number;
    readonly spikeBaseLengthMetres?: number;
    readonly spikeBaseWidthMetres?: number;
    readonly baseEmbedMetres?: number;
    readonly lipEnabled?: boolean;
    readonly lipHeightMetres?: number;
    readonly lipWidthMetres?: number;
    readonly lipShade?: number;
    readonly spikeTipShade?: number;
    readonly spikeBaseShade?: number;
    readonly detailStrideLimit?: number;
  }): void;
  serpentEdge(): {
    readonly enabled: boolean;
    readonly spikeHeightMetres: number;
    readonly spikeSpacingMetres: number;
    readonly spikeBaseLengthMetres: number;
    readonly spikeBaseWidthMetres: number;
    readonly baseEmbedMetres: number;
    readonly lipEnabled: boolean;
    readonly lipHeightMetres: number;
    readonly lipWidthMetres: number;
  };
  /**
   * M1.5 §13: Glancing Edge Deflection — the GAMEPLAY half of the serpent edge.
   *
   * Separate from `setSerpentEdge` on purpose, because the two halves are
   * deliberately independent: the spikes are decoration on the authoritative
   * boundary (§9), so turning the geometry off must not change the physics and
   * turning the protection off must not change the geometry. A single combined
   * setter would invite exactly the coupling §9 forbids.
   */
  setEdgeDeflection(options: {
    readonly enabled?: boolean;
    readonly impactAngleThresholdDegrees?: number;
    readonly tangentialRetention?: number;
    readonly inwardDeflectionRatio?: number;
    readonly safeClearanceMetres?: number;
    readonly suppressionSeconds?: number;
    readonly maxConsecutiveDeflections?: number;
    readonly contactResetLateralFraction?: number;
  }): void;
  edgeDeflection(): {
    readonly enabled: boolean;
    readonly impactAngleThresholdDegrees: number;
    readonly tangentialRetention: number;
    readonly inwardDeflectionRatio: number;
    readonly suppressionSeconds: number;
    readonly maxConsecutiveDeflections: number;
    /** Deflections already spent in the current contact episode. */
    readonly deflectionsSpent: number;
    readonly suppressionRemainingSeconds: number;
    /**
     * The most recent edge crossing, or null if none since load.
     *
     * `ticksAgo` is what keeps this honest: without it a stale 3-degree save
     * from a minute ago reads as though it just happened.
     */
    readonly lastImpact: {
      readonly edge: 'left' | 'right';
      readonly impactAngleDegrees: number;
      readonly incomingSpeedMetresPerSecond: number;
      readonly held: boolean;
      readonly impulseApplied: boolean;
      readonly reason: string;
      readonly ticksAgo: number;
    } | null;
  };
  /**
   * M1.4-E05-D §10: the celestial horizon band. Developer-only.
   *
   * `setCelestialHorizon` writes config; `celestialHorizon` reports what the
   * SHADER is doing, which is deliberately not the same question -- the band
   * can be configured on while no texture has loaded, and reporting the
   * config in that case would claim an integration that is not happening.
   */
  setCelestialHorizon(options: {
    readonly enabled?: boolean;
    readonly opacity?: number;
    readonly centreElevationDegrees?: number;
    readonly extentDegrees?: number;
    readonly azimuthRepeats?: number;
    readonly azimuthOffset?: number;
    readonly upperFade?: number;
    readonly lowerFade?: number;
    readonly flipVertical?: boolean;
  }): void;
  celestialHorizon(): {
    readonly textureInstalled: boolean;
    readonly compositing: boolean;
    readonly opacity: number;
    readonly centreElevationDegrees: number;
    readonly extentDegrees: number;
    readonly azimuthRepeats: number;
    readonly azimuthOffset: number;
    readonly upperFade: number;
    readonly lowerFade: number;
    readonly flipVertical: boolean;
    readonly textureWidth: number;
    readonly textureHeight: number;
    readonly colourSpace: string;
    readonly wrapS: number;
    readonly wrapT: number;
    readonly mipmaps: boolean;
    readonly anisotropy: number;
  };
  /** M1.4-E05-F §8: switch between the named sky palettes. */
  setSkyPalette(name: 'approved' | 'anime'): void;
  skyPalette(): {
    readonly zenithColour: number;
    readonly midColour: number;
    readonly lowerColour: number;
    readonly horizonColour: number;
    readonly zenithElevationDegrees: number;
    readonly midElevationDegrees: number;
    readonly lowerElevationDegrees: number;
  };
  /** M1.4-E05-R: switch the sky dome's output colour-space encoding. */
  setSkyEncodeOutput(enabled: boolean): void;
  setLighting(name: 'production' | 'neutral' | 'balanced'): void;
  roadMaterials(): {
    readonly surfaceTileLengthMetres: number;
    readonly sideTileLengthMetres: number;
    readonly bodyProfile: string;
    readonly bodyDepthFraction: number;
    readonly bodyDepthMetres: number;
    readonly bodySegments: number;
    readonly ventralArcFraction: number;
    readonly sideTextureFlipped: boolean;
    readonly surfaceSource: string;
    readonly sideSource: string;
    readonly undersideSource: string;
    readonly anisotropyRequested: number;
    readonly anisotropySupported: number;
    readonly anisotropyApplied: number;
    /** Whether the tile lengths divide the chunk, so the seam rule holds. */
    readonly surfaceDividesChunk: boolean;
    readonly sideDividesChunk: boolean;
    readonly chunkLengthMetres: number;
    readonly lighting: string;
  };
  /** Camera aim diagnostics, for the jump-bounce investigation. */
  cameraLook(): {
    readonly pitchDegrees: number;
    readonly lookAheadBlend: number;
    readonly targetY: number;
    readonly grounded: boolean;
    readonly verticalSpeedMetresPerSecond: number;
  };
  cameraTrial(): {
    readonly active: boolean;
    readonly measuredDepressionDegrees: number;
    readonly followDistanceMetres: number;
    readonly followHeightMetres: number;
    readonly fieldOfViewDegrees: number;
    readonly characterScreenHeightPixels: number | null;
    readonly viewportHeightPixels: number;
  };
  /**
   * Installs the labelled placeholder atlases through the PRODUCTION path.
   *
   * Developer-only, and the atlas is drawn with the word PLACEHOLDER on every
   * frame. It exists so section 10's pipeline can be proved before any artwork
   * is commissioned; it is not a substitute for artwork (section 15) and a
   * production build does not contain it.
   */
  installSampleAtlas(): Promise<void>;
  /** Persistence state, for the M1.3 browser tests. Read-only. */
  persistence(): {
    readonly status: string;
    readonly statusDetail: string;
    readonly revision: number;
    readonly attemptEpoch: number;
    readonly lastSavedAtIso: string | null;
    readonly blocked: boolean;
    readonly developerSuspended: boolean;
    readonly ownership: string;
    readonly storageAvailable: boolean;
    readonly lastSaveBytes: number;
    readonly lastCommitMilliseconds: number;
    readonly commitCount: number;
    readonly menuVisible: boolean;
  };
  /** Awaits every queued write. Lets a test assert on a committed state. */
  drainSaves(): Promise<void>;
}

declare global {
  var __snakeWay: SnakeWayDebugBridge | undefined;
}

function resolveSeed(): string {
  const params = new URLSearchParams(globalThis.location?.search ?? '');
  const seed = params.get('seed');
  return seed !== null && seed.length > 0 ? seed : DEFAULT_WORLD_SEED;
}

function boot(): void {
  const canvas = document.getElementById('viewport');
  const overlay = document.getElementById('overlay');
  const pauseOverlay = document.getElementById('pause-overlay');
  if (!(canvas instanceof HTMLCanvasElement) || overlay === null || pauseOverlay === null) {
    throw new Error('Expected #viewport, #overlay and #pause-overlay in the document');
  }

  const baseConfig: GameConfig = cloneConfig(DEFAULT_CONFIG);
  let config: GameConfig = baseConfig;
  const simulation = new Simulation(resolveSeed(), config);

  /**
   * Cross-section collision on the generated route (M1 section 12).
   *
   * Loaded asynchronously and installed when it arrives. Until then the game
   * is fully playable with collision against the chunk window, which is every
   * surface a player can reach in the first seconds of a session; what the
   * table adds is road that is near in space but far along the route, and a
   * player cannot be airborne over such a place before this resolves.
   *
   * A missing or mismatched manifest is reported, not fatal. The HUD shows
   * which state the world is in.
   */
  const worldSeedWord = hashSeedString(resolveSeed());
  let devPanelTick: () => void = () => {};
  let manifestStatus = 'loading...';
  /**
   * The world a save is bound to (M1.3 section 8).
   *
   * The manifest identity is filled in once the manifest loads; the rest is
   * known synchronously, because it is a function of the seed and the config.
   * A save written before the manifest arrives therefore carries an empty
   * manifest identity, which `assessCompatibility` treats as a reportable
   * difference rather than a mismatch -- the manifest is a derived index and
   * the world identity is the authority.
   */
  let worldIdentity: SaveWorldIdentity = {
    generationVersion: WORLD_GENERATION_VERSION,
    worldSeed: resolveSeed(),
    worldIdentityHash: worldIdentityHash(resolveSeed(), WORLD_GENERATION_VERSION, config.route),
    manifestIdentity: '',
  };
  void (async () => {
    const loaded = await loadRouteManifest(resolveSeed(), config.route);
    if (loaded === null) {
      manifestStatus = 'absent (run npm run build:manifest) — no cross-section collision';
      return;
    }
    if (!loaded.verification.ok) {
      manifestStatus = `MISMATCHED: ${loaded.verification.problems.join('; ')}`;
      return;
    }
    simulation.world.setProximityIndex(loaded.foreignChunkIndex);
    manifestStatus = `${loaded.manifest.proximityPairs.length} pairs, identity ${loaded.manifest.contentHash}`;
    worldIdentity = { ...worldIdentity, manifestIdentity: loaded.manifest.contentHash };
  })();

  let renderer: Renderer;
  try {
    renderer = new Renderer(canvas, simulation, config);
  } catch (error) {
    const message = document.createElement('div');
    message.className = 'hud';
    message.dataset.testid = 'webgl-error';
    message.textContent = `WebGL initialisation failed: ${String(error)}`;
    overlay.appendChild(message);
    throw error;
  }

  const hud = new Hud(overlay);
  const loop = new FixedTimestepLoop(config.simulation);

  const setPaused = (paused: boolean): void => {
    loop.setPaused(paused);
    simulation.state.paused = paused;
    pauseOverlay.hidden = !paused;
    if (paused) {
      input.clearHeldInputs('paused');
    }
  };

  const input = new InputManager({
    onPauseToggle: () => {
      // Esc opens the pause MENU now rather than only pausing: section 11
      // asks for a functional pause menu, and a pause with no menu would
      // leave Save and Save-and-quit unreachable.
      if (menus.anyVisible) {
        menus.hideAll();
        setPaused(false);
        return;
      }
      setPaused(true);
      menus.showPauseMenu();
      // Refresh so the journal and the save status describe now, not the last
      // manual save.
      void refreshSummary();
    },
  });
  const detachInput = input.attach(window);

  /**
   * Mouse wheel adjusts the running-speed target (M1.1 section 9).
   *
   * The brief suggests the wheel, and it is bound here rather than inside the
   * InputManager because the wheel is a pointer event rather than a key, and
   * because the camera may want it later -- keeping it at the composition root
   * makes the conflict visible when that happens. The bracket keys are bound
   * in the InputManager and do the same thing, so the wheel is never the only
   * way to use the feature.
   *
   * `passive: false` and `preventDefault` stop the page scrolling.
   */
  const onWheel = (event: WheelEvent): void => {
    if (event.deltaY === 0) {
      return;
    }
    event.preventDefault();
    input.adjustRunTarget(event.deltaY < 0 ? 1 : -1);
  };
  window.addEventListener('wheel', onWheel, { passive: false });

  const applyConfig = (next: GameConfig): void => {
    config = next;
    simulation.config = next;
    renderer.setConfig(next);
  };

  /** Set by the developer panel when a speed fixture is active. */
  let fixtureLabel: string | null = null;
  let refreshDevPanel: () => void = () => undefined;

  if (DEVTOOLS_ENABLED) {
    void (async () => {
      const { DevPanel } = await import('./devtools/DevPanel.js');
      const devPanel = new DevPanel({
        simulation,
        renderer,
        container: overlay,
        baseConfig,
        getConfig: () => config,
        setConfig: applyConfig,
        setFixtureLabel: (label) => {
          fixtureLabel = label;
        },
        // Section 21: developer operations must not contaminate the player's
        // persistent progress. The moment one happens, this session stops
        // saving -- for the rest of the session, because there is no way back
        // to a state that is purely the result of play. A reload starts clean
        // from the last legitimate save.
        onDeveloperStateChange: (operation) => {
          manager.suspendForDeveloperUse(operation);
        },
      });
      refreshDevPanel = () => devPanel.refresh();
      // The route inspector describes where the player IS, so it has to
      // refresh as they move, not only when a config value changes.
      devPanelTick = () => devPanel.refreshLive();
      window.addEventListener('keydown', (event) => {
        if (event.code === 'F1') {
          event.preventDefault();
          devPanel.toggle();
        }
      });
    })();
  }

  // F2 switches the HUD between the gameplay rows and the full technical
  // readout (M1.2 section 22). Not developer-only: the technical rows report
  // production simulation state, and a player who wants to see their curvature
  // and braking distance is welcome to.
  //
  // F3 hides it entirely (M1.4-A section 13). F4 cycles the graphics preset,
  // which is a player-facing setting until there is a settings menu to put it
  // in; it changes only what is drawn (section 14).
  window.addEventListener('keydown', (event) => {
    if (event.code === 'F2') {
      event.preventDefault();
      hud.toggleTechnical();
      return;
    }
    if (event.code === 'F3') {
      event.preventDefault();
      hud.toggleVisible();
      return;
    }
    if (event.code === 'F4') {
      event.preventDefault();
      cycleGraphicsPreset();
    }
  });

  // ---- graphics presets (M1.4-A section 14) --------------------------------
  //
  // `withGraphicsPreset` cannot reach the simulation, movement, route or
  // player config: it returns a config whose every other field is the same
  // object it was given. So a preset change cannot alter authoritative
  // geometry or physics, and the integration test asserts the consequence by
  // running identical inputs at all three presets and comparing outcomes.
  const PRESET_ORDER: readonly GraphicsPresetName[] = ['low', 'medium', 'high'];
  const cycleGraphicsPreset = (): void => {
    const current = PRESET_ORDER.indexOf(config.graphics.preset);
    const next = PRESET_ORDER[(current + 1) % PRESET_ORDER.length] ?? 'medium';
    applyConfig(withGraphicsPreset(config, next));
  };

  // ---- production assets (M1.4-A sections 15 and 16) ----------------------
  //
  // The manifest is fetched, validated and reported. Nothing is fatal: with no
  // manifest, or with one that fails validation, the game runs on technical
  // placeholders and the HUD says so. Section 15 forbids silently substituting
  // a placeholder for missing production artwork, so the status line
  // distinguishes the two and the placeholder textures are named
  // `technical:...` in the scene graph.
  let visualAssetReport: VisualAssetReport | null = null;
  let assetStatus = 'loading manifest...';
  void (async () => {
    const loaded = await loadProductionManifest('./assets/production-assets.json');
    if (!loaded.ok) {
      assetStatus = `manifest ${loaded.reason}: ${loaded.detail} — technical placeholders only`;
      return;
    }
    if (loaded.problems.length > 0) {
      // Report and carry on: a manifest problem is a specification bug for the
      // art agent, not a reason to refuse to render.
      assetStatus =
        `manifest has ${loaded.problems.length} problem(s): ` +
        loaded.problems
          .slice(0, 3)
          .map((problem) => `${problem.assetId}: ${problem.problem}`)
          .join('; ');
    }
    const loader = new AssetLoader(loaded.manifest, {
      baseUrl: './assets/',
      decoder: browserImageDecoder,
    });
    renderer.setAssetLoader(loader);
    visualAssetReport = await integrateVisualAssets(loaded.manifest, loader, renderer);
    assetStatus = describeVisualAssets(visualAssetReport);
  })();

  // ---- persistence (M1.3) --------------------------------------------------
  //
  // The session starts PAUSED behind the main menu, and nothing is written
  // until the player either continues a save or starts a new pilgrimage.
  // Section 12: "After loading, the simulation must remain paused until the
  // player explicitly resumes."
  const PROFILE_ID = 'default';
  const indexedDbRepository = new IndexedDbSaveRepository();
  let repository: SaveRepository = indexedDbRepository;
  let storageReport: StorageReport = {
    persistent: null,
    usageBytes: null,
    quotaBytes: null,
    available: true,
    detail: 'checking',
  };

  const saveIndicator = new SaveIndicator(overlay);

  const manager = new SaveManager({
    repository,
    profileId: PROFILE_ID,
    world: worldIdentity,
    gameVersion: WORLD_GENERATION_VERSION.toString(),
    events: {
      onStatus: (status, detail) => saveIndicator.set(status, detail),
      onFailureUncommitted: (detail) => {
        // Section 13: prevent ambiguous continuation. The session stops.
        setPaused(true);
        menus.showPauseMenu();
        saveIndicator.set('blocked', `the failed attempt could not be recorded — ${detail}`);
      },
      onOwnershipLost: () => {
        setPaused(true);
        menus.showPauseMenu();
      },
    },
  });

  const coordinator = new SessionCoordinator({
    simulation,
    manager,
    config: () => config,
  });

  const ownership = new SessionOwnership(PROFILE_ID, {
    onStateChange: (state, detail) => {
      manager.setOwnsWrites(state === 'owner' || state === 'unsupported');
      if (state === 'observer') {
        saveIndicator.set('blocked', detail);
      }
    },
  });

  /** The save the main menu is describing, and the history behind it. */
  let currentSummary: SaveSummary | null = null;

  async function readStorageReport(): Promise<StorageReport> {
    const available = await repository.isAvailable();
    const usage = await repository.estimateUsage();
    let persistent: boolean | null = null;
    const storage = globalThis.navigator?.storage;
    if (storage?.persisted !== undefined) {
      try {
        persistent = await storage.persisted();
      } catch {
        persistent = null;
      }
    }
    return {
      persistent,
      usageBytes: usage.usageBytes,
      quotaBytes: usage.quotaBytes,
      available,
      detail: available ? 'IndexedDB' : 'IndexedDB is unavailable in this context',
    };
  }

  /**
   * Loads the stored save and decides whether it can be continued.
   *
   * Four outcomes, and none of them is "load it and hope": absent, valid,
   * invalid (with recovery attempted), or incompatible (retained and
   * explained).
   */
  async function refreshSummary(): Promise<void> {
    storageReport = await readStorageReport();
    menus.setStorage(storageReport);

    // During a SESSION, the summary describes the live journey.
    //
    // The journal reads it, and section 20 asks the journal for the current
    // journey -- so using the stored record would show the player figures
    // from their last manual save. Autosaves do not refresh this, so the lag
    // could be the whole session. The stored record is still the right thing
    // at the main menu, where it is what Continue would load.
    if (sessionStarted) {
      const history = await repository.attemptHistory(PROFILE_ID).catch(() => []);
      currentSummary = {
        record: coordinator.captureForExport(),
        history,
        blockedReason: null,
      };
      menus.setSummary(currentSummary);
      return;
    }
    if (!storageReport.available) {
      // Section 18: never present an unsaved session as persistent. The
      // in-memory repository keeps the session playable and the menu says
      // plainly that nothing will be kept.
      repository = new InMemorySaveRepository();
      currentSummary = null;
      menus.setSummary(null);
      return;
    }

    const stored = await repository.load(PROFILE_ID).catch(() => null);
    if (stored === null) {
      currentSummary = null;
      menus.setSummary(null);
      return;
    }

    const history = await repository.attemptHistory(PROFILE_ID).catch(() => []);
    const candidates: SaveRecord[] = [stored.record, ...stored.recovery];
    for (const [index, candidate] of candidates.entries()) {
      const validation = validateSaveRecord(candidate, {
        maximumStamina: config.stamina.maximum,
        sectionCount: simulation.world.sections.length,
      });
      if (!validation.valid) {
        continue;
      }
      const compatibility = assessCompatibility(candidate, worldIdentity);
      if (
        compatibility.verdict === 'world-mismatch' ||
        compatibility.verdict === 'schema-too-new'
      ) {
        currentSummary = {
          record: candidate,
          history,
          blockedReason: compatibility.message,
        };
        menus.setSummary(currentSummary);
        return;
      }
      if (compatibility.verdict === 'migratable') {
        const migrated = migrateSaveRecord(
          JSON.parse(JSON.stringify(candidate)) as Record<string, unknown>,
        );
        if (!migrated.ok) {
          continue;
        }
        const revalidated = validateSaveRecord(migrated.record, {
          maximumStamina: config.stamina.maximum,
        });
        if (!revalidated.valid) {
          continue;
        }
        currentSummary = {
          record: migrated.record as unknown as SaveRecord,
          history,
          blockedReason: null,
        };
        menus.setSummary(currentSummary);
        return;
      }
      currentSummary = {
        record: candidate,
        history,
        // A recovery copy is usable, and the player is told that is what it
        // is: section 15 requires recovery to be explicit rather than silent.
        blockedReason: null,
      };
      if (index > 0) {
        saveIndicator.set(
          'failed',
          `the latest save was unreadable; recovered the previous one (${index} back)`,
        );
      }
      menus.setSummary(currentSummary);
      return;
    }

    // Nothing was usable. Section 15: never silently delete an unrecoverable
    // save. It is retained and reported.
    const validation = validateSaveRecord(stored.record, {
      maximumStamina: config.stamina.maximum,
    });
    currentSummary = {
      record: stored.record,
      history,
      blockedReason:
        'Your save could not be read: ' +
        `${describeProblems(validation.problems)}. It has been kept and can be exported.`,
    };
    menus.setSummary(currentSummary);
  }

  /**
   * True once the player has continued a save or started a pilgrimage.
   *
   * Export needs to know. A session in progress should export the journey AS
   * IT IS, not the last state that happened to be written -- the first
   * version exported `currentSummary`, which is only refreshed on a save, so
   * exporting after running 300 m produced a file at kilometre zero. A browser
   * test caught it, and the same bug made the older-backup comparison
   * meaningless because both exports were identical.
   *
   * At the main menu there is no session, and the live simulation is a fresh
   * zeroed state, so the stored record is the right thing to export there.
   */
  let sessionStarted = false;

  async function downloadCurrentSave(): Promise<void> {
    // A live session exports its current state; the menu exports what is
    // stored. Capturing does not modify gameplay state (section 16): it is the
    // same frozen snapshot an autosave takes.
    const record = sessionStarted
      ? coordinator.captureForExport()
      : (currentSummary?.record ?? coordinator.captureForExport());
    // Read the history now rather than using the summary's copy, which is
    // only as fresh as the last refresh and would miss a failure recorded
    // since.
    const history = await repository.attemptHistory(PROFILE_ID).catch(() => []);
    const now = new Date();
    const text = serialiseSaveFile(buildSaveFile(record, history, now.toISOString()));
    const blob = new Blob([text], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = suggestedFilename(record, now);
    link.click();
    URL.revokeObjectURL(url);
  }

  async function importSaveFile(file: File): Promise<void> {
    const text = await file.text();
    const parsed = parseSaveFile(text, {
      maximumStamina: config.stamina.maximum,
      routeLengthMetres: ROUTE_LENGTH_METRES,
    });
    if (!parsed.ok) {
      menus.showImportRejection(
        `${parsed.rejection}: ${parsed.detail}` +
          (parsed.problems === undefined ? '' : ` (${describeProblems(parsed.problems)})`),
      );
      return;
    }
    const compatibility = assessCompatibility(parsed.file.save, worldIdentity);
    if (compatibility.verdict === 'world-mismatch' || compatibility.verdict === 'schema-too-new') {
      menus.showImportRejection(compatibility.message);
      return;
    }
    // Compare against what is STORED, read now -- not against `currentSummary`.
    //
    // The summary is only refreshed on a manual save and at boot, so during a
    // session it lags behind the autosaves. Comparing against it meant a
    // backup was measured against a stale record: in the browser test it was
    // measured against the station-zero record written at New pilgrimage, so a
    // backup from 300 m looked NEWER than the current save and section 17's
    // warning never appeared. Reading storage here is the question the player
    // is actually asking -- "is this older than my save?" -- and it does not
    // depend on when anything was last refreshed.
    const storedNow = await repository.load(PROFILE_ID).catch(() => null);
    const comparison = compareToCurrent(parsed.file.save, storedNow?.record ?? null);
    const summary = parsed.summary;
    menus.showImportConfirmation({
      lines: [
        `Route position: ${(summary.routePositionMetres / 1000).toFixed(3)} km`,
        `Lifetime experience: ${(summary.experienceMetres / 1000).toFixed(3)} km`,
        `Attempt #${summary.attemptNumber}, save revision ${summary.revision}`,
        `Saved: ${summary.savedAtIso}`,
        `World: ${summary.worldSeed} (${summary.worldIdentityHash})`,
        `Failed attempts in this backup: ${summary.attemptHistoryCount}`,
      ],
      warning: comparison.age === 'older' ? comparison.message : null,
      onConfirm: () => {
        void (async () => {
          // An import ENDS the live session, and must do so before the write.
          //
          // Two things went wrong when it did not. The session's queued
          // autosaves carry a revision stamped from the pre-import save, so
          // one landing after the replace would beat the restored record on
          // the ordering rule and silently undo the restore; draining first
          // closes that window. And `refreshSummary` describes the LIVE
          // journey while a session is running, so it rebuilt the summary
          // from the running simulation -- Continue then reloaded the state
          // the player had just asked to roll back. Clearing the flag makes
          // the summary read storage, which is what Continue will load.
          setPaused(true);
          await coordinator.drain();
          sessionStarted = false;
          const outcome = await repository.replaceProfile(
            parsed.file.save,
            parsed.file.attemptHistory,
          );
          if (!outcome.committed) {
            // Section 17: preserve the current save if import fails -- and
            // the live session with it. Nothing was written, so the journey
            // in memory is still the journey, and the summary must describe
            // it again.
            sessionStarted = true;
            menus.showImportRejection(
              `The import could not be written (${outcome.rejection}: ${outcome.detail}). ` +
                'Your existing save has not been changed.',
            );
            return;
          }
          await refreshSummary();
          menus.showMainMenu();
        })();
      },
      onCancel: () => menus.showSaveManagement(() => menus.showMainMenu()),
    });
  }

  /** Puts a validated record into the live simulation and starts paused. */
  function continueFromSave(record: SaveRecord): void {
    const result = restoreSave(record, simulation.state, config);
    simulation.restoreAnchor(result.anchor.sectionIndex, result.anchor.chunkIndex);
    manager.adoptLoadedSave(record);
    coordinator.resynchronise();
    // Section 12: clear held input and pending control events. A key the
    // player is not holding must not still be held after a reload.
    input.clearHeldInputs('restored from a save');
    setPaused(true);
    renderer.render(0, 0);
  }

  const menus = new GameMenus(overlay, {
    onContinue: () => {
      const record = currentSummary?.record;
      if (record === undefined) {
        return;
      }
      continueFromSave(record);
      sessionStarted = true;
      menus.hideAll();
      setPaused(false);
    },
    onNewPilgrimage: () => {
      simulation.resetPrototype();
      manager.beginNewPilgrimage();
      coordinator.resynchronise();
      sessionStarted = true;
      input.clearHeldInputs('new pilgrimage');
      void manager.saveNow(simulation.state, simulation.anchor).then(() => {
        void refreshSummary();
      });
      setPaused(false);
    },
    onExport: () => {
      void downloadCurrentSave();
    },
    onImport: (file) => importSaveFile(file),
    onDeleteSave: async () => {
      await repository.deleteProfile(PROFILE_ID);
      await refreshSummary();
    },
    onRequestPersistentStorage: async () => {
      const storage = globalThis.navigator?.storage;
      if (storage?.persist === undefined) {
        return false;
      }
      try {
        const granted = await storage.persist();
        storageReport = await readStorageReport();
        menus.setStorage(storageReport);
        return granted;
      } catch {
        return false;
      }
    },
    onResume: () => setPaused(false),
    onSave: async () => {
      const outcome = await coordinator.saveNow();
      await refreshSummary();
      return outcome;
    },
    onSaveAndQuit: async () => {
      setPaused(true);
      sessionStarted = false;
      const outcome = await coordinator.saveNow();
      await coordinator.drain();
      if (outcome.committed) {
        await refreshSummary();
      }
      return outcome;
    },
  });

  void (async () => {
    // PAUSE FIRST.
    //
    // Section 12: "the simulation must remain paused until the player
    // explicitly resumes". The main menu appears only after storage has been
    // read, which is asynchronous, so without this the simulation runs behind
    // the menu for however long that takes -- and a browser test caught it
    // reporting `paused: false` at the main menu. Nothing visible moves,
    // because the menu covers the viewport, which is exactly why it would have
    // been easy to miss.
    setPaused(true);
    const owned = await ownership.claim();
    // Apply the RESOLVED state rather than relying on the change event.
    //
    // `onStateChange` only fires on a change, and `observer` is the initial
    // value -- so a second tab that resolves to `observer` never fired it and
    // the manager still believed it owned writes. The ordering rule would have
    // rejected its writes anyway, so no save could be lost, but the player
    // would have had no warning that the pilgrimage was open elsewhere, which
    // section 14 requires. A browser test caught it.
    manager.setOwnsWrites(owned === 'owner' || owned === 'unsupported');
    await refreshSummary();
    menus.showMainMenu();
  })();

  /**
   * Best-effort save when the page is being hidden or closed (section 11).
   *
   * `visibilitychange` to `hidden` is the last reliably delivered event, and
   * even then an asynchronous IndexedDB transaction may not complete before
   * the process is gone. So this is explicitly best-effort and the
   * documentation says so rather than claiming close-time persistence.
   */
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && !loop.isPaused) {
      void coordinator.saveNow();
    }
  });
  window.addEventListener('pagehide', () => {
    if (!loop.isPaused) {
      void coordinator.saveNow();
    }
  });

  window.addEventListener('resize', () => renderer.resize());

  // Returning to a hidden tab must not replay the elapsed wall-clock time.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      loop.discardPendingTime();
      lastFrameMs = performance.now();
    }
  });

  let lastFrameMs = performance.now();
  let fpsAccumulator = 0;
  let fpsFrames = 0;
  let renderFps = 0;
  /**
   * Rolling frame-time statistics (M1.4-A section 14).
   *
   * A ring of the last 240 frames -- four seconds at 60 fps -- which is long
   * enough to show a 95th percentile that means something and short enough to
   * still describe what the game is doing now. The 95th percentile matters
   * more than the mean here: a steady 8 ms with a 40 ms hitch every chunk
   * boundary is a worse experience than a steady 12 ms, and the mean hides it.
   */
  const frameTiming = (() => {
    const capacity = 240;
    const simulationMs = new Float32Array(capacity);
    const renderMs = new Float32Array(capacity);
    /**
     * Wall-clock interval between frames.
     *
     * The honest end-to-end number, and the reason it is recorded alongside
     * the other two: `renderer.render` returns once the draw commands are
     * SUBMITTED, not once the GPU has finished them, so the render figure is
     * CPU cost and can look implausibly small. The frame interval includes
     * everything -- GPU work, compositing, the browser -- so if the two
     * disagree, the GPU is the bottleneck and the render figure is the one
     * that is misleading.
     */
    const frameIntervalMs = new Float32Array(capacity);
    let count = 0;
    let next = 0;
    const percentile = (source: Float32Array, fraction: number): number => {
      if (count === 0) {
        return 0;
      }
      const sorted = Array.from(source.slice(0, count)).sort((a, b) => a - b);
      const index = Math.min(count - 1, Math.max(0, Math.round((count - 1) * fraction)));
      return sorted[index] ?? 0;
    };
    return {
      record(simulation: number, render: number, frameInterval: number): void {
        simulationMs[next] = simulation;
        renderMs[next] = render;
        frameIntervalMs[next] = frameInterval;
        next = (next + 1) % capacity;
        count = Math.min(capacity, count + 1);
      },
      get stats() {
        return {
          frames: count,
          simulationMedianMs: percentile(simulationMs, 0.5),
          simulationP95Ms: percentile(simulationMs, 0.95),
          renderMedianMs: percentile(renderMs, 0.5),
          renderP95Ms: percentile(renderMs, 0.95),
          frameIntervalMedianMs: percentile(frameIntervalMs, 0.5),
          frameIntervalP95Ms: percentile(frameIntervalMs, 0.95),
        };
      },
    };
  })();

  let hudAccumulator = 0;

  const frame = (nowMs: number): void => {
    const frameDeltaSeconds = Math.min(0.5, Math.max(0, (nowMs - lastFrameMs) / 1000));
    lastFrameMs = nowMs;

    simulation.setInput(input.snapshot);
    const stepsBefore = loop.stats.totalSteps;
    // Section 14 asks for simulation and render frame time separately, and
    // they are measured rather than estimated: `performance.now()` around each
    // half. Two timestamps per frame is negligible beside a draw call, and
    // without them "the game runs well" would be an impression.
    const simulationStartedMs = performance.now();
    loop.advance(frameDeltaSeconds, (fixedDeltaSeconds) => simulation.step(fixedDeltaSeconds));
    const simulationMs = performance.now() - simulationStartedMs;

    // Persistence runs AFTER the fixed steps and before rendering, so a
    // snapshot is always taken at a step boundary (section 7). The time it is
    // given is SIMULATED -- steps actually run times the fixed step -- so a
    // slow or suspended frame cannot advance the autosave timer.
    const simulatedThisFrame = (loop.stats.totalSteps - stepsBefore) * loop.fixedStepSeconds;
    if (simulatedThisFrame > 0) {
      coordinator.afterFrame(simulatedThisFrame);
    }

    const renderStartedMs = performance.now();
    renderer.render(loop.stats.interpolationAlpha, frameDeltaSeconds);
    const renderMs = performance.now() - renderStartedMs;
    frameTiming.record(simulationMs, renderMs, frameDeltaSeconds * 1000);

    fpsAccumulator += frameDeltaSeconds;
    fpsFrames += 1;
    if (fpsAccumulator >= 0.5) {
      renderFps = fpsFrames / fpsAccumulator;
      fpsAccumulator = 0;
      fpsFrames = 0;
    }

    hudAccumulator += frameDeltaSeconds;
    if (hudAccumulator >= 0.1) {
      hudAccumulator = 0;
      devPanelTick();
      hud.update({
        simulation,
        config,
        manifestStatus,
        runTargetMetresPerSecond: simulation.state.player.runTargetMetresPerSecond,
        formationLabel: formationForStation(
          worldSeedWord,
          simulation.state.player.stationMetres,
          config.route,
        ).label,
        loopStats: loop.stats,
        rendererStats: renderer.stats,
        renderFps,
        simulationHz: 1 / loop.fixedStepSeconds,
        paused: loop.isPaused,
        inputClearedCount: input.inputClearedCount,
        lastInputClearReason: input.lastInputClearReason,
        cameraSettings: renderer.cameraSettings,
        fixtureLabel,
        spriteDiagnostics: renderer.spriteDiagnostics,
        saveStatus: saveIndicator.describe(),
        assetStatus,
        characterSprite: renderer.hasCharacterArtwork ? renderer.characterSpriteDiagnostics : null,
        graphicsPreset: config.graphics.preset,
      });
      refreshDevPanel();
    }

    requestAnimationFrame(frame);
  };

  if (DEVTOOLS_ENABLED) {
    globalThis.__snakeWay = {
      simulation,
      renderer,
      loop,
      input,
      getConfig: () => config,
      isPaused: () => loop.isPaused,
      setPaused,
      persistence: () => ({
        status: manager.status,
        statusDetail: manager.statusMessage,
        revision: manager.revision,
        attemptEpoch: manager.attemptEpoch,
        lastSavedAtIso: manager.lastSavedAtIso,
        blocked: manager.isBlocked,
        developerSuspended: manager.isDeveloperSuspended,
        ownership: ownership.state,
        storageAvailable: storageReport.available,
        lastSaveBytes: manager.metrics.lastSaveBytes,
        lastCommitMilliseconds: manager.metrics.lastCommitMilliseconds,
        commitCount: manager.metrics.commitCount,
        menuVisible: menus.anyVisible,
      }),
      visuals: () => {
        const stats = renderer.stats;
        const timing = frameTiming.stats;
        const sprite = renderer.characterSpriteDiagnostics;
        return {
          graphicsPreset: config.graphics.preset,
          drawCalls: stats.drawCalls,
          triangles: stats.triangles,
          geometries: stats.geometries,
          textures: stats.textures,
          programs: stats.programs,
          chunkMeshes: stats.chunkVisualCount,
          cloudSheets: stats.cloud.sheetCount,
          cloudTexturePixels: stats.cloud.texturePixels,
          cloudTextureBytes: stats.cloud.textureBytes,
          skyDomeVisible: renderer.skyDomeVisible,
          skyHasOverlay: renderer.skyHasOverlay,
          hasCharacterArtwork: renderer.hasCharacterArtwork,
          characterAtlasCount: sprite.atlasCount,
          characterDirectionCount: sprite.directionCount,
          characterDirectionIndex: sprite.directionIndex,
          characterDirectionErrorDegrees: sprite.directionErrorDegrees,
          characterDirectionCoarse: sprite.directionCoarse,
          characterDrawnState: sprite.drawnState,
          characterRequestedState: sprite.requestedState,
          characterStateSubstituted: sprite.stateSubstituted,
          characterCyclesPerSecond: sprite.cyclesPerSecond,
          assetStatus,
          assetFailures: renderer.assetFailures,
          skyCameraOffsetMetres: renderer.skyCameraOffsetMetres,
          fogNearMetres: renderer.fogPlanes.near,
          fogFarMetres: renderer.fogPlanes.far,
          hudVisible: hud.visible,
          roadTestPattern: config.visual.roadTestPattern,
          ...timing,
        };
      },
      setGraphicsPreset: (preset: GraphicsPresetName) => {
        applyConfig(withGraphicsPreset(config, preset));
      },
      setRoadTestPattern: (enabled: boolean) => {
        applyConfig({
          ...config,
          visual: { ...config.visual, roadTestPattern: enabled },
        });
      },
      setHudVisible: (visible: boolean) => hud.setVisible(visible),
      setExperienceForSpeed: (speedMetresPerSecond: number) => {
        manager.suspendForDeveloperUse('granted experience to reach a target speed');
        const experience = experienceForMaxRunSpeed(speedMetresPerSecond, config.progression);
        simulation.state.progression.experienceMetres = experience;
        simulation.state.progression.maxRunSpeedMetresPerSecond = maxRunSpeedForExperience(
          experience,
          config.progression,
        );
      },
      setCameraTrial: (trial) => {
        if (trial === null) {
          renderer.cameraController.setTrial(null);
          return;
        }
        // A developer camera change, so it reports itself and the session
        // stops saving -- the same rule every other developer operation
        // follows.
        manager.suspendForDeveloperUse('camera trial');
        const distance = trial.distanceMetres ?? config.camera.followDistanceMetres;
        const aimHeight = config.character.heightMetres / 2;
        // Either form is accepted; a height is converted to the angle it
        // implies, so the camera has exactly one notion of where it sits.
        const depression =
          trial.depressionDegrees ??
          (trial.heightMetres === undefined
            ? config.camera.followHeightMetres
            : (Math.atan2(trial.heightMetres - aimHeight, distance) * 180) / Math.PI);
        renderer.cameraController.setTrial({
          depressionDegrees: depression,
          distanceMetres: distance,
          targetHeightMetres: aimHeight,
          ...(trial.fieldOfViewDegrees === undefined
            ? {}
            : { fieldOfViewDegrees: trial.fieldOfViewDegrees }),
        });
      },
      setCameraSpeedAware: (enabled: boolean) => {
        manager.suspendForDeveloperUse('speed-aware camera toggled');
        applyConfig({ ...config, camera: { ...config.camera, speedAware: enabled } });
      },
      setCameraResponse: (preset) => {
        manager.suspendForDeveloperUse(`camera response trial: ${preset}`);
        const base = baseConfig.camera;
        // Every preset is expressed as a delta from the SHIPPING camera, so
        // switching between them repeatedly cannot accumulate drift.
        const camera =
          preset === 'shipping'
            ? { ...base }
            : preset === 'speed-aware'
              ? {
                  ...base,
                  speedAware: true,
                  // The whole finding: M0.1 calibrated this for its
                  // 100,000 km/h fixtures, so at the game's actual 300 m/s
                  // ceiling the blend sits at t = 0.01 and the speed-aware
                  // camera does essentially nothing.
                  speedAwareReferenceSpeedMetresPerSecond: 300,
                }
              : {
                  ...base,
                  speedAware: true,
                  speedAwareReferenceSpeedMetresPerSecond: 300,
                  // Production framing held exactly: no pull-back, no rise, no
                  // narrowing. The blend machinery is used for the SMOOTHING
                  // alone, which is the thing actually causing the shrink.
                  fastFollowDistanceMultiplier: 1,
                  fastFollowHeightMultiplier: 1,
                  fastFieldOfViewDegrees: base.fieldOfViewDegrees,
                  fastPositionSmoothingHalfLifeSeconds: preset === 'responsive-30' ? 0.03 : 0.05,
                };
        applyConfig({ ...config, camera });
      },
      setSerpentEdge: (options) => {
        applyConfig({
          ...config,
          visual: {
            ...config.visual,
            serpentEdge: { ...config.visual.serpentEdge, ...options },
          },
        });
      },
      serpentEdge: () => ({ ...config.visual.serpentEdge }),
      setCelestialHorizon: (options) => {
        applyConfig({
          ...config,
          visual: {
            ...config.visual,
            sky: {
              ...config.visual.sky,
              horizon: { ...config.visual.sky.horizon, ...options },
            },
          },
        });
      },
      celestialHorizon: () => renderer.celestialHorizon,
      setSkyPalette: (name: 'approved' | 'anime') => {
        const palette = name === 'anime' ? SKY_PALETTE_ANIME : SKY_PALETTE_APPROVED;
        applyConfig({
          ...config,
          visual: { ...config.visual, sky: { ...config.visual.sky, ...palette } },
        });
      },
      skyPalette: () => {
        const sky = config.visual.sky;
        return {
          zenithColour: sky.zenithColour,
          midColour: sky.midColour,
          lowerColour: sky.lowerColour,
          horizonColour: sky.horizonColour,
          zenithElevationDegrees: sky.zenithElevationDegrees,
          midElevationDegrees: sky.midElevationDegrees,
          lowerElevationDegrees: sky.lowerElevationDegrees,
        };
      },
      setSkyEncodeOutput: (enabled: boolean) => {
        applyConfig({
          ...config,
          visual: {
            ...config.visual,
            sky: { ...config.visual.sky, encodeOutputColourSpace: enabled },
          },
        });
      },
      setEdgeDeflection: (options) => {
        applyConfig({
          ...config,
          edgeDeflection: { ...config.edgeDeflection, ...options },
        });
      },
      edgeDeflection: () => {
        const deflection = config.edgeDeflection;
        const player = simulation.state.player;
        const last = simulation.lastEdgeDeflection;
        return {
          enabled: deflection.enabled,
          impactAngleThresholdDegrees: deflection.impactAngleThresholdDegrees,
          tangentialRetention: deflection.tangentialRetention,
          inwardDeflectionRatio: deflection.inwardDeflectionRatio,
          suppressionSeconds: deflection.suppressionSeconds,
          maxConsecutiveDeflections: deflection.maxConsecutiveDeflections,
          deflectionsSpent: player.edgeDeflectionCount,
          suppressionRemainingSeconds: player.edgeDeflectionSuppressionSeconds,
          lastImpact:
            last === null || last.outcome.impact === null
              ? null
              : {
                  edge: last.outcome.impact.edge,
                  impactAngleDegrees: last.outcome.impact.impactAngleDegrees,
                  incomingSpeedMetresPerSecond: last.outcome.impact.incomingSpeedMetresPerSecond,
                  held: last.outcome.held,
                  impulseApplied: last.outcome.impulseApplied,
                  reason: last.outcome.reason,
                  ticksAgo: simulation.state.tick - last.tick,
                },
        };
      },
      setRoadMaterials: (options) => {
        // Rendering-only: `visual.road` is read by src/rendering/ alone, and
        // the structural test in visualIsolation.test.ts fails if core, world
        // or player ever reads it.
        const next = {
          ...config,
          visual: {
            ...config.visual,
            road: { ...config.visual.road, ...options },
          },
          graphics: {
            ...config.graphics,
            ...(options.anisotropy === undefined ? {} : { textureAnisotropy: options.anisotropy }),
            ...(options.bodySegments === undefined
              ? {}
              : { bodySegments: options.bodySegments, farBodySegments: options.bodySegments }),
          },
        };
        applyConfig(next);
      },
      setProceduralClouds: async (options) => {
        await renderer.setProceduralClouds(options);
      },
      proceduralClouds: () => {
        const stats = renderer.proceduralCloudStats;
        const settings = renderer.proceduralCloudSettings;
        if (stats === null || settings === null) {
          return null;
        }
        return {
          ...stats,
          cellSizeMetres: settings.cellSizeMetres,
          cellRadius: settings.cellRadius,
          formationsPerCell: settings.formationsPerCell,
          lodDistanceMetres: settings.lodDistanceMetres,
        };
      },
      restoreP1Baseline: async () => {
        // The presets live in a developer-only module and are imported HERE,
        // inside the developer bridge, rather than from the renderer. The
        // renderer is production code now, and a property access on the
        // presets module from inside it kept the preset's name in the
        // production bundle -- which the production check caught.
        const presets = await import('./devtools/CloudComparisonPresets.js');
        await renderer.setProceduralClouds(presets.P1_PLAYTEST_SETTINGS);
      },
      setCloudSheetsVisible: (visible) => {
        renderer.setCloudSheetsVisible(visible);
      },
      cloudSheetsVisible: () => renderer.cloudSheetsVisible,
      setClouds: (options) => {
        applyConfig({
          ...config,
          visual: { ...config.visual, clouds: { ...config.visual.clouds, ...options } },
        });
      },
      clouds: () => {
        const cloud = config.visual.clouds;
        const layers = config.graphics.cloudLayerCount;
        const repeats: number[] = [];
        for (let index = 0; index < layers; index += 1) {
          repeats.push(cloud.tileMetres * cloud.tileGrowth ** index);
        }
        return {
          textureSource: renderer.cloudTextureSource,
          tileMetres: cloud.tileMetres,
          tileGrowth: cloud.tileGrowth,
          layerCount: layers,
          topOpacity: cloud.topOpacity,
          driftMetresPerSecond: cloud.driftMetresPerSecond,
          layerRepeatsMetres: repeats,
        };
      },
      setLighting: (name) => {
        manager.suspendForDeveloperUse('lighting configuration inspection');
        renderer.setLighting(name);
      },
      roadMaterials: () => {
        const road = config.visual.road;
        const chunk = config.route.chunkLengthMetres;
        const divides = (tile: number): boolean => {
          const repeats = chunk / tile;
          return Math.abs(repeats - Math.round(repeats)) < 1e-9;
        };
        const sources = renderer.roadTextureSources;
        const anisotropy = renderer.appliedRoadAnisotropy;
        const halfWidth = simulation.route.halfWidthAtStation(
          simulation.state.player.stationMetres,
        );
        return {
          surfaceTileLengthMetres: road.surfaceTileLengthMetres,
          sideTileLengthMetres: road.sideTileLengthMetres,
          bodyProfile: road.bodyProfile,
          bodyDepthFraction: road.bodyDepthFraction,
          // The depth at the player's CURRENT road width, which is the number
          // that matters for clearance and is not the configured fraction.
          bodyDepthMetres:
            road.bodyProfile === 'rectangular'
              ? config.route.roadThicknessMetres
              : bodyDepthMetres(halfWidth, road.bodyDepthFraction, road.bodyMaximumDepthMetres),
          bodySegments: config.graphics.bodySegments,
          ventralArcFraction: road.ventralArcFraction,
          sideTextureFlipped: road.sideTextureFlipped,
          surfaceSource: sources.surface,
          sideSource: sources.side,
          undersideSource: sources.underside,
          anisotropyRequested: anisotropy.requested,
          anisotropySupported: anisotropy.supported,
          anisotropyApplied: anisotropy.applied,
          surfaceDividesChunk: divides(road.surfaceTileLengthMetres),
          sideDividesChunk: divides(road.sideTileLengthMetres),
          chunkLengthMetres: chunk,
          lighting: renderer.lightingConfiguration,
        };
      },
      cameraLook: () => {
        const look = renderer.cameraController.lookDiagnostics;
        const player = simulation.state.player;
        return {
          pitchDegrees: look.pitchDegrees,
          lookAheadBlend: look.lookAheadBlend,
          targetY: look.targetY,
          grounded: player.grounded,
          verticalSpeedMetresPerSecond: player.airborneCartesian
            ? player.airVelocityY
            : player.verticalSpeedMetresPerSecond,
        };
      },
      cameraTrial: () => {
        const settings = renderer.cameraSettings;
        return {
          active: renderer.cameraController.trialActive,
          measuredDepressionDegrees: renderer.cameraController.measuredDepressionDegrees,
          followDistanceMetres: settings.followDistanceMetres,
          followHeightMetres: settings.followHeightMetres,
          fieldOfViewDegrees: settings.fieldOfViewDegrees,
          characterScreenHeightPixels: renderer.characterScreenHeightPixels(),
          viewportHeightPixels: renderer.renderer.domElement.clientHeight,
        };
      },
      setCharacterSource: async (source) => {
        if (source === 'placeholder') {
          const { buildSampleAtlases } = await import('./devtools/SampleAtlas.js');
          renderer.setDeveloperCharacterAtlases(
            buildSampleAtlases(config.visual.characterSprite.pixelated),
          );
        }
        renderer.setCharacterSource(source);
      },
      inspectCharacter: (options) => {
        if (options === null) {
          renderer.cameraController.setInspection(null);
          return;
        }
        // A developer camera move, so it reports itself: the session stops
        // saving, exactly as a teleport does.
        manager.suspendForDeveloperUse('character inspection camera');
        const relative = (options.relativeDegrees * Math.PI) / 180;
        // relative = characterYaw - cameraBearing, so presenting a view means
        // placing the camera at (yaw - relative). Derived in
        // `CharacterInspection.yawForView`'s comment.
        const bearing = simulation.currentPose.yawRadians - relative;
        renderer.cameraController.setInspection({
          bearingRadians: bearing,
          ...(options.distanceMetres === undefined
            ? {}
            : { distanceMetres: options.distanceMetres }),
          ...(options.heightMetres === undefined ? {} : { heightMetres: options.heightMetres }),
        });
      },
      goToLocation: async (id: string) => {
        // Dynamically imported: the location table is developer-only and must
        // not reach a production bundle.
        const { INSPECTION_LOCATIONS } = await import('./devtools/CharacterInspection.js');
        const location = INSPECTION_LOCATIONS.find((candidate) => candidate.id === id);
        if (location === undefined) {
          return false;
        }
        manager.suspendForDeveloperUse(`inspection jump to ${id}`);
        simulation.devJumpToStation(location.stationMetres);
        return true;
      },
      characterInspection: () => {
        // Read from what was BUILT rather than recomputed from config, so this
        // cannot disagree with the geometry on screen.
        const metrics = renderer.characterQuadMetrics;
        return {
          source: renderer.characterSourceName,
          inspecting: renderer.cameraController.inspecting,
          haloBaked: renderer.characterHaloIsBaked,
          drawsDuplicateHalo: renderer.drawsDuplicateHalo,
          quadHeightMetres: metrics?.quadHeightMetres ?? null,
          drawnBodyHeightMetres: metrics?.bodyHeightMetres ?? null,
          atlasCount: renderer.characterSpriteDiagnostics.atlasCount,
        };
      },
      setAnimation: (options) => {
        // Rendering-only: `CharacterSpriteConfig` is read by src/rendering/
        // alone, and the structural test fails if core, world or player ever
        // reads it.
        applyConfig({
          ...config,
          visual: {
            ...config.visual,
            characterSprite: {
              ...config.visual.characterSprite,
              ...(options.framesPerSecond === undefined
                ? {}
                : { runFramesPerSecondOverride: options.framesPerSecond }),
              ...(options.paused === undefined ? {} : { animationPaused: options.paused }),
              ...(options.frame === undefined ? {} : { animationFrameOverride: options.frame }),
              ...(options.runThresholdMetresPerSecond === undefined
                ? {}
                : { runThresholdMetresPerSecond: options.runThresholdMetresPerSecond }),
              ...(options.runThresholdHysteresisMetresPerSecond === undefined
                ? {}
                : {
                    runThresholdHysteresisMetresPerSecond:
                      options.runThresholdHysteresisMetresPerSecond,
                  }),
              ...(options.state === undefined ? {} : { forcedState: options.state }),
              ...(options.compositedAura === undefined
                ? {}
                : { compositedAura: options.compositedAura }),
              ...(options.auraFramesPerSecond === undefined
                ? {}
                : { auraFramesPerSecondOverride: options.auraFramesPerSecond }),
              ...(options.apexToleranceMetresPerSecond === undefined
                ? {}
                : { apexToleranceMetresPerSecond: options.apexToleranceMetresPerSecond }),
              ...(options.contactShadowAltitudeFadeMetres === undefined
                ? {}
                : {
                    contactShadowAltitudeFadeMetres: options.contactShadowAltitudeFadeMetres,
                  }),
            },
          },
        });
      },
      animation: () => {
        const sprite = renderer.characterSpriteDiagnostics;
        const player = simulation.state.player;
        return {
          drawnState: sprite.drawnState,
          requestedState: sprite.requestedState,
          substituted: sprite.stateSubstituted,
          frame: sprite.frame,
          frameCount: sprite.frameCount,
          framesPerSecond: sprite.framesPerSecond,
          paused: sprite.paused,
          atlasCount: sprite.atlasCount,
          speedMetresPerSecond: player.speedMetresPerSecond,
          loops: sprite.loops,
          holdingFinalFrame: sprite.holdingFinalFrame,
          auraVisible: sprite.auraVisible,
          auraInstalled: sprite.auraInstalled,
          drawsDuplicateAura: sprite.drawsDuplicateAura,
          compositedAura: config.visual.characterSprite.compositedAura,
          forcedState: config.visual.characterSprite.forcedState,
          // The same expression the sprite and the collision probe use, so
          // the readout cannot disagree with the state that was selected.
          verticalSpeedMetresPerSecond: player.airborneCartesian
            ? player.airVelocityY
            : player.verticalSpeedMetresPerSecond,
          altitudeMetres: player.heightMetres,
          // Horizontal flight speed. `speedMetresPerSecond` is the GROUNDED
          // field and reads zero in flight, and station progress is no use
          // either because powered flight moves through free Cartesian space
          // rather than along the route. This is the only honest measure of
          // how fast flight is actually going.
          flightSpeedMetresPerSecond: Math.hypot(player.airVelocityX, player.airVelocityZ),
          flightAccelerated: player.flightAccelerated,
          atlasId: renderer.activeCharacterAtlasId,
        };
      },
      setSpriteTuning: (options) => {
        // Visual only. `CharacterSpriteConfig` is read by `src/rendering/`
        // alone, and the structural test in `visualIsolation.test.ts` fails if
        // anything in core, world or player ever reads it.
        applyConfig({
          ...config,
          visual: {
            ...config.visual,
            characterSprite: { ...config.visual.characterSprite, ...options },
          },
        });
      },
      installSampleAtlas: async () => {
        const { buildSampleAtlases } = await import('./devtools/SampleAtlas.js');
        renderer.setCharacterAtlases(buildSampleAtlases(config.visual.characterSprite.pixelated));
      },
      drainSaves: () => coordinator.drain(),
      setStamina: (units: number) => {
        // A developer write, like every other: it stops this session saving.
        manager.suspendForDeveloperUse('set stamina directly');
        simulation.state.player.staminaUnits = Math.max(0, Math.min(config.stamina.maximum, units));
      },
      setInfiniteStamina: (enabled: boolean) => {
        // Suspends saving even when switching it OFF: once a session has had
        // infinite stamina, its journey progress is no longer something play
        // could have produced, and turning it off does not undo that.
        manager.suspendForDeveloperUse(
          enabled ? 'infinite stamina enabled' : 'infinite stamina disabled',
        );
        applyConfig({
          ...config,
          stamina: { ...config.stamina, infiniteStamina: enabled },
        });
        if (enabled) {
          // Immediate, so the control takes effect on the current frame rather
          // than on the next simulation step.
          simulation.state.player.staminaUnits = config.stamina.maximum;
        }
      },
      infiniteStamina: () => config.stamina.infiniteStamina,
      snapshot: () => ({
        tick: simulation.state.tick,
        paused: loop.isPaused,
        movementState: simulation.state.player.movementState,
        speedMetresPerSecond: simulation.state.player.speedMetresPerSecond,
        stationMetres: simulation.state.player.stationMetres,
        lateralMetres: simulation.state.player.lateralMetres,
        heightMetres: simulation.state.player.heightMetres,
        grounded: simulation.state.player.grounded,
        routePositionMetres: simulation.state.distances.routePositionMetres,
        actualMovementMetres: simulation.state.distances.actualMovementMetres,
        lifetimeRunningMetres: simulation.state.distances.lifetimeRunningMetres,
        furthestRoutePositionMetres: simulation.state.distances.furthestRoutePositionMetres,
        attemptNumber: simulation.state.attemptNumber,
        fallCount: simulation.state.fallCount,
        resetCount: simulation.resetCount,
        rebaseCount: simulation.floatingOrigin.rebaseCount,
        anchorChunkIndex: simulation.floatingOrigin.anchorChunkIndex,
        totalSteps: loop.stats.totalSteps,
        substeps: simulation.lastSubstepCount,
        inputClearedCount: input.inputClearedCount,
        worldSeed: simulation.route.worldSeed,
        routeLabel: simulation.route.label,
        routeLengthMetres: simulation.route.lengthMetres,
        halfWidthMetres: simulation.route.halfWidthAtStation(simulation.state.player.stationMetres),
        runSpeedMetresPerSecond: config.movement.runSpeedMetresPerSecond,
        cameraLookAheadMetres: renderer.cameraSettings.lookAheadMetres,
        cameraFarPlaneMetres: renderer.cameraSettings.farPlaneMetres,
        spriteDirectionCount: renderer.spriteDiagnostics?.directionCount ?? null,
        // M0.2 additions.
        sectionCount: simulation.world.sections.length,
        sectionIndex: simulation.state.player.sectionIndex,
        airborneCartesian: simulation.state.player.airborneCartesian,
        jumpArmed: simulation.state.player.jumpArmed,
        experienceMetres: simulation.state.progression.experienceMetres,
        attemptExperienceMetres: simulation.state.progression.attemptExperienceMetres,
        eligibleRunningMetres: simulation.state.progression.eligibleRunningMetres,
        maxRunSpeedMetresPerSecond: simulation.state.progression.maxRunSpeedMetresPerSecond,
        // M1.1 additions.
        runTargetMetresPerSecond: simulation.state.player.runTargetMetresPerSecond,
        steeringSensitivity: steeringSensitivityAt(
          simulation.state.player.speedMetresPerSecond,
          config.movement,
        ),
        // M1.2 additions.
        staminaUnits: simulation.state.player.staminaUnits,
        flying: simulation.state.player.flying,
        attemptFailed: simulation.state.player.attemptFailed,
        poweredFlightMetres: simulation.state.distances.poweredFlightMetres,
        flightActivations: simulation.state.distances.flightActivations,
        flightRecoveries: simulation.state.distances.flightRecoveries,
        roadElevationMetres: simulation.roadElevationMetres,
        cloudRelativeAltitudeMetres: simulation.cloudRelativeAltitudeMetres,
        successfulLandings: simulation.state.distances.successfulLandings,
        crossSectionJumps: simulation.state.distances.crossSectionJumps,
        failedJumps: simulation.state.distances.failedJumps,
        bypassedForwardMetres: simulation.state.distances.bypassedForwardMetres,
        bypassedBackwardMetres: simulation.state.distances.bypassedBackwardMetres,
        localPosition: {
          x: simulation.currentPose.x,
          y: simulation.currentPose.y,
          z: simulation.currentPose.z,
        },
      }),
    };
  }

  window.removeEventListener('wheel', onWheel);
  window.addEventListener('beforeunload', () => {
    detachInput();
    renderer.dispose();
  });

  requestAnimationFrame(frame);
}

boot();
