/**
 * Binds the route, the player state, the input snapshot and the floating
 * origin into one authoritative simulation.
 *
 * The renderer is given `previousPose` and `currentPose` and an interpolation
 * alpha; it never mutates anything here.
 */

import type { GameConfig } from '../config/GameConfig.js';
import { applyPrototypeReset, createGameState, type GameState } from './GameState.js';
import { EMPTY_INPUT, type InputSnapshot } from './InputManager.js';
import { intentFromInput, type MovementIntent } from '../player/PlayerController.js';
import { stepPlayer } from '../player/PlayerPhysics.js';
import { FloatingOrigin, type RebaseEvent } from '../world/FloatingOrigin.js';
import { lateralDirection, type Frame } from '../world/Frames.js';
import { Route } from '../world/Route.js';

export interface RenderPose {
  /** Position in anchor-chunk-local coordinates, metres. */
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** World yaw of the character, in anchor-chunk-local coordinates. */
  readonly yawRadians: number;
  /** Pitch of the road under the character. */
  readonly roadPitchRadians: number;
  /** Yaw of the road tangent under the character. */
  readonly roadYawRadians: number;
  /**
   * Whether the character is on the road. The camera needs this: the rules
   * that make the road readable while grounded are the same rules that lose
   * the character while it is falling.
   */
  readonly grounded: boolean;
}

const ZERO_POSE: RenderPose = {
  x: 0,
  y: 0,
  z: 0,
  yawRadians: 0,
  roadPitchRadians: 0,
  roadYawRadians: 0,
  grounded: true,
};

export class Simulation {
  /**
   * The active route. Mutable because the M0.1 developer speed fixtures
   * replace it wholesale (`loadRoute`). Gameplay never changes it.
   */
  route: Route;
  readonly floatingOrigin = new FloatingOrigin(0);
  state: GameState = createGameState();
  config: GameConfig;

  private input: InputSnapshot = EMPTY_INPUT;
  private intent: MovementIntent = intentFromInput(EMPTY_INPUT);
  private previousPoseValue: RenderPose = ZERO_POSE;
  private currentPoseValue: RenderPose = ZERO_POSE;
  private lastRebaseEvent: RebaseEvent | null = null;
  private resetCountValue = 0;
  private rebaseQueue: Frame[] = [];
  private snapRequested = true;
  private lastSubsteps = 1;

  constructor(worldSeed: string, config: GameConfig) {
    this.config = config;
    this.route = new Route(worldSeed, config.route);
    this.refreshPoses(true);
  }

  get previousPose(): RenderPose {
    return this.previousPoseValue;
  }

  get currentPose(): RenderPose {
    return this.currentPoseValue;
  }

  get lastRebase(): RebaseEvent | null {
    return this.lastRebaseEvent;
  }

  get resetCount(): number {
    return this.resetCountValue;
  }

  get currentIntent(): MovementIntent {
    return this.intent;
  }

  /** Last physics step's substep count. Developer diagnostic. */
  get lastSubstepCount(): number {
    return this.lastSubsteps;
  }

  /**
   * Replaces the route and the configuration, and places the character at
   * `spawnStationMetres`.
   *
   * DEVELOPER ONLY. This is how the M0.1 speed fixtures are selected, and how
   * the main route is restored afterwards. It resets the attempt rather than
   * carrying progress across, because carrying a route position from one road
   * geometry to another would be meaningless.
   */
  loadRoute(route: Route, config: GameConfig, spawnStationMetres = 0): void {
    this.route = route;
    this.config = config;
    this.state = createGameState();
    this.state.player.stationMetres = route.clampStationMetres(spawnStationMetres);
    this.state.distances.routePositionMetres = this.state.player.stationMetres;
    this.floatingOrigin.resetAnchor(route.chunkIndexForStation(this.state.player.stationMetres));
    this.rebaseQueue = [];
    this.snapRequested = true;
    this.lastSubsteps = 1;
    this.refreshPoses(true);
  }

  setInput(snapshot: InputSnapshot): void {
    this.input = snapshot;
    this.intent = intentFromInput(snapshot);
  }

  get currentInput(): InputSnapshot {
    return this.input;
  }

