/**
 * Shared access to the prototype's read-only debug bridge (`window.__snakeWay`).
 */

import type { Page } from '@playwright/test';

export interface Snapshot {
  tick: number;
  paused: boolean;
  movementState: string;
  speedMetresPerSecond: number;
  stationMetres: number;
  lateralMetres: number;
  heightMetres: number;
  grounded: boolean;
  routePositionMetres: number;
  actualMovementMetres: number;
  lifetimeRunningMetres: number;
  furthestRoutePositionMetres: number;
  attemptNumber: number;
  fallCount: number;
  resetCount: number;
  rebaseCount: number;
  anchorChunkIndex: number;
  totalSteps: number;
  inputClearedCount: number;
  worldSeed: string;
  localPosition: { x: number; y: number; z: number };
  // M0.1 additions.
  substeps: number;
  routeLabel: string;
  routeLengthMetres: number;
  halfWidthMetres: number;
  runSpeedMetresPerSecond: number;
  cameraLookAheadMetres: number;
  cameraFarPlaneMetres: number;
  spriteDirectionCount: number | null;
  // M0.2 additions.
  sectionCount: number;
  sectionIndex: number;
  airborneCartesian: boolean;
  jumpArmed: boolean;
  experienceMetres: number;
  attemptExperienceMetres: number;
  eligibleRunningMetres: number;
  maxRunSpeedMetresPerSecond: number;
  /** M1.1: the player's selected running-speed target; 0 means "use the max". */
  runTargetMetresPerSecond: number;
  /** M1.1: adaptive steering sensitivity at the current speed, 0..1. */
  steeringSensitivity: number;
  successfulLandings: number;
  crossSectionJumps: number;
  failedJumps: number;
  bypassedForwardMetres: number;
  bypassedBackwardMetres: number;
  // M1.2 additions.
  /** Stamina, 0..100 by default. */
  staminaUnits: number;
  /** True while powered flight is active. */
  flying: boolean;
  /** True once the attempt has been finalised as a failure. */
  attemptFailed: boolean;
  poweredFlightMetres: number;
  flightActivations: number;
  flightRecoveries: number;
  /** Absolute road elevation, or null in an authored test world. */
  roadElevationMetres: number | null;
  /** Height above the cloud surface; negative inside it. Null in test worlds. */
  cloudRelativeAltitudeMetres: number | null;
}

/** M1.3: what the persistence layer reports to a test. */
export interface PersistenceSnapshot {
  status: string;
  statusDetail: string;
  revision: number;
  attemptEpoch: number;
  lastSavedAtIso: string | null;
  blocked: boolean;
  developerSuspended: boolean;
  ownership: string;
  storageAvailable: boolean;
  lastSaveBytes: number;
  lastCommitMilliseconds: number;
  commitCount: number;
  menuVisible: boolean;
}

/** M1.4-A: visual state and measured frame timing. */
export interface VisualSnapshot {
  graphicsPreset: string;
  drawCalls: number;
  triangles: number;
  geometries: number;
  textures: number;
  programs: number;
  chunkMeshes: number;
  cloudSheets: number;
  cloudTexturePixels: number;
  cloudTextureBytes: number;
  skyDomeVisible: boolean;
  skyHasOverlay: boolean;
  hasCharacterArtwork: boolean;
  characterAtlasCount: number;
  characterDirectionCount: number;
  characterDirectionIndex: number;
  characterDirectionErrorDegrees: number;
  characterDirectionCoarse: boolean;
  characterDrawnState: string;
  characterRequestedState: string;
  characterStateSubstituted: boolean;
  characterCyclesPerSecond: number;
  assetStatus: string;
  assetFailures: number;
  skyCameraOffsetMetres: number;
  fogNearMetres: number;
  fogFarMetres: number;
  hudVisible: boolean;
  roadTestPattern: boolean;
  frames: number;
  simulationMedianMs: number;
  simulationP95Ms: number;
  renderMedianMs: number;
  renderP95Ms: number;
  frameIntervalMedianMs: number;
  frameIntervalP95Ms: number;
}

