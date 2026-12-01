/**
 * Authoritative simulation state.
 *
 * This is a plain data object with no reference to Three.js, the DOM or the
 * renderer. The renderer reads it; it never reads the renderer.
 *
 * Distance semantics (M0-F). Four separate numbers, deliberately not
 * interchangeable:
 *
 *   routePositionMetres          current arc-length position on Snake Way.
 *                                Decreases when walking backward. Unaffected
 *                                by coordinate rebasing.
 *   furthestRoutePositionMetres  the largest route position ever reached.
 *                                Never decreases, including across a fall.
 *   actualMovementMetres         total path length physically travelled, in
 *                                any direction, including sideways and while
 *                                falling. Always increases.
 *   lifetimeRunningMetres        path length travelled while in the `running`
 *                                movement state. Survives falls. This is the
 *                                hook for R08 (permanent physical
 *                                improvement); M0 only accumulates it.
 */

export type MovementState =
  'idle' | 'walking' | 'running' | 'reversing' | 'braking' | 'airborne' | 'flying';

export interface PlayerState {
  /** Authoritative route position: arc length along the centreline, metres. */
  stationMetres: number;
  /**
   * Compensation residual for Kahan summation of `stationMetres` (REV-04).
   *
   * Naive repeated addition drifts ~0.3 ppm of distance travelled. Measured
   * over the full 1,000,000 km route that is 131 m when accumulating from
   * zero, and 299 m if the whole journey happens near station 1e9. Carrying
   * this residual removes the drift for three extra operations per substep.
   * It is part of the authoritative state and must be persisted with it.
   */
  stationCompensationMetres: number;
  /** Signed offset from the centreline. Positive is the player's right. */
  lateralMetres: number;
  /** Height above the road surface, metres. Zero when grounded. */
  heightMetres: number;
  /** Facing relative to the road tangent. Zero means "straight down the road". */
  headingOffsetRadians: number;
  /** Signed speed along the character's own facing direction. */
  speedMetresPerSecond: number;
  verticalSpeedMetresPerSecond: number;
  grounded: boolean;
  movementState: MovementState;
  /**
   * True while route position is not advancing.
   *
   * M0.2 changed when this applies. Airborne motion is now integrated in
   * local Cartesian coordinates rather than the originating section's
   * curvilinear chart (so the character can land on a different section), so
   * station stops advancing the moment the character leaves the surface and
   * resumes at the landing station. In M0 it only froze once the character was
   * four half-widths off the road.
   */
  stationFrozen: boolean;

  // ---- M0.2 multi-section and airborne state -------------------------------

