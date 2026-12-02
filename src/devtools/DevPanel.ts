/**
 * Developer-only panel (M0-I, extended by M0.1).
 *
 * Excluded from production builds: `src/main.ts` reaches this module only
 * through a dynamic import inside an `if (DEVTOOLS_ENABLED)` branch, which a
 * production build evaluates to `false` and drops. `npm run check:production`
 * asserts that no symbol from this file survives.
 *
 * Isolated from gameplay: it only calls documented developer APIs
 * (`Simulation.resetPrototype`, `Simulation.devJumpToStation`, renderer
 * toggles) and never reaches into simulation internals. It must be excluded
 * from a production build; see docs/milestones/M0.md.
 *
 * It contains no gameplay teleportation and no movement assistance. The
 * station-jump control is explicitly labelled as a coordinate experiment and
 * resets the attempt's distance semantics' starting point rather than
 * "helping" the player along.
 */

import './DevPanel.css';
import {
  ACCELERATED_PROGRESSION,
  DEFAULT_PROGRESSION,
  PROGRESSION_DISABLED,
  type GameConfig,
  ROUTE_LENGTH_METRES,
  SKY_PALETTE_ANIME,
  SKY_PALETTE_APPROVED,
} from '../config/GameConfig.js';
import { experienceForMaxRunSpeed, maxRunSpeedForExperience } from '../core/Progression.js';
import { hashSeedString } from '../core/Rng.js';
import {
  cellIndexForStation,
  formationForCell,
  formationForStation,
  FORMATION_CELL_LENGTH_METRES,
  type FormationType,
} from '../world/Formations.js';
import { planGradeAt } from '../world/FormationPlan.js';
import { lateralDirection } from '../world/Frames.js';
import { VERTICAL_CHARACTERS, type VerticalCharacter } from '../world/VerticalProfiles.js';
import {
  PRINCESS_SNAKE_NOMINAL_STATION_METRES,
  regionForStation,
  reservationForStation,
  trunkHeadingRadians,
} from '../world/MacroRoute.js';
import { effectiveRunSpeed } from '../player/PlayerPhysics.js';
import { buildTestWorld, type TestWorldId } from './JumpTestWorld.js';
import {
  PalaceSilhouette,
  PALACE_LATERAL_OFFSET_METRES,
  PALACE_VERTICAL_OFFSET_METRES,
} from './PalaceSilhouette.js';
import { PlanetPlaceholder } from './PlanetPlaceholder.js';
import type { Simulation } from '../core/Simulation.js';
import type { Renderer } from '../rendering/Renderer.js';
import { Route } from '../world/Route.js';
import {
  DEFAULT_PROBE_STATIONS_KILOMETRES,
  formatPrecisionProbe,
  runPrecisionProbe,
} from './PrecisionProbe.js';
import {
  buildFixture,
  GEOMETRY_PRESETS,
  SPEED_FIXTURES,
  type FixtureId,
  type GeometryPresetId,
} from './SpeedFixtures.js';

export interface DevPanelOptions {
  readonly simulation: Simulation;
  readonly renderer: Renderer;
  readonly getConfig: () => GameConfig;
  readonly setConfig: (config: GameConfig) => void;
  /** The unmodified default config, used to restore the real route. */
  readonly baseConfig: GameConfig;
  readonly setFixtureLabel: (label: string | null) => void;
  readonly container: HTMLElement;
  /**
   * Called before any operation that changes gameplay state (M1.3 §21).
   *
   * Developer operations produce states that are not the result of play --
   * teleporting, granting experience, setting stamina, loading a test world --
   * and section 21 requires that they cannot contaminate the player's
   * persistent progress. The panel reports them and persistence stops saving;
   * the panel does not need to know what the consequence is.
   */
  readonly onDeveloperStateChange?: (operation: string) => void;
}

const SPRITE_DIRECTION_CHOICES = [8, 16, 32] as const;

/**
 * Highest speed the simulation has actually been validated at.
 *
 * This is the M0.1 F10 fixture target (100,000 km/h), which the high-speed
 * integration suite exercises directly. It is a VALIDATED bound, not a
 * simulation limit: nothing in the physics breaks above it, but nothing has
 * been tested above it either.
 */
const MAX_VALIDATED_SPEED_METRES_PER_SECOND = 27_778;

/** Speed presets the brief asks for in M0.2 §3. */
/**
 * Normal-gameplay presets stop at the experimental 500 m/s ceiling (M1.1
 * section 7, ADR-0015 -- which is `proposed` and awaits the owner). Everything
 * above it is a developer experiment and is listed separately so the boundary
 * is visible in the panel itself.
 *
 * 150 and 300 moved from the developer row to the normal one when the ceiling
 * rose: they are now reachable in play, and leaving them labelled "beyond the
 * cap" would have misreported the cap.
 */
const SPEED_PRESETS_METRES_PER_SECOND = [8, 30, 60, 100, 150, 200, 300] as const;
const DEVELOPER_SPEED_PRESETS_METRES_PER_SECOND = [500, 1000] as const;

interface SliderSpec {
  readonly label: string;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly get: (config: GameConfig) => number;
  readonly set: (config: GameConfig, value: number) => GameConfig;
  /** True when changing this invalidates built chunk meshes. */
  readonly rebuildsGeometry?: boolean;
}

const SLIDERS: readonly SliderSpec[] = [
  {
    label: 'walk speed (m/s)',
    min: 1,
    max: 20,
    step: 0.1,
    get: (c) => c.movement.walkSpeedMetresPerSecond,
    set: (c, v) => ({ ...c, movement: { ...c.movement, walkSpeedMetresPerSecond: v } }),
  },
  {
    // M0.2 §3: this cap was 60, which is why the owner could not test faster.
    // It was a developer UI limit and nothing else; the simulation was already
    // validated to 27,778 m/s by the M0.1 fixtures.
    label: 'run speed (m/s)',
    min: 1,
    max: MAX_VALIDATED_SPEED_METRES_PER_SECOND,
    step: 1,
    get: (c) => c.movement.runSpeedMetresPerSecond,
    set: (c, v) => ({ ...c, movement: { ...c.movement, runSpeedMetresPerSecond: v } }),
  },
  {
    label: 'acceleration (m/s²)',
    min: 1,
    max: 80,
    step: 0.5,
    get: (c) => c.movement.accelerationMetresPerSecondSquared,
    set: (c, v) => ({
      ...c,
      movement: { ...c.movement, accelerationMetresPerSecondSquared: v },
    }),
  },
  {
    label: 'deceleration (m/s²)',
    min: 1,
    max: 80,
    step: 0.5,
    get: (c) => c.movement.decelerationMetresPerSecondSquared,
    set: (c, v) => ({
      ...c,
      movement: { ...c.movement, decelerationMetresPerSecondSquared: v },
    }),
  },
  {
    label: 'steering (rad/s)',
    min: 0.2,
    max: 8,
    step: 0.1,
    get: (c) => c.movement.steeringRadiansPerSecond,
    set: (c, v) => ({ ...c, movement: { ...c.movement, steeringRadiansPerSecond: v } }),
  },
  {
    label: 'jump takeoff (m/s)',
    min: 2,
    max: 60,
    step: 0.5,
    get: (c) => c.movement.jumpImpulseMetresPerSecond,
    set: (c, v) => ({ ...c, movement: { ...c.movement, jumpImpulseMetresPerSecond: v } }),
  },
  {
    label: 'jump hold (s)',
    min: 0,
    max: 1,
    step: 0.02,
    get: (c) => c.movement.jumpHoldSeconds,
    set: (c, v) => ({ ...c, movement: { ...c.movement, jumpHoldSeconds: v } }),
  },
  {
    label: 'jump hold lift (m/s²)',
    min: 0,
    max: 80,
    step: 1,
    get: (c) => c.movement.jumpHoldAccelerationMetresPerSecondSquared,
    set: (c, v) => ({
      ...c,
      movement: { ...c.movement, jumpHoldAccelerationMetresPerSecondSquared: v },
    }),
  },
  {
    label: 'air steering (rad/s)',
    min: 0,
    max: 4,
    step: 0.05,
    get: (c) => c.movement.airborneSteeringRadiansPerSecond,
    set: (c, v) => ({
      ...c,
      movement: { ...c.movement, airborneSteeringRadiansPerSecond: v },
    }),
  },
  {
    label: 'air acceleration (m/s²)',
    min: 0,
    max: 40,
    step: 0.5,
    get: (c) => c.movement.airborneAccelerationMetresPerSecondSquared,
    set: (c, v) => ({
      ...c,
      movement: { ...c.movement, airborneAccelerationMetresPerSecondSquared: v },
    }),
  },
  {
    label: 'landing tolerance (m)',
    min: 0.1,
    max: 6,
    step: 0.1,
    get: (c) => c.movement.landingToleranceMetres,
    set: (c, v) => ({ ...c, movement: { ...c.movement, landingToleranceMetres: v } }),
  },
  {
    label: 'gravity (m/s²)',
    min: 1,
    max: 80,
    step: 0.5,
    get: (c) => c.movement.gravityMetresPerSecondSquared,
    set: (c, v) => ({ ...c, movement: { ...c.movement, gravityMetresPerSecondSquared: v } }),
  },
  {
    label: 'character height (m)',
    min: 0.5,
    max: 4,
    step: 0.05,
    get: (c) => c.character.heightMetres,
    set: (c, v) => ({ ...c, character: { ...c.character, heightMetres: v } }),
  },
  {
    label: 'road width (m)',
    min: 3,
    max: 40,
    step: 0.5,
    get: (c) => c.route.roadWidthMetres,
    set: (c, v) => ({ ...c, route: { ...c.route, roadWidthMetres: v } }),
    rebuildsGeometry: true,
  },
  {
    label: 'camera distance (m)',
    min: 2,
    max: 40,
    step: 0.25,
    get: (c) => c.camera.followDistanceMetres,
    set: (c, v) => ({ ...c, camera: { ...c.camera, followDistanceMetres: v } }),
  },
  {
    label: 'camera height (m)',
    min: 0.5,
    max: 20,
    step: 0.1,
    get: (c) => c.camera.followHeightMetres,
    set: (c, v) => ({ ...c, camera: { ...c.camera, followHeightMetres: v } }),
  },
  {
    label: 'camera FOV (deg)',
    min: 30,
    max: 110,
    step: 1,
    get: (c) => c.camera.fieldOfViewDegrees,
    set: (c, v) => ({ ...c, camera: { ...c.camera, fieldOfViewDegrees: v } }),
  },
];

