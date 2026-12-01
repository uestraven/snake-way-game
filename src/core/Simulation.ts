/**
 * Binds the world, the player state, the input snapshot, the running
 * progression and the floating origin into one authoritative simulation.
 *
 * The renderer is given `previousPose` and `currentPose` and an interpolation
 * alpha; it never mutates anything here.
 */

import type { GameConfig } from '../config/GameConfig.js';
import { applyPrototypeReset, createGameState, type GameState } from './GameState.js';
import { EMPTY_INPUT, type InputSnapshot } from './InputManager.js';
import { intentFromInput, type MovementIntent } from '../player/PlayerController.js';
import { experienceFromEligibleMetres, maxRunSpeedForExperience } from './Progression.js';
import { stepPlayer, type PhysicsWorld } from '../player/PlayerPhysics.js';
import type { DeflectionOutcome } from '../player/EdgeDeflection.js';
import { FloatingOrigin, type RebaseEvent } from '../world/FloatingOrigin.js';
import {
  lateralDirection,
  rotateAboutY,
  transformPoint,
  type Frame,
  type Vector3Like,
} from '../world/Frames.js';
import { hashSeedString } from './Rng.js';
import { roadElevationAtStation } from '../world/Formations.js';
import { Route } from '../world/Route.js';
import {
  DEFAULT_FIND_SURFACE_OPTIONS,
  World,
  type FindSurfaceOptions,
  type SurfaceHit,
  type WorldAnchor,
} from '../world/World.js';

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
  /**
   * Route station of this pose, metres.
   *
   * Carried so the renderer can sample the road at an INTERPOLATED station
   * rather than at the authoritative one. Without it the camera received an
   * interpolated character pose but a look-ahead point sampled at the current
   * simulation step, and the two disagreed by a whole step of travel -- 5 m at
   * 300 m/s -- which made the aim wobble every frame.
   */
  readonly stationMetres: number;
}

