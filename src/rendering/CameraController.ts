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
 * M0.1 adds an optional SPEED-AWARE mode (`camera.speedAware`). When it is on,
 * follow distance, follow height, field of view, look-ahead distance, far
 * plane and smoothing half-life are all derived from the current speed,
 * interpolated in LOG space because the speed range spans four orders of
 * magnitude. When it is off the camera behaves exactly as it did in M0.
 *
 * Two of those choices are counter-intuitive and deliberate:
 *
 *  - the field of view NARROWS as speed rises, rather than widening. At
 *    27,778 m/s the road subtends under a degree at the distance the player
 *    must react to, so pixels-per-degree is the scarce resource. The cost is a
 *    weaker sense of speed, which is why it is a tunable preset.
 *  - the follow distance grows only sub-linearly. Look-ahead has to reach
 *    kilometres, but the camera must stay close enough for the character to
 *    remain more than a few pixels tall.
 *
 * The camera never influences steering: it reads the player pose and the route
 * and writes nothing. `tests/unit/manualSteering.test.ts` asserts that driving
 * a real CameraController between simulation steps leaves the simulation
 * bit-identical.
 */

import { PerspectiveCamera, Vector3 } from 'three';
import type { CameraConfig } from '../config/GameConfig.js';
import type { RenderPose } from '../core/Simulation.js';
import type { Frame, Vector3Like } from '../world/Frames.js';
import { transformPoint } from '../world/Frames.js';

/** Everything the camera derives from the current speed. */
/**
 * Reference height on the character that a depression angle is measured to.
 *
 * Mid-body, 0.875 m for a 1.75 m character. Stated as a constant because
 * "the angle to the character" is ambiguous otherwise — to his feet, his
 * middle and his head differ by several degrees at this distance, and the
 * M1.4-C1 report had to distinguish three of them.
 */
export const DEFAULT_AIM_HEIGHT_METRES = 0.875;

/** A developer-only camera geometry trial (M1.4-C1-V). */
export interface CameraTrial {
  /** Line-of-sight depression toward the character, degrees. */
  readonly depressionDegrees: number;
  /** Horizontal follow distance, metres. */
  readonly distanceMetres: number;
  readonly fieldOfViewDegrees?: number;
  /** Height on the character the angle is measured to. */
  readonly targetHeightMetres: number;
}

export interface CameraSettings {
  readonly followDistanceMetres: number;
  readonly followHeightMetres: number;
  readonly fieldOfViewDegrees: number;
  readonly lookAheadMetres: number;
  readonly farPlaneMetres: number;
  readonly smoothingHalfLifeSeconds: number;
  readonly lookTargetHeightMetres: number;
  readonly lookTargetMaxRiseMetres: number;
  readonly lookTargetMinRiseMetres: number;
  /** 0 at the base speed, 1 at the reference speed. Log-interpolated. */
  readonly speedFraction: number;
}