export class DevPanel {
  private readonly options: DevPanelOptions;
  private readonly root: HTMLElement;
  private readonly geometryReadout: HTMLElement;
  private readonly probeReadout: HTMLElement;
  private fixtureReadout!: HTMLElement;
  private speedReadout!: HTMLElement;
  private routeReadout?: HTMLElement;
  /** M1.5 §13 serpent-edge diagnostics. */
  private edgeReadout?: HTMLElement;
  /** M1.4-E05-D §10 celestial horizon diagnostics. */
  private horizonReadout?: HTMLElement;
  private worldReadout!: HTMLElement;
  private lastSpeedRequest: number | null = null;
  private readonly planet: PlanetPlaceholder;
  private readonly palace: PalaceSilhouette;
  private presetButtons = new Map<GeometryPresetId, HTMLButtonElement>();
  private presetId: GeometryPresetId = 'balanced';
  private activeFixtureId: FixtureId | null = null;
  private spriteDirectionIndex = 1;
  /**
   * Label refreshers for the toggle buttons.
   *
   * Loading a fixture replaces the entire configuration, so every toggle that
   * displays a config value goes stale. `refresh()` re-runs these.
   */
  private readonly labelSyncs: (() => void)[] = [];
  private visible = false;

  constructor(options: DevPanelOptions) {
    this.options = options;
    this.planet = new PlanetPlaceholder(options.renderer.scene);
    this.palace = new PalaceSilhouette(options.renderer.scene);
    this.root = document.createElement('div');
    this.root.className = 'dev-panel';
    this.root.dataset.testid = 'dev-panel';
    this.root.hidden = true;
    options.container.appendChild(this.root);

    const header = document.createElement('div');
    header.className = 'dev-panel-title';
    header.textContent = 'DEVELOPER TOOLS (F1) — not part of gameplay';
    this.root.appendChild(header);

    this.root.appendChild(this.buildActions());
    this.root.appendChild(this.buildSpeedControls());
    this.root.appendChild(this.buildProgressionControls());
    this.root.appendChild(this.buildRouteInspector());
    this.root.appendChild(this.buildCloudControls());
    this.root.appendChild(this.buildSerpentEdgeControls());
    this.root.appendChild(this.buildCelestialHorizonControls());
    this.root.appendChild(this.buildTestWorldControls());
    this.root.appendChild(this.buildFixtureControls());
    this.root.appendChild(this.buildToggles());
    this.root.appendChild(this.buildSliders());

    const geometryHeader = document.createElement('div');
    geometryHeader.className = 'dev-section';
    geometryHeader.textContent = 'pathway geometry at current station';
    this.root.appendChild(geometryHeader);
    this.geometryReadout = document.createElement('pre');
    this.geometryReadout.className = 'dev-pre';
    this.geometryReadout.dataset.testid = 'dev-geometry';
    this.root.appendChild(this.geometryReadout);

    this.root.appendChild(this.buildStationJumps());

    this.probeReadout = document.createElement('pre');
    this.probeReadout.className = 'dev-pre';
    this.probeReadout.dataset.testid = 'dev-precision';
    this.root.appendChild(this.probeReadout);
  }

  get isVisible(): boolean {
    return this.visible;
  }

  toggle(): void {
    this.visible = !this.visible;
    this.root.hidden = !this.visible;
  }

  /**
   * Places the palace silhouette when the player is near the reserved station.
   *
   * M1.1 section 15: the owner could not find Princess Snake because the
   * reservation was invisible. This makes the location findable from the road
   * without implying the quest exists.
   *
   * The placement is computed from the road surface at the reserved station
   * and offset laterally, so it tracks the road's own geometry rather than
   * being pinned to a guessed coordinate.
   */
  private refreshPalaceSilhouette(): void {
    const simulation = this.options.simulation;
    const player = simulation.state.player;
    // Only on the real route, and only when close enough to see it.
    const distance = Math.abs(player.stationMetres - PRINCESS_SNAKE_NOMINAL_STATION_METRES);
    if (simulation.world.sections.length !== 1 || distance > 6_000) {
      this.palace.hide();
      return;
    }
    const sample = simulation.world.sampleAtStation(
      0,
      PRINCESS_SNAKE_NOMINAL_STATION_METRES,
      simulation.anchor,
    );
    const normal = lateralDirection(sample.yawRadians);
    this.palace.show({
      centre: {
        x: sample.position.x + normal.x * PALACE_LATERAL_OFFSET_METRES,
        y: sample.position.y + PALACE_VERTICAL_OFFSET_METRES,
        z: sample.position.z + normal.z * PALACE_LATERAL_OFFSET_METRES,
      },
      yawRadians: sample.yawRadians,
    });
  }

  /** Populates the route inspector readout. Called from `refresh`. */
  private refreshRouteReadout(): void {
    if (this.routeReadout === undefined) {
      return;
    }
    const simulation = this.options.simulation;
    const config = this.options.getConfig();
    const player = simulation.state.player;
    const seedWord = hashSeedString(simulation.route.worldSeed);
    const station = player.stationMetres;
    const formation = formationForStation(seedWord, station, config.route);
    const region = regionForStation(seedWord, station);
    const reservation = reservationForStation(station);
    const chunkIndex = simulation.route.chunkIndexForStation(station);
    const curvature = simulation.route.curvatureAtStation(station);
    const foreign = simulation.world.foreignChunksFor(chunkIndex);
    const distances = simulation.state.distances;

    const lines: string[] = [];
    lines.push(`station        ${(station / 1000).toFixed(3)} km of 1,000,000 km`);
    lines.push(`chunk / cell   ${chunkIndex} / ${cellIndexForStation(station)}`);
    lines.push(`region         ${region.label}`);
    lines.push(`formation      ${formation.label}`);
    lines.push(
      `  spans        ${(formation.startStationMetres / 1000).toFixed(1)}..${(
        (formation.startStationMetres + formation.lengthMetres) /
        1000
      ).toFixed(1)} km`,
    );
    lines.push(
      `  trunk        heading ${(
        (trunkHeadingRadians(formation.cellIndex) * 180) /
        Math.PI
      ).toFixed(
        2,
      )} deg, correction ${((formation.trunkCorrectionRadians ?? 0) * 1000).toFixed(2)} mrad`,
    );
    lines.push(
      `  shortcut     ${
        formation.proximity === null
          ? 'none — this formation is not jumpable'
          : `${formation.proximity.gapMetres.toFixed(1)} m ${formation.proximity.axis}, ${
              formation.proximity.opportunities
            } opportunities, skips ${formation.proximity.routeSeparationMetres.toFixed(0)} m each`
      }`,
    );
    lines.push(`reservation    ${reservation === null ? 'none' : reservation.id}`);
    lines.push(
      `local geometry curvature ${curvature.toExponential(3)} /m = R ${
        Math.abs(curvature) < 1e-9 ? 'straight' : `${(1 / Math.abs(curvature)).toFixed(0)} m`
      }, width ${config.route.roadWidthMetres} m`,
    );
    lines.push(
      `  followable   needs ${(player.speedMetresPerSecond * Math.abs(curvature)).toFixed(
        3,
      )} rad/s at the current speed`,
    );
    lines.push(
      `nearby road    ${
        foreign.length === 0
          ? 'no non-adjacent chunks in collision range'
          : foreign
              .slice(0, 6)
              .map(
                (index) =>
                  `chunk ${index} (${((index * config.route.chunkLengthMetres) / 1000).toFixed(1)} km)`,
              )
              .join(', ')
      }`,
    );
    lines.push(
      `distances      route ${(station / 1000).toFixed(3)} km, travelled ${(
        distances.actualMovementMetres / 1000
      ).toFixed(3)} km, bypassed +${(distances.bypassedForwardMetres / 1000).toFixed(3)}/-${(
        distances.bypassedBackwardMetres / 1000
      ).toFixed(3)} km`,
    );
    this.routeReadout.textContent = lines.join('\n');
  }

  private buildActions(): HTMLElement {
    const row = document.createElement('div');
    row.className = 'dev-row';

    const reset = document.createElement('button');
    reset.textContent = 'Reset prototype';
    reset.dataset.testid = 'dev-reset';
    reset.addEventListener('click', () => {
      this.options.onDeveloperStateChange?.('reset the prototype');
      this.options.simulation.resetPrototype();
    });
    row.appendChild(reset);

    const forceFall = document.createElement('button');
    forceFall.textContent = 'Force prototype reset (simulate fall)';
    forceFall.dataset.testid = 'dev-force-fall';
    forceFall.addEventListener('click', () => {
      // A forced reset is NOT a gameplay failure: it must not be recorded as
      // a failed attempt in the player's history, which is why it reports
      // itself as a developer operation and stops saving.
      this.options.onDeveloperStateChange?.('force a prototype reset');
      this.options.simulation.resetAfterFall();
    });
    row.appendChild(forceFall);

    return row;
  }