  /** Advances the simulation by exactly one fixed step. */
  step(fixedDeltaSeconds: number): void {
    const result = stepPlayer(this.state, this.route, this.intent, this.config, fixedDeltaSeconds);
    this.lastSubsteps = result.substeps;
    this.state.tick += 1;

    if (result.fellBelowThreshold) {
      this.resetAfterFall();
      return;
    }

    const playerChunk = this.route.chunkIndexForStation(this.state.player.stationMetres);
    const rebase = this.floatingOrigin.setAnchor(playerChunk);
    if (rebase !== null) {
      this.lastRebaseEvent = rebase;
      // Hand the renderer the exact transform from the old anchor frame to the
      // new one, so smoothed quantities (the camera) can be carried across the
      // rebase instead of snapping.
      this.rebaseQueue.push(
        this.route.chunkFrameRelativeTo(rebase.previousAnchorChunkIndex, rebase.anchorChunkIndex),
      );
      // Poses from the previous step were in the old frame; drop one step of
      // interpolation rather than converting them.
      this.refreshPoses(true);
      return;
    }

    this.refreshPoses(false);
  }

  /**
   * M0 prototype reset (M0-G). Returns the player to station zero and keeps
   * the permanent ledger entries. See `applyPrototypeReset`.
   */
  resetAfterFall(): void {
    applyPrototypeReset(this.state);
    this.floatingOrigin.resetAnchor(0);
    this.resetCountValue += 1;
    this.rebaseQueue = [];
    this.snapRequested = true;
    this.refreshPoses(true);
  }

  /**
   * Transforms accumulated since the last call, oldest first. Each maps a
   * point in the previous anchor frame into the new anchor frame.
   */
  drainRebaseTransforms(): Frame[] {
    const queued = this.rebaseQueue;
    this.rebaseQueue = [];
    return queued;
  }

  /**
   * True once after any discontinuous relocation (prototype reset, developer
   * station jump). Smoothed render state should snap rather than sweep.
   */
  consumeCameraSnapRequest(): boolean {
    const requested = this.snapRequested;
    this.snapRequested = false;
    return requested;
  }

  /** Developer-only hard reset of the whole prototype. */
  resetPrototype(): void {
    this.state = createGameState();
    this.floatingOrigin.resetAnchor(0);
    this.resetCountValue += 1;
    this.rebaseQueue = [];
    this.snapRequested = true;
    this.refreshPoses(true);
  }

  /**
   * Developer-only: place the simulation at a logical station.
   *
   * This exists for the large-coordinate precision experiments (M0-F) and is
   * deliberately not reachable from gameplay input.
   */
  devJumpToStation(stationMetres: number): void {
    const player = this.state.player;
    player.stationMetres = this.route.clampStationMetres(stationMetres);
    player.stationCompensationMetres = 0;
    player.lateralMetres = 0;
    player.heightMetres = 0;
    player.headingOffsetRadians = 0;
    player.speedMetresPerSecond = 0;
    player.verticalSpeedMetresPerSecond = 0;
    player.grounded = true;
    player.stationFrozen = false;
    this.state.distances.routePositionMetres = player.stationMetres;
    if (player.stationMetres > this.state.distances.furthestRoutePositionMetres) {
      this.state.distances.furthestRoutePositionMetres = player.stationMetres;
    }
    this.floatingOrigin.resetAnchor(this.route.chunkIndexForStation(player.stationMetres));
    this.rebaseQueue = [];
    this.snapRequested = true;
    this.refreshPoses(true);
  }

  /** Recomputes the render pose from authoritative state. */
  private refreshPoses(collapsePrevious: boolean): void {
    const player = this.state.player;
    const anchor = this.floatingOrigin.anchorChunkIndex;
    const sample = this.route.sampleAtStation(player.stationMetres, anchor);
    const lateral = lateralDirection(sample.yawRadians);
    const pose: RenderPose = {
      x: sample.position.x + lateral.x * player.lateralMetres,
      y: sample.position.y + player.heightMetres,
      z: sample.position.z + lateral.z * player.lateralMetres,
      yawRadians: sample.yawRadians + player.headingOffsetRadians,
      roadPitchRadians: sample.pitchRadians,
      roadYawRadians: sample.yawRadians,
      grounded: player.grounded,
    };
    this.previousPoseValue = collapsePrevious ? pose : this.currentPoseValue;
    this.currentPoseValue = pose;
  }
}
