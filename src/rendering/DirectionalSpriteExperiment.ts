/**
 * M0.1 directional-sprite feasibility experiment.
 *
 * The project owner has indicated that the preferred production direction is
 * animated directional sprites in a 3D environment (Option A in
 * docs/art/CHARACTER_RENDERING_FEASIBILITY.md). This module exists to find out
 * what that actually costs *in the engine*, before any artwork is commissioned.
 *
 * WHAT THIS IS NOT. The texture is drawn procedurally with 2D canvas calls:
 * flat blocks, arrows and direction labels. It is clearly-labelled temporary
 * debug graphics, not artwork, and no part of it should ever ship. Production
 * frames are the art agent's deliverable (R13).
 *
 * WHAT IT DEMONSTRATES
 *  - Y-axis-only billboarding. Full billboarding is wrong here: it would make
 *    the character appear to rotate when the camera rotates.
 *  - Direction selection from the angle between the character's facing and the
 *    camera, quantised to N directions, with the quantisation made visible.
 *  - Feet-anchored pivot, so the sprite stands on the road rather than
 *    intersecting it.
 *  - A separate contact shadow, so grounding does not depend on the sprite.
 *  - A walk/run animation cycle whose rate follows speed, plus distinct
 *    airborne and landing frames.
 *  - Depth behaviour against the road at a shallow camera angle.
 *
 * THE FINDING IT IS DESIGNED TO SURFACE is the quantisation step: the core
 * verb of this game is continuous steering, and a directional sprite sheet is
 * discrete. The direction count is configurable so a human can see where the
 * stepping stops being visible.
 */

import {
  CanvasTexture,
  CircleGeometry,
  Group,
  LinearFilter,
  Mesh,
  MeshBasicMaterial,
  NearestFilter,
  PlaneGeometry,
  type Camera,
} from 'three';
import type { CharacterConfig } from '../config/GameConfig.js';

export type SpriteAnimationState = 'idle' | 'walk' | 'run' | 'airborne' | 'land';

export interface DirectionalSpriteOptions {
  /** Directions around the full circle. 8, 16 or 32 are the realistic choices. */
  readonly directionCount: number;
  /** Frames per animation state. */
  readonly framesPerState: number;
  /** Pixel size of one frame in the debug atlas. */
  readonly framePixels: number;
  /** Nearest-neighbour filtering, to make the quantisation honest. */
  readonly pixelated: boolean;
}

export const DEFAULT_SPRITE_OPTIONS: DirectionalSpriteOptions = {
  directionCount: 16,
  framesPerState: 8,
  framePixels: 64,
  pixelated: false,
};

const STATES: readonly SpriteAnimationState[] = ['idle', 'walk', 'run', 'airborne', 'land'];

const STATE_COLOURS: Readonly<Record<SpriteAnimationState, string>> = {
  idle: '#3f6d9a',
  walk: '#2f8f5b',
  run: '#c7622c',
  airborne: '#8a4fa8',
  land: '#a8a03f',
};

/**
 * Draws the debug atlas: one row per (state, direction), one column per frame.
 *
 * Each cell shows the direction index, an arrow pointing in the sprite's facing
 * direction as seen from the camera, a frame counter, and a bob offset so the
 * animation cycle is visible in motion.
 */
