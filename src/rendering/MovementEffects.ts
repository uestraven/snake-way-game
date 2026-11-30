/**
 * Speed-dependent visual effects (M1.4-A section 12).
 *
 * Rendering-only, by construction: this module imports no simulation type, is
 * given numbers rather than state, and returns nothing. Section 12 requires
 * that effects "must not alter movement, collision, camera steering or
 * gameplay state", and the cheapest way to guarantee that is for the effects
 * to have no way to speak to any of them.
 *
 * Three effects, each independently switchable (section 12 asks for exactly
 * that, and the graphics preset can also turn the lot off):
 *
 *  - **peripheral wind streaks**, parented to the camera so they live in view
 *    space and stay at the edges of vision where they belong. They fade in
 *    from a configured onset speed rather than being always on, because at a
 *    walk they would be nonsense;
 *  - **a flight trail**, a short ribbon behind the character while flying;
 *  - **a brake marker**, a flat pulse under the feet while actively braking —
 *    M1.2's owner feedback was that deceleration was hard to judge, and this
 *    is the visual half of the answer the physics gave.
 *
 * ## What is deliberately absent
 *
 * No motion blur and no camera shake. Section 4 rules out "aggressive motion
 * blur" and "constant camera shaking", and section 12 forbids effects that
 * conceal navigational hazards. In a game whose only hazard is an edge the
 * player has to see, anything that smears or shakes the image is a hazard in
 * itself.
 *
 * The streaks are also kept clear of the centre of the screen for the same
 * reason: they occupy an annulus, never the road ahead.
 */

import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Group,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  RingGeometry,
  type Camera,
} from 'three';
import type { VisualEffectsConfig } from '../config/GameConfig.js';

/** How many segments the flight trail remembers. */
const TRAIL_SEGMENTS = 18;

export interface MovementEffectsUpdate {
  readonly speedMetresPerSecond: number;
  readonly flying: boolean;
  readonly braking: boolean;
  readonly grounded: boolean;
  readonly characterPosition: { readonly x: number; readonly y: number; readonly z: number };
  readonly deltaSeconds: number;
  readonly camera: Camera;
}

export interface MovementEffectsStats {
  readonly streakOpacity: number;
  readonly trailPoints: number;
  readonly drawnObjects: number;
}

export class MovementEffects {
  /** Lives in view space; the caller parents this to the camera. */
  readonly cameraSpaceRoot = new Group();
  /** Lives in the scene, in anchor-frame coordinates. */
  readonly worldSpaceRoot = new Group();

  private readonly config: VisualEffectsConfig;
  private readonly streaks: LineSegments | null = null;
  private readonly streakMaterial: LineBasicMaterial | null = null;
  private readonly trail: LineSegments | null = null;
  private readonly trailMaterial: LineBasicMaterial | null = null;
  private readonly trailPositions: Float32Array | null = null;
  private trailCount = 0;
  private readonly brakeMarker: Mesh | null = null;
  private readonly brakeMaterial: MeshBasicMaterial | null = null;
  private brakePulse = 0;
  private lastStreakOpacity = 0;

