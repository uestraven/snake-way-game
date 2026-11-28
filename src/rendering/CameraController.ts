/**
 * Third-person follow camera.
 *
 * Rules it obeys:
 *  - it never influences steering; it reads the player pose and nothing else;
 *  - its position is exponentially smoothed with a half-life, so the smoothing
 *    rate is frame-rate independent;
 *  - the look target is placed on the route centreline AHEAD of the player, so
 *    upcoming curves are visible without the camera auto-steering the
 *    character;
 *  - when the anchor chunk changes, the smoothed state is transformed by the
 *    exact rebase transform rather than snapped, so a rebase is invisible.
 *
 * Open risk, recorded rather than solved: these settings were tuned at walking
 * and prototype running speed (4-11 m/s). They are very unlikely to remain
 * comfortable at the speeds the million-kilometre route implies. See
 * docs/architecture/WORLD_SCALE_FEASIBILITY.md.
 */

import { PerspectiveCamera, Vector3 } from 'three';
import type { CameraConfig } from '../config/GameConfig.js';
import type { RenderPose } from '../core/Simulation.js';
import type { Frame, Vector3Like } from '../world/Frames.js';
import { transformPoint } from '../world/Frames.js';

export class CameraController {
  readonly camera: PerspectiveCamera;
  private readonly config: CameraConfig;
  private readonly smoothedPosition = new Vector3();
  private readonly smoothedTarget = new Vector3();
  private initialised = false;

  constructor(config: CameraConfig, aspect: number) {
    this.config = config;
    this.camera = new PerspectiveCamera(
      config.fieldOfViewDegrees,
      aspect,
      config.nearPlaneMetres,
      config.farPlaneMetres,
    );
  }

  setAspect(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  setFieldOfView(degrees: number): void {
    this.camera.fov = degrees;
    this.camera.updateProjectionMatrix();
  }

  /**
   * Carries smoothed state across a floating-origin rebase, exactly.
   *
   * Only the position needs carrying; the look target is recomputed from the
   * player pose every frame and is therefore already in the new frame.
   */
  applyRebaseTransform(frame: Frame): void {
    if (!this.initialised) {
      return;
    }
    const position = transformPoint(frame, this.smoothedPosition);
    this.smoothedPosition.set(position.x, position.y, position.z);
  }

  /** Forces the camera to its ideal pose on the next update. */
  requestSnap(): void {
    this.initialised = false;
  }

  /**
   * @param pose            interpolated player pose, anchor-local
   * @param lookAheadPoint  centreline point ahead of the player, anchor-local
   * @param followDistance  current configured follow distance, metres
   * @param followHeight    current configured follow height, metres
   */
  update(
    pose: RenderPose,
    lookAheadPoint: Vector3Like,
    deltaSeconds: number,
    followDistance: number,
    followHeight: number,
  ): void {
    const yaw = pose.yawRadians;
    // Behind the character: minus the forward horizontal direction.
    const desiredX = pose.x - Math.cos(yaw) * followDistance;
    const desiredZ = pose.z + Math.sin(yaw) * followDistance;
    const desiredY = pose.y + followHeight;

    // The look target is blended between the player and the look-ahead point.
    // Aiming straight at a distant look-ahead point flattens the camera's
    // depression angle, and a flat depression angle turns the road into an
    // unreadable wall: the edges stop being visible because the surface is
    // seen almost edge-on. Blending keeps the horizon in frame while still
    // giving the camera a reason to turn into a curve early.
    // While airborne the look-ahead point is useless: it stays on the road the
    // character just left, which is both far above and (after any lateral
    // drift) well off to one side, so aiming at it swings the camera away from
    // the character entirely. Falling therefore aims straight at the
    // character.
    const blend = pose.grounded ? Math.min(1, Math.max(0, this.config.lookAheadBlend)) : 0;
    const targetX = pose.x + (lookAheadPoint.x - pose.x) * blend;
    const targetZ = pose.z + (lookAheadPoint.z - pose.z) * blend;

    // The vertical offset of the look target is bounded relative to the
    // character, so that a steep road grade tilts the view without throwing
    // the character out of frame.
    const rawRise = pose.grounded
      ? (lookAheadPoint.y - pose.y) * blend + this.config.lookTargetHeightMetres
      : this.config.airborneLookTargetHeightMetres;
    const rise = Math.min(
      this.config.lookTargetMaxRiseMetres,
      Math.max(this.config.lookTargetMinRiseMetres, rawRise),
    );
    const targetY = pose.y + rise;

    if (!this.initialised) {
      this.smoothedPosition.set(desiredX, desiredY, desiredZ);
      this.initialised = true;
    } else {
      const halfLife = Math.max(1e-4, this.config.positionSmoothingHalfLifeSeconds);
      const alpha = 1 - Math.pow(2, -deltaSeconds / halfLife);
      this.smoothedPosition.x += (desiredX - this.smoothedPosition.x) * alpha;
      this.smoothedPosition.y += (desiredY - this.smoothedPosition.y) * alpha;
      this.smoothedPosition.z += (desiredZ - this.smoothedPosition.z) * alpha;
    }

    // The look target is NOT smoothed.
    //
    // Smoothing the camera position gives the softness; smoothing the target
    // as well costs the character. Exponential smoothing lags a moving subject
    // by roughly speed * halfLife / ln 2, so during a fall at 45 m/s both the
    // camera and the target trail about 8 m above the character while the
    // character does not — and the character leaves the bottom of the frame
    // entirely. Aiming at the live target keeps it in shot.
    this.smoothedTarget.set(targetX, targetY, targetZ);

    this.camera.position.copy(this.smoothedPosition);
    this.camera.lookAt(this.smoothedTarget);
  }
}
