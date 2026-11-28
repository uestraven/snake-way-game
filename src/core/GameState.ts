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

export type MovementState = 'idle' | 'walking' | 'running' | 'reversing' | 'airborne';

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
   * Set once the character is far enough off the road that the curvilinear
   * road chart is no longer meaningful. Station stops changing from then on.
   */
  stationFrozen: boolean;
}

export interface DistanceLedger {
  routePositionMetres: number;
  furthestRoutePositionMetres: number;
  actualMovementMetres: number;
  lifetimeRunningMetres: number;
}

export interface GameState {
  tick: number;
  paused: boolean;
  /** Incremented by the prototype reset. Not persisted in M0. */
  attemptNumber: number;
  fallCount: number;
  lastFallTick: number;
  player: PlayerState;
  distances: DistanceLedger;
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
}
