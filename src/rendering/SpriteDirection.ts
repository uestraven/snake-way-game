/**
 * Directional sprite selection and animation state (M1.4-A sections 10, 12).
 *
 * Pure arithmetic, no `three` and no DOM, because this is where the character
 * pipeline's real decisions live and they need testing without a browser.
 *
 * ## Why this is separate from the M0.1 experiment
 *
 * `DirectionalSpriteExperiment` is developer-only debug graphics that assumes a
 * COMPLETE atlas: every direction, every state, drawn procedurally. Section 10
 * requires the opposite of that assumption — "the first production integration
 * must support a smaller art sample without requiring a complete atlas" — so
 * selection has to answer a different question: given the directions that
 * actually exist, which one is nearest, and how wrong is it?
 *
 * Reporting how wrong it is matters. With four directional views the worst-case
 * error is 45°, which will look wrong, and the honest thing is for the HUD to
 * say so during the sample integration rather than for the game to quietly
 * present a character facing the wrong way.
 */

/**
 * Re-exported from the config module, which is where the union is declared.
 *
 * It lives there because `CharacterSpriteConfig.forcedState` is typed by it,
 * and the dependency arrow only runs one way: rendering may import config,
 * config may never import rendering. Everything that used to import this type
 * from here still can.
 */
export type { CharacterAnimationState } from '../config/GameConfig.js';
import type { CharacterAnimationState } from '../config/GameConfig.js';

/** Direction 0 is "facing directly away from the camera" — the dominant view. */
export interface DirectionChoice {
  /** Index into the directions the atlas actually provides. */
  readonly index: number;
  /** The direction's own angle, radians, measured as described above. */
  readonly angleRadians: number;
  /** Signed error between the true relative facing and the chosen direction. */
  readonly errorRadians: number;
}

/**
 * The relative facing angle: where the character is pointing, as seen from the
 * camera.
 *
 * Zero means facing directly away from the camera (the back view). Positive
 * follows the same sense as yaw, so the left/right convention agrees with
 * `Frames.ts` — increasing yaw is a LEFT turn, and a sprite set whose
 * directions were ordered the other way would have the character lean into the
 * wrong turn. That is a silent, plausible-looking defect, so the ordering is
 * fixed here and stated in the asset specification.
 */
export function relativeFacingRadians(
  characterYawRadians: number,
  cameraToCharacterX: number,
  cameraToCharacterZ: number,
): number {
  const length = Math.hypot(cameraToCharacterX, cameraToCharacterZ);
  if (length === 0) {
    return 0;
  }
  const viewX = cameraToCharacterX / length;
  const viewZ = cameraToCharacterZ / length;
  // The character's forward vector under the project's frame convention.
  const forwardX = Math.cos(characterYawRadians);
  const forwardZ = -Math.sin(characterYawRadians);
  return Math.atan2(forwardX * viewZ - forwardZ * viewX, forwardX * viewX + forwardZ * viewZ);
}

/** Wraps an angle to (-π, π]. */
export function wrapSigned(angleRadians: number): number {
  return Math.atan2(Math.sin(angleRadians), Math.cos(angleRadians));
}

/**
 * Chooses the nearest available direction.
 *
 * `availableAngles` are the directions the atlas supplies, in radians, and need
 * not be evenly spaced — which is the point. A sample package of four views
 * (back, two three-quarter views, front) is not an eighth of a sixteen-view
 * atlas, and selection must not pretend the missing twelve exist.
 */
export function chooseDirection(
  relativeRadians: number,
  availableAngles: readonly number[],
): DirectionChoice {
  if (availableAngles.length === 0) {
    throw new Error('a sprite atlas must declare at least one direction');
  }
  let bestIndex = 0;
  let bestAngle = availableAngles[0] ?? 0;
  let bestError = Number.POSITIVE_INFINITY;
  for (let index = 0; index < availableAngles.length; index += 1) {
    const angle = availableAngles[index] ?? 0;
    const error = wrapSigned(relativeRadians - angle);
    if (Math.abs(error) < Math.abs(bestError)) {
      bestIndex = index;
      bestAngle = angle;
      bestError = error;
    }
  }
  return { index: bestIndex, angleRadians: bestAngle, errorRadians: bestError };
}

/** Evenly spaced directions, the layout a complete atlas uses. */
export function evenlySpacedDirections(count: number): readonly number[] {
  if (!Number.isInteger(count) || count < 1) {
    throw new Error(`direction count must be a positive integer, got ${count}`);
  }
  const angles: number[] = [];
  for (let index = 0; index < count; index += 1) {
    angles.push(wrapSigned((index / count) * Math.PI * 2));
  }
  return angles;
}