function drawDebugAtlas(options: DirectionalSpriteOptions): HTMLCanvasElement {
  const { directionCount, framesPerState, framePixels } = options;
  const columns = framesPerState;
  const rows = directionCount * STATES.length;
  const canvas = document.createElement('canvas');
  canvas.width = columns * framePixels;
  canvas.height = rows * framePixels;
  const context = canvas.getContext('2d');
  if (context === null) {
    throw new Error('2D canvas context unavailable; cannot build the debug sprite atlas');
  }

  context.clearRect(0, 0, canvas.width, canvas.height);
  context.textAlign = 'center';
  context.textBaseline = 'middle';

  for (let stateIndex = 0; stateIndex < STATES.length; stateIndex += 1) {
    const state = STATES[stateIndex] ?? 'idle';
    for (let direction = 0; direction < directionCount; direction += 1) {
      for (let frame = 0; frame < columns; frame += 1) {
        const row = stateIndex * directionCount + direction;
        const x = frame * framePixels;
        const y = row * framePixels;
        const cx = x + framePixels / 2;
        const cy = y + framePixels / 2;

        // Body: a block whose vertical offset bobs with the frame, so the
        // animation cycle is unmistakable in motion.
        const bob = Math.sin((frame / columns) * Math.PI * 2) * framePixels * 0.06;
        const bodyWidth = framePixels * 0.34;
        const bodyHeight = framePixels * 0.62;
        context.fillStyle = STATE_COLOURS[state];
        context.fillRect(cx - bodyWidth / 2, y + framePixels * 0.3 + bob, bodyWidth, bodyHeight);

        // Head.
        context.fillStyle = '#20150f';
        context.beginPath();
        context.arc(cx, y + framePixels * 0.26 + bob, framePixels * 0.12, 0, Math.PI * 2);
        context.fill();

        // Facing arrow: the direction this cell represents, drawn in the
        // sprite's own 2D plane. Direction 0 is "away from the camera".
        const angle = (direction / directionCount) * Math.PI * 2;
        const arrowLength = framePixels * 0.2;
        context.strokeStyle = '#7fe8ff';
        context.lineWidth = Math.max(1, framePixels * 0.04);
        context.beginPath();
        context.moveTo(cx, cy + framePixels * 0.3);
        context.lineTo(
          cx + Math.sin(angle) * arrowLength,
          cy + framePixels * 0.3 - Math.cos(angle) * arrowLength * 0.55,
        );
        context.stroke();

        // Labels.
        context.fillStyle = '#ffffff';
        context.font = `${Math.round(framePixels * 0.13)}px monospace`;
        context.fillText(`d${direction}`, cx, y + framePixels * 0.1);
        context.font = `${Math.round(framePixels * 0.11)}px monospace`;
        context.fillText(`${state[0] ?? '?'}${frame}`, cx, y + framePixels * 0.94);

        // Cell border, so quantisation jumps are visible.
        context.strokeStyle = 'rgba(255,255,255,0.18)';
        context.lineWidth = 1;
        context.strokeRect(x + 0.5, y + 0.5, framePixels - 1, framePixels - 1);
      }
    }
  }

  return canvas;
}

export interface DirectionalSpriteDiagnostics {
  readonly directionCount: number;
  readonly directionIndex: number;
  /** Degrees between adjacent directions. The quantisation step. */
  readonly quantisationStepDegrees: number;
  /** Signed error between the true facing and the chosen direction, degrees. */
  readonly directionErrorDegrees: number;
  readonly state: SpriteAnimationState;
  readonly frame: number;
  readonly atlasPixels: number;
  readonly atlasFrameCount: number;
}

export class DirectionalSpriteExperiment {
  readonly root = new Group();

  private readonly options: DirectionalSpriteOptions;
  private readonly texture: CanvasTexture;
  private readonly plane: Mesh;
  private readonly shadow: Mesh;
  private animationPhase = 0;
  private diagnostics: DirectionalSpriteDiagnostics;

  constructor(
    character: CharacterConfig,
    options: DirectionalSpriteOptions = DEFAULT_SPRITE_OPTIONS,
  ) {
    this.options = options;

    const canvas = drawDebugAtlas(options);
    this.texture = new CanvasTexture(canvas);
    this.texture.magFilter = options.pixelated ? NearestFilter : LinearFilter;
    this.texture.minFilter = LinearFilter;
    this.texture.generateMipmaps = false;
    this.texture.repeat.set(
      1 / options.framesPerState,
      1 / (options.directionCount * STATES.length),
    );

    // Feet-anchored: the plane's geometry is offset so the pivot is at y = 0.
    const height = character.heightMetres * 1.25;
    const width = height;
    const geometry = new PlaneGeometry(width, height);
    geometry.translate(0, height / 2, 0);
    this.plane = new Mesh(
      geometry,
      new MeshBasicMaterial({
        map: this.texture,
        transparent: true,
        depthWrite: false,
        alphaTest: 0.01,
      }),
    );
    this.plane.name = 'sprite-experiment-billboard';
    this.root.add(this.plane);

    this.shadow = new Mesh(
      new CircleGeometry(character.radiusMetres * 1.5, 20),
      new MeshBasicMaterial({ color: 0x3a1a12, transparent: true, opacity: 0.38 }),
    );
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.name = 'sprite-experiment-shadow';

    this.root.name = 'sprite-experiment';
    this.root.visible = false;
    this.diagnostics = {
      directionCount: options.directionCount,
      directionIndex: 0,
      quantisationStepDegrees: 360 / options.directionCount,
      directionErrorDegrees: 0,
      state: 'idle',
      frame: 0,
      atlasPixels: canvas.width * canvas.height,
      atlasFrameCount: options.framesPerState * options.directionCount * STATES.length,
    };
  }