export class CameraController {
  readonly camera: PerspectiveCamera;
  private config: CameraConfig;
  private lastSettings: CameraSettings;
  /** Developer-only orbit framing; null is the production camera. */
  private inspection: {
    readonly bearingRadians: number;
    readonly distanceMetres?: number;
    readonly heightMetres?: number;
  } | null = null;
  /** Developer-only follow-camera trial; null is the production camera. */
  private trial: CameraTrial | null = null;
  /** Line-of-sight depression measured from the last frame, degrees. */
  private measuredDepression = 0;
  /** The look-ahead blend actually used last frame, for diagnosis. */
  private lastBlend = 0;
  /**
   * Eased 1-is-grounded, 0-is-airborne. Interpolates the look target between
   * its grounded and airborne forms so neither can change in a single frame.
   */
  private groundedFactor = 1;
  /** Linear progress through the grounded transition, eased by smootherstep. */
  private groundedProgress = 1;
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
    this.lastSettings = this.settingsForSpeed(0);
  }

  setConfig(config: CameraConfig): void {
    this.config = config;
    this.camera.near = config.nearPlaneMetres;
    this.camera.updateProjectionMatrix();
  }

  /** The settings used on the most recent update. Developer diagnostic. */
  get settings(): CameraSettings {
    return this.lastSettings;
  }

  /**
   * Derives the camera settings for a speed.
   *
   * Log-space interpolation: `t = 0` at or below the base speed and `t = 1` at
   * or above the reference speed. Linear interpolation would leave the camera
   * on its slow settings for almost the whole useful range, because 11 m/s and
   * 27,778 m/s differ by a factor of 2,500.
   */
  settingsForSpeed(speedMetresPerSecond: number): CameraSettings {
    const config = this.config;
    const lookAhead = Math.min(
      config.maxLookAheadMetres,
      Math.max(
        config.minLookAheadMetres,
        Math.abs(speedMetresPerSecond) *
          config.reactionTimeSeconds *
          config.lookAheadReactionMultiple,
      ),
    );

    if (!config.speedAware) {
      return {
        followDistanceMetres: config.followDistanceMetres,
        followHeightMetres: config.followHeightMetres,
        fieldOfViewDegrees: config.fieldOfViewDegrees,
        lookAheadMetres: config.lookAheadMetres,
        farPlaneMetres: config.farPlaneMetres,
        smoothingHalfLifeSeconds: config.positionSmoothingHalfLifeSeconds,
        lookTargetHeightMetres: config.lookTargetHeightMetres,
        lookTargetMaxRiseMetres: config.lookTargetMaxRiseMetres,
        lookTargetMinRiseMetres: config.lookTargetMinRiseMetres,
        speedFraction: 0,
      };
    }

    const base = Math.max(1, config.speedAwareBaseSpeedMetresPerSecond);
    const reference = Math.max(base * 1.001, config.speedAwareReferenceSpeedMetresPerSecond);
    const speed = Math.max(base, Math.abs(speedMetresPerSecond));
    const t = Math.min(
      1,
      Math.max(0, (Math.log(speed) - Math.log(base)) / (Math.log(reference) - Math.log(base))),
    );

    const followDistance =
      config.followDistanceMetres * (1 + (config.fastFollowDistanceMultiplier - 1) * t);
    const followHeight =
      config.followHeightMetres * (1 + (config.fastFollowHeightMultiplier - 1) * t);
    // The look target's vertical offsets are expressed relative to the follow
    // height, so a 97 m wide road does not get a 1.2 m aim point.
    const heightScale = followHeight / Math.max(1e-3, config.followHeightMetres);

    return {
      followDistanceMetres: followDistance,
      followHeightMetres: followHeight,
      fieldOfViewDegrees:
        config.fieldOfViewDegrees + (config.fastFieldOfViewDegrees - config.fieldOfViewDegrees) * t,
      lookAheadMetres: lookAhead,
      farPlaneMetres: Math.max(config.farPlaneMetres, lookAhead * config.farPlaneLookAheadMultiple),
      smoothingHalfLifeSeconds:
        config.positionSmoothingHalfLifeSeconds +
        (config.fastPositionSmoothingHalfLifeSeconds - config.positionSmoothingHalfLifeSeconds) * t,
      lookTargetHeightMetres: config.lookTargetHeightMetres * heightScale,
      lookTargetMaxRiseMetres: config.lookTargetMaxRiseMetres * heightScale,
      lookTargetMinRiseMetres: config.lookTargetMinRiseMetres * heightScale,
      speedFraction: t,
    };
  }

  /** How far ahead the renderer should sample the centreline for this speed. */
  lookAheadMetresFor(speedMetresPerSecond: number): number {
    return this.settingsForSpeed(speedMetresPerSecond).lookAheadMetres;
  }

  setAspect(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  /**
   * Overrides the field of view directly. Only meaningful when the
   * speed-aware mode is off; otherwise `update` recomputes it every frame.
   */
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
   * @param speedMetresPerSecond  current speed; drives the speed-aware mode
   */
  /**
   * Developer-only inspection framing (M1.4-C1 §9).
   *
   * The production camera sits rigidly behind the character's heading, so the
   * relative angle between heading and camera is ~0 in ordinary play and the
   * front view is UNREACHABLE: turning the character turns the camera with it.
   * That is correct for playing the game and useless for inspecting four
   * directional views, so inspection orbits the camera to a chosen bearing
   * while the character's heading stays put.
   *
   * Null restores the production camera exactly. §6 forbids altering the
   * production camera to accommodate an artistic issue, and this does not: it
   * is a separate mode, reached only from the developer bridge, and it leaves
   * every production camera value untouched.
   *
   * Positioning is unsmoothed while inspecting, so a screenshot is
   * reproducible rather than dependent on when it was taken.
   */
  setInspection(
    inspection: {
      readonly bearingRadians: number;
      readonly distanceMetres?: number;
      readonly heightMetres?: number;
    } | null,
  ): void {
    this.inspection = inspection;
  }

  get inspecting(): boolean {
    return this.inspection !== null;
  }

  /**
   * Developer-only camera trial (M1.4-C1-V §1, §3).
   *
   * Unlike `setInspection`, this keeps the PRODUCTION camera's behaviour —
   * following behind the character's heading, blending the look target toward
   * the look-ahead point, smoothing the position — and changes only its
   * geometry. That is what makes it usable for judging comfort and road
   * visibility while running, which an orbiting, unsmoothed inspection camera
   * cannot answer.
   *
   * `depressionDegrees` is the LINE OF SIGHT to the character, not the
   * camera's elevation: the height is derived from the distance so the angle
   * comes out as asked. Those two differ by about 4° at the shipping geometry,
   * which is exactly the kind of confusion that produced the mismatch this
   * evaluation exists to resolve.
   *
   * Null restores the production camera exactly. Nothing here is persisted and
   * nothing here reaches the simulation.
   */
  setTrial(trial: CameraTrial | null): void {
    this.trial = trial;
  }

  get trialActive(): boolean {
    return this.trial !== null;
  }

  /**
   * The line-of-sight depression actually achieved last frame, degrees.
   *
   * Measured from the camera's real position rather than echoed back from the
   * request, because smoothing, the look-target blend and the road's own grade
   * all move it. A commanded 15° on a 6% descent is not 15°.
   */
  get measuredDepressionDegrees(): number {
    return this.measuredDepression;
  }

  /**
   * The point the camera is aiming at, and the pitch of that aim.
   *
   * Exposed for diagnosis. The look target is deliberately NOT smoothed (see
   * `update`), which makes any discontinuity in it a one-frame jump in where
   * the view points -- invisible to a screenshot and hard to see by eye,
   * because it happens and is over inside about 16 ms.
   */
  get lookDiagnostics(): {
    readonly targetX: number;
    readonly targetY: number;
    readonly targetZ: number;
    readonly pitchDegrees: number;
    readonly lookAheadBlend: number;
  } {
    const dx = this.smoothedTarget.x - this.camera.position.x;
    const dy = this.smoothedTarget.y - this.camera.position.y;
    const dz = this.smoothedTarget.z - this.camera.position.z;
    const horizontal = Math.hypot(dx, dz);
    return {
      targetX: this.smoothedTarget.x,
      targetY: this.smoothedTarget.y,
      targetZ: this.smoothedTarget.z,
      pitchDegrees: horizontal < 1e-9 ? -90 : (Math.atan2(dy, horizontal) * 180) / Math.PI,
      lookAheadBlend: this.lastBlend,
    };
  }

  update(
    pose: RenderPose,
    lookAheadPoint: Vector3Like,
    deltaSeconds: number,
    speedMetresPerSecond: number,
  ): void {
    const base = this.settingsForSpeed(speedMetresPerSecond);
    const trial = this.trial;
    const settings: CameraSettings =
      trial === null
        ? base
        : {
            ...base,
            followDistanceMetres: trial.distanceMetres,
            // height = aim height + distance * tan(depression), so the LINE OF
            // SIGHT to the character's reference point is the requested angle.
            followHeightMetres:
              trial.targetHeightMetres +
              trial.distanceMetres * Math.tan((trial.depressionDegrees * Math.PI) / 180),
            fieldOfViewDegrees: trial.fieldOfViewDegrees ?? base.fieldOfViewDegrees,
          };
    this.lastSettings = settings;

    const inspection = this.inspection;
    if (inspection !== null) {
      if (
        this.camera.fov !== settings.fieldOfViewDegrees ||
        this.camera.far !== settings.farPlaneMetres
      ) {
        this.camera.fov = settings.fieldOfViewDegrees;
        this.camera.far = settings.farPlaneMetres;
        this.camera.updateProjectionMatrix();
      }
      const distance = inspection.distanceMetres ?? settings.followDistanceMetres;
      const height = inspection.heightMetres ?? settings.followHeightMetres;
      // Behind the chosen BEARING rather than behind the character's heading.
      const bearing = inspection.bearingRadians;
      this.smoothedPosition.set(
        pose.x - Math.cos(bearing) * distance,
        pose.y + height,
        pose.z + Math.sin(bearing) * distance,
      );
      // Aim at the character's middle, not at the road ahead: this mode exists
      // to look at the character.
      this.smoothedTarget.set(pose.x, pose.y + this.config.lookTargetHeightMetres, pose.z);
      this.initialised = true;
      this.camera.position.copy(this.smoothedPosition);
      this.camera.lookAt(this.smoothedTarget);
      return;
    }

    if (
      this.camera.fov !== settings.fieldOfViewDegrees ||
      this.camera.far !== settings.farPlaneMetres
    ) {
      this.camera.fov = settings.fieldOfViewDegrees;
      this.camera.far = settings.farPlaneMetres;
      this.camera.updateProjectionMatrix();
    }

    const followDistance = settings.followDistanceMetres;
    const followHeight = settings.followHeightMetres;
    const yaw = pose.yawRadians;
    // VELOCITY FEED-FORWARD.
    //
    // Exponential smoothing toward a moving target settles at a lag of
    // `speed * halfLife / ln 2` behind it, so without this the camera drifts
    // further back the faster the player runs and the character shrinks:
    // MEASURED at 57.5 m behind and 15% of its standing size at 300 m/s,
    // against a nominal 8.4 m. Offsetting the DESIRED position forward by
    // exactly that lag cancels it, so the smoothed position settles at the
    // true follow pose at any constant speed.
    //
    // Deliberately along the HEADING using the authoritative speed, rather
    // than differentiating the pose: a finite-difference velocity would be
    // corrupted by every floating-origin rebase, which translates the pose by
    // kilometres in a single frame.
    //
    // It self-corrects under acceleration rather than needing to be exact:
    // the term shrinks to zero as the player stops, and any mismatch is
    // absorbed by the same smoothing it is compensating.
    // The lag is derived from the DISCRETE recurrence this smoothing actually
    // is, and the derivation took two wrong answers to get right, so it is
    // written out here.
    //
    // Each frame the target advances `v * dt` and then the camera closes a
    // fraction `alpha` of the remaining gap -- in that order, because the pose
    // is updated by the simulation before the camera reads it. So with `L` the
    // lag measured after the update:
    //
    //   L' = (L + v * dt) * (1 - alpha)
    //
    // whose fixed point is `L = v * dt * (1 - alpha) / alpha`.
    //
    // Two plausible-looking forms are WRONG, both measured against a nominal
    // 8.4 m follow distance at 300 m/s:
    //
    //   halfLife / ln 2   (the continuous-time constant) -> 6.1 m, 137% size
    //   dt / alpha        (lag before the update)        -> 4.0 m, 209% size
    //
    // The true coefficient is `dt * (1 - alpha) / alpha`, which measures a
    // constant 0.1647 s of lag per metre per second at the shipped settings --
    // matching the uncompensated camera exactly at every speed tested.
    const smoothingAlpha =
      1 - Math.pow(2, -deltaSeconds / Math.max(1e-4, settings.smoothingHalfLifeSeconds));
    const fraction = Math.min(1, Math.max(0, this.config.velocityFeedForwardFraction));
    const feedForward =
      smoothingAlpha <= 1e-6
        ? 0
        : (Math.max(0, speedMetresPerSecond) * deltaSeconds * (1 - smoothingAlpha) * fraction) /
          smoothingAlpha;

    // Behind the character: minus the forward horizontal direction.
    const desiredX = pose.x - Math.cos(yaw) * (followDistance - feedForward);
    const desiredZ = pose.z + Math.sin(yaw) * (followDistance - feedForward);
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
    // GROUNDEDNESS IS EASED, NOT SWITCHED.
    //
    // This is the fix for a measured camera snap on jump. Both the look-ahead
    // blend and the look-target rise used to change the instant `grounded`
    // flipped, and the look target is deliberately unsmoothed (see below), so
    // the aim moved in a single frame: MEASURED 17.03 degrees of pitch from a
    // standing jump, 8.74 from a 60 m/s run, and 7.83 back on landing. A 17
    // degree step is roughly 31% of the vertical field of view inside one
    // 16 ms frame -- too fast to read as motion, which is why it was reported
    // as a bounce rather than as a pan.
    //
    // Easing a single scalar handles BOTH discontinuities at once, and keeps
    // the two endpoints exactly as they were: 1 is fully grounded, 0 fully
    // airborne.
    // EASED BY LINEAR PROGRESS THROUGH A SMOOTHERSTEP, not exponentially.
    //
    // This started as exponential easing, which fixed the original one-frame
    // snap but has a property that matters here: an exponential's LARGEST
    // increment is its first frame. When the owner moved the camera to a 45
    // degree field of view at 3.5 m -- lower and narrower, so the same world
    // motion subtends a larger angle -- that first-frame increment measured
    // 3.25 degrees of pitch, over the 3 degree per-frame bound.
    //
    // The two requirements genuinely conflict under exponential easing: the
    // blend must collapse FAST once airborne, because the look-ahead point
    // stays on the road the character has left, and a half-life short enough
    // to do that is exactly what makes the first frame abrupt. Lengthening it
    // to 0.14 s brought the landing to 2.06 degrees but left the blend at 19%
    // of its grounded value after 20 frames, against the 6% the airborne
    // framing needs.
    //
    // Smootherstep resolves it rather than trading one off: progress advances
    // LINEARLY and the curve has zero derivative at both ends, so the
    // transition starts gently, finishes gently, and still completes in a
    // bounded time. The rise limits were measured too and are not the lever --
    // they change the step by under 0.2 degrees across their whole range.
    const groundedTarget = pose.grounded ? 1 : 0;
    if (!this.initialised) {
      this.groundedProgress = groundedTarget;
    } else {
      const duration = Math.max(1e-4, this.config.lookTargetTransitionSeconds);
      const step = deltaSeconds / duration;
      this.groundedProgress =
        groundedTarget > this.groundedProgress
          ? Math.min(groundedTarget, this.groundedProgress + step)
          : Math.max(groundedTarget, this.groundedProgress - step);
    }
    // 6t^5 - 15t^4 + 10t^3: zero first AND second derivative at both ends.
    const t = this.groundedProgress;
    this.groundedFactor = t * t * t * (t * (t * 6 - 15) + 10);
    const blend = Math.min(1, Math.max(0, this.config.lookAheadBlend)) * this.groundedFactor;
    this.lastBlend = blend;
    const targetX = pose.x + (lookAheadPoint.x - pose.x) * blend;
    const targetZ = pose.z + (lookAheadPoint.z - pose.z) * blend;

    // The vertical offset of the look target is bounded relative to the
    // character, so that a steep road grade tilts the view without throwing
    // the character out of frame.
    // Eased between the two forms by the same factor, so the rise cannot step
    // either. At factor 1 this is exactly the old grounded expression and at
    // factor 0 exactly the old airborne constant.
    const groundedRise = (lookAheadPoint.y - pose.y) * blend + settings.lookTargetHeightMetres;
    const airborneRise = this.config.airborneLookTargetHeightMetres;
    const rawRise = airborneRise + (groundedRise - airborneRise) * this.groundedFactor;
    const rise = Math.min(
      settings.lookTargetMaxRiseMetres,
      Math.max(settings.lookTargetMinRiseMetres, rawRise),
    );
    const targetY = pose.y + rise;

    if (!this.initialised) {
      this.smoothedPosition.set(desiredX, desiredY, desiredZ);
      this.initialised = true;
    } else {
      const halfLife = Math.max(1e-4, settings.smoothingHalfLifeSeconds);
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

    // Measure what was actually achieved, toward the character's mid-height.
    const aimHeight = this.trial?.targetHeightMetres ?? DEFAULT_AIM_HEIGHT_METRES;
    const horizontal = Math.hypot(this.camera.position.x - pose.x, this.camera.position.z - pose.z);
    const lineOfSightRise = this.camera.position.y - (pose.y + aimHeight);
    this.measuredDepression =
      horizontal < 1e-6 ? 90 : (Math.atan2(lineOfSightRise, horizontal) * 180) / Math.PI;
  }
}