export interface MovementSnapshot {
  readonly speedMetresPerSecond: number;
  readonly grounded: boolean;
  readonly flying: boolean;
  readonly braking: boolean;
  /** Seconds since the character last touched down; drives the landing pose. */
  readonly secondsSinceLanding: number;
  readonly walkSpeedMetresPerSecond: number;
  /**
   * Authoritative vertical velocity, metres per second, positive upward.
   *
   * Read from the simulation, never from the renderer's own frame-to-frame
   * difference: §10 forbids altering simulation velocity to simplify
   * animation selection, and a rendering-derived estimate would be a second,
   * disagreeing source of truth for which way the character is moving.
   */
  readonly verticalSpeedMetresPerSecond: number;
  /**
   * Whether powered flight is in its accelerated mode.
   *
   * No authoritative accelerated-flight state exists in the simulation yet --
   * M1.4-C3 §9 defers that mechanic to M2 -- so in ordinary gameplay this is
   * always false and A07 is unreachable. It is wired so the developer preview
   * can drive it and so the state machine is ready when M2 adds the mechanic.
   */
  readonly flightAccelerated: boolean;
}

export interface AnimationStateConfig {
  /** How long the landing pose is held after touchdown, seconds. */
  readonly landingHoldSeconds: number;
  /** Speed below which the character reads as standing still, m/s. */
  readonly idleSpeedMetresPerSecond: number;
  /** Speed at or above which the character is running (M1.4-C2 §7). */
  readonly runThresholdMetresPerSecond: number;
  readonly runThresholdHysteresisMetresPerSecond: number;
  /** The previous frame's answer, for the hysteresis band. */
  readonly wasRunning: boolean;
  /**
   * Dead band around zero vertical velocity, metres per second.
   *
   * §10 requires that transitions not flicker near the jump apex and asks for
   * "a small rendering-only transition tolerance". At the apex the vertical
   * velocity passes through zero, and without a dead band the sign flips back
   * and forth across it for a few frames as gravity and the integrator
   * interact -- which would alternate the ascent and descent poses visibly.
   *
   * Inside the band the previous airborne choice is held, which is also
   * exactly the behaviour §5 wants: the ascent's final tucked frame stays on
   * screen through the apex.
   */
  readonly apexToleranceMetresPerSecond: number;
  /** The previous frame's airborne answer, for the apex dead band. */
  readonly wasAscending: boolean;
}

/**
 * Ascending or descending, with a dead band at the apex (M1.4-C3 §10).
 *
 * Above `+tolerance` he is rising, below `−tolerance` he is falling, and
 * inside the band the previous answer is held. Holding rather than defaulting
 * is what prevents the flicker: at the apex the vertical velocity crosses zero
 * and lingers near it for several frames, so a bare sign test alternates.
 *
 * Exported because the apex is the one transition §11 and §16 single out, and
 * it is far easier to test this rule directly than to drive a whole jump.
 */
export function chooseAirborneState(
  verticalSpeedMetresPerSecond: number,
  wasAscending: boolean,
  apexToleranceMetresPerSecond: number,
): 'ascend' | 'descend' {
  const tolerance = Math.max(0, apexToleranceMetresPerSecond);
  if (verticalSpeedMetresPerSecond > tolerance) {
    return 'ascend';
  }
  if (verticalSpeedMetresPerSecond < -tolerance) {
    return 'descend';
  }
  return wasAscending ? 'ascend' : 'descend';
}

/**
 * Picks the animation state.
 *
 * Order matters and is deliberate: flight outranks airborne (both are off the
 * ground, but flight is a different pose), airborne outranks everything
 * grounded, and braking outranks running because the brake is the pose the
 * player most needs to see confirmed — M1.2's owner feedback was that
 * deceleration was hard to judge.
 */
export function chooseAnimationState(
  movement: MovementSnapshot,
  config: AnimationStateConfig,
): CharacterAnimationState {
  // §10 priority order, highest first: accelerated flight, flight, ascending,
  // descending, running, idle.
  if (movement.flying) {
    return movement.flightAccelerated ? 'flight-accelerated' : 'flight';
  }
  if (!movement.grounded) {
    return chooseAirborneState(
      movement.verticalSpeedMetresPerSecond,
      config.wasAscending,
      config.apexToleranceMetresPerSecond,
    );
  }
  if (movement.secondsSinceLanding < config.landingHoldSeconds) {
    return 'land';
  }
  const speed = Math.abs(movement.speedMetresPerSecond);
  if (movement.braking && speed > config.idleSpeedMetresPerSecond) {
    return 'brake';
  }
  if (speed <= config.idleSpeedMetresPerSecond) {
    return 'idle';
  }
  // Hysteresis, so braking does not flicker between walk and run as it crosses
  // the threshold (M1.4-C2 §7).
  if (
    isRunning(
      speed,
      config.wasRunning,
      config.runThresholdMetresPerSecond,
      config.runThresholdHysteresisMetresPerSecond,
    )
  ) {
    return 'run';
  }
  return 'walk';
}

