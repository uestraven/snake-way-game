/**
 * Rendering. Reads simulation state; never writes it.
 *
 * Coordinate contract: every object in the scene is positioned in
 * ANCHOR-CHUNK-LOCAL metres. The anchor is owned by the simulation's floating
 * origin. Chunk meshes are rebuilt only when they enter the window; their
 * transforms are refreshed every frame from `Route.chunkFrameRelativeTo`, so a
 * rebase requires no special handling beyond carrying the camera's smoothed
 * state across it.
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
  MeshStandardMaterial,
  PlaneGeometry,
  Scene,
  WebGLRenderer,
  type Line,
  type LineSegments,
} from 'three';
import type { GameConfig } from '../config/GameConfig.js';
import type { Simulation } from '../core/Simulation.js';
import { lateralDirection, type Vector3Like } from '../world/Frames.js';
import { CameraController, type CameraSettings } from './CameraController.js';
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
import { createPlayerView, type PlayerViewParts } from './PlayerView.js';
import { createRoadMaterial, createRoadMesh } from './RoadMeshBuilder.js';

interface ChunkVisual {
  readonly group: Group;
  readonly road: Mesh;
  readonly centreline: Line;
  readonly collision: LineSegments;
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
}

/**
 * Closest the fog's far plane ever gets inside cloud, metres.
 *
 * The road is 11 m wide and the camera sits about 8 m behind and 6 m above the
 * character, so 140 m of visibility still shows tens of metres of road ahead
 * and both of its edges. Section 8 requires cloud-covered sections to stay
 * fairly navigable, and a fog that closed to a few metres would be a blindfold
 * rather than weather.
 */
const CLOUD_MINIMUM_VISIBILITY_METRES = 140;

export class Renderer {
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();
  readonly cameraController: CameraController;

  private readonly simulation: Simulation;
  private config: GameConfig;
  private readonly roadMaterial = createRoadMaterial();
  private readonly centrelineMaterial = createCentrelineMaterial();
  private readonly collisionMaterial = createCollisionMaterial();
  /** Keyed "section:chunk", because a world may have several sections. */
  private readonly chunkVisuals = new Map<string, ChunkVisual>();
  private readonly jumpShadow: Mesh;
  private readonly player: PlayerViewParts;
  private readonly cloudPlane: Mesh;
  /** Colours reused each frame so the cloud fog allocates nothing. */
  private readonly cloudInteriorColour: Color;
  private readonly cloudFogColour: Color;
  private spriteExperiment: DirectionalSpriteExperiment | null = null;
  private showCentreline = false;
  private showCollision = false;
  /**
   * Identity of the route the current chunk visuals were built from. The
   * developer speed fixtures replace the route wholesale, and chunk visuals
   * are keyed by chunk index, so stale meshes must be discarded.
   */
  private visualsWorld: unknown = null;