  /**
   * Manual running-speed selection (M0.2 §3).
   *
   * Setting a speed here DISABLES running progression, because otherwise the
   * progression curve would immediately override whatever was chosen. The
   * active configuration and the validated bound are both displayed.
   */
  private buildSpeedControls(): HTMLElement {
    const wrapper = document.createElement('div');
    const header = document.createElement('div');
    header.className = 'dev-section';
    header.textContent = 'manual running speed (disables progression)';
    wrapper.appendChild(header);

    const row = document.createElement('div');
    row.className = 'dev-row';
    for (const speed of SPEED_PRESETS_METRES_PER_SECOND) {
      const button = document.createElement('button');
      button.textContent = `${speed} m/s`;
      button.title = `${(speed * 3.6).toFixed(0)} km/h`;
      button.dataset.testid = `dev-speed-${speed}`;
      button.addEventListener('click', () => this.setManualRunSpeed(speed));
      row.appendChild(button);
    }
    wrapper.appendChild(row);

    const developerHeader = document.createElement('div');
    developerHeader.className = 'dev-section';
    developerHeader.textContent = 'above the 300 m/s production cap (developer research only)';
    wrapper.appendChild(developerHeader);

    const developerRow = document.createElement('div');
    developerRow.className = 'dev-row';
    for (const speed of DEVELOPER_SPEED_PRESETS_METRES_PER_SECOND) {
      const button = document.createElement('button');
      button.textContent = `${speed} m/s`;
      button.title = `${(speed * 3.6).toFixed(0)} km/h — above the production cap`;
      button.dataset.testid = `dev-speed-${speed}`;
      button.addEventListener('click', () => this.setManualRunSpeed(speed));
      developerRow.appendChild(button);
    }
    wrapper.appendChild(developerRow);

    const customRow = document.createElement('div');
    customRow.className = 'dev-row';
    const label = document.createElement('span');
    label.textContent = 'custom m/s:';
    const numeric = document.createElement('input');
    numeric.type = 'number';
    numeric.min = '0.5';
    numeric.max = String(MAX_VALIDATED_SPEED_METRES_PER_SECOND);
    numeric.step = 'any';
    numeric.value = String(this.options.getConfig().movement.runSpeedMetresPerSecond);
    numeric.dataset.testid = 'dev-speed-custom';
    numeric.style.width = '90px';
    const apply = document.createElement('button');
    apply.textContent = 'Apply';
    apply.dataset.testid = 'dev-speed-apply';
    const applyNumeric = (): void => {
      const value = Number(numeric.value);
      if (!Number.isFinite(value)) {
        return;
      }
      this.setManualRunSpeed(value);
      numeric.value = String(this.options.getConfig().movement.runSpeedMetresPerSecond);
    };
    apply.addEventListener('click', applyNumeric);
    numeric.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        applyNumeric();
      }
    });
    customRow.appendChild(label);
    customRow.appendChild(numeric);
    customRow.appendChild(apply);
    wrapper.appendChild(customRow);

    this.speedReadout = document.createElement('pre');
    this.speedReadout.className = 'dev-pre';
    this.speedReadout.dataset.testid = 'dev-speed-readout';
    wrapper.appendChild(this.speedReadout);

    return wrapper;
  }

  /** Clamps to the validated bound and reports what it did. */
  private setManualRunSpeed(speedMetresPerSecond: number): void {
    this.options.onDeveloperStateChange?.(`override the run speed to ${speedMetresPerSecond} m/s`);
    const clamped = Math.min(
      MAX_VALIDATED_SPEED_METRES_PER_SECOND,
      Math.max(0.5, speedMetresPerSecond),
    );
    const current = this.options.getConfig();
    this.options.setConfig({
      ...current,
      progression: { ...current.progression, enabled: false, label: 'disabled (manual speed)' },
      movement: { ...current.movement, runSpeedMetresPerSecond: clamped },
    });
    this.lastSpeedRequest = speedMetresPerSecond;
  }

  /** Running progression controls (M0.2 §4). */
  private buildProgressionControls(): HTMLElement {
    const wrapper = document.createElement('div');
    const header = document.createElement('div');
    header.className = 'dev-section';
    header.textContent = 'running progression (experimental)';
    wrapper.appendChild(header);

    const row = document.createElement('div');
    row.className = 'dev-row';

    const presets: readonly [string, string, typeof DEFAULT_PROGRESSION][] = [
      ['normal', 'dev-progression-normal', DEFAULT_PROGRESSION],
      ['ACCELERATED (testing)', 'dev-progression-accelerated', ACCELERATED_PROGRESSION],
      ['disabled', 'dev-progression-disabled', PROGRESSION_DISABLED],
    ];
    for (const [label, testid, preset] of presets) {
      const button = document.createElement('button');
      button.textContent = label;
      button.dataset.testid = testid;
      button.addEventListener('click', () => {
        this.options.onDeveloperStateChange?.(`switch progression to ${label}`);
        const current = this.options.getConfig();
        this.options.setConfig({
          ...current,
          progression: preset,
          movement: {
            ...current.movement,
            runSpeedMetresPerSecond: preset.enabled
              ? preset.baseRunSpeedMetresPerSecond
              : current.movement.runSpeedMetresPerSecond,
          },
        });
      });
      row.appendChild(button);
    }
    wrapper.appendChild(row);

    const xpRow = document.createElement('div');
    xpRow.className = 'dev-row';
    const clear = document.createElement('button');
    clear.textContent = 'Clear experience';
    clear.dataset.testid = 'dev-progression-clear';
    clear.addEventListener('click', () => {
      this.options.onDeveloperStateChange?.('clear experience');
      const progression = this.options.simulation.state.progression;
      progression.experienceMetres = 0;
      progression.attemptExperienceMetres = 0;
      progression.eligibleRunningMetres = 0;
    });
    xpRow.appendChild(clear);

    // 500 is the experimental ceiling (ADR-0015): without a grant for it the
    // panel cannot put the player at the speed the owner is being asked to
    // judge, since earning it by running takes hours.
    for (const target of [60, 100, 300] as const) {
      const button = document.createElement('button');
      button.textContent = `Grant xp for ${target} m/s`;
      button.dataset.testid = `dev-progression-grant-${target}`;
      button.addEventListener('click', () => {
        this.options.onDeveloperStateChange?.(`grant experience for ${target} m/s`);
        const config = this.options.getConfig().progression;
        const needed = experienceForMaxRunSpeed(target, config);
        const progression = this.options.simulation.state.progression;
        progression.experienceMetres = Math.max(progression.experienceMetres, needed);
      });
      xpRow.appendChild(button);
    }
    wrapper.appendChild(xpRow);

    // Infinite stamina. Added for the M1.4-D2-R cloud evaluation: judging the
    // Other World means flying around it for minutes at a time, and ordinary
    // flight drains the bar in seconds.
    const staminaRow = document.createElement('div');
    staminaRow.className = 'dev-row';
    const infinite = document.createElement('button');
    infinite.dataset.testid = 'dev-stamina-infinite';
    const syncInfinite = (): void => {
      infinite.textContent = `Stamina: ${
        this.options.getConfig().stamina.infiniteStamina ? 'INFINITE' : 'normal'
      }`;
    };
    infinite.addEventListener('click', () => {
      const current = this.options.getConfig();
      const next = !current.stamina.infiniteStamina;
      // Suspends saving in BOTH directions: once a session has had infinite
      // stamina its progress is not something play could have produced, and
      // switching back does not undo that.
      this.options.onDeveloperStateChange?.(
        next ? 'infinite stamina enabled' : 'infinite stamina disabled',
      );
      this.options.setConfig({
        ...current,
        stamina: { ...current.stamina, infiniteStamina: next },
      });
      if (next) {
        this.options.simulation.state.player.staminaUnits = current.stamina.maximum;
      }
      syncInfinite();
    });
    syncInfinite();
    this.labelSyncs.push(syncInfinite);
    staminaRow.appendChild(infinite);

    const refill = document.createElement('button');
    refill.textContent = 'Refill stamina';
    refill.dataset.testid = 'dev-stamina-refill';
    refill.addEventListener('click', () => {
      this.options.onDeveloperStateChange?.('refilled stamina');
      this.options.simulation.state.player.staminaUnits = this.options.getConfig().stamina.maximum;
    });
    staminaRow.appendChild(refill);
    wrapper.appendChild(staminaRow);

    return wrapper;
  }

  /**
   * Procedural cloud research controls (M1.4-D2-O §13).
   *
   * Every one of these is an experimental research setting and none is a
   * player-facing option. They act on the developer-only cloud prototype
   * through the renderer, which loads it by dynamic import, so none of this
   * reaches a production bundle.
   */
  private buildCloudControls(): HTMLElement {
    const wrapper = document.createElement('div');
    const header = document.createElement('div');
    header.className = 'dev-section';
    header.textContent = 'golden sea (cloud research)';
    wrapper.appendChild(header);

    const apply = (
      label: string,
      options: Parameters<Renderer['setProceduralClouds']>[0],
    ): void => {
      this.options.onDeveloperStateChange?.(`cloud research: ${label}`);
      void this.options.renderer.setProceduralClouds(options);
    };

    // Density presets, the §5 comparison set.
    const densityRow = document.createElement('div');
    densityRow.className = 'dev-row';
    // The owner's selected production configuration, in one click, so a
    // comparison can always return to it rather than being reassembled from
    // individual buttons and drifting.
    const selected = document.createElement('button');
    selected.textContent = 'Selected config';
    selected.dataset.testid = 'dev-cloud-selected';
    selected.addEventListener('click', () => {
      apply('restore the selected production configuration', {
        enabled: true,
        populationMultiplier: 2,
        lowerFormationsPerCell: 3,
        lowerVerticalOffsetMetres: -200,
        footprintScale: 1.3,
        cullingEnabled: true,
      });
    });
    densityRow.appendChild(selected);

    const baseline = document.createElement('button');
    baseline.textContent = 'Restore approved P1';
    baseline.dataset.testid = 'dev-cloud-p1';
    baseline.addEventListener('click', () => {
      this.options.onDeveloperStateChange?.('cloud research: restore approved P1 baseline');
      void (async () => {
        const presets = await import('./CloudComparisonPresets.js');
        await this.options.renderer.setProceduralClouds(presets.P1_PLAYTEST_SETTINGS);
      })();
    });
    densityRow.appendChild(baseline);
    for (const multiplier of [1, 1.5, 2, 2.5, 3] as const) {
      const button = document.createElement('button');
      button.textContent = `${multiplier}x`;
      button.dataset.testid = `dev-cloud-density-${String(multiplier).replace('.', '-')}`;
      button.addEventListener('click', () => {
        apply(`population ${multiplier}x`, { enabled: true, populationMultiplier: multiplier });
      });
      densityRow.appendChild(button);
    }
    wrapper.appendChild(densityRow);

    // Structure: the lower layer, spacing and footprint (§6, §7).
    const structureRow = document.createElement('div');
    structureRow.className = 'dev-row';
    for (const lower of [0, 1, 2, 3] as const) {
      const button = document.createElement('button');
      button.textContent = `Lower ${lower}`;
      button.dataset.testid = `dev-cloud-lower-${lower}`;
      button.addEventListener('click', () => {
        apply(`lower layer ${lower} per cell`, {
          enabled: true,
          lowerFormationsPerCell: lower,
        });
      });
      structureRow.appendChild(button);
    }
    for (const [label, footprint] of [
      ['Footprint 1.0', 1],
      ['1.15', 1.15],
      ['1.3', 1.3],
    ] as const) {
      const button = document.createElement('button');
      button.textContent = label;
      button.dataset.testid = `dev-cloud-footprint-${String(footprint).replace('.', '-')}`;
      button.addEventListener('click', () => {
        apply(`footprint ${footprint}x`, { enabled: true, footprintScale: footprint });
      });
      structureRow.appendChild(button);
    }
    wrapper.appendChild(structureRow);

    const spacingRow = document.createElement('div');
    spacingRow.className = 'dev-row';
    for (const spacing of [300, 360, 440] as const) {
      const button = document.createElement('button');
      button.textContent = `Cells ${spacing} m`;
      button.dataset.testid = `dev-cloud-cell-${spacing}`;
      button.addEventListener('click', () => {
        apply(`cell spacing ${spacing} m`, { enabled: true, cellSizeMetres: spacing });
      });
      spacingRow.appendChild(button);
    }
    for (const offset of [-330, -230, -200, -150] as const) {
      const button = document.createElement('button');
      button.textContent = `Lower at ${offset} m`;
      button.dataset.testid = `dev-cloud-loweroffset-${Math.abs(offset)}`;
      button.addEventListener('click', () => {
        apply(`lower layer at ${offset} m`, {
          enabled: true,
          lowerVerticalOffsetMetres: offset,
        });
      });
      spacingRow.appendChild(button);
    }
    wrapper.appendChild(spacingRow);

    // Diagnostics: culling, the coverage pass, LOD distance.
    const diagnosticRow = document.createElement('div');
    diagnosticRow.className = 'dev-row';
    const culling = document.createElement('button');
    culling.dataset.testid = 'dev-cloud-culling';
    const syncCulling = (): void => {
      const settings = this.options.renderer.proceduralCloudSettings;
      culling.textContent = `Culling: ${settings === null ? 'n/a' : settings.cullingEnabled ? 'ON' : 'off'}`;
    };
    culling.addEventListener('click', () => {
      const settings = this.options.renderer.proceduralCloudSettings;
      apply('toggle frustum culling', {
        enabled: true,
        cullingEnabled: settings === null ? true : !settings.cullingEnabled,
      });
      // The renderer applies asynchronously on first enable, so the label is
      // refreshed on the next panel tick rather than guessed at here.
      window.setTimeout(syncCulling, 60);
    });
    syncCulling();
    this.labelSyncs.push(syncCulling);
    diagnosticRow.appendChild(culling);

    const coverage = document.createElement('button');
    coverage.dataset.testid = 'dev-cloud-coverage';
    const syncCoverage = (): void => {
      const settings = this.options.renderer.proceduralCloudSettings;
      coverage.textContent = `Coverage view: ${
        settings === null ? 'n/a' : settings.coverageVisualisation ? 'ON' : 'off'
      }`;
    };
    coverage.addEventListener('click', () => {
      const settings = this.options.renderer.proceduralCloudSettings;
      apply('toggle the coverage pass', {
        enabled: true,
        coverageVisualisation: settings === null ? true : !settings.coverageVisualisation,
      });
      window.setTimeout(syncCoverage, 60);
    });
    syncCoverage();
    this.labelSyncs.push(syncCoverage);
    diagnosticRow.appendChild(coverage);

    for (const distance of [700, 1400, 2600] as const) {
      const button = document.createElement('button');
      button.textContent = `LOD ${distance} m`;
      button.dataset.testid = `dev-cloud-lod-${distance}`;
      button.addEventListener('click', () => {
        apply(`LOD distance ${distance} m`, { enabled: true, lodDistanceMetres: distance });
      });
      diagnosticRow.appendChild(button);
    }
    wrapper.appendChild(diagnosticRow);

    return wrapper;
  }

  /**
   * The serpent edge: spike geometry and Glancing Edge Deflection (M1.5 §13).
   *
   * The two halves are presented as two rows and driven by two independent
   * setters, which is the point rather than a layout accident. §9 requires the
   * spikes to be decoration on the authoritative boundary, so it must be
   * possible to run the geometry with the protection off (to prove the spikes
   * are not colliders) and the protection with the geometry off (to prove the
   * physics does not read the visual LOD). A combined control could not express
   * either test.
   */
  private buildSerpentEdgeControls(): HTMLElement {
    const wrapper = document.createElement('div');
    const header = document.createElement('div');
    header.className = 'dev-section';
    header.textContent = 'serpent edge (spikes and glancing deflection)';
    wrapper.appendChild(header);

    // The panel drives the configuration directly rather than through
    // `window.__snakeWay`: the bridge is defined in `main.ts`, which imports
    // this module, so reaching back through it would be a cycle. These are the
    // same two setters the bridge itself calls.
    const setEdge = (
      label: string,
      options: Partial<GameConfig['visual']['serpentEdge']>,
    ): void => {
      const config = this.options.getConfig();
      this.options.onDeveloperStateChange?.(`serpent edge: ${label}`);
      this.options.setConfig({
        ...config,
        visual: { ...config.visual, serpentEdge: { ...config.visual.serpentEdge, ...options } },
      });
    };
    const setDeflection = (label: string, options: Partial<GameConfig['edgeDeflection']>): void => {
      const config = this.options.getConfig();
      this.options.onDeveloperStateChange?.(`serpent edge: ${label}`);
      this.options.setConfig({
        ...config,
        edgeDeflection: { ...config.edgeDeflection, ...options },
      });
    };

    // ---- visual: the spike geometry (§3-§6) --------------------------------
    const visualRow = document.createElement('div');
    visualRow.className = 'dev-row';

    const spikes = document.createElement('button');
    spikes.dataset.testid = 'dev-edge-spikes';
    const syncSpikes = (): void => {
      const edge = this.options.getConfig().visual.serpentEdge;
      spikes.textContent = `Spikes: ${edge.enabled ? 'ON' : 'off'}`;
    };
    spikes.addEventListener('click', () => {
      const edge = this.options.getConfig().visual.serpentEdge;
      setEdge('toggle spike geometry', { enabled: !edge.enabled });
      syncSpikes();
    });
    syncSpikes();
    this.labelSyncs.push(syncSpikes);
    visualRow.appendChild(spikes);

    // The §16 comparison set. Height and base move together because the two
    // are what the owner chose between; spacing stays at the production value
    // so a comparison changes one thing.
    for (const [label, height, base] of [
      ['Small', 0.3, 0.6],
      ['Medium', 0.5, 1],
      ['Large', 0.8, 1.6],
    ] as const) {
      const button = document.createElement('button');
      button.textContent = label;
      button.dataset.testid = `dev-edge-size-${label.toLowerCase()}`;
      button.addEventListener('click', () => {
        setEdge(`${label.toLowerCase()} spikes (${height} m on ${base} m)`, {
          enabled: true,
          spikeHeightMetres: height,
          spikeBaseLengthMetres: base,
        });
        syncSpikes();
      });
      visualRow.appendChild(button);
    }
    wrapper.appendChild(visualRow);

    // ---- the continuous supporting lip (corrections §3) --------------------
    //
    // Its own row, and its own toggle independent of the teeth, because the
    // comparison the owner asked for is specifically "with and without the
    // lip" -- which means the teeth have to stay put while it changes.
    const lipRow = document.createElement('div');
    lipRow.className = 'dev-row';

    const lip = document.createElement('button');
    lip.dataset.testid = 'dev-edge-lip';
    const syncLip = (): void => {
      const edge = this.options.getConfig().visual.serpentEdge;
      lip.textContent = `Lip: ${edge.lipEnabled ? 'ON' : 'off'}`;
    };
    lip.addEventListener('click', () => {
      const edge = this.options.getConfig().visual.serpentEdge;
      setEdge('toggle the supporting lip', { lipEnabled: !edge.lipEnabled });
      syncLip();
    });
    syncLip();
    this.labelSyncs.push(syncLip);
    lipRow.appendChild(lip);

    for (const height of [0.04, 0.08, 0.12, 0.2] as const) {
      const button = document.createElement('button');
      button.textContent = `${height} m`;
      button.dataset.testid = `dev-edge-lip-${String(height).replace('.', '-')}`;
      button.addEventListener('click', () => {
        setEdge(`lip height ${height} m`, { lipEnabled: true, lipHeightMetres: height });
        syncLip();
      });
      lipRow.appendChild(button);
    }
    // Teeth off, lip on: what the edge looks like carried by the lip alone,
    // which is what a distant chunk shows.
    const lipOnly = document.createElement('button');
    lipOnly.textContent = 'Lip only';
    lipOnly.dataset.testid = 'dev-edge-lip-only';
    lipOnly.addEventListener('click', () => {
      setEdge('lip only, no teeth', { enabled: true, lipEnabled: true, detailStrideLimit: 0 });
      syncSpikes();
      syncLip();
    });
    lipRow.appendChild(lipOnly);

    const bothOn = document.createElement('button');
    bothOn.textContent = 'Restore';
    bothOn.dataset.testid = 'dev-edge-restore';
    bothOn.addEventListener('click', () => {
      const base = this.options.baseConfig.visual.serpentEdge;
      setEdge('restore the production edge', { ...base });
      syncSpikes();
      syncLip();
    });
    lipRow.appendChild(bothOn);
    wrapper.appendChild(lipRow);

    // ---- gameplay: the deflection rule (§7-§12) ----------------------------
    const gameplayRow = document.createElement('div');
    gameplayRow.className = 'dev-row';

    const protection = document.createElement('button');
    protection.dataset.testid = 'dev-edge-protection';
    const syncProtection = (): void => {
      protection.textContent = `Deflection: ${
        this.options.getConfig().edgeDeflection.enabled ? 'ON' : 'off'
      }`;
    };
    protection.addEventListener('click', () => {
      const enabled = this.options.getConfig().edgeDeflection.enabled;
      setDeflection('toggle glancing deflection', { enabled: !enabled });
      syncProtection();
    });
    syncProtection();
    this.labelSyncs.push(syncProtection);
    gameplayRow.appendChild(protection);

    // The threshold sweep. 15 is the approved value; the others bracket it so
    // the owner can feel what a looser or stricter edge plays like without
    // the approved number being silently replaced.
    for (const degrees of [5, 10, 15, 25] as const) {
      const button = document.createElement('button');
      button.textContent = `${degrees}°`;
      button.dataset.testid = `dev-edge-threshold-${degrees}`;
      button.addEventListener('click', () => {
        setDeflection(`threshold ${degrees} degrees`, {
          enabled: true,
          impactAngleThresholdDegrees: degrees,
        });
        syncProtection();
      });
      gameplayRow.appendChild(button);
    }
    for (const budget of [1, 2, 3] as const) {
      const button = document.createElement('button');
      button.textContent = `Budget ${budget}`;
      button.dataset.testid = `dev-edge-budget-${budget}`;
      button.addEventListener('click', () => {
        setDeflection(`budget ${budget}`, {
          enabled: true,
          maxConsecutiveDeflections: budget,
        });
        syncProtection();
      });
      gameplayRow.appendChild(button);
    }
    wrapper.appendChild(gameplayRow);

    // ---- diagnostics -------------------------------------------------------
    this.edgeReadout = document.createElement('pre');
    this.edgeReadout.className = 'dev-pre';
    this.edgeReadout.dataset.testid = 'dev-edge';
    wrapper.appendChild(this.edgeReadout);

    return wrapper;
  }

  /**
   * Redraws the serpent-edge diagnostics.
   *
   * Called from `refreshLive` rather than `refresh`, because the last impact
   * and the spent budget change during play and a panel that only updated on
   * a configuration change would show a stale angle for the whole session.
   */
  private refreshEdgeReadout(): void {
    const readout = this.edgeReadout;
    if (readout === undefined) {
      return;
    }
    const config = this.options.getConfig();
    const edge = config.visual.serpentEdge;
    const deflection = config.edgeDeflection;
    const geometry = this.options.renderer.edgeSpikeStats;
    const player = this.options.simulation.state.player;
    const last = this.options.simulation.lastEdgeDeflection;
    const lines = [
      `spikes      ${edge.enabled ? 'on' : 'OFF'}  ${edge.spikeHeightMetres.toFixed(2)} m tall,` +
        ` ${edge.spikeBaseLengthMetres.toFixed(2)} m base,` +
        ` ${edge.spikeSpacingMetres.toFixed(2)} m spacing`,
      `geometry    ${geometry.spikeCount} spikes, ${geometry.triangleCount} triangles across` +
        ` ${geometry.detailedChunks}/${geometry.chunkCount} detailed chunks`,
      `lip         ${edge.lipEnabled ? 'on' : 'OFF'}  ${edge.lipHeightMetres.toFixed(3)} m tall,` +
        ` ${edge.lipWidthMetres.toFixed(2)} m ramp,` +
        ` ${geometry.lipSegments} segments, ${geometry.lipTriangleCount} triangles` +
        ` across ${geometry.lipChunks}/${geometry.chunkCount} chunks`,
      `deflection  ${deflection.enabled ? 'on' : 'OFF'}  below` +
        ` ${deflection.impactAngleThresholdDegrees.toFixed(1)}° to the tangent,` +
        ` budget ${deflection.maxConsecutiveDeflections}`,
      `episode     ${player.edgeDeflectionCount} spent,` +
        ` suppression ${player.edgeDeflectionSuppressionSeconds.toFixed(3)} s`,
      last === null || last.outcome.impact === null
        ? 'last impact none since load'
        : `last impact ${last.outcome.impact.impactAngleDegrees.toFixed(2)}° on the` +
          ` ${last.outcome.impact.edge} edge at` +
          ` ${last.outcome.impact.incomingSpeedMetresPerSecond.toFixed(1)} m/s ->` +
          ` ${last.outcome.reason} (${last.outcome.held ? 'held' : 'fell'},` +
          ` ${this.options.simulation.state.tick - last.tick} ticks ago)`,
    ];
    readout.textContent = lines.join('\n');
  }

  /**
   * E05 celestial horizon (M1.4-E05-D §10).
   *
   * `enabled` gates the SHADER, not the asset: the texture stays loaded, so
   * flipping it is instantaneous and the pre-E05 environment is always one
   * click away. That is what makes it usable as the comparison baseline §10
   * asks for -- a toggle that unloaded the artwork would take a fetch to undo
   * and nobody would A/B it.
   */
  private buildCelestialHorizonControls(): HTMLElement {
    const wrapper = document.createElement('div');
    const header = document.createElement('div');
    header.className = 'dev-section';
    header.textContent = 'celestial horizon (E05)';
    wrapper.appendChild(header);

    const apply = (
      label: string,
      options: Partial<GameConfig['visual']['sky']['horizon']>,
    ): void => {
      const config = this.options.getConfig();
      this.options.onDeveloperStateChange?.(`celestial horizon: ${label}`);
      this.options.setConfig({
        ...config,
        visual: {
          ...config.visual,
          sky: {
            ...config.visual.sky,
            horizon: { ...config.visual.sky.horizon, ...options },
          },
        },
      });
    };

    // ---- sky palette (M1.4-E05-F §8) ---------------------------------------
    const paletteRow = document.createElement('div');
    paletteRow.className = 'dev-row';
    for (const [label, palette, id] of [
      ['Sky: anime', SKY_PALETTE_ANIME, 'anime'],
      ['Sky: previous', SKY_PALETTE_APPROVED, 'approved'],
    ] as const) {
      const button = document.createElement('button');
      button.textContent = label;
      button.dataset.testid = `dev-sky-palette-${id}`;
      button.addEventListener('click', () => {
        const config = this.options.getConfig();
        this.options.onDeveloperStateChange?.(`sky palette: ${id}`);
        this.options.setConfig({
          ...config,
          visual: { ...config.visual, sky: { ...config.visual.sky, ...palette } },
        });
      });
      paletteRow.appendChild(button);
    }
    const encode = document.createElement('button');
    encode.dataset.testid = 'dev-sky-encode';
    const syncEncode = (): void => {
      encode.textContent = `sRGB encode: ${
        this.options.getConfig().visual.sky.encodeOutputColourSpace ? 'ON' : 'off'
      }`;
    };
    encode.addEventListener('click', () => {
      const config = this.options.getConfig();
      const next = !config.visual.sky.encodeOutputColourSpace;
      this.options.onDeveloperStateChange?.(`sky sRGB encode ${next ? 'on' : 'off'}`);
      this.options.setConfig({
        ...config,
        visual: {
          ...config.visual,
          sky: { ...config.visual.sky, encodeOutputColourSpace: next },
        },
      });
      syncEncode();
    });
    syncEncode();
    this.labelSyncs.push(syncEncode);
    paletteRow.appendChild(encode);
    wrapper.appendChild(paletteRow);

    const row1 = document.createElement('div');
    row1.className = 'dev-row';

    const toggle = document.createElement('button');
    toggle.dataset.testid = 'dev-horizon-enabled';
    const syncToggle = (): void => {
      toggle.textContent = `E05: ${this.options.getConfig().visual.sky.horizon.enabled ? 'ON' : 'off'}`;
    };
    toggle.addEventListener('click', () => {
      const enabled = this.options.getConfig().visual.sky.horizon.enabled;
      apply('toggle the band', { enabled: !enabled });
      syncToggle();
    });
    syncToggle();
    this.labelSyncs.push(syncToggle);
    row1.appendChild(toggle);

    for (const opacity of [0.25, 0.5, 0.75, 1] as const) {
      const button = document.createElement('button');
      button.textContent = `${Math.round(opacity * 100)}%`;
      button.dataset.testid = `dev-horizon-opacity-${Math.round(opacity * 100)}`;
      button.addEventListener('click', () => {
        apply(`opacity ${opacity}`, { enabled: true, opacity });
        syncToggle();
      });
      row1.appendChild(button);
    }
    wrapper.appendChild(row1);

    // Vertical placement: centre elevation and angular extent.
    const row2 = document.createElement('div');
    row2.className = 'dev-row';
    for (const degrees of [-16, -11, -6, -2, 2] as const) {
      const button = document.createElement('button');
      button.textContent = `${degrees > 0 ? '+' : ''}${degrees}°`;
      button.dataset.testid = `dev-horizon-centre-${String(degrees).replace('-', 'm')}`;
      button.addEventListener('click', () => {
        apply(`centre ${degrees} degrees`, { enabled: true, centreElevationDegrees: degrees });
        syncToggle();
      });
      row2.appendChild(button);
    }
    for (const degrees of [14, 20, 26, 36, 50] as const) {
      const button = document.createElement('button');
      button.textContent = `ext ${degrees}°`;
      button.dataset.testid = `dev-horizon-extent-${degrees}`;
      button.addEventListener('click', () => {
        apply(`extent ${degrees} degrees`, { enabled: true, extentDegrees: degrees });
        syncToggle();
      });
      row2.appendChild(button);
    }
    wrapper.appendChild(row2);

    // Azimuth: repeat count and offset, plus the fades and the flip.
    const row3 = document.createElement('div');
    row3.className = 'dev-row';
    for (const repeats of [1, 2, 3] as const) {
      const button = document.createElement('button');
      button.textContent = `×${repeats}`;
      button.dataset.testid = `dev-horizon-repeats-${repeats}`;
      button.addEventListener('click', () => {
        apply(`${repeats} azimuth repeats`, { enabled: true, azimuthRepeats: repeats });
        syncToggle();
      });
      row3.appendChild(button);
    }
    for (const offset of [0, 0.25, 0.5] as const) {
      const button = document.createElement('button');
      button.textContent = `az ${offset}`;
      button.dataset.testid = `dev-horizon-azimuth-${String(offset).replace('.', '-')}`;
      button.addEventListener('click', () => {
        apply(`azimuth offset ${offset}`, { enabled: true, azimuthOffset: offset });
        syncToggle();
      });
      row3.appendChild(button);
    }
    const flip = document.createElement('button');
    flip.dataset.testid = 'dev-horizon-flip';
    const syncFlip = (): void => {
      flip.textContent = `Flip: ${this.options.getConfig().visual.sky.horizon.flipVertical ? 'ON' : 'off'}`;
    };
    flip.addEventListener('click', () => {
      const flipped = this.options.getConfig().visual.sky.horizon.flipVertical;
      apply('toggle the vertical flip', { enabled: true, flipVertical: !flipped });
      syncFlip();
    });
    syncFlip();
    this.labelSyncs.push(syncFlip);
    row3.appendChild(flip);
    wrapper.appendChild(row3);

    const row4 = document.createElement('div');
    row4.className = 'dev-row';
    for (const [label, key] of [
      ['upper fade', 'upperFade'],
      ['lower fade', 'lowerFade'],
    ] as const) {
      for (const value of [0, 0.15, 0.3] as const) {
        const button = document.createElement('button');
        button.textContent = `${label.split(' ')[0]} ${value}`;
        button.dataset.testid = `dev-horizon-${key}-${String(value).replace('.', '-')}`;
        button.addEventListener('click', () => {
          apply(`${label} ${value}`, { enabled: true, [key]: value });
          syncToggle();
        });
        row4.appendChild(button);
      }
    }
    const restore = document.createElement('button');
    restore.textContent = 'Restore defaults';
    restore.dataset.testid = 'dev-horizon-restore';
    restore.addEventListener('click', () => {
      apply('restore defaults', { ...this.options.baseConfig.visual.sky.horizon });
      syncToggle();
      syncFlip();
    });
    row4.appendChild(restore);
    wrapper.appendChild(row4);

    this.horizonReadout = document.createElement('pre');
    this.horizonReadout.className = 'dev-pre';
    this.horizonReadout.dataset.testid = 'dev-horizon';
    wrapper.appendChild(this.horizonReadout);

    return wrapper;
  }

  /**
   * Redraws the E05 diagnostics.
   *
   * Reports what the SHADER is compositing, not what the config asks for.
   * Those differ whenever the texture has not loaded, and a readout that
   * showed the config in that case would claim an integration that is not
   * happening -- which is the exact failure mode `skyDomeVisible` had before
   * ADR-0030 made it honest.
   */
  private refreshHorizonReadout(): void {
    const readout = this.horizonReadout;
    if (readout === undefined) {
      return;
    }
    const d = this.options.renderer.celestialHorizon;
    const sky = this.options.getConfig().visual.sky;
    const config = sky.horizon;
    const wrap = (value: number): string =>
      value === 1000
        ? 'Repeat'
        : value === 1001
          ? 'ClampToEdge'
          : value === 1002
            ? 'Mirror'
            : String(value);
    readout.textContent = [
      `texture     ${d.textureInstalled ? `${d.textureWidth}x${d.textureHeight}` : 'NOT LOADED'}` +
        `  ${d.colourSpace}  wrapS=${wrap(d.wrapS)} wrapT=${wrap(d.wrapT)}` +
        `  mips=${d.mipmaps ? 'yes' : 'no'} aniso=${d.anisotropy}`,
      `compositing ${d.compositing ? 'YES' : 'no'}   (config enabled=${config.enabled ? 'yes' : 'no'})`,
      `placement   centre ${d.centreElevationDegrees.toFixed(1)}°` +
        `, extent ${d.extentDegrees.toFixed(1)}°` +
        ` -> spans ${(d.centreElevationDegrees - d.extentDegrees / 2).toFixed(1)}°` +
        ` to ${(d.centreElevationDegrees + d.extentDegrees / 2).toFixed(1)}°`,
      `azimuth     ×${d.azimuthRepeats} offset ${d.azimuthOffset.toFixed(3)}` +
        `   ${((360 / Math.max(1e-6, d.azimuthRepeats) / Math.max(1, d.textureWidth)) * d.textureWidth).toFixed(0)}° per repeat`,
      `opacity     ${d.opacity.toFixed(2)}   fades upper ${d.upperFade.toFixed(2)} lower ${d.lowerFade.toFixed(2)}` +
        `   flip ${d.flipVertical ? 'ON' : 'off'}`,
      `sky stops   zenith #${sky.zenithColour.toString(16).padStart(6, '0')} @${sky.zenithElevationDegrees}deg` +
        `  mid #${sky.midColour.toString(16).padStart(6, '0')} @${sky.midElevationDegrees}deg`,
      `            lower #${sky.lowerColour.toString(16).padStart(6, '0')} @${sky.lowerElevationDegrees}deg` +
        `  horizon #${sky.horizonColour.toString(16).padStart(6, '0')} @0deg` +
        `   sRGB encode ${d.encodeOutput ? 'ON' : 'off'}`,
    ].join('\n');
  }

  /** Handcrafted test worlds (M0.2 §7, §9). */
  private buildTestWorldControls(): HTMLElement {
    const wrapper = document.createElement('div');
    const header = document.createElement('div');
    header.className = 'dev-section';
    header.textContent = 'test worlds (not part of Snake Way)';
    wrapper.appendChild(header);

    const row = document.createElement('div');
    row.className = 'dev-row';
    for (const [id, label] of [
      ['jump-lab', 'Jump laboratory'],
      ['endpoint', 'Endpoint + planet'],
      ['palace', 'Princess Snake Palace'],
    ] as const) {
      const button = document.createElement('button');
      button.textContent = label;
      button.dataset.testid = `dev-world-${id}`;
      button.addEventListener('click', () => {
        this.options.onDeveloperStateChange?.(`load the ${label} test world`);
        this.loadTestWorld(id);
      });
      row.appendChild(button);
    }
    const restore = document.createElement('button');
    restore.textContent = 'Back to Snake Way';
    restore.dataset.testid = 'dev-world-none';
    restore.addEventListener('click', () => {
      this.options.onDeveloperStateChange?.('restore the real route');
      this.restoreRealRoute();
    });
    row.appendChild(restore);
    wrapper.appendChild(row);

    this.worldReadout = document.createElement('pre');
    this.worldReadout.className = 'dev-pre';
    this.worldReadout.dataset.testid = 'dev-world-readout';
    wrapper.appendChild(this.worldReadout);

    return wrapper;
  }

  private loadTestWorld(id: TestWorldId): void {
    const bundle = buildTestWorld(id, this.options.baseConfig, {
      accelerateProgression: id === 'jump-lab',
    });
    this.activeFixtureId = null;
    this.options.setConfig(bundle.config);
    this.options.simulation.loadWorld(
      bundle.world,
      bundle.config,
      bundle.spawnStationMetres,
      bundle.spawnSectionIndex,
    );
    this.options.setFixtureLabel(bundle.label);
    this.options.renderer.invalidateChunks();
    if (bundle.planet === null) {
      this.planet.hide();
    } else {
      this.planet.show({
        centre: bundle.planet.centre,
        radiusMetres: bundle.planet.radiusMetres,
      });
    }
    // The palace silhouette belongs to the palace world and to the reserved
    // station on the real route; nowhere else.
    if (bundle.id !== 'palace') {
      this.palace.hide();
    }
    // The collision boundary is the thing you need to see in a jump fixture.
    this.options.renderer.setCollisionVisible(true);
    this.worldReadout.textContent = [`${bundle.label}`, ...bundle.description].join('\n');
  }

  /**
   * Speed fixture and geometry preset selection (M0.1 §4, §5).
   *
   * Selecting a fixture REPLACES the route and the whole movement, camera and
   * presentation configuration. It is not gameplay travel and it does not
   * carry progress: a route position on one road geometry has no meaning on
   * another.
   */
  private buildFixtureControls(): HTMLElement {
    const wrapper = document.createElement('div');

    const header = document.createElement('div');
    header.className = 'dev-section';
    header.textContent = 'speed fixtures (experimental, not part of the world)';
    wrapper.appendChild(header);

    const presetRow = document.createElement('div');
    presetRow.className = 'dev-row';
    const presetButtons = new Map<GeometryPresetId, HTMLButtonElement>();
    for (const presetId of Object.keys(GEOMETRY_PRESETS) as GeometryPresetId[]) {
      const preset = GEOMETRY_PRESETS[presetId];
      const button = document.createElement('button');
      button.textContent = preset.label;
      button.dataset.testid = `dev-preset-${presetId}`;
      button.addEventListener('click', () => {
        this.presetId = presetId;
        this.syncPresetButtons();
        if (this.activeFixtureId !== null) {
          this.loadFixture(this.activeFixtureId);
        }
      });
      presetButtons.set(presetId, button);
      presetRow.appendChild(button);
    }
    this.presetButtons = presetButtons;
    wrapper.appendChild(presetRow);

    const fixtureRow = document.createElement('div');
    fixtureRow.className = 'dev-row';
    for (const spec of SPEED_FIXTURES) {
      const button = document.createElement('button');
      button.textContent = `${spec.id} ${spec.targetSpeedKilometresPerHour.toLocaleString('en-US')} km/h`;
      button.title = `${spec.label}${spec.stressExperiment ? ' (stress experiment)' : ''}`;
      button.dataset.testid = `dev-fixture-${spec.id}`;
      button.addEventListener('click', () => this.loadFixture(spec.id));
      fixtureRow.appendChild(button);
    }
    wrapper.appendChild(fixtureRow);

    const restoreRow = document.createElement('div');
    restoreRow.className = 'dev-row';
    const restore = document.createElement('button');
    restore.textContent = 'Return to the real route';
    restore.dataset.testid = 'dev-fixture-none';
    restore.addEventListener('click', () => this.restoreRealRoute());
    restoreRow.appendChild(restore);
    wrapper.appendChild(restoreRow);

    this.fixtureReadout = document.createElement('pre');
    this.fixtureReadout.className = 'dev-pre';
    this.fixtureReadout.dataset.testid = 'dev-fixture-geometry';
    wrapper.appendChild(this.fixtureReadout);

    this.syncPresetButtons();
    return wrapper;
  }

  private syncPresetButtons(): void {
    for (const [id, button] of this.presetButtons) {
      button.textContent = `${id === this.presetId ? '> ' : ''}${GEOMETRY_PRESETS[id].label}`;
    }
  }

  private loadFixture(id: FixtureId): void {
    const bundle = buildFixture(id, this.presetId, this.options.baseConfig);
    this.activeFixtureId = id;
    this.options.setConfig(bundle.config);
    this.options.simulation.loadRoute(bundle.route, bundle.config, bundle.spawnStationMetres);
    this.options.setFixtureLabel(bundle.route.label);
    this.options.renderer.invalidateChunks();

    const g = bundle.geometry;
    this.fixtureReadout.textContent = [
      `fixture            ${g.spec.id} ${g.spec.label}`,
      `target speed       ${g.spec.targetSpeedKilometresPerHour.toLocaleString('en-US')} km/h = ${g.spec.targetSpeedMetresPerSecond.toFixed(1)} m/s`,
      `preset             ${g.preset.label}`,
      `road width         ${g.roadWidthMetres.toFixed(2)} m`,
      `reaction distance  ${g.reactionDistanceMetres.toFixed(1)} m (at 0.25 s)`,
      `road at that range ${g.roadAngleAtReactionDistanceDegrees.toFixed(3)}° ~ ${g.roadPixelsAtReactionDistance.toFixed(0)} px at 1920 px`,
      `min curve radius   ${g.minimumCurveRadiusMetres.toExponential(3)} m`,
      `tight curve        ${g.tightCurveRadiusMetres.toExponential(3)} m, ${g.tightCurveTurnDegrees.toFixed(1)}° of turn`,
      `lateral accel      ${(g.tightCurveLateralAccelerationMetresPerSecondSquared / 9.81).toExponential(2)} g through it`,
      `stopping distance  ${g.stoppingDistanceMetres.toFixed(0)} m`,
      `max yaw rate       ${g.maxYawRateRadiansPerSecond.toExponential(3)} rad/s`,
      `per fixed step     ${g.metresPerFixedStepAtTargetSpeed.toFixed(1)} m, ${g.substepsPerFixedStepAtTargetSpeed} substeps`,
      `fixture length     ${(g.totalLengthMetres / 1000).toFixed(1)} km in ${g.chunkCount} chunks of ${g.chunkLengthMetres} m`,
      `camera look-ahead  ${g.lookAheadMetres.toFixed(0)} m, far plane ${g.farPlaneMetres.toFixed(0)} m`,
    ].join('\n');
  }

  private restoreRealRoute(): void {
    const base = this.options.baseConfig;
    this.activeFixtureId = null;
    this.options.setConfig(base);
    this.options.simulation.loadRoute(
      new Route(this.options.simulation.route.worldSeed, base.route),
      base,
      0,
    );
    this.options.setFixtureLabel(null);
    this.options.renderer.invalidateChunks();
    this.planet.hide();
    this.fixtureReadout.textContent = 'real route (Snake Way), 1,000,000 km';
    this.worldReadout.textContent = 'Snake Way, one continuous section, 1,000,000 km';
  }

  private buildToggles(): HTMLElement {
    const row = document.createElement('div');
    row.className = 'dev-row';

    const centreline = document.createElement('button');
    centreline.dataset.testid = 'dev-toggle-centreline';
    const syncCentreline = (): void => {
      centreline.textContent = `Route centreline: ${
        this.options.renderer.centrelineVisible ? 'ON' : 'OFF'
      }`;
    };
    centreline.addEventListener('click', () => {
      this.options.renderer.setCentrelineVisible(!this.options.renderer.centrelineVisible);
      syncCentreline();
    });
    syncCentreline();
    this.labelSyncs.push(syncCentreline);
    row.appendChild(centreline);

    const collision = document.createElement('button');
    collision.dataset.testid = 'dev-toggle-collision';
    const syncCollision = (): void => {
      collision.textContent = `Collision boundary: ${
        this.options.renderer.collisionVisible ? 'ON' : 'OFF'
      }`;
    };
    collision.addEventListener('click', () => {
      this.options.renderer.setCollisionVisible(!this.options.renderer.collisionVisible);
      syncCollision();
    });
    syncCollision();
    this.labelSyncs.push(syncCollision);
    row.appendChild(collision);

    // M0.1 directional-sprite experiment.
    const sprite = document.createElement('button');
    sprite.dataset.testid = 'dev-toggle-sprite';
    const syncSprite = (): void => {
      const count = SPRITE_DIRECTION_CHOICES[this.spriteDirectionIndex] ?? 16;
      sprite.textContent = this.options.renderer.spriteExperimentEnabled
        ? `Sprite experiment: ${count} dirs`
        : 'Sprite experiment: OFF';
    };
    sprite.addEventListener('click', () => {
      const renderer = this.options.renderer;
      if (!renderer.spriteExperimentEnabled) {
        void renderer.setSpriteExperimentEnabled(true, {
          directionCount: SPRITE_DIRECTION_CHOICES[this.spriteDirectionIndex] ?? 16,
          framesPerState: 8,
          framePixels: 64,
          pixelated: false,
        });
      } else if (this.spriteDirectionIndex < SPRITE_DIRECTION_CHOICES.length - 1) {
        this.spriteDirectionIndex += 1;
        void renderer.setSpriteExperimentEnabled(true, {
          directionCount: SPRITE_DIRECTION_CHOICES[this.spriteDirectionIndex] ?? 16,
          framesPerState: 8,
          framePixels: 64,
          pixelated: false,
        });
      } else {
        this.spriteDirectionIndex = 0;
        void renderer.setSpriteExperimentEnabled(false);
      }
      // The atlas is built asynchronously; refresh the label once it lands.
      setTimeout(syncSprite, 0);
      syncSprite();
    });
    syncSprite();
    this.labelSyncs.push(syncSprite);
    row.appendChild(sprite);

    // M1.4-C3 §14 — airborne animation preview.
    //
    // These exist as `__snakeWay.setAnimation(...)` on the developer bridge
    // too, but a console-only control is a weak answer to §14: the owner has
    // to perform a VISUAL evaluation, and accelerated flight cannot be
    // reached in play at all (§9 defers the mechanic to M2). Without a button
    // the only approved animation that most needs looking at is invisible.
    const ANIMATION_PREVIEWS = [
      null,
      'idle',
      'run',
      'ascend',
      'descend',
      'flight',
      'flight-accelerated',
    ] as const;
    const animation = document.createElement('button');
    animation.dataset.testid = 'dev-anim-state';
    const syncAnimation = (): void => {
      const forced = this.options.getConfig().visual.characterSprite.forcedState;
      animation.textContent = `Animation: ${forced ?? 'follow movement'}`;
    };
    animation.addEventListener('click', () => {
      const current = this.options.getConfig();
      const forced = current.visual.characterSprite.forcedState;
      const index = ANIMATION_PREVIEWS.findIndex((candidate) => candidate === forced);
      const next = ANIMATION_PREVIEWS[(index + 1) % ANIMATION_PREVIEWS.length] ?? null;
      this.options.setConfig({
        ...current,
        visual: {
          ...current.visual,
          characterSprite: { ...current.visual.characterSprite, forcedState: next },
        },
      });
      syncAnimation();
    });
    syncAnimation();
    this.labelSyncs.push(syncAnimation);
    row.appendChild(animation);

    // §8: compare the independent aura against the composited atlas.
    const aura = document.createElement('button');
    aura.dataset.testid = 'dev-anim-aura';
    const syncAura = (): void => {
      aura.textContent = `Ki field: ${
        this.options.getConfig().visual.characterSprite.compositedAura
          ? 'composited A07'
          : 'independent'
      }`;
    };
    aura.addEventListener('click', () => {
      const current = this.options.getConfig();
      this.options.setConfig({
        ...current,
        visual: {
          ...current.visual,
          characterSprite: {
            ...current.visual.characterSprite,
            compositedAura: !current.visual.characterSprite.compositedAura,
          },
        },
      });
      syncAura();
    });
    syncAura();
    this.labelSyncs.push(syncAura);
    row.appendChild(aura);

    // §14: pause, and step one frame at a time.
    const freeze = document.createElement('button');
    freeze.dataset.testid = 'dev-anim-pause';
    const syncFreeze = (): void => {
      const sprite = this.options.getConfig().visual.characterSprite;
      const held = sprite.animationFrameOverride;
      freeze.textContent = sprite.animationPaused
        ? `Animation: PAUSED${held === null ? '' : ` frame ${held}`}`
        : 'Animation: playing';
    };
    freeze.addEventListener('click', () => {
      const current = this.options.getConfig();
      const sprite = current.visual.characterSprite;
      // Click once to freeze on the current frame, then again to step through
      // the frames one at a time, then once more to release. Reading the live
      // frame count rather than assuming one means this works for a
      // three-frame ascent and a six-frame run alike.
      const frames = Math.max(1, this.options.renderer.characterSpriteDiagnostics.frameCount);
      let paused = true;
      let override: number | null;
      if (!sprite.animationPaused) {
        // First click freezes on whatever frame is showing, with no override.
        override = null;
      } else if (sprite.animationFrameOverride === null) {
        override = 0;
      } else if (sprite.animationFrameOverride + 1 < frames) {
        override = sprite.animationFrameOverride + 1;
      } else {
        paused = false;
        override = null;
      }
      this.options.setConfig({
        ...current,
        visual: {
          ...current.visual,
          characterSprite: {
            ...sprite,
            animationPaused: paused,
            animationFrameOverride: override,
          },
        },
      });
      syncFreeze();
    });
    syncFreeze();
    this.labelSyncs.push(syncFreeze);
    row.appendChild(freeze);

    // Speed-aware camera toggle.
    const camera = document.createElement('button');
    camera.dataset.testid = 'dev-toggle-speed-camera';
    const syncCamera = (): void => {
      camera.textContent = `Speed-aware camera: ${
        this.options.getConfig().camera.speedAware ? 'ON' : 'OFF'
      }`;
    };
    camera.addEventListener('click', () => {
      const current = this.options.getConfig();
      this.options.setConfig({
        ...current,
        camera: { ...current.camera, speedAware: !current.camera.speedAware },
      });
      syncCamera();
    });
    syncCamera();
    this.labelSyncs.push(syncCamera);
    row.appendChild(camera);

    // Speed transition model toggle (fixed rate vs constant time).
    const braking = document.createElement('button');
    braking.dataset.testid = 'dev-toggle-braking';
    const syncBraking = (): void => {
      braking.textContent = `Speed model: ${this.options.getConfig().movement.speedTransitionModel}`;
    };
    braking.addEventListener('click', () => {
      const current = this.options.getConfig();
      this.options.setConfig({
        ...current,
        movement: {
          ...current.movement,
          speedTransitionModel:
            current.movement.speedTransitionModel === 'fixedRate' ? 'constantTime' : 'fixedRate',
        },
      });
      syncBraking();
    });
    syncBraking();
    this.labelSyncs.push(syncBraking);
    row.appendChild(braking);

    // Steering model toggle.
    const steering = document.createElement('button');
    steering.dataset.testid = 'dev-toggle-steering';
    const syncSteering = (): void => {
      steering.textContent = `Steering model: ${this.options.getConfig().movement.steeringModel}`;
    };
    steering.addEventListener('click', () => {
      const current = this.options.getConfig();
      this.options.setConfig({
        ...current,
        movement: {
          ...current.movement,
          steeringModel:
            current.movement.steeringModel === 'fixedAuthority'
              ? 'lateralAcceleration'
              : 'fixedAuthority',
        },
      });
      syncSteering();
    });
    syncSteering();
    this.labelSyncs.push(syncSteering);
    row.appendChild(steering);

    return row;
  }

  private buildSliders(): HTMLElement {
    const wrapper = document.createElement('div');
    wrapper.className = 'dev-sliders';

    for (const spec of SLIDERS) {
      const label = document.createElement('label');
      label.className = 'dev-slider';

      const text = document.createElement('span');
      const input = document.createElement('input');
      input.type = 'range';
      input.min = String(spec.min);
      input.max = String(spec.max);
      input.step = String(spec.step);
      input.value = String(spec.get(this.options.getConfig()));
      text.textContent = `${spec.label}: ${input.value}`;

      input.addEventListener('input', () => {
        const value = Number(input.value);
        const next = spec.set(this.options.getConfig(), value);
        this.options.setConfig(next);
        text.textContent = `${spec.label}: ${value}`;
        if (spec.rebuildsGeometry === true) {
          this.options.renderer.invalidateChunks();
        }
      });

      label.appendChild(text);
      label.appendChild(input);
      wrapper.appendChild(label);
    }

    return wrapper;
  }

  /**
   * The M1 route inspector (section 18).
   *
   * Everything here is read from the live world rather than recomputed, so a
   * disagreement between what this shows and what the player experiences is a
   * real disagreement and not a second implementation drifting.
   *
   * Navigation uses `devJumpToStation`, which does not run the integrator, so
   * it earns no experience and moves no distance counter. Section 18 requires
   * that: "Developer navigation must not affect normal gameplay experience or
   * lifetime statistics."
   */
  private buildRouteInspector(): HTMLElement {
    const wrapper = document.createElement('div');
    const header = document.createElement('div');
    header.className = 'dev-section';
    header.textContent = 'M1 route inspector';
    wrapper.appendChild(header);

    const navHeader = document.createElement('div');
    navHeader.className = 'dev-row';
    const navLabel = document.createElement('span');
    navLabel.textContent = 'go to next:';
    navHeader.appendChild(navLabel);
    wrapper.appendChild(navHeader);

    const typeRow = document.createElement('div');
    typeRow.className = 'dev-row';
    // Every FormationType except `reserved`, which is a landmark hole rather
    // than terrain and has its own button below.
    for (const type of [
      'straightaway',
      'winding',
      'rolling',
      'sweeping',
      'serpentine',
      'coil',
      'coil-gate',
      'hairpins',
      'vertical-stack',
    ] as const) {
      const button = document.createElement('button');
      button.textContent = type;
      button.dataset.testid = `dev-goto-${type}`;
      button.addEventListener('click', () => {
        this.jumpToNextFormation(type);
      });
      typeRow.appendChild(button);
    }
    wrapper.appendChild(typeRow);

    // ---- vertical character (M1.2 section 25) -------------------------------
    //
    // Elevation is an independent layer, so "go to the next hilly stretch" is
    // a different question from "go to the next winding one" and needs its own
    // controls. The playtest guide asks the owner to judge rolling hills,
    // ridges, cloud-covered dips and winding uphill road, and they cannot do
    // that by running until one happens to appear.
    const verticalRow = document.createElement('div');
    verticalRow.className = 'dev-row';
    const verticalLabel = document.createElement('span');
    verticalLabel.textContent = 'go to next elevation:';
    verticalRow.appendChild(verticalLabel);
    wrapper.appendChild(verticalRow);

    const verticalButtonRow = document.createElement('div');
    verticalButtonRow.className = 'dev-row';
    for (const character of VERTICAL_CHARACTERS) {
      const button = document.createElement('button');
      button.textContent = character;
      button.dataset.testid = `dev-goto-vertical-${character}`;
      button.addEventListener('click', () => {
        this.jumpToNextVerticalCharacter(character);
      });
      verticalButtonRow.appendChild(button);
    }
    wrapper.appendChild(verticalButtonRow);

    const landmarkRow = document.createElement('div');
    landmarkRow.className = 'dev-row';
    for (const [label, station] of [
      ['entrance', 0],
      ['palace site', PRINCESS_SNAKE_NOMINAL_STATION_METRES],
      ['endpoint', ROUTE_LENGTH_METRES - 2_000],
    ] as const) {
      const button = document.createElement('button');
      button.textContent = label;
      button.dataset.testid = `dev-goto-${label.replace(' ', '-')}`;
      button.addEventListener('click', () => {
        this.options.onDeveloperStateChange?.(`jump to ${label}`);
        this.options.simulation.devJumpToStation(station);
      });
      landmarkRow.appendChild(button);
    }
    wrapper.appendChild(landmarkRow);

    this.routeReadout = document.createElement('pre');
    this.routeReadout.className = 'dev-pre';
    this.routeReadout.dataset.testid = 'dev-route-readout';
    wrapper.appendChild(this.routeReadout);

    return wrapper;
  }

  /**
   * Walks forward through formation cells to the next one of a given type.
   *
   * Bounded: a type that does not occur within the search span leaves the
   * player where they are and says so, rather than scanning 50,000 cells.
   */
  private jumpToNextFormation(type: FormationType): void {
    this.options.onDeveloperStateChange?.(`go to next ${type}`);
    const config = this.options.getConfig();
    const seedWord = hashSeedString(this.options.simulation.route.worldSeed);
    const current = cellIndexForStation(this.options.simulation.state.player.stationMetres);
    const cellCount = Math.ceil(ROUTE_LENGTH_METRES / FORMATION_CELL_LENGTH_METRES);
    for (let offset = 1; offset <= 600; offset += 1) {
      const cell = (current + offset) % cellCount;
      const formation = formationForCell(seedWord, cell, config.route);
      if (formation.type !== type) {
        continue;
      }
      // Land in the middle of the formation's first interesting primitive
      // rather than at the cell boundary, which is always a straight.
      this.options.simulation.devJumpToStation(
        formation.startStationMetres + FORMATION_CELL_LENGTH_METRES * 0.42,
      );
      return;
    }
    if (this.routeReadout !== undefined) {
      this.routeReadout.textContent = `no ${type} formation within 600 cells (12,000 km) ahead`;
    }
  }

  /**
   * Walks forward to the next cell with a given vertical character, and lands
   * at its deepest or highest point rather than at the cell boundary.
   *
   * The boundary is where every profile is level by construction (that is what
   * makes cells join without a kink), so landing there would show the owner
   * flat road and call it a ridge.
   */
  private jumpToNextVerticalCharacter(character: VerticalCharacter): void {
    this.options.onDeveloperStateChange?.(`go to next ${character} elevation`);
    const config = this.options.getConfig();
    const seedWord = hashSeedString(this.options.simulation.route.worldSeed);
    const current = cellIndexForStation(this.options.simulation.state.player.stationMetres);
    const cellCount = Math.ceil(ROUTE_LENGTH_METRES / FORMATION_CELL_LENGTH_METRES);
    for (let offset = 1; offset <= 600; offset += 1) {
      const cell = (current + offset) % cellCount;
      const formation = formationForCell(seedWord, cell, config.route);
      if (formation.verticalCharacter !== character) {
        continue;
      }
      // Find the station of greatest elevation excursion inside the cell.
      let elevation = 0;
      let extremeStation = 0;
      let extreme = 0;
      const step = 100;
      for (let station = 0; station < formation.lengthMetres; station += step) {
        elevation += planGradeAt(formation.plan, station + step / 2) * step;
        if (Math.abs(elevation) > Math.abs(extreme)) {
          extreme = elevation;
          extremeStation = station;
        }
      }
      this.options.simulation.devJumpToStation(formation.startStationMetres + extremeStation);
      if (this.routeReadout !== undefined) {
        this.routeReadout.textContent = `${character}: ${extreme.toFixed(0)} m from the cell's start`;
      }
      return;
    }
    if (this.routeReadout !== undefined) {
      this.routeReadout.textContent = `no ${character} cell within 600 cells ahead`;
    }
  }

  private buildStationJumps(): HTMLElement {
    const wrapper = document.createElement('div');

    const header = document.createElement('div');
    header.className = 'dev-section';
    header.textContent = 'logical coordinate experiments (not gameplay travel)';
    wrapper.appendChild(header);

    const row = document.createElement('div');
    row.className = 'dev-row';
    for (const km of DEFAULT_PROBE_STATIONS_KILOMETRES) {
      const button = document.createElement('button');
      button.textContent = `${km.toLocaleString('en-US')} km`;
      button.dataset.testid = `dev-jump-${km}`;
      button.addEventListener('click', () => {
        this.options.simulation.devJumpToStation(km * 1000);
      });
      row.appendChild(button);
    }
    wrapper.appendChild(row);

    const probeRow = document.createElement('div');
    probeRow.className = 'dev-row';
    const probe = document.createElement('button');
    probe.textContent = 'Run precision probe';
    probe.dataset.testid = 'dev-run-probe';
    probe.addEventListener('click', () => {
      const rows = runPrecisionProbe(this.options.simulation.route, {
        accumulationSeconds: 600,
      });
      this.probeReadout.textContent = formatPrecisionProbe(rows);
    });
    probeRow.appendChild(probe);
    wrapper.appendChild(probeRow);

    return wrapper;
  }

  /** Called from the render loop while the panel is visible. */
  /**
   * Refreshes only the live readouts.
   *
   * Separate from `refresh()` because `refresh()` rebuilds label text from the
   * config and is called on config changes, while this runs every HUD tick.
   */
  refreshLive(): void {
    // The silhouette is placed whether or not the panel is open: it is a
    // landmark in the world, not a readout.
    this.refreshPalaceSilhouette();
    if (this.isVisible) {
      this.refreshRouteReadout();
      this.refreshEdgeReadout();
      this.refreshHorizonReadout();
    }
  }

  refresh(): void {
    this.refreshRouteReadout();
    if (!this.visible) {
      return;
    }
    for (const sync of this.labelSyncs) {
      sync();
    }
    const simulation = this.options.simulation;
    const config = this.options.getConfig();
    const progression = config.progression;
    const ledger = simulation.state.progression;
    const active = effectiveRunSpeed(simulation.state, config.movement);
    this.speedReadout.textContent = [
      `walk               ${config.movement.walkSpeedMetresPerSecond.toFixed(1)} m/s = ${(config.movement.walkSpeedMetresPerSecond * 3.6).toFixed(0)} km/h`,
      `run (active)       ${active.toFixed(1)} m/s = ${(active * 3.6).toFixed(0)} km/h`,
      `run (configured)   ${config.movement.runSpeedMetresPerSecond.toFixed(1)} m/s`,
      `progression        ${progression.label}${progression.enabled ? '' : ' (configured value is used directly)'}`,
      progression.enabled
        ? `  base ${progression.baseRunSpeedMetresPerSecond} m/s, cap ${progression.maximumRunSpeedMetresPerSecond} m/s, scale ${progression.experienceScaleMetres.toLocaleString('en-US')} m, exponent ${progression.growthExponent}, gain x${progression.experienceGainMultiplier}`
        : '',
      `experience         ${(ledger.experienceMetres / 1000).toFixed(3)} km  ->  max run ${maxRunSpeedForExperience(ledger.experienceMetres, progression).toFixed(1)} m/s`,
      `validated bound    ${MAX_VALIDATED_SPEED_METRES_PER_SECOND.toLocaleString('en-US')} m/s (M0.1 F10 fixture; nothing is tested above this)`,
      this.lastSpeedRequest !== null &&
      this.lastSpeedRequest > MAX_VALIDATED_SPEED_METRES_PER_SECOND
        ? `  last request ${this.lastSpeedRequest} m/s was CLAMPED to the validated bound`
        : '',
      `speed limits are developer-UI only; the simulation itself has no cap.`,
    ]
      .filter((line) => line !== '')
      .join('\n');

    const route = simulation.route;
    const station = simulation.state.player.stationMetres;
    const curvature = route.curvatureAtStation(station);
    const chunkIndex = route.chunkIndexForStation(station);
    const chunk = route.getChunk(chunkIndex);
    const radius = curvature === 0 ? Number.POSITIVE_INFINITY : 1 / Math.abs(curvature);
    const sample = route.sampleAtStation(station, simulation.floatingOrigin.anchorChunkIndex);

    this.geometryReadout.textContent = [
      `station            ${station.toFixed(3)} m`,
      `chunk              ${chunkIndex} of ${route.chunkCount} (len ${chunk.lengthMetres} m, ${chunk.sampleCount} samples)`,
      `curvature          ${curvature.toExponential(4)} 1/m`,
      `turn radius        ${Number.isFinite(radius) ? `${radius.toFixed(1)} m` : 'straight'}`,
      `direction          ${curvature > 0 ? 'left' : curvature < 0 ? 'right' : 'straight'}`,
      `road pitch         ${((sample.pitchRadians * 180) / Math.PI).toFixed(3)}°  (grade ${(
        Math.tan(sample.pitchRadians) * 100
      ).toFixed(2)} %)`,
      `chunk yaw change   ${((chunk.profile.totalYawChangeRadians * 180) / Math.PI).toFixed(2)}°`,
      `half width         ±${route.halfWidthAtStation(station).toFixed(2)} m`,
    ].join('\n');
  }
}