declare global {
  interface Window {
    __snakeWay?: {
      snapshot: () => Snapshot;
      isPaused: () => boolean;
      setPaused: (paused: boolean) => void;
      /** M1.2: sets stamina directly, so a test need not run for 16 minutes. */
      setStamina: (units: number) => void;
      /** M1.3: persistence state, read-only. */
      persistence: () => PersistenceSnapshot;
      /** M1.3: awaits every queued write. */
      drainSaves: () => Promise<void>;
      /** M1.4-A: visual state and frame timing. */
      visuals: () => VisualSnapshot;
      setGraphicsPreset: (preset: 'low' | 'medium' | 'high') => void;
      setRoadTestPattern: (enabled: boolean) => void;
      setHudVisible: (visible: boolean) => void;
      installSampleAtlas: () => Promise<void>;
      setCharacterSource: (source: 'production' | 'placeholder' | 'primitive') => Promise<void>;
      inspectCharacter: (
        options: {
          relativeDegrees: number;
          distanceMetres?: number;
          heightMetres?: number;
        } | null,
      ) => void;
      goToLocation: (id: string) => Promise<boolean>;
      characterInspection: () => {
        source: string;
        inspecting: boolean;
        haloBaked: boolean;
        drawsDuplicateHalo: boolean;
        quadHeightMetres: number | null;
        drawnBodyHeightMetres: number | null;
        atlasCount: number;
      };
      setAnimation: (options: {
        framesPerSecond?: number | null;
        paused?: boolean;
        frame?: number | null;
        runThresholdMetresPerSecond?: number;
        runThresholdHysteresisMetresPerSecond?: number;
        // M1.4-C3.
        state?:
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
        compositedAura?: boolean;
        auraFramesPerSecond?: number | null;
        apexToleranceMetresPerSecond?: number;
        contactShadowAltitudeFadeMetres?: number;
      }) => void;
      animation: () => {
        drawnState: string;
        requestedState: string;
        substituted: boolean;
        frame: number;
        frameCount: number;
        framesPerSecond: number;
        paused: boolean;
        atlasCount: number;
        speedMetresPerSecond: number;
        // M1.4-C3.
        loops: boolean;
        holdingFinalFrame: boolean;
        auraVisible: boolean;
        auraInstalled: boolean;
        drawsDuplicateAura: boolean;
        compositedAura: boolean;
        forcedState: string | null;
        verticalSpeedMetresPerSecond: number;
        altitudeMetres: number;
        flightSpeedMetresPerSecond: number;
        flightAccelerated: boolean;
        atlasId: string;
      };
      setSpriteTuning: (options: {
        quadHeightScale?: number;
        verticalOffsetMetres?: number;
        contactShadowScale?: number;
        contactShadowOpacity?: number;
        contactShadowSoftness?: number;
        pixelated?: boolean;
        alphaTest?: number;
      }) => void;
      setExperienceForSpeed: (speedMetresPerSecond: number) => void;
      setCameraTrial: (
        trial: {
          depressionDegrees?: number;
          heightMetres?: number;
          distanceMetres?: number;
          fieldOfViewDegrees?: number;
        } | null,
      ) => void;
      setCameraSpeedAware: (enabled: boolean) => void;
      setCameraResponse: (
        preset: 'shipping' | 'speed-aware' | 'responsive' | 'responsive-30',
      ) => void;
      setRoadMaterials: (options: {
        surfaceTileLengthMetres?: number;
        sideTileLengthMetres?: number;
        sideHeightRepeats?: number | null;
        sideTextureFlipped?: boolean;
        surfaceTextureEnabled?: boolean;
        sideTextureEnabled?: boolean;
        sideWallTopShade?: number;
        sideWallBaseShade?: number;
        anisotropy?: number;
        bodyProfile?: 'rectangular' | 'rounded';
        bodyDepthFraction?: number;
        bodySegments?: number;
        ventralArcFraction?: number;
      }) => void;
      setClouds: (options: {
        useProductionTexture?: boolean;
        tileMetres?: number;
        topOpacity?: number;
        driftMetresPerSecond?: number;
        layerSpacingMetres?: number;
      }) => void;
      clouds: () => {
        textureSource: string;
        tileMetres: number;
        tileGrowth: number;
        layerCount: number;
        topOpacity: number;
        driftMetresPerSecond: number;
        layerRepeatsMetres: number[];
      };
      setLighting: (name: 'production' | 'neutral' | 'balanced') => void;
      roadMaterials: () => {
        surfaceTileLengthMetres: number;
        sideTileLengthMetres: number;
        bodyProfile: string;
        bodyDepthFraction: number;
        bodyDepthMetres: number;
        bodySegments: number;
        ventralArcFraction: number;
        sideTextureFlipped: boolean;
        surfaceSource: string;
        sideSource: string;
        undersideSource: string;
        anisotropyRequested: number;
        anisotropySupported: number;
        anisotropyApplied: number;
        surfaceDividesChunk: boolean;
        sideDividesChunk: boolean;
        chunkLengthMetres: number;
        lighting: string;
      };
      cameraLook: () => {
        pitchDegrees: number;
        lookAheadBlend: number;
        targetY: number;
        grounded: boolean;
        verticalSpeedMetresPerSecond: number;
      };
      cameraTrial: () => {
        active: boolean;
        measuredDepressionDegrees: number;
        followDistanceMetres: number;
        followHeightMetres: number;
        fieldOfViewDegrees: number;
        characterScreenHeightPixels: number | null;
        viewportHeightPixels: number;
      };
      /** M1.4-E05-F §8: named sky palettes. */
      setSkyPalette: (name: 'approved' | 'anime') => void;
      skyPalette: () => {
        zenithColour: number;
        midColour: number;
        lowerColour: number;
        horizonColour: number;
        zenithElevationDegrees: number;
        midElevationDegrees: number;
        lowerElevationDegrees: number;
      };
      /** M1.4-E05-R: the sky dome's output colour-space encoding. */
      setSkyEncodeOutput: (enabled: boolean) => void;
      /** M1.4-D2-O: procedural cloud settings. Developer-only. */
      setProceduralClouds: (options: { enabled?: boolean }) => Promise<void>;
      /** M1.4-E05-D §10: the celestial horizon band. */
      celestialHorizon: () => {
        textureInstalled: boolean;
        compositing: boolean;
        opacity: number;
        centreElevationDegrees: number;
        extentDegrees: number;
        azimuthRepeats: number;
        azimuthOffset: number;
        upperFade: number;
        lowerFade: number;
        flipVertical: boolean;
        textureWidth: number;
        textureHeight: number;
        colourSpace: string;
        wrapS: number;
        wrapT: number;
        mipmaps: boolean;
        anisotropy: number;
      };
      setCelestialHorizon: (options: {
        enabled?: boolean;
        opacity?: number;
        centreElevationDegrees?: number;
        extentDegrees?: number;
        azimuthRepeats?: number;
        azimuthOffset?: number;
        upperFade?: number;
        lowerFade?: number;
        flipVertical?: boolean;
      }) => void;
      /** M1.5 §13: the serpent edge spikes. */
      serpentEdge: () => {
        enabled: boolean;
        spikeHeightMetres: number;
        spikeSpacingMetres: number;
        spikeBaseLengthMetres: number;
        spikeBaseWidthMetres: number;
        baseEmbedMetres: number;
        lipEnabled: boolean;
        lipHeightMetres: number;
        lipWidthMetres: number;
      };
      setSerpentEdge: (options: {
        enabled?: boolean;
        spikeHeightMetres?: number;
        spikeSpacingMetres?: number;
        spikeBaseLengthMetres?: number;
        lipEnabled?: boolean;
        lipHeightMetres?: number;
        lipWidthMetres?: number;
        detailStrideLimit?: number;
      }) => void;
      /** M1.5 §13: Glancing Edge Deflection, with the last measured impact. */
      edgeDeflection: () => {
        enabled: boolean;
        impactAngleThresholdDegrees: number;
        tangentialRetention: number;
        inwardDeflectionRatio: number;
        suppressionSeconds: number;
        maxConsecutiveDeflections: number;
        deflectionsSpent: number;
        suppressionRemainingSeconds: number;
        lastImpact: {
          edge: string;
          impactAngleDegrees: number;
          incomingSpeedMetresPerSecond: number;
          held: boolean;
          impulseApplied: boolean;
          reason: string;
          ticksAgo: number;
        } | null;
      };
      setEdgeDeflection: (options: {
        enabled?: boolean;
        impactAngleThresholdDegrees?: number;
        maxConsecutiveDeflections?: number;
      }) => void;
      /**
       * The live simulation. Used to reach developer navigation, and — for the
       * M1.5 impact matrix — to place the character on a precise approach,
       * which no amount of key-holding can do repeatably.
       */
      simulation: {
        devJumpToStation: (stationMetres: number) => void;
        resetPrototype: () => void;
        /** One fixed step, for driving an exact impact with the loop paused. */
        step: (fixedDeltaSeconds: number) => void;
        state: {
          tick: number;
          player: {
            sectionIndex: number;
            stationMetres: number;
            lateralMetres: number;
            speedMetresPerSecond: number;
            headingOffsetRadians: number;
            grounded: boolean;
          };
        };
        world: {
          routeOf: (sectionIndex: number) => {
            halfWidthAtStation: (stationMetres: number) => number;
          };
        };
      };
      /** M1.5 §18: the renderer, for the edge-spike geometry totals. */
      renderer: {
        edgeSpikeStats: {
          spikeCount: number;
          triangleCount: number;
          vertexCount: number;
          detailedChunks: number;
          chunkCount: number;
          lipSegments: number;
          lipTriangleCount: number;
          lipVertexCount: number;
          lipChunks: number;
        };
      };
      /** The live config, for asserting that visuals cannot change physics. */
      getConfig: () => {
        character: { heightMetres: number; radiusMetres: number };
        route: { roadWidthMetres: number; chunkLengthMetres: number };
        // M1.4-C3 §17 freezes gravity and jump height. Exposed here so a test
        // can assert they are untouched rather than take it on trust.
        movement: {
          gravityMetresPerSecondSquared: number;
          jumpImpulseMetresPerSecond: number;
        };
      };
    };
  }
}