  constructor(canvas: HTMLCanvasElement, simulation: Simulation, config: GameConfig) {
    this.simulation = simulation;
    this.config = config;

    this.renderer = new WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
      // The speed-aware camera pushes the far plane to tens of kilometres
      // while the near plane stays sub-metre, which is a depth range a 24-bit
      // buffer cannot resolve linearly. A logarithmic depth buffer is the
      // cheapest fix and costs a little fragment-shader work.
      logarithmicDepthBuffer: true,
    });
    this.renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio ?? 1, 2));

    const presentation = config.presentation;
    this.scene.background = new Color(presentation.skyColour);
    this.scene.fog = new Fog(
      presentation.skyColour,
      presentation.fogNearMetres,
      presentation.fogFarMetres,
    );

    this.scene.add(new HemisphereLight(presentation.skyColour, presentation.cloudColour, 1.6));
    this.scene.add(new AmbientLight(0xffffff, 0.25));
    const sun = new DirectionalLight(0xfff3d6, 1.9);
    sun.position.set(220, 400, -160);
    this.scene.add(sun);

    this.cloudInteriorColour = new Color(presentation.cloudColour);
    this.cloudFogColour = new Color(presentation.skyColour);

    this.cloudPlane = new Mesh(
      new PlaneGeometry(
        presentation.cloudPlaneHalfExtentMetres * 2,
        presentation.cloudPlaneHalfExtentMetres * 2,
      ),
      new MeshStandardMaterial({ color: presentation.cloudColour, roughness: 1 }),
    );
    this.cloudPlane.rotation.x = -Math.PI / 2;
    this.cloudPlane.name = 'cloud-layer';
    this.scene.add(this.cloudPlane);

    this.player = createPlayerView(config.character);
    this.scene.add(this.player.root);
    this.scene.add(this.player.groundShadow);

    // Projected jump shadow. While airborne the character's own contact
    // shadow is hidden, so this marks the point directly below it on whatever
    // surface is beneath — which is what makes jump height and landing
    // accuracy readable at all (M0.2 §11).
    this.jumpShadow = new Mesh(
      new CircleGeometry(config.character.radiusMetres * 2.1, 24),
      new MeshBasicMaterial({ color: 0x1d0d08, transparent: true, opacity: 0.45 }),
    );
    this.jumpShadow.rotation.x = -Math.PI / 2;
    this.jumpShadow.name = 'jump-projected-shadow';
    this.jumpShadow.visible = false;
    this.scene.add(this.jumpShadow);

    const size = this.canvasSize();
    this.cameraController = new CameraController(config.camera, size.width / size.height);
    this.resize();
  }

  /**
   * Enables or disables the M0.1 directional-sprite experiment.
   *
   * Developer-only. When enabled, the primitive placeholder is hidden and a
   * billboarded debug atlas is drawn instead. Returns the diagnostics object
   * so the caller can report the quantisation step.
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
    this.player.root.visible = !enabled;
    this.player.groundShadow.visible = !enabled;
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
    return {
      drawCalls: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles,
      chunkVisualCount: this.chunkVisuals.size,
    };
  }

  setConfig(config: GameConfig): void {
    this.config = config;
    this.cameraController.setConfig(config.camera);
    if (!config.camera.speedAware) {
      this.cameraController.setFieldOfView(config.camera.fieldOfViewDegrees);
    }
    this.applyPresentation(config);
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
   * Section 8 requires road edges to stay readable in cloud, so the closest
   * the far plane ever gets is bounded well beyond the road's width -- the
   * player can always see the edge they are about to run off.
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
    this.scene.background = this.cloudFogColour;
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
    const material = this.cloudPlane.material;
    if (material instanceof MeshStandardMaterial) {
      material.color = new Color(presentation.cloudColour);
    }
    this.cloudPlane.geometry.dispose();
    this.cloudPlane.geometry = new PlaneGeometry(
      presentation.cloudPlaneHalfExtentMetres * 2,
      presentation.cloudPlaneHalfExtentMetres * 2,
    );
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
        let visual = this.chunkVisuals.get(key);
        if (visual === undefined) {
          const chunk = route.getChunk(index);
          const halfWidth = route.halfWidthAtStation(index * route.config.chunkLengthMetres);
          const group = new Group();
          group.name = `chunk-${key}`;
          const road = createRoadMesh(
            chunk,
            {
              halfWidthMetres: halfWidth,
              thicknessMetres: Math.max(this.config.route.roadThicknessMetres, halfWidth * 0.18),
              sampleStride: this.config.render.meshSampleStride,
              presentation: this.config.presentation,
            },
            this.roadMaterial,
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
          visual = { group, road, centreline, collision };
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

  render(interpolationAlpha: number, frameDeltaSeconds: number): void {
    for (const frame of this.simulation.drainRebaseTransforms()) {
      this.cameraController.applyRebaseTransform(frame);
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

    this.player.root.position.set(x, y, z);
    this.player.root.rotation.set(0, yaw, 0);
    const spriteActive = this.spriteExperiment?.visible === true;
    this.player.root.visible = !spriteActive;

    // Ground shadow sits on the road surface directly beneath the character.
    const playerState = this.simulation.state.player;
    const world = this.simulation.world;
    const route = this.simulation.route;
    const anchor = this.simulation.anchor;
    const beneath = world.sampleAtStation(
      playerState.sectionIndex,
      playerState.stationMetres,
      anchor,
    );
    const lateral = lateralDirection(beneath.yawRadians);
    const grounded = playerState.grounded;
    this.player.groundShadow.position.set(
      beneath.position.x + lateral.x * playerState.lateralMetres,
      beneath.position.y + 0.03,
      beneath.position.z + lateral.z * playerState.lateralMetres,
    );
    this.player.groundShadow.visible =
      !spriteActive &&
      grounded &&
      Math.abs(playerState.lateralMetres) <= route.halfWidthAtStation(playerState.stationMetres);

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
    const lookAheadSample = world.sampleAtStation(
      playerState.sectionIndex,
      playerState.stationMetres + this.cameraController.lookAheadMetresFor(speed),
      anchor,
    );
    const lookAheadPoint: Vector3Like = lookAheadSample.position;

    this.cameraController.update(
      { ...current, x, y, z, yawRadians: yaw },
      lookAheadPoint,
      frameDeltaSeconds,
      speed,
    );

    // ---- the cloud surface (M1.2 section 8) --------------------------------
    //
    // On the generated route the cloud top sits at a FIXED ABSOLUTE ELEVATION,
    // so the road passes above and below it. Placing it at a fixed offset
    // below the road -- which is what this did until M1.2 -- made the clouds
    // follow the player, so the road could never dip beneath them.
    //
    // The plane is still positioned in anchor-frame coordinates, so the
    // absolute elevation is converted by DIFFERENCE: the road under the player
    // is at `beneath.position.y` in this frame and at `roadElevation` in
    // absolute terms, so the cloud surface is that far from the road.
    const roadElevation = this.simulation.roadElevationMetres;
    const cloudPlaneY =
      roadElevation === null
        ? beneath.position.y + this.config.presentation.cloudLayerOffsetMetres
        : beneath.position.y +
          (this.config.presentation.cloudSurfaceElevationMetres - roadElevation);
    this.cloudPlane.position.set(
      this.cameraController.camera.position.x,
      cloudPlaneY,
      this.cameraController.camera.position.z,
    );

    // Fog thickens with depth below the cloud surface rather than switching
    // on, so visibility transitions are gradual (section 8) and the road's
    // edges stay readable -- which is what makes a cloud-covered section fair
    // to navigate rather than a blindfold.
    this.updateCloudFog(this.cameraController.camera.position.y - cloudPlaneY);

    // After the camera update, so the billboard faces the camera's current
    // position rather than last frame's.
    if (this.spriteExperiment !== null && spriteActive) {
      this.spriteExperiment.update({
        position: { x, y, z },
        characterYawRadians: yaw,
        speedMetresPerSecond: playerState.speedMetresPerSecond,
        walkSpeedMetresPerSecond: this.config.movement.walkSpeedMetresPerSecond,
        grounded: playerState.grounded,
        deltaSeconds: frameDeltaSeconds,
        camera: this.cameraController.camera,
      });
    }

    this.renderer.render(this.scene, this.cameraController.camera);
  }

  dispose(): void {
    this.invalidateChunks();
    this.spriteExperiment?.dispose();
    this.roadMaterial.dispose();
    this.centrelineMaterial.dispose();
    this.collisionMaterial.dispose();
    this.renderer.dispose();
  }
}