  /** Index of the route section the character is on or took off from. */
  sectionIndex: number;
  /**
   * True while airborne position and velocity are being integrated in local
   * Cartesian coordinates. See docs/architecture/JUMPING_AND_AIRBORNE_PHYSICS.md.
   */
  airborneCartesian: boolean;
  /** Airborne position, metres, in ANCHOR-FRAME coordinates. */
  airPositionX: number;
  airPositionY: number;
  airPositionZ: number;
  /** Airborne velocity, metres per second, in anchor-frame coordinates. */
  airVelocityX: number;
  airVelocityY: number;
  airVelocityZ: number;
  /**
   * Anchor-frame height of the surface the character left. `heightMetres` is
   * reported relative to this during flight, so the existing fall threshold
   * keeps its meaning.
   */
  airReferenceSurfaceY: number;
  /**
   * Horizontal speed at the instant the character left the ground, m/s.
   *
   * The bound on airborne thrust (D-20): momentum carried INTO the air is
   * kept, momentum created in the air is capped at what the character could
   * run. Without it, holding forward while repeatedly leaving and relanding
   * accelerated without limit -- measured at 263 m/s on a 30 m/s road.
   */
  takeoffSpeedMetresPerSecond: number;
  /** Seconds of lift remaining while Space is held after takeoff. */
  jumpHoldRemainingSeconds: number;
  /**
   * False until the jump input is released. Prevents a held Space from
   * re-launching the instant the character lands ("no double jumping" also
   * means no automatic re-jump).
   */
  jumpArmed: boolean;
  /**
   * The running speed the player has SELECTED, metres per second.
   *
   * M1.1 section 9: with a 500 m/s maximum, holding Shift must not mean
   * "always 500". The effective target is `min(runTarget, earned maximum)`, so
   * the selection is a request the progression still bounds -- and reducing it
   * is how a player takes a curve they could not take at the cap.
   *
   * **Zero means "unset": use whatever has been earned.** That is the default,
   * so the control is purely subtractive -- nothing changes until the player
   * chooses to slow down, and a player who never touches it keeps getting the
   * maximum as progression raises it. A player who selects 150 keeps 150 even
   * as their maximum rises, which is the point of having the control.
   */
  runTargetMetresPerSecond: number;
  /**
   * Stamina, 0..`stamina.maximum` (M1.2 section 13).
   *
   * Authoritative simulation state, and part of the save contract: it is
   * changed only by simulated gameplay, never by a developer teleport, a pause
   * or a suspended tab.
   */
  staminaUnits: number;
  /** True while powered flight is active (M1.2 section 14). */
  flying: boolean;
  /**
   * Powered flight with Shift held: the 1,000 km/h ceiling, and the state the
   * A07 ki field is drawn for. Authoritative, so the renderer reads it rather
   * than guessing from the input.
   */
  flightAccelerated: boolean;
  /**
   * Time left suppressing a repeated edge-deflection impulse, seconds (M1.5).
   *
   * NOT persisted: it is a sub-second transient of one contact episode, and a
   * save that restored it would be restoring a mid-impact state.
   */
  edgeDeflectionSuppressionSeconds: number;
  /**
   * Accumulated continuous edge contact, seconds (M1.5 §12).
   *
   * Spends the protection budget. Decays while the player is clear of the
   * edge. Not persisted, for the same reason as the suppression timer.
   */
  edgeDeflectionCount: number;

  /**
   * True once the attempt has been finalised as a failure.
   *
   * Section 15 requires airborne falling and finalised failure to be clearly
   * distinguishable: flight may rescue the first and may never cancel the
   * second. This flag is what makes that difference explicit rather than
   * implied by the order in which the physics happens to run.
   */
  attemptFailed: boolean;
  /** Horizontal path length flown since takeoff, metres. */
  flightHorizontalMetres: number;
  /** Station the character took off from, metres. */
  takeoffStationMetres: number;
  /** Section the character took off from. */
  takeoffSectionIndex: number;
}

export interface DistanceLedger {
  routePositionMetres: number;
  furthestRoutePositionMetres: number;
  actualMovementMetres: number;
  lifetimeRunningMetres: number;

  // ---- M0.2 shortcut accounting (§8) ---------------------------------------

  /**
   * Route distance skipped by landing further along than the character
   * physically flew. Never counted as travelled distance and never earns
   * experience.
   */
  bypassedForwardMetres: number;
  /** Route distance given up by landing on an earlier station. */
  bypassedBackwardMetres: number;
  /** Landings that resolved onto a different section from the takeoff. */
  crossSectionJumps: number;
  /** Jumps that ended in a fall rather than a landing. */
  failedJumps: number;
  /** Landings of any kind. */
  successfulLandings: number;

  // ---- M1.2 flight accounting (section 17) ---------------------------------

  /**
   * Distance physically covered in POWERED flight, metres.
   *
   * Section 17 requires grounded movement, airborne movement and powered
   * flight to be separately accounted for, and flight movement must never
   * award running experience. Keeping its own ledger is what makes that
   * checkable rather than asserted: `lifetimeRunningMetres` and this can be
   * compared, and the sum of all three is `actualMovementMetres`.
   */
  poweredFlightMetres: number;
  /** Distance covered airborne but UNPOWERED -- jumps and falls, metres. */
  unpoweredAirborneMetres: number;
  /** Powered-flight activations. */
  flightActivations: number;
  /**
   * Falls that powered flight rescued: airborne, below the road, recovered to
   * a valid surface without crossing the failure boundary (section 15).
   */
  flightRecoveries: number;
}