const ZERO_POSE: RenderPose = {
  stationMetres: 0,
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
   * The active world. Mutable because the developer fixtures replace it
   * wholesale (`loadWorld`). Gameplay never changes it.
   */
  world: World;
  readonly floatingOrigin = new FloatingOrigin(0);
  state: GameState = createGameState();
  config: GameConfig;

  private input: InputSnapshot = EMPTY_INPUT;
  private intent: MovementIntent = intentFromInput(EMPTY_INPUT);
  /** Target notches pressed but not yet consumed by a fixed step. */
  private pendingRunTargetDelta = 0;
  /** Flight toggles pressed but not yet consumed by a fixed step. */
  private pendingFlightToggles = 0;
  private previousPoseValue: RenderPose = ZERO_POSE;
  private currentPoseValue: RenderPose = ZERO_POSE;
  private lastRebaseEvent: RebaseEvent | null = null;
  private resetCountValue = 0;
  private rebaseQueue: Frame[] = [];
  private snapRequested = true;
  private lastSubsteps = 1;
  /**
   * The most recent edge-lip evaluation, and the tick it happened on (M1.5).
   *
   * Latched rather than consumed, because the developer panel reads at frame
   * rate and the event happens on one fixed step. The tick is kept alongside
   * so the panel can say "12 ticks ago" rather than implying it is current.
   */
  private lastEdgeDeflectionValue: { outcome: DeflectionOutcome; tick: number } | null = null;
  private anchorSectionIndex = 0;
  /**
   * The world seed, hashed, for queries that need the generator directly.
   *
   * The cloud surface needs the road's ABSOLUTE elevation, and `World` is
   * deliberately ignorant of the generator -- it holds sections, which may be
   * authored. Keeping the hashed seed here is the narrowest way to ask the
   * generator a question without widening `World`'s interface.
   */
  private readonly worldSeedWord: number;
  /** True when this simulation is running the generated route (M1.2 §8). */
  private readonly usesGeneratedRoute: boolean;

  constructor(worldSeed: string, config: GameConfig, world?: World) {
    this.config = config;
    this.worldSeedWord = hashSeedString(worldSeed);
    this.usesGeneratedRoute = world === undefined;
    this.world = world ?? World.single(new Route(worldSeed, config.route));
    this.state.progression.maxRunSpeedMetresPerSecond = config.progression.enabled
      ? maxRunSpeedForExperience(0, config.progression)
      : 0;
    this.refreshPoses(true);
  }

  /**
   * The road's absolute elevation under the player, metres above the entrance.
   *
   * `null` in an authored test world, which has no generated elevation profile
   * and therefore no meaningful absolute elevation -- the fixtures define their
   * own geometry relative to their own origin.
   */
  get roadElevationMetres(): number | null {
    if (!this.usesGeneratedRoute) {
      return null;
    }
    const player = this.state.player;
    const globalStation =
      this.world.section(player.sectionIndex).routeStationOffsetMetres + player.stationMetres;
    return roadElevationAtStation(this.worldSeedWord, globalStation, this.config.route);
  }

  /**
   * How far the character is above the cloud surface, metres. Negative inside.
   *
   * This is the quantity section 8 requires to be SEPARATE from the failure
   * boundary: the cloud surface is at a fixed absolute elevation and the
   * failure boundary is measured from the surface the character left, so no
   * amount of descending into cloud can end an attempt while the character is
   * on valid road. `null` in authored worlds.
   */
  get cloudRelativeAltitudeMetres(): number | null {
    const roadElevation = this.roadElevationMetres;
    if (roadElevation === null) {
      return null;
    }
    return (
      roadElevation +
      this.state.player.heightMetres -
      this.config.presentation.cloudSurfaceElevationMetres
    );
  }

  /** The route of the section the player is on. */
  get route(): Route {
    return this.world.routeOf(this.state.player.sectionIndex);
  }

  /** The world seed as a 32-bit word, for anything that derives its own streams from it. */
  get seedWord(): number {
    return this.worldSeedWord;
  }

  get anchor(): WorldAnchor {
    return {
      sectionIndex: this.anchorSectionIndex,
      chunkIndex: this.floatingOrigin.anchorChunkIndex,
    };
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

  /** The most recent edge-lip evaluation, with its tick. Developer diagnostic. */
  get lastEdgeDeflection(): { readonly outcome: DeflectionOutcome; readonly tick: number } | null {
    return this.lastEdgeDeflectionValue;
  }

  /**
   * Adapter giving the physics exactly what it needs from the world, bound to
   * the current anchor.
   */
  private physicsWorld(): PhysicsWorld {
    const world = this.world;
    const anchor = this.anchor;
    return {
      sectionCount: world.sections.length,
      clampStationMetres: (section, station) => world.routeOf(section).clampStationMetres(station),
      halfWidthAtStation: (section, station) => world.routeOf(section).halfWidthAtStation(station),
      curvatureAtStation: (section, station) => world.routeOf(section).curvatureAtStation(station),
      routeStationOffsetMetres: (section) => world.section(section).routeStationOffsetMetres,
      surfacePointAt: (section, station) => {
        const sample = world.sampleAtStation(section, station, anchor);
        return { position: sample.position, yawRadians: sample.yawRadians };
      },
      findSurface: (point: Vector3Like, options: FindSurfaceOptions): SurfaceHit | null =>
        world.findSurface(point, anchor, options),
    };
  }

  /**
   * Latches the input for the fixed steps that follow.
   *
   * Held keys are state and can simply be overwritten each frame. The
   * running-speed target delta cannot: it is an EVENT COUNT, and the number of
   * fixed steps a frame runs is zero, one or several. Storing it on the intent
   * would drop a notch pressed during a frame too short to run a step, and
   * would apply it twice on a frame that ran two. So it accumulates here and
   * `step` consumes it exactly once.
   */
  setInput(snapshot: InputSnapshot): void {
    this.input = snapshot;
    this.pendingRunTargetDelta += snapshot.runTargetDelta;
    this.pendingFlightToggles += snapshot.flightToggles;
    this.intent = { ...intentFromInput(snapshot), runTargetDelta: 0, flightToggles: 0 };
  }

  get currentInput(): InputSnapshot {
    return this.input;
  }

  /** Advances the simulation by exactly one fixed step. */
  step(fixedDeltaSeconds: number): void {
    const progression = this.config.progression;
    // Zero means "no progression override": the physics then uses the
    // configured run speed directly, which is what the M0.1 speed fixtures
    // need (their whole point is a fixed target speed).
    this.state.progression.maxRunSpeedMetresPerSecond = progression.enabled
      ? maxRunSpeedForExperience(this.state.progression.experienceMetres, progression)
      : 0;

    // The accumulated control EVENTS belong to this step and no other.
    //
    // Both of these are counts rather than held state, and both were dropped
    // by the first version of this code for the same reason: the intent is
    // overwritten every frame, and a frame runs zero, one or several fixed
    // steps. D-18 was this defect for the speed target; the flight toggle was
    // written with the same mistake and found by a browser test, where frames
    // are long and a keypress often lands on a frame that runs no step at all.
    const intent =
      this.pendingRunTargetDelta === 0 && this.pendingFlightToggles === 0
        ? this.intent
        : {
            ...this.intent,
            runTargetDelta: this.pendingRunTargetDelta,
            flightToggles: this.pendingFlightToggles,
          };
    this.pendingRunTargetDelta = 0;
    this.pendingFlightToggles = 0;

    const result = stepPlayer(
      this.state,
      this.physicsWorld(),
      intent,
      this.config,
      fixedDeltaSeconds,
    );
    this.lastSubsteps = result.substeps;
    if (result.edgeDeflection !== undefined) {
      this.lastEdgeDeflectionValue = { outcome: result.edgeDeflection, tick: this.state.tick };
    }
    this.state.tick += 1;

    // Running progression. Only eligible grounded running metres count, so
    // standing still, holding Shift, pausing, suspending the tab, developer
    // teleportation, rebasing, falling and bypassed distance all earn nothing.
    if (result.eligibleRunningMetres > 0) {
      const gained = experienceFromEligibleMetres(result.eligibleRunningMetres, progression);
      this.state.progression.eligibleRunningMetres += result.eligibleRunningMetres;
      this.state.progression.experienceMetres += gained;
      this.state.progression.attemptExperienceMetres += gained;
      this.state.progression.maxRunSpeedMetresPerSecond = maxRunSpeedForExperience(
        this.state.progression.experienceMetres,
        progression,
      );
    }

    if (result.fellBelowThreshold) {
      this.resetAfterFall();
      return;
    }

    // ---- floating origin ---------------------------------------------------
    //
    // The anchor follows the character. While grounded that is the chunk
    // containing its station. While AIRBORNE the station is frozen, so the
    // anchor is driven by the nearest surface instead -- otherwise a long
    // flight would drift arbitrarily far from the anchor and the local
    // coordinates handed to the GPU would grow without bound.
    const desired = this.desiredAnchor(result.nearestSurface);
    const current = this.anchor;
    if (
      desired.sectionIndex !== current.sectionIndex ||
      desired.chunkIndex !== current.chunkIndex
    ) {
      const transform = this.world.chunkFrame(current.sectionIndex, current.chunkIndex, desired);
      this.anchorSectionIndex = desired.sectionIndex;
      this.lastRebaseEvent = this.floatingOrigin.forceAnchor(desired.chunkIndex);
      this.applyRebaseToAirborneState(transform);
      this.rebaseQueue.push(transform);
      this.refreshPoses(true);
      return;
    }

    this.refreshPoses(false);
  }

  /**
   * Where the floating origin should sit.
   *
   * Grounded: the chunk containing the character's station on its section.
   * Airborne: the chunk containing the nearest surface, if there is one; a
   * fall with no road nearby keeps the current anchor, which is safe because
   * the fall threshold bounds how far it can get.
   */
  private desiredAnchor(nearestSurface: SurfaceHit | null): WorldAnchor {
    const player = this.state.player;
    if (player.grounded) {
      return {
        sectionIndex: player.sectionIndex,
        chunkIndex: this.world
          .routeOf(player.sectionIndex)
          .chunkIndexForStation(player.stationMetres),
      };
    }
    if (nearestSurface !== null) {
      return {
        sectionIndex: nearestSurface.sectionIndex,
        chunkIndex: this.world
          .routeOf(nearestSurface.sectionIndex)
          .chunkIndexForStation(nearestSurface.stationMetres),
      };
    }
    return this.anchor;
  }

  /**
   * Carries Cartesian airborne state across a floating-origin rebase.
   *
   * Airborne position and velocity live in anchor-frame coordinates, so a
   * rebase that happens mid-jump must transform them or the character
   * teleports. Position takes the full transform; velocity is a direction and
   * takes only the rotation; the reference surface height takes only the
   * vertical translation, because the rotation is about Y.
   */
  private applyRebaseToAirborneState(transform: Frame): void {
    const player = this.state.player;
    if (!player.airborneCartesian) {
      return;
    }
    const position = transformPoint(transform, {
      x: player.airPositionX,
      y: player.airPositionY,
      z: player.airPositionZ,
    });
    const velocity = rotateAboutY(
      { x: player.airVelocityX, y: player.airVelocityY, z: player.airVelocityZ },
      transform.yawRadians,
    );
    player.airPositionX = position.x;
    player.airPositionY = position.y;
    player.airPositionZ = position.z;
    player.airVelocityX = velocity.x;
    player.airVelocityY = velocity.y;
    player.airVelocityZ = velocity.z;
    player.airReferenceSurfaceY += transform.y;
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

  /**
   * Replaces the world and the configuration, and places the character at
   * `spawnStationMetres` on `spawnSectionIndex`.
   *
   * DEVELOPER ONLY. Resets the attempt, because a route position on one road
   * geometry has no meaning on another. Running experience IS preserved, so a
   * trained character can be taken into a jump fixture.
   */
  loadWorld(world: World, config: GameConfig, spawnStationMetres = 0, spawnSectionIndex = 0): void {
    const experience = this.state.progression.experienceMetres;
    const eligible = this.state.progression.eligibleRunningMetres;
    this.world = world;
    this.config = config;
    this.state = createGameState();
    this.state.progression.experienceMetres = experience;
    this.state.progression.eligibleRunningMetres = eligible;
    this.state.progression.maxRunSpeedMetresPerSecond = config.progression.enabled
      ? maxRunSpeedForExperience(experience, config.progression)
      : 0;
    const section = Math.min(world.sections.length - 1, Math.max(0, spawnSectionIndex));
    const route = world.routeOf(section);
    this.state.player.sectionIndex = section;
    this.state.player.stationMetres = route.clampStationMetres(spawnStationMetres);
    this.state.distances.routePositionMetres =
      world.section(section).routeStationOffsetMetres + this.state.player.stationMetres;
    this.anchorSectionIndex = section;
    this.floatingOrigin.resetAnchor(route.chunkIndexForStation(this.state.player.stationMetres));
    world.invalidateCaches();
    this.rebaseQueue = [];
    this.snapRequested = true;
    this.lastSubsteps = 1;
    this.refreshPoses(true);
  }

  /** Convenience for single-section worlds, preserved from M0.1. */
  loadRoute(route: Route, config: GameConfig, spawnStationMetres = 0): void {
    this.loadWorld(World.single(route), config, spawnStationMetres, 0);
  }

  /**
   * M0 prototype reset (M0-G). Returns the player to station zero and keeps
   * the permanent ledger entries, including running experience (R08).
   */
  resetAfterFall(): void {
    const experienceBefore = this.state.progression.experienceMetres;
    const eligibleBefore = this.state.progression.eligibleRunningMetres;
    applyPrototypeReset(this.state);
    this.state.progression.experienceMetres = experienceBefore;
    this.state.progression.eligibleRunningMetres = eligibleBefore;
    this.state.progression.maxRunSpeedMetresPerSecond = this.config.progression.enabled
      ? maxRunSpeedForExperience(experienceBefore, this.config.progression)
      : 0;
    this.anchorSectionIndex = 0;
    this.floatingOrigin.resetAnchor(0);
    this.resetCountValue += 1;
    this.rebaseQueue = [];
    this.snapRequested = true;
    this.refreshPoses(true);
  }

  /**
   * Installs a restored state's anchor (M1.3 section 8).
   *
   * Called after `restoreSave` has written the state, and before the first
   * step or render. The anchor is load-bearing for airborne saves: `air*`
   * coordinates are expressed relative to the anchor chunk's start frame, so
   * restoring them without restoring the anchor would place the character in a
   * different frame -- potentially kilometres away, or inside geometry.
   *
   * Chunk geometry is a pure function of (seed, chunk index), so this
   * reconstructs the exact frame the save was taken in rather than an
   * approximation of it.
   */
  restoreAnchor(sectionIndex: number, chunkIndex: number): void {
    const section = Math.min(this.world.sections.length - 1, Math.max(0, sectionIndex));
    this.anchorSectionIndex = section;
    this.floatingOrigin.resetAnchor(Math.max(0, chunkIndex));
    this.world.invalidateCaches();
    this.rebaseQueue = [];
    // The camera must not interpolate from wherever it was to wherever the
    // save is: that would sweep it across the world over a second. A snap is
    // what a restore means.
    this.snapRequested = true;
    this.refreshPoses(true);
  }

  /**
   * The number of fixed steps this simulation has run. Exposed for the save's
   * attempt bookkeeping, which needs a monotonic measure of SIMULATED time.
   */
  get tickCount(): number {
    return this.state.tick;
  }

  /** Developer-only hard reset, including the progression ledger. */
  resetPrototype(): void {
    this.state = createGameState();
    this.state.progression.maxRunSpeedMetresPerSecond = this.config.progression.enabled
      ? maxRunSpeedForExperience(0, this.config.progression)
      : 0;
    this.anchorSectionIndex = 0;
    this.floatingOrigin.resetAnchor(0);
    this.resetCountValue += 1;
    this.rebaseQueue = [];
    this.snapRequested = true;
    this.refreshPoses(true);
  }

  /**
   * Developer-only: place the simulation at a logical station.
   *
   * Exists for the large-coordinate precision experiments (M0-F) and the
   * endpoint fixture. Deliberately not reachable from gameplay input, and
   * deliberately earns no running experience.
   */
  devJumpToStation(stationMetres: number, sectionIndex = this.state.player.sectionIndex): void {
    const player = this.state.player;
    const section = Math.min(this.world.sections.length - 1, Math.max(0, sectionIndex));
    const route = this.world.routeOf(section);
    player.sectionIndex = section;
    player.stationMetres = route.clampStationMetres(stationMetres);
    player.stationCompensationMetres = 0;
    player.lateralMetres = 0;
    player.heightMetres = 0;
    player.headingOffsetRadians = 0;
    player.speedMetresPerSecond = 0;
    player.verticalSpeedMetresPerSecond = 0;
    player.grounded = true;
    player.airborneCartesian = false;
    player.stationFrozen = false;
    const globalStation =
      this.world.section(section).routeStationOffsetMetres + player.stationMetres;
    this.state.distances.routePositionMetres = globalStation;
    if (globalStation > this.state.distances.furthestRoutePositionMetres) {
      this.state.distances.furthestRoutePositionMetres = globalStation;
    }
    this.anchorSectionIndex = section;
    this.floatingOrigin.resetAnchor(route.chunkIndexForStation(player.stationMetres));
    this.rebaseQueue = [];
    this.snapRequested = true;
    this.refreshPoses(true);
  }

  /** Nearest landable surface to the character. Developer diagnostic. */
  nearestSurface(): SurfaceHit | null {
    const player = this.state.player;
    const point = player.airborneCartesian
      ? { x: player.airPositionX, y: player.airPositionY, z: player.airPositionZ }
      : { x: this.currentPoseValue.x, y: this.currentPoseValue.y, z: this.currentPoseValue.z };
    return this.world.findSurface(point, this.anchor, DEFAULT_FIND_SURFACE_OPTIONS);
  }

  /** Recomputes the render pose from authoritative state. */
  private refreshPoses(collapsePrevious: boolean): void {
    const player = this.state.player;
    const anchor = this.anchor;

    let pose: RenderPose;
    if (player.airborneCartesian) {
      // Position comes straight from the Cartesian flight state. The "road"
      // orientation reported is that of the section taken off from, purely for
      // the camera's benefit.
      const reference = this.world.sampleAtStation(
        player.sectionIndex,
        player.stationMetres,
        anchor,
      );
      const horizontal = Math.hypot(player.airVelocityX, player.airVelocityZ);
      pose = {
        x: player.airPositionX,
        y: player.airPositionY,
        z: player.airPositionZ,
        yawRadians:
          horizontal > 1e-6
            ? Math.atan2(-player.airVelocityZ, player.airVelocityX)
            : reference.yawRadians,
        roadPitchRadians: reference.pitchRadians,
        roadYawRadians: reference.yawRadians,
        grounded: false,
        stationMetres: player.stationMetres,
      };
    } else {
      const sample = this.world.sampleAtStation(player.sectionIndex, player.stationMetres, anchor);
      const lateral = lateralDirection(sample.yawRadians);
      pose = {
        x: sample.position.x + lateral.x * player.lateralMetres,
        y: sample.position.y + player.heightMetres,
        z: sample.position.z + lateral.z * player.lateralMetres,
        yawRadians: sample.yawRadians + player.headingOffsetRadians,
        roadPitchRadians: sample.pitchRadians,
        roadYawRadians: sample.yawRadians,
        grounded: player.grounded,
        stationMetres: player.stationMetres,
      };
    }

    this.previousPoseValue = collapsePrevious ? pose : this.currentPoseValue;
    this.currentPoseValue = pose;
  }
}