  get shadowMesh(): Mesh {
    return this.shadow;
  }

  get lastDiagnostics(): DirectionalSpriteDiagnostics {
    return this.diagnostics;
  }

  setVisible(visible: boolean): void {
    this.root.visible = visible;
    this.shadow.visible = visible;
  }

  get visible(): boolean {
    return this.root.visible;
  }

  /**
   * Places and animates the billboard.
   *
   * @param characterYawRadians  world yaw of the character
   * @param speedMetresPerSecond current speed, drives the animation rate
   */
  update(options: {
    readonly position: { x: number; y: number; z: number };
    readonly characterYawRadians: number;
    readonly speedMetresPerSecond: number;
    readonly walkSpeedMetresPerSecond: number;
    readonly grounded: boolean;
    readonly deltaSeconds: number;
    readonly camera: Camera;
  }): void {
    const { position, characterYawRadians, speedMetresPerSecond, grounded, camera } = options;

    this.root.position.set(position.x, position.y, position.z);

    // Y-axis-only billboarding: face the camera in the horizontal plane only.
    const toCameraX = camera.position.x - position.x;
    const toCameraZ = camera.position.z - position.z;
    const cameraYaw = Math.atan2(toCameraX, toCameraZ);
    this.root.rotation.set(0, cameraYaw, 0);

    // Direction selection: the angle between where the character is facing and
    // where the camera is looking from. Direction 0 is "directly away from the
    // camera", which is the dominant view and the frame that must be perfect.
    //
    // The character's forward vector under this frame convention is
    // (cos yaw, 0, -sin yaw).
    const forwardX = Math.cos(characterYawRadians);
    const forwardZ = -Math.sin(characterYawRadians);
    const cameraLength = Math.hypot(toCameraX, toCameraZ) || 1;
    const viewX = -toCameraX / cameraLength;
    const viewZ = -toCameraZ / cameraLength;
    // Signed angle from the view direction to the character's forward.
    const relative = Math.atan2(
      forwardX * viewZ - forwardZ * viewX,
      forwardX * viewX + forwardZ * viewZ,
    );

    const count = this.options.directionCount;
    const normalised = (((relative / (Math.PI * 2)) % 1) + 1) % 1;
    const directionIndex = Math.round(normalised * count) % count;
    const quantisedAngle = (directionIndex / count) * Math.PI * 2;
    const errorRadians = Math.atan2(
      Math.sin(relative - quantisedAngle),
      Math.cos(relative - quantisedAngle),
    );

    // Animation state and rate.
    let state: SpriteAnimationState = 'idle';
    if (!grounded) {
      state = 'airborne';
    } else if (Math.abs(speedMetresPerSecond) > options.walkSpeedMetresPerSecond * 1.05) {
      state = 'run';
    } else if (Math.abs(speedMetresPerSecond) > 0.1) {
      state = 'walk';
    }

    const cyclesPerSecond =
      state === 'run' ? 3.2 : state === 'walk' ? 1.8 : state === 'airborne' ? 0.6 : 0.5;
    this.animationPhase = (this.animationPhase + options.deltaSeconds * cyclesPerSecond) % 1;
    const frame = Math.floor(this.animationPhase * this.options.framesPerState);

    const stateIndex = Math.max(0, STATES.indexOf(state));
    const row = stateIndex * count + directionIndex;
    this.texture.offset.set(
      frame / this.options.framesPerState,
      1 - (row + 1) / (count * STATES.length),
    );

    this.shadow.position.set(position.x, position.y + 0.03, position.z);
    this.shadow.visible = this.root.visible && grounded;

    this.diagnostics = {
      directionCount: count,
      directionIndex,
      quantisationStepDegrees: 360 / count,
      directionErrorDegrees: (errorRadians * 180) / Math.PI,
      state,
      frame,
      atlasPixels: this.diagnostics.atlasPixels,
      atlasFrameCount: this.diagnostics.atlasFrameCount,
    };
  }

  dispose(): void {
    this.plane.geometry.dispose();
    this.shadow.geometry.dispose();
    this.texture.dispose();
  }
}