  constructor(config: VisualEffectsConfig) {
    this.config = config;
    this.cameraSpaceRoot.name = 'movement-effects-view';
    this.worldSpaceRoot.name = 'movement-effects-world';

    if (config.windStreaksEnabled) {
      const count = Math.max(1, Math.floor(config.windStreakCount));
      const positions = new Float32Array(count * 6);
      for (let index = 0; index < count; index += 1) {
        // Deterministic placement on an annulus: a golden-angle spiral, so the
        // streaks are evenly spread without a random number generator whose
        // output would differ between reloads and spoil screenshot evidence.
        const angle = index * 2.39996;
        // 0.62..1.0 of the half-extent: clear of the road ahead, present at
        // the periphery.
        const radius = 2.6 + (index % 7) * 0.22;
        const x = Math.cos(angle) * radius;
        const y = Math.sin(angle) * radius;
        const length = 1.2 + (index % 5) * 0.35;
        const offset = index * 6;
        positions[offset] = x;
        positions[offset + 1] = y;
        positions[offset + 2] = -4;
        positions[offset + 3] = x;
        positions[offset + 4] = y;
        positions[offset + 5] = -4 - length;
      }
      const geometry = new BufferGeometry();
      geometry.setAttribute('position', new BufferAttribute(positions, 3));
      this.streakMaterial = new LineBasicMaterial({
        color: config.windStreakColour,
        transparent: true,
        opacity: 0,
        depthTest: false,
        depthWrite: false,
        blending: AdditiveBlending,
      });
      this.streaks = new LineSegments(geometry, this.streakMaterial);
      this.streaks.name = 'wind-streaks';
      this.streaks.frustumCulled = false;
      this.streaks.renderOrder = 100;
      this.cameraSpaceRoot.add(this.streaks);
    }

    if (config.flightTrailEnabled) {
      this.trailPositions = new Float32Array(TRAIL_SEGMENTS * 6);
      const geometry = new BufferGeometry();
      geometry.setAttribute('position', new BufferAttribute(this.trailPositions, 3));
      geometry.setDrawRange(0, 0);
      this.trailMaterial = new LineBasicMaterial({
        color: config.flightTrailColour,
        transparent: true,
        opacity: 0.6,
        depthWrite: false,
        blending: AdditiveBlending,
      });
      this.trail = new LineSegments(geometry, this.trailMaterial);
      this.trail.name = 'flight-trail';
      this.trail.frustumCulled = false;
      this.worldSpaceRoot.add(this.trail);
    }

    if (config.brakeEffectEnabled) {
      this.brakeMaterial = new MeshBasicMaterial({
        color: config.brakeEffectColour,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      this.brakeMarker = new Mesh(new RingGeometry(0.6, 1.4, 20), this.brakeMaterial);
      this.brakeMarker.rotation.x = -Math.PI / 2;
      this.brakeMarker.name = 'brake-marker';
      this.brakeMarker.visible = false;
      this.worldSpaceRoot.add(this.brakeMarker);
    }
  }

  get stats(): MovementEffectsStats {
    let drawn = 0;
    if (this.lastStreakOpacity > 0) {
      drawn += 1;
    }
    if (this.trailCount > 0) {
      drawn += 1;
    }
    if (this.brakeMarker?.visible === true) {
      drawn += 1;
    }
    return {
      streakOpacity: this.lastStreakOpacity,
      trailPoints: this.trailCount,
      drawnObjects: drawn,
    };
  }

  update(options: MovementEffectsUpdate): void {
    const speed = Math.abs(options.speedMetresPerSecond);

    if (this.streakMaterial !== null && this.streaks !== null) {
      const onset = Math.max(1e-6, this.config.windStreakOnsetMetresPerSecond);
      // Linear from the onset to three times it, then held. Streaks that kept
      // intensifying to 300 m/s would white out the screen, which section 12
      // forbids by forbidding effects that conceal hazards.
      const t = Math.min(1, Math.max(0, (speed - onset) / (onset * 2)));
      const opacity = t * 0.55;
      this.streakMaterial.opacity = opacity;
      this.streaks.visible = opacity > 0.001;
      this.lastStreakOpacity = opacity;
    }

    if (this.trail !== null && this.trailPositions !== null) {
      if (options.flying) {
        this.pushTrailPoint(options.characterPosition);
      } else if (this.trailCount > 0) {
        // Drain rather than clear, so the trail dissipates behind a landing
        // instead of vanishing.
        this.trailCount = Math.max(0, this.trailCount - 2);
        this.trail.geometry.setDrawRange(0, this.trailCount);
      }
      this.trail.visible = this.trailCount > 0;
    }

    if (this.brakeMarker !== null && this.brakeMaterial !== null) {
      const active = options.braking && options.grounded && speed > 1;
      if (active) {
        this.brakePulse = (this.brakePulse + options.deltaSeconds * 3) % 1;
        const position = options.characterPosition;
        this.brakeMarker.position.set(position.x, position.y + 0.05, position.z);
        const scale = 1 + this.brakePulse * 0.8;
        this.brakeMarker.scale.setScalar(scale);
        this.brakeMaterial.opacity = (1 - this.brakePulse) * 0.5;
      }
      this.brakeMarker.visible = active;
    }
  }

  private pushTrailPoint(position: {
    readonly x: number;
    readonly y: number;
    readonly z: number;
  }): void {
    const positions = this.trailPositions;
    const trail = this.trail;
    if (positions === null || trail === null) {
      return;
    }
    // Shift the ring by one segment. TRAIL_SEGMENTS is 18, so this is 108
    // floats a frame while flying -- cheaper than a dynamic buffer and
    // allocation-free.
    if (this.trailCount >= TRAIL_SEGMENTS * 2) {
      positions.copyWithin(0, 6);
      this.trailCount -= 2;
    }
    const offset = (this.trailCount / 2) * 6;
    const previousX = this.trailCount === 0 ? position.x : (positions[offset - 3] ?? position.x);
    const previousY = this.trailCount === 0 ? position.y : (positions[offset - 2] ?? position.y);
    const previousZ = this.trailCount === 0 ? position.z : (positions[offset - 1] ?? position.z);
    positions[offset] = previousX;
    positions[offset + 1] = previousY;
    positions[offset + 2] = previousZ;
    positions[offset + 3] = position.x;
    positions[offset + 4] = position.y;
    positions[offset + 5] = position.z;
    this.trailCount += 2;
    const attribute = trail.geometry.getAttribute('position');
    attribute.needsUpdate = true;
    trail.geometry.setDrawRange(0, this.trailCount);
  }

  /** Clears the trail. Called on a rebase, because it holds anchor-frame points. */
  clearTrail(): void {
    this.trailCount = 0;
    this.trail?.geometry.setDrawRange(0, 0);
  }

  dispose(): void {
    this.streaks?.geometry.dispose();
    this.streakMaterial?.dispose();
    this.trail?.geometry.dispose();
    this.trailMaterial?.dispose();
    this.brakeMarker?.geometry.dispose();
    this.brakeMaterial?.dispose();
  }
}
