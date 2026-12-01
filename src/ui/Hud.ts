/**
 * Technical HUD (M0-I, extended by M0.1 §9).
 *
 * This is instrumentation, not the production journey interface (M10). It
 * exists so a human validator can see the authoritative numbers without
 * reading the source. Every value states its units.
 */

import type { GameConfig } from '../config/GameConfig.js';
import { ROUTE_LENGTH_METRES, WORLD_GENERATION_VERSION } from '../config/GameConfig.js';
import type { FixedTimestepStats } from '../core/GameLoop.js';
import type { Simulation } from '../core/Simulation.js';
import {
  effectiveRunSpeed,
  maxYawRateRadiansPerSecond,
  stoppingDistanceMetres,
  targetSpeedFor,
} from '../player/PlayerPhysics.js';
import { progressTowardCap } from '../core/Progression.js';
import { flightAvailability } from '../player/StaminaAndFlight.js';
import type { CameraSettings } from '../rendering/CameraController.js';
import type { DirectionalSpriteDiagnostics } from '../rendering/DirectionalSpriteExperiment.js';
import type { CharacterSpriteDiagnostics } from '../rendering/CharacterSprite.js';
import type { RendererStats } from '../rendering/Renderer.js';
import { float32UlpMetres } from '../core/FloatPrecision.js';

export interface HudInputs {
  readonly simulation: Simulation;
  readonly config: GameConfig;
  readonly loopStats: FixedTimestepStats;
  readonly rendererStats: RendererStats;
  readonly renderFps: number;
  readonly simulationHz: number;
  readonly paused: boolean;
  readonly inputClearedCount: number;
  readonly lastInputClearReason: string;
  /** Null when the speed-aware camera has not run yet. */
  readonly cameraSettings: CameraSettings | null;
  /** Label of the selected developer fixture, or null on the real route. */
  readonly fixtureLabel: string | null;
  /** State of the generated route manifest (M1 section 12). */
  readonly manifestStatus: string;
  /** The player's selected running-speed target; 0 means "use the maximum". */
  readonly runTargetMetresPerSecond: number;
  /** The formation the player is currently on (M1 section 18). */
  readonly formationLabel: string;
  readonly spriteDiagnostics: DirectionalSpriteDiagnostics | null;
  /** One line about the save, so section 13's HUD list is complete. */
  readonly saveStatus: string;
  /** Manifest status line (M1.4-A section 15). */
  readonly assetStatus: string;
  /** Production character sprite diagnostics, or null while placeholder. */
  readonly characterSprite: CharacterSpriteDiagnostics | null;
  readonly graphicsPreset: string;
}

function formatMetresAsKilometres(metres: number, fractionDigits = 3): string {
  return `${(metres / 1000).toLocaleString('en-US', {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  })} km`;
}

/**
 * The rows an ordinary player sees (M1.2 section 22).
 *
 * Section 22 lists exactly what the gameplay HUD should show and then warns
 * against it "resembl[ing] a technical debugging dashboard" -- which, since
 * M0, is precisely what this HUD has been. Every other row is still here and
 * is one keypress away (F2); it is simply not what the game shows by default
 * any more.
 *
 * The technical rows are not developer-only code: they report simulation state
 * that exists in a production build, and the production-isolation check is
 * about developer MODULES rather than about verbosity. Hiding them behind a
 * toggle is a presentation decision, not an exclusion.
 */
const GAMEPLAY_ROWS: readonly string[] = [
  'state',
  'speed',
  'runTarget',
  'stamina',
  'flight',
  'routePosition',
  'routeRemaining',
  'lifetimeRunning',
  'progression',
  // M1.4-A section 13 lists save status among the five things the gameplay HUD
  // shows. It was only in the pause menu and the save indicator before, so a
  // player running for an hour had no in-game confirmation that anything was
  // being kept.
  'save',
];

export class Hud {
  private readonly root: HTMLElement;
  private readonly rows = new Map<string, HTMLElement>();
  private readonly title: HTMLElement;
  /** False shows only `GAMEPLAY_ROWS`; true shows everything. */
  private technical = false;
  /** True hides the whole panel (F3). */
  private hidden = false;