export interface BootOptions {
  /**
   * Leave the main menu open instead of starting a pilgrimage.
   *
   * Only the persistence tests want this: they are ABOUT the menu, so
   * dismissing it would remove their subject. Everything else wants to be in
   * the game.
   */
  readonly keepMenu?: boolean;
}

/**
 * Waits for the game to be ready to control, and starts a pilgrimage.
 *
 * M1.3 added a main menu, so booting no longer means "ready to play": the
 * simulation starts PAUSED behind the menu, which is correct behaviour
 * (section 12) and broke every existing browser test at once -- fifty tests
 * pressed keys at a paused simulation and timed out.
 *
 * Dismissing the menu here, rather than in fifty tests, is the fix that keeps
 * "boot" meaning what those tests have always assumed it means. A fresh
 * pilgrimage is chosen rather than Continue because each Playwright test gets
 * a clean browser context, so there is nothing to continue and a deterministic
 * starting state is what the tests want.
 */
export async function waitForBoot(page: Page, options: BootOptions = {}): Promise<void> {
  await page.waitForFunction(() => window.__snakeWay !== undefined, undefined, {
    timeout: 30_000,
  });
  await page.waitForFunction(() => (window.__snakeWay?.snapshot().tick ?? -1) >= 0, undefined, {
    timeout: 10_000,
  });
  if (options.keepMenu === true) {
    return;
  }
  // The menu appears once persistence has read storage, which is asynchronous,
  // so this waits for it rather than assuming it is already there.
  const newGame = page.getByTestId('menu-new');
  await newGame.waitFor({ state: 'visible', timeout: 20_000 });
  await newGame.click();
  await page.waitForFunction(() => window.__snakeWay?.isPaused() === false, undefined, {
    timeout: 20_000,
  });
}

export async function snapshot(page: Page): Promise<Snapshot> {
  return page.evaluate(() => {
    const bridge = window.__snakeWay;
    if (bridge === undefined) {
      throw new Error('debug bridge missing');
    }
    return bridge.snapshot();
  });
}

/** M1.3: the persistence layer's state. */
export async function persistence(page: Page): Promise<PersistenceSnapshot> {
  return page.evaluate(() => {
    const bridge = window.__snakeWay;
    if (bridge === undefined) {
      throw new Error('debug bridge missing');
    }
    return bridge.persistence();
  });
}

/** M1.3: waits for every queued write to settle. */
export async function drainSaves(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await window.__snakeWay?.drainSaves();
  });
}

/** M1.4-A: the renderer's visual state and measured frame timing. */
export async function visuals(page: Page): Promise<VisualSnapshot> {
  return page.evaluate(() => {
    const bridge = window.__snakeWay;
    if (bridge === undefined) {
      throw new Error('debug bridge missing');
    }
    return bridge.visuals();
  });
}

export function collectConsoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') {
      errors.push(message.text());
    }
  });
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
}
