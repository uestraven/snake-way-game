/**
 * Developer-only panel (M0-I).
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

import type { GameConfig } from '../config/GameConfig.js';
import type { Simulation } from '../core/Simulation.js';
import type { Renderer } from '../rendering/Renderer.js';
import {
  DEFAULT_PROBE_STATIONS_KILOMETRES,
  formatPrecisionProbe,
  runPrecisionProbe,
} from './PrecisionProbe.js';

export interface DevPanelOptions {
  readonly simulation: Simulation;
  readonly renderer: Renderer;
  readonly getConfig: () => GameConfig;
  readonly setConfig: (config: GameConfig) => void;
  readonly container: HTMLElement;
}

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
    label: 'run speed (m/s)',
    min: 1,
    max: 60,
    step: 0.5,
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
  private visible = false;

  constructor(options: DevPanelOptions) {
    this.options = options;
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

  private buildActions(): HTMLElement {
    const row = document.createElement('div');
    row.className = 'dev-row';

    const reset = document.createElement('button');
    reset.textContent = 'Reset prototype';
    reset.dataset.testid = 'dev-reset';
    reset.addEventListener('click', () => {
      this.options.simulation.resetPrototype();
    });
    row.appendChild(reset);

    const forceFall = document.createElement('button');
    forceFall.textContent = 'Force prototype reset (simulate fall)';
    forceFall.dataset.testid = 'dev-force-fall';
    forceFall.addEventListener('click', () => {
      this.options.simulation.resetAfterFall();
    });
    row.appendChild(forceFall);

    return row;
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
    row.appendChild(collision);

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
  refresh(): void {
    if (!this.visible) {
      return;
    }
    const simulation = this.options.simulation;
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