/**
 * Frames per second for the run cycle at a given speed (M1.4-C2 §6).
 *
 * Linear interpolation between the anchors, clamped at both ends. Clamped
 * rather than extrapolated: below the first anchor the character is walking
 * and the cadence should not keep falling toward zero, and above the last one
 * there is no faster running in the game.
 */
export function runFramesPerSecond(
  speedMetresPerSecond: number,
  anchors: readonly { readonly speedMetresPerSecond: number; readonly framesPerSecond: number }[],
): number {
  if (anchors.length === 0) {
    return 0;
  }
  const speed = Math.abs(speedMetresPerSecond);
  const first = anchors[0];
  const last = anchors[anchors.length - 1];
  if (first === undefined || last === undefined) {
    return 0;
  }
  if (speed <= first.speedMetresPerSecond) {
    return first.framesPerSecond;
  }
  if (speed >= last.speedMetresPerSecond) {
    return last.framesPerSecond;
  }
  for (let index = 1; index < anchors.length; index += 1) {
    const previous = anchors[index - 1];
    const current = anchors[index];
    if (previous === undefined || current === undefined) {
      continue;
    }
    if (speed <= current.speedMetresPerSecond) {
      const span = current.speedMetresPerSecond - previous.speedMetresPerSecond;
      const t = span <= 0 ? 0 : (speed - previous.speedMetresPerSecond) / span;
      return previous.framesPerSecond + (current.framesPerSecond - previous.framesPerSecond) * t;
    }
  }
  return last.framesPerSecond;
}

/**
 * Whether the character counts as RUNNING, with hysteresis (M1.4-C2 §7).
 *
 * `wasRunning` is the previous answer. Braking crosses every speed on the way
 * down, so a bare threshold dithers at exactly the moment the player is most
 * likely to be looking at the character; the band makes the transition
 * one-way-at-a-time.
 */
export function isRunning(
  speedMetresPerSecond: number,
  wasRunning: boolean,
  thresholdMetresPerSecond: number,
  hysteresisMetresPerSecond: number,
): boolean {
  const speed = Math.abs(speedMetresPerSecond);
  const lower = Math.max(0, thresholdMetresPerSecond - Math.max(0, hysteresisMetresPerSecond));
  return wasRunning ? speed > lower : speed >= thresholdMetresPerSecond;
}

export interface PlaybackRateConfig {
  /** Cycles per second at the walk speed. */
  readonly walkCyclesPerSecond: number;
  /** Cycles per second at the walk speed, once running. */
  readonly runCyclesPerSecond: number;
  /**
   * Hard ceiling on cycles per second.
   *
   * Section 12: "animation playback rate must not scale without bound with
   * physical velocity". At 300 m/s a rate proportional to speed would be
   * roughly 120 cycles per second — nearly two cycles per rendered frame,
   * which is not an animation but a strobe, and on a journey measured in
   * hundreds of hours it is a headache. The cap is the requirement.
   */
  readonly maximumCyclesPerSecond: number;
  /** Cycles per second for the idle, airborne and flight states. */
  readonly idleCyclesPerSecond: number;
}

/**
 * Animation cycles per second for a state and speed, bounded.
 *
 * Grounded locomotion scales with speed up to the cap; everything else is a
 * fixed, slow rate, because a flight pose that flickered faster the quicker
 * you flew would read as a malfunction.
 */
export function playbackCyclesPerSecond(
  state: CharacterAnimationState,
  speedMetresPerSecond: number,
  walkSpeedMetresPerSecond: number,
  config: PlaybackRateConfig,
): number {
  if (state === 'walk' || state === 'run' || state === 'brake') {
    const reference = Math.max(1e-6, walkSpeedMetresPerSecond);
    const base = state === 'walk' ? config.walkCyclesPerSecond : config.runCyclesPerSecond;
    // Square-root scaling, not linear. Linear made the run cycle visibly
    // correct at 10 m/s and absurd at 100; the square root keeps the feet
    // plausible across a 40x speed range before the cap takes over.
    const scaled = base * Math.sqrt(Math.abs(speedMetresPerSecond) / reference);
    return Math.min(config.maximumCyclesPerSecond, Math.max(0, scaled));
  }
  return config.idleCyclesPerSecond;
}

/**
 * Advances an animation phase, wrapped to [0, 1).
 *
 * Returns the phase rather than mutating, so the caller owns the state and a
 * test can drive it one step at a time.
 */
export function advancePhase(phase: number, cyclesPerSecond: number, deltaSeconds: number): number {
  if (!Number.isFinite(deltaSeconds) || deltaSeconds <= 0) {
    return phase;
  }
  const next = (phase + cyclesPerSecond * deltaSeconds) % 1;
  return next < 0 ? next + 1 : next;
}

/** Frame index for a phase, for a state with `frameCount` frames. */
export function frameForPhase(phase: number, frameCount: number): number {
  if (frameCount <= 1) {
    return 0;
  }
  const index = Math.floor(phase * frameCount);
  return Math.min(frameCount - 1, Math.max(0, index));
}