/**
 * Running progression ledger (M0.2 §4).
 *
 * `experienceMetres` and `maxRunSpeedMetresPerSecond` survive a fall; the
 * per-attempt counters do not.
 */
export interface ProgressionLedger {
  /** Lifetime eligible running experience, metres. Survives falls. */
  experienceMetres: number;
  /** Derived from the experience total each step. Survives falls. */
  maxRunSpeedMetresPerSecond: number;
  /** Experience earned during the current attempt. Reset by a fall. */
  attemptExperienceMetres: number;
  /** Lifetime eligible running distance, metres. Identical to experience when the multiplier is 1. */
  eligibleRunningMetres: number;
}

export interface GameState {
  tick: number;
  paused: boolean;
  /**
   * Incremented by the prototype reset.
   *
   * Persisted since M1.3, along with `tick` and `fallCount`: they are counts
   * of things that happened and nothing can rederive them.
   */
  attemptNumber: number;
  fallCount: number;
  lastFallTick: number;
  player: PlayerState;
  distances: DistanceLedger;
  progression: ProgressionLedger;
}

export function createPlayerState(): PlayerState {
  return {
    stationMetres: 0,
    stationCompensationMetres: 0,
    lateralMetres: 0,
    heightMetres: 0,
    headingOffsetRadians: 0,
    speedMetresPerSecond: 0,
    verticalSpeedMetresPerSecond: 0,
    grounded: true,
    movementState: 'idle',
    stationFrozen: false,
    sectionIndex: 0,
    airborneCartesian: false,
    airPositionX: 0,
    airPositionY: 0,
    airPositionZ: 0,
    airVelocityX: 0,
    airVelocityY: 0,
    airVelocityZ: 0,
    airReferenceSurfaceY: 0,
    takeoffSpeedMetresPerSecond: 0,
    jumpHoldRemainingSeconds: 0,
    jumpArmed: true,
    runTargetMetresPerSecond: 0,
    // Full. A new attempt starts rested.
    staminaUnits: 100,
    flying: false,
    flightAccelerated: false,
    edgeDeflectionSuppressionSeconds: 0,
    edgeDeflectionCount: 0,
    attemptFailed: false,
    flightHorizontalMetres: 0,
    takeoffStationMetres: 0,
    takeoffSectionIndex: 0,
  };
}

export function createGameState(): GameState {
  return {
    tick: 0,
    paused: false,
    attemptNumber: 1,
    fallCount: 0,
    lastFallTick: -1,
    player: createPlayerState(),
    distances: {
      routePositionMetres: 0,
      furthestRoutePositionMetres: 0,
      actualMovementMetres: 0,
      lifetimeRunningMetres: 0,
      bypassedForwardMetres: 0,
      bypassedBackwardMetres: 0,
      crossSectionJumps: 0,
      failedJumps: 0,
      successfulLandings: 0,
      poweredFlightMetres: 0,
      unpoweredAirborneMetres: 0,
      flightActivations: 0,
      flightRecoveries: 0,
    },
    progression: {
      experienceMetres: 0,
      maxRunSpeedMetresPerSecond: 0,
      attemptExperienceMetres: 0,
      eligibleRunningMetres: 0,
    },
  };
}

/**
 * M0 prototype reset.
 *
 * TEMPORARY. This is the technical demonstration required by M0-G, not the
 * production failure system. The production version (M4) has to handle
 * persistence, atomic writes, attempt history and the permanent running
 * experience; none of that exists yet. What M0 guarantees is only the shape of
 * the rule: route position returns to zero, and the accumulated ledger
 * entries that represent permanent progression (`lifetimeRunningMetres`,
 * `furthestRoutePositionMetres`, `actualMovementMetres`) are NOT cleared.
 */
export function applyPrototypeReset(state: GameState): void {
  state.player = createPlayerState();
  state.distances.routePositionMetres = 0;
  state.attemptNumber += 1;
  state.fallCount += 1;
  state.lastFallTick = state.tick;
  // R08: running experience and the maximum running speed it buys survive the
  // failed attempt. Only the per-attempt counter is cleared.
  state.progression.attemptExperienceMetres = 0;
}
