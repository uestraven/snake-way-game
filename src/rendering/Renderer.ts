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
  Color,
  DirectionalLight,
  Fog,
  Group,
  HemisphereLight,
  Mesh,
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

export class Renderer {
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();
  readonly cameraController: CameraController;

  private readonly simulation: Simulation;
  private config: GameConfig;
  private readonly roadMaterial = createRoadMaterial();
  private readonly centrelineMaterial = createCentrelineMaterial();
  private readonly collisionMaterial = createCollisionMaterial();
  private readonly chunkVisuals = new Map<number, ChunkVisual>();
  private readonly player: PlayerViewParts;
  private readonly cloudPlane: Mesh;
  private spriteExperiment: DirectionalSpriteExperiment | null = null;
  private showCentreline = false;
  private showCollision = false;
  /**
   * Identity of the route the current chunk visuals were built from. The
   * developer speed fixtures replace the route wholesale, and chunk visuals
   * are keyed by chunk index, so stale meshes must be discarded.
   */
  private visualsRoute: unknown = null;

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
    const route = this.simulation.route;
    if (route !== this.visualsRoute) {
      this.invalidateChunks();
      this.visualsRoute = route;
    }
    const anchor = this.simulation.floatingOrigin.anchorChunkIndex;
    const first = route.clampChunkIndex(anchor - this.config.render.chunksBehind);
    const last = route.clampChunkIndex(anchor + this.config.render.chunksAhead);

    for (const [index, visual] of this.chunkVisuals) {
      if (index < first || index > last) {
        this.scene.remove(visual.group);
        this.disposeVisual(visual);
        this.chunkVisuals.delete(index);
      }
    }

    for (let index = first; index <= last; index += 1) {
      let visual = this.chunkVisuals.get(index);
      if (visual === undefined) {
        const chunk = route.getChunk(index);
        const halfWidth = route.halfWidthAtStation(index * route.config.chunkLengthMetres);
        const group = new Group();
        group.name = `chunk-${index}`;
        const road = createRoadMesh(
          chunk,
          {
            halfWidthMetres: halfWidth,
            thicknessMetres: this.config.route.roadThicknessMetres,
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
        this.chunkVisuals.set(index, visual);
      }

      const frame = route.chunkFrameRelativeTo(index, anchor);
      visual.group.position.set(frame.x, frame.y, frame.z);
      visual.group.rotation.set(0, frame.yawRadians, 0);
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
    const route = this.simulation.route;
    const anchor = this.simulation.floatingOrigin.anchorChunkIndex;
    const beneath = route.sampleAtStation(playerState.stationMetres, anchor);
    const lateral = lateralDirection(beneath.yawRadians);
    this.player.groundShadow.position.set(
      beneath.position.x + lateral.x * playerState.lateralMetres,
      beneath.position.y + 0.03,
      beneath.position.z + lateral.z * playerState.lateralMetres,
    );
    this.player.groundShadow.visible =
      !spriteActive &&
      Math.abs(playerState.lateralMetres) <= route.halfWidthAtStation(playerState.stationMetres);

    const speed = Math.abs(playerState.speedMetresPerSecond);
    const lookAheadSample = route.sampleAtStation(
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

    this.cloudPlane.position.set(
      this.cameraController.camera.position.x,
      beneath.position.y + this.config.presentation.cloudLayerOffsetMetres,
      this.cameraController.camera.position.z,
    );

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