  constructor(container: HTMLElement) {
    this.root = document.createElement('div');
    this.root.className = 'hud';
    this.root.setAttribute('data-testid', 'hud');
    container.appendChild(this.root);

    const title = document.createElement('div');
    title.className = 'hud-title';
    this.title = title;
    this.root.appendChild(title);

    for (const key of [
      'state',
      'speed',
      'routePosition',
      'routeRemaining',
      'furthest',
      'actualMovement',
      'lifetimeRunning',
      'ground',
      'simHz',
      'renderFps',
      'seed',
      'localPosition',
      'routeCoordinates',
      'progression',
      'runTarget',
      'stamina',
      'flight',
      'jumping',
      'shortcuts',
      'geometry',
      'braking',
      'cloudAndBoundary',
      'flightDetail',
      'cameraView',
      'precision',
      'chunks',
      'rebases',
      'inputCleared',
      'attempt',
      'fixture',
      'formation',
      'manifest',
      'sprite',
      'save',
      'assets',
      'characterSprite',
      'graphics',
    ]) {
      const row = document.createElement('div');
      row.className = 'hud-row';
      row.dataset.testid = `hud-${key}`;
      this.root.appendChild(row);
      this.rows.set(key, row);
    }
    this.applyMode();
  }

  /** Switches between the gameplay HUD and the full technical readout (F2). */
  toggleTechnical(): void {
    this.technical = !this.technical;
    this.applyMode();
  }

  get technicalVisible(): boolean {
    return this.technical;
  }

  /**
   * Hides the HUD entirely (M1.4-A section 13).
   *
   * A separate axis from the technical toggle, because they answer different
   * questions: F2 asks "how much detail", F3 asks "any at all". The second one
   * is what the owner needs to look at the view — this is a game about
   * atmosphere and a pilgrimage, and a permanent panel of numbers is at odds
   * with that. It is also how every screenshot of the scene gets taken without
   * an overlay across it.
   */
  setVisible(visible: boolean): void {
    this.hidden = !visible;
    this.root.style.display = visible ? '' : 'none';
  }

  toggleVisible(): void {
    this.setVisible(this.hidden);
  }

  get visible(): boolean {
    return !this.hidden;
  }

  private applyMode(): void {
    this.title.textContent = this.technical
      ? 'SNAKE WAY — TECHNICAL READOUT (F2, F3 hides)'
      : 'SNAKE WAY';
    for (const [key, row] of this.rows) {
      row.style.display = this.technical || GAMEPLAY_ROWS.includes(key) ? '' : 'none';
    }
  }

  private set(key: string, label: string, value: string): void {
    const row = this.rows.get(key);
    if (row === undefined) {
      return;
    }
    row.textContent = `${label.padEnd(18, ' ')} ${value}`;
  }

  update(inputs: HudInputs): void {
    const { simulation, loopStats, rendererStats } = inputs;
    const player = simulation.state.player;
    const distances = simulation.state.distances;
    const pose = simulation.currentPose;
    const chunkLength = simulation.route.config.chunkLengthMetres;
    const chunkIndex = simulation.route.chunkIndexForStation(player.stationMetres);
    const localStation = player.stationMetres - chunkIndex * chunkLength;

    this.set(
      'state',
      'movement',
      `${player.movementState}${inputs.paused ? '  [PAUSED]' : ''}${
        player.stationFrozen ? '  [station frozen]' : ''
      }`,
    );
    const movement = inputs.config.movement;
    const runSpeed = effectiveRunSpeed(simulation.state, movement);
    const targetSpeed = targetSpeedFor(simulation.currentIntent, movement, runSpeed);
    this.set(
      'speed',
      'speed',
      `${player.speedMetresPerSecond.toFixed(2)} m/s = ${(
        player.speedMetresPerSecond * 3.6
      ).toFixed(1)} km/h   target ${targetSpeed.toFixed(1)} m/s = ${(targetSpeed * 3.6).toFixed(
        0,
      )} km/h   vert ${player.verticalSpeedMetresPerSecond.toFixed(2)} m/s`,
    );
    this.set(
      'runTarget',
      'speed target',
      inputs.runTargetMetresPerSecond <= 0
        ? `max earned (${inputs.simulation.state.progression.maxRunSpeedMetresPerSecond.toFixed(0)} m/s)   [ and ] adjust`
        : `${inputs.runTargetMetresPerSecond.toFixed(0)} m/s of ${inputs.simulation.state.progression.maxRunSpeedMetresPerSecond.toFixed(
            0,
          )} m/s earned   [ and ] adjust`,
    );
    // ---- stamina and flight (M1.2 section 22) ------------------------------
    //
    // Section 22 asks for stamina, movement state, whether flight is active
    // and whether it is available, and warns against the ordinary HUD
    // becoming a debugging dashboard. These are two lines: a bar the player
    // can read at a glance, and a flight line that says what it can do.
    const stamina = inputs.simulation.config.stamina;
    const staminaFraction = Math.max(0, Math.min(1, player.staminaUnits / stamina.maximum));
    const filled = Math.round(staminaFraction * 20);
    this.set(
      'stamina',
      'stamina',
      `${'#'.repeat(filled)}${'.'.repeat(20 - filled)}  ${player.staminaUnits.toFixed(
        0,
      )} / ${stamina.maximum}   ${player.movementState}`,
    );
    const availability = flightAvailability(
      inputs.simulation.state,
      stamina,
      inputs.simulation.config.flight,
    );
    this.set(
      'flight',
      'flight',
      player.flying
        ? `ACTIVE   F to land   Space up / Ctrl down   -${inputs.simulation.config.stamina.flightCostPerSecond}/s`
        : availability.available
          ? 'ready   F to fly'
          : `unavailable (${availability.refusal ?? 'unknown'})`,
    );

    this.set('routePosition', 'route position', formatMetresAsKilometres(player.stationMetres, 6));
    // The percentage is the fraction TRAVELLED, which is the interesting
    // number, so it says so. Printed next to a "route remaining" distance with
    // no label it read as the remaining fraction, which it is not: the
    // screenshot evidence showed "999,995 km (5.014e-4 %)".
    this.set(
      'routeRemaining',
      'route remaining',
      `${formatMetresAsKilometres(ROUTE_LENGTH_METRES - player.stationMetres, 0)}  (${(
        (player.stationMetres / ROUTE_LENGTH_METRES) *
        100
      ).toExponential(3)} % travelled)`,
    );
    this.set(
      'furthest',
      'furthest route',
      formatMetresAsKilometres(distances.furthestRoutePositionMetres, 6),
    );
    this.set(
      'actualMovement',
      'actual movement',
      formatMetresAsKilometres(distances.actualMovementMetres, 6),
    );
    this.set(
      'lifetimeRunning',
      'lifetime running',
      formatMetresAsKilometres(distances.lifetimeRunningMetres, 6),
    );
    this.set(
      'ground',
      'contact',
      `${player.grounded ? 'GROUNDED' : 'AIRBORNE'}   lateral ${player.lateralMetres.toFixed(
        2,
      )} m / ±${simulation.route
        .halfWidthAtStation(player.stationMetres)
        .toFixed(2)} m   height ${player.heightMetres.toFixed(2)} m`,
    );
    this.set(
      'simHz',
      'simulation',
      `${inputs.simulationHz.toFixed(0)} Hz fixed   steps ${loopStats.totalSteps}   last frame ${
        loopStats.stepsLastFrame
      }   discarded ${loopStats.discardedSeconds.toFixed(2)} s`,
    );
    this.set(
      'renderFps',
      'render',
      `${inputs.renderFps.toFixed(0)} fps   draws ${rendererStats.drawCalls}   tris ${
        rendererStats.triangles
      }   chunk meshes ${rendererStats.chunkVisualCount}`,
    );
    this.set(
      'seed',
      'world seed',
      `"${simulation.route.worldSeed}" (0x${simulation.route.worldSeedWord
        .toString(16)
        .padStart(8, '0')})  genv${WORLD_GENERATION_VERSION}`,
    );
    this.set(
      'localPosition',
      'local position',
      `x ${pose.x.toFixed(2)}  y ${pose.y.toFixed(2)}  z ${pose.z.toFixed(2)}  yaw ${(
        (pose.yawRadians * 180) /
        Math.PI
      ).toFixed(1)}°`,
    );
    this.set(
      'routeCoordinates',
      'route coords',
      `chunk ${chunkIndex} / ${simulation.route.chunkCount}  local s ${localStation.toFixed(
        3,
      )} m  curvature ${simulation.route.curvatureAtStation(player.stationMetres).toExponential(2)} 1/m`,
    );
    const progression = simulation.state.progression;
    const progressionConfig = inputs.config.progression;
    this.set(
      'progression',
      'running progress',
      `max run ${runSpeed.toFixed(1)} m/s = ${(runSpeed * 3.6).toFixed(0)} km/h   xp ${formatMetresAsKilometres(
        progression.experienceMetres,
        3,
      )}   this attempt ${formatMetresAsKilometres(progression.attemptExperienceMetres, 3)}   ${
        progressionConfig.enabled
          ? `${(progressTowardCap(progression.experienceMetres, progressionConfig) * 100).toFixed(1)}% to cap ${progressionConfig.maximumRunSpeedMetresPerSecond} m/s`
          : 'progression disabled'
      }   [${progressionConfig.label}]`,
    );
    this.set(
      'jumping',
      'jump / airborne',
      `${player.airborneCartesian ? 'CARTESIAN FLIGHT' : 'grounded chart'}   section ${
        player.sectionIndex
      } of ${simulation.world.sections.length}   jump ${player.jumpArmed ? 'armed' : 'spent'}   hold ${player.jumpHoldRemainingSeconds.toFixed(
        2,
      )} s   flight ${player.flightHorizontalMetres.toFixed(1)} m`,
    );
    const distancesLedger = simulation.state.distances;
    this.set(
      'shortcuts',
      'shortcuts',
      `landings ${distancesLedger.successfulLandings}   cross-section ${
        distancesLedger.crossSectionJumps
      }   failed ${distancesLedger.failedJumps}   bypassed +${formatMetresAsKilometres(
        distancesLedger.bypassedForwardMetres,
        3,
      )} / -${formatMetresAsKilometres(distancesLedger.bypassedBackwardMetres, 3)}`,
    );

    const curvature = simulation.route.curvatureAtStation(player.stationMetres);
    const radius = curvature === 0 ? Number.POSITIVE_INFINITY : 1 / Math.abs(curvature);
    const halfWidth = simulation.route.halfWidthAtStation(player.stationMetres);
    this.set(
      'geometry',
      'road geometry',
      `width ${(halfWidth * 2).toFixed(2)} m   curvature ${curvature.toExponential(
        3,
      )} 1/m   radius ${Number.isFinite(radius) ? `${radius.toExponential(3)} m` : 'straight'}   ${
        curvature > 0 ? 'left' : curvature < 0 ? 'right' : '-'
      }`,
    );
    // Coasting and braking distances side by side, because the difference is
    // the point of M1.2 section 11: the player needs to know what the brake
    // buys before a curve, not after it.
    const speed = Math.abs(player.speedMetresPerSecond);
    const brakeDistance = (speed * speed) / (2 * movement.activeBrakeMetresPerSecondSquared);
    this.set(
      'braking',
      'braking / steering',
      `coast ${stoppingDistanceMetres(player.speedMetresPerSecond, movement, runSpeed).toFixed(
        0,
      )} m   BRAKE ${brakeDistance.toFixed(0)} m (Ctrl)   max yaw ${maxYawRateRadiansPerSecond(
        player.speedMetresPerSecond,
        movement,
        runSpeed,
      ).toExponential(
        2,
      )} rad/s (${movement.steeringModel})   substeps ${simulation.lastSubstepCount}`,
    );

    // ---- developer diagnostics for the vertical world (section 22) ---------
    const cloudAltitude = simulation.cloudRelativeAltitudeMetres;
    const roadElevation = simulation.roadElevationMetres;
    const boundary = inputs.config.presentation.fallResetHeightMetres;
    this.set(
      'cloudAndBoundary',
      'elevation / cloud / boundary',
      roadElevation === null
        ? 'authored test world: no generated elevation'
        : `road ${roadElevation.toFixed(0)} m   cloud top ${inputs.config.presentation.cloudSurfaceElevationMetres.toFixed(
            0,
          )} m   ${
            cloudAltitude === null
              ? ''
              : cloudAltitude < 0
                ? `IN CLOUD (${(-cloudAltitude).toFixed(0)} m deep)`
                : `${cloudAltitude.toFixed(0)} m above cloud`
          }   boundary ${boundary.toFixed(0)} m below the surface left${
            player.attemptFailed ? '   ATTEMPT FAILED' : ''
          }`,
    );
    const flightConfig = inputs.config.flight;
    const flightSeconds =
      player.staminaUnits / Math.max(1e-6, inputs.config.stamina.flightCostPerSecond);
    this.set(
      'flightDetail',
      'flight (developer)',
      `${player.flying ? (player.flightAccelerated ? 'ACCELERATED' : 'powered') : 'idle'}   ceiling ${(player.flightAccelerated ? flightConfig.acceleratedMaxSpeedMetresPerSecond : flightConfig.maxSpeedMetresPerSecond).toFixed(0)} m/s   altitude cap ${flightConfig.maxAltitudeAboveRoadMetres} m   ${flightSeconds.toFixed(
        1,
      )} s of flight left   flown ${(distances.poweredFlightMetres / 1000).toFixed(
        3,
      )} km in ${distances.flightActivations} activations   recoveries ${distances.flightRecoveries}`,
    );

    const camera = inputs.cameraSettings;
    this.set(
      'cameraView',
      'camera / visibility',
      camera === null
        ? 'not initialised'
        : `look-ahead ${camera.lookAheadMetres.toFixed(0)} m   visible road ${camera.farPlaneMetres.toFixed(
            0,
          )} m   fov ${camera.fieldOfViewDegrees.toFixed(1)}° vert   dist ${camera.followDistanceMetres.toFixed(
            1,
          )} m   height ${camera.followHeightMetres.toFixed(1)} m`,
    );

    const localMagnitude = Math.max(1, Math.abs(pose.x), Math.abs(pose.y), Math.abs(pose.z));
    this.set(
      'precision',
      'local precision',
      `float32 resolution ${float32UlpMetres(localMagnitude).toExponential(3)} m at |local| ${localMagnitude.toFixed(
        0,
      )} m   station float64 step ${(Math.abs(player.stationMetres) < 1
        ? 0
        : 2 ** (Math.floor(Math.log2(player.stationMetres)) - 52)
      ).toExponential(3)} m`,
    );
    this.set(
      'chunks',
      'chunk load',
      `window ${-inputs.config.render.chunksBehind}..+${inputs.config.render.chunksAhead}   meshes ${
        rendererStats.chunkVisualCount
      }   cached ${simulation.route.cachedChunkCount}/${
        simulation.route.config.chunkCacheSize
      }   built ${simulation.route.builtChunkCount}   chunk length ${simulation.route.config.chunkLengthMetres} m`,
    );
    this.set('fixture', 'test fixture', inputs.fixtureLabel ?? 'none — real route (Snake Way)');
    this.set('formation', 'formation', inputs.formationLabel);
    this.set('manifest', 'route manifest', inputs.manifestStatus);
    const sprite = inputs.spriteDiagnostics;
    this.set(
      'sprite',
      'sprite experiment',
      sprite === null
        ? 'off (primitive placeholder)'
        : `${sprite.directionCount} directions   step ${sprite.quantisationStepDegrees.toFixed(
            1,
          )}°   error ${sprite.directionErrorDegrees.toFixed(1)}°   ${sprite.state} f${
            sprite.frame
          }   atlas ${sprite.atlasFrameCount} frames`,
    );
    this.set(
      'rebases',
      'origin rebases',
      `${simulation.floatingOrigin.rebaseCount}   anchor chunk ${simulation.floatingOrigin.anchorChunkIndex}   chunks built ${simulation.route.builtChunkCount}`,
    );
    this.set('save', 'save', inputs.saveStatus);
    this.set('assets', 'production assets', inputs.assetStatus);
    const sprite2 = inputs.characterSprite;
    this.set(
      'characterSprite',
      'character art',
      sprite2 === null || !sprite2.hasArtwork
        ? 'placeholder (no approved artwork integrated)'
        : `${sprite2.atlasCount} atlas / ${sprite2.directionCount} dir   ${sprite2.drawnState}${
            sprite2.stateSubstituted ? ` (for ${sprite2.requestedState})` : ''
          } f${sprite2.frame}   dir error ${sprite2.directionErrorDegrees.toFixed(
            1,
          )}°${sprite2.directionCoarse ? ' COARSE' : ''}   ${sprite2.cyclesPerSecond.toFixed(
            2,
          )} cyc/s`,
    );
    this.set(
      'graphics',
      'graphics',
      `${inputs.graphicsPreset}   clouds ${rendererStats.cloud.sheetCount} sheets @ ${
        rendererStats.cloud.texturePixels
      } px (${(rendererStats.cloud.textureBytes / 1024 / 1024).toFixed(
        1,
      )} MB)   geometries ${rendererStats.geometries}   textures ${
        rendererStats.textures
      }   programs ${rendererStats.programs}`,
    );
    this.set(
      'inputCleared',
      'input cleared',
      `${inputs.inputClearedCount}x  last: ${inputs.lastInputClearReason}`,
    );
    this.set(
      'attempt',
      'attempt',
      `#${simulation.state.attemptNumber}   falls ${simulation.state.fallCount}   resets ${simulation.resetCount}`,
    );
  }
}
