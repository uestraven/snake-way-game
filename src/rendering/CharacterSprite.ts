/**
 * The production character sprite (M1.4-A sections 10 and 12).
 *
 * A 2.5D animated character inside the 3D world: a Y-axis-billboarded quad
 * carrying a frame from a directional atlas, anchored by its feet, with its
 * contact shadow drawn separately.
 *
 * ## What makes this different from the M0.1 experiment
 *
 * `DirectionalSpriteExperiment` proved the technique with procedural debug
 * graphics and a complete atlas. This is the production path, and it is built
 * around the constraint section 10 actually imposes: **the first integration
 * must work with a small art sample.**
 *
 * That constraint decided the shape of this class. A single rectangular atlas
 * of (states x directions) rows cannot express the first requested package —
 * four static directional views plus *one* rear-facing running animation
 * (section 11) — without asking for twelve frames nobody drew. So the sprite
 * accepts **several atlases**, each covering the states and directions it
 * actually contains:
 *
 *   idle: 4 directions, 1 frame each      -> one file
 *   run:  1 direction (rear), 6 frames    -> one file
 *
 * and resolution happens in two steps: find an atlas that has the state (or
 * the nearest fallback state), then pick the nearest direction *that atlas*
 * supplies. Running while facing sideways therefore draws the rear run frames
 * and reports a 45° direction error, rather than sampling an empty cell.
 *
 * One atlas per state also matches how artwork actually arrives: the run cycle
 * can be approved and integrated while the flight pose is still being drawn.
 *
 * ## Until artwork exists, this draws nothing
 *
 * There is no procedural character here. With no atlases the sprite stays
 * hidden and the primitive placeholder in `PlayerView.ts` keeps rendering,
 * which is section 10's "retain the current placeholder until approved artwork
 * is supplied" and section 15's prohibition on silent substitution.
 *
 * ## The feet anchor is the load-bearing detail
 *
 * A sprite positioned by its centre appears to sink into the road or hover
 * above it the moment the art changes its proportions, and the error is
 * subtle enough to survive review. So each quad is built with its pivot at the
 * anchor point the manifest declares: the engine places the pivot on the
 * surface, and the artwork decides where in the frame the feet are.
 */

import {
  CircleGeometry,
  Group,
  LinearFilter,
  Mesh,
  MeshBasicMaterial,
  NearestFilter,
  PlaneGeometry,
  type Camera,
  type Texture,
} from 'three';
import type { AnchorMetadata } from '../assets/AssetManifest.js';
import { createContactShadowTexture } from './TexturePatterns.js';

/**
 * The soft contact-shadow texture, or null where there is no canvas.
 *
 * The only DOM-less consumer is the test suite, which constructs sprites in
 * Node to check anchoring and scale arithmetic and has no opinion about how
 * the shadow's edge looks. Returning null there keeps those tests able to
 * build a sprite; in a browser the texture is always created, and a missing
 * canvas in a browser would have failed long before this line.
 */
function softShadowTexture(softness: number): Texture | null {
  if (globalThis.document === undefined) {
    return null;
  }
  return createContactShadowTexture(softness);
}
import type { CharacterConfig, CharacterSpriteConfig } from '../config/GameConfig.js';
import {
  advancePhase,
  chooseAnimationState,
  chooseDirection,
  frameForPhase,
  playbackCyclesPerSecond,
  relativeFacingRadians,
  runFramesPerSecond,
  type CharacterAnimationState,
  type MovementSnapshot,
} from './SpriteDirection.js';

export interface CharacterSpriteDiagnostics {
  readonly hasArtwork: boolean;
  readonly atlasCount: number;
  readonly directionCount: number;
  readonly directionIndex: number;
  readonly directionErrorDegrees: number;
  /** True when the error exceeds the configured warning threshold. */
  readonly directionCoarse: boolean;
  readonly requestedState: CharacterAnimationState;
  /** The state actually drawn, which differs when no atlas has the request. */
  readonly drawnState: string;
  readonly stateSubstituted: boolean;
  readonly frame: number;
  readonly cyclesPerSecond: number;
  /** Frames per second actually being played (M1.4-C2 §5, §6). */
  readonly framesPerSecond: number;
  /** Frames in the active atlas's cycle, read from its metadata. */
  readonly frameCount: number;
  readonly paused: boolean;
  /** Whether the active sequence loops, from its metadata (M1.4-C3 §5). */
  readonly loops: boolean;
  /** A one-shot has reached its final frame and is holding it. */
  readonly holdingFinalFrame: boolean;
  /** The independent ki field is being drawn behind the character (§8). */
  readonly auraVisible: boolean;
  /** An aura atlas is installed at all. */
  readonly auraInstalled: boolean;
  /**
   * The engine is drawing BOTH the composited A07 body and the independent
   * aura, which would show the ki field twice. Must stay false (§8, §11).
   */
  readonly drawsDuplicateAura: boolean;
}

/** One delivered atlas file, as the manifest describes it. */
export interface CharacterAtlas {
  readonly assetId: string;
  readonly texture: Texture;
  /** Animation states this file contains, in row-block order. */
  readonly states: readonly string[];
  /**
   * Directions this file supplies, in degrees, where 0 faces directly away
   * from the camera and positive is a left turn. Need not be evenly spaced.
   */
  readonly directionDegrees: readonly number[];
  readonly framesPerRow: number;
  readonly frameCount: number;
  /**
   * Whether the sequence repeats. Absent means it does.
   *
   * A04's ascent is a one-shot that holds its final frame (M1.4-C3 §5); every
   * atlas before it was a loop, so absence has to keep meaning "loop".
   */
  readonly loops?: boolean;
  /** The delivered playback rate in frames per second, if the file declares one. */
  readonly framesPerSecond?: number;
  /**
   * This atlas is an aura drawn BEHIND the character in the named state, not a
   * character atlas. An aura is never selected as a body.
   */
  readonly auraForState?: string;
  /**
   * A composited alternative to the independent-aura approach (M1.4-C3 §8).
   *
   * A07 shipped both ways. The composited atlas already contains the ki field
   * painted onto Goku, so it must be used INSTEAD of the body-plus-aura pair,
   * never alongside it. It is skipped during state resolution unless the
   * composited approach is explicitly selected, which is what keeps the two
   * approaches mutually exclusive rather than additive.
   */
  readonly variant?: 'composited';
  readonly anchor: AnchorMetadata;
  /**
   * The artwork already contains the halo, so the engine must not add one.
   *
   * Carried per atlas rather than read from the effects config, because it is
   * a fact about the delivered file. A02 bakes it in.
   */
  readonly haloBaked?: boolean;
}

export interface CharacterSpriteUpdate {
  readonly position: { readonly x: number; readonly y: number; readonly z: number };
  readonly characterYawRadians: number;
  readonly movement: MovementSnapshot;
  /**
   * SIMULATED seconds since the last update, not wall-clock.
   *
   * §7 requires that pausing freezes the animation and that a backgrounded
   * simulation does not advance it. Both come free from simulated time: a
   * paused simulation produces zero, and a hidden tab runs no steps. Driving
   * from wall-clock meant the run cycle kept playing behind the pause menu,
   * which is what it did before this milestone.
   */
  readonly deltaSeconds: number;
  readonly camera: Camera;
  /** Where the contact shadow belongs, or null while airborne or off-road. */
  readonly contactShadow: { readonly x: number; readonly y: number; readonly z: number } | null;
  /**
   * Height above the road surface, metres, for the §13 shadow fade.
   *
   * Read from the simulation rather than derived from the sprite's own
   * position: §13 requires the shadow stay rendering-only, and the authority
   * on altitude is the simulation.
   */
  readonly altitudeMetres: number;
}

/**
 * The state an atlas is asked for, and what to draw if nothing supplies it.
 *
 * Every chain ends at a state the first sample package contains, so a
 * four-view, one-animation delivery renders every movement state on the first
 * try. `brake` falls back to `run` because a braking character is still
 * running; `flight` to `airborne`; `land` to `idle`.
 */
/** Every state name the engine recognises, for narrowing manifest strings. */
const KNOWN_STATES: readonly CharacterAnimationState[] = [
  'idle',
  'walk',
  'run',
  'brake',
  'ascend',
  'descend',
  'airborne',
  'flight',
  'flight-accelerated',
  'land',
];

const STATE_FALLBACKS: Readonly<
  Record<CharacterAnimationState, readonly CharacterAnimationState[]>
> = {
  idle: ['idle', 'run', 'walk'],
  walk: ['walk', 'run', 'idle'],
  run: ['run', 'walk', 'idle'],
  brake: ['brake', 'run', 'walk', 'idle'],
  // M1.4-C3 §6 is explicit: "do not use the running animation while falling."
  // So both airborne chains exhaust every airborne pose before `run`, and
  // `descend` prefers `ascend` over `flight` -- the ascent's held tuck is an
  // unpowered airborne pose, whereas the flight pose would wrongly tell the
  // player that powered flight is active. `run` stays at the end of the chain
  // only so a character can never vanish for want of artwork.
  ascend: ['ascend', 'airborne', 'descend', 'flight', 'idle', 'run'],
  descend: ['descend', 'ascend', 'airborne', 'flight', 'idle', 'run'],
  airborne: ['airborne', 'ascend', 'descend', 'flight', 'idle', 'run'],
  flight: ['flight', 'airborne', 'ascend', 'descend', 'run', 'idle'],
  // Accelerated flight degrades to ordinary flight, which is the A06 body the
  // independent aura is designed to sit behind anyway.
  'flight-accelerated': ['flight-accelerated', 'flight', 'airborne', 'ascend', 'run', 'idle'],
  land: ['land', 'idle', 'run'],
};

interface AtlasEntry {
  readonly atlas: CharacterAtlas;
  readonly mesh: Mesh;
  readonly material: MeshBasicMaterial;
  readonly rows: number;
  /** World height of the quad, metres. */
  readonly quadHeightMetres: number;
  /** World height of the drawn BODY, excluding any baked halo. */
  readonly bodyHeightMetres: number;
}

export class CharacterSprite {
  readonly root = new Group();
  readonly shadow: Mesh;

  private config: CharacterSpriteConfig;
  private shadowTexture: Texture | null;
  private readonly character: CharacterConfig;
  private entries: AtlasEntry[] = [];
  private phase = 0;
  /** Previous running decision, for the §7 hysteresis band. */
  private wasRunning = false;
  /** Previous airborne decision, for the M1.4-C3 §10 apex dead band. */
  private wasAscending = false;
  /**
   * Which atlas-and-state is currently drawn, so a one-shot restarts only when
   * the state is genuinely re-entered (M1.4-C3 §5).
   */
  private activeStateKey = '';
  /** True when a one-shot has reached and is holding its final frame. */
  private oneShotComplete = false;
  /** The independent A07 aura: its own quad, its own phase (M1.4-C3 §8). */
  private auraEntry: AtlasEntry | null = null;
  private auraPhase = 0;
  private diagnostics: CharacterSpriteDiagnostics;

  constructor(character: CharacterConfig, config: CharacterSpriteConfig) {
    this.character = character;
    this.config = config;
    this.root.name = 'character-sprite';
    this.root.visible = false;

    this.shadowTexture = softShadowTexture(config.contactShadowSoftness);
    this.shadow = new Mesh(
      new CircleGeometry(character.radiusMetres * 1.6 * config.contactShadowScale, 24),
      new MeshBasicMaterial({
        color: 0x3a2a44,
        transparent: true,
        opacity: config.contactShadowOpacity,
        map: this.shadowTexture,
        depthWrite: false,
      }),
    );
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.name = 'character-contact-shadow';
    this.shadow.visible = false;

    this.diagnostics = {
      hasArtwork: false,
      atlasCount: 0,
      directionCount: 0,
      directionIndex: 0,
      directionErrorDegrees: 0,
      directionCoarse: false,
      requestedState: 'idle',
      drawnState: 'none',
      stateSubstituted: false,
      frame: 0,
      cyclesPerSecond: 0,
      framesPerSecond: 0,
      frameCount: 0,
      paused: false,
      loops: true,
      holdingFinalFrame: false,
      auraVisible: false,
      auraInstalled: false,
      drawsDuplicateAura: false,
    };
  }

  /**
   * Applies new sprite configuration and rebuilds (M1.4-C1 §6).
   *
   * Needed because every value this class reads — scale, vertical offset,
   * alpha test, filtering, shadow size — is baked into geometry, a material or
   * a sampler at build time, so a changed config does nothing until the quads
   * are rebuilt. §6 asks for those to be adjustable for inspection, and
   * without this they were adjustable in the config object and inert on
   * screen: the browser test set the scale to 2.5 and the character stayed
   * exactly 1.75 m.
   */
  setConfig(config: CharacterSpriteConfig): void {
    const softnessChanged = config.contactShadowSoftness !== this.config.contactShadowSoftness;
    this.config = config;
    const shadowMaterial = this.shadow.material;
    if (shadowMaterial instanceof MeshBasicMaterial) {
      shadowMaterial.opacity = config.contactShadowOpacity;
      if (softnessChanged) {
        this.shadowTexture?.dispose();
        this.shadowTexture = softShadowTexture(config.contactShadowSoftness);
        shadowMaterial.map = this.shadowTexture;
        shadowMaterial.needsUpdate = true;
      }
    }
    this.shadow.geometry.dispose();
    this.shadow.geometry = new CircleGeometry(
      this.character.radiusMetres * 1.6 * config.contactShadowScale,
      20,
    );
    // THE AURA HAS TO BE GATHERED BACK IN TOO.
    //
    // `entries` deliberately excludes the aura so it can never be resolved as
    // a character atlas — which means rebuilding from `entries` alone silently
    // DISCARDS it, permanently, on the first config change. And every
    // developer control goes through `setConfig`, so in practice the ki field
    // vanished the moment anything was adjusted and never came back. The
    // browser probe showed `auraInstalled: false` on a build where the file
    // had loaded perfectly.
    const aura = this.auraEntry;
    const atlases = [
      ...this.entries.map((entry) => entry.atlas),
      ...(aura === null ? [] : [aura.atlas]),
    ];
    const wasVisible = this.root.visible;
    this.setAtlases(atlases);
    this.setVisible(wasVisible);
  }

  get hasArtwork(): boolean {
    return this.entries.length > 0;
  }

  /**
   * Whether any installed atlas bakes the halo into its artwork.
   *
   * The renderer reads this to keep its own halo off. There is no engine halo
   * implementation at all today, so M1.4-C1 §4's "do not render a second halo"
   * is satisfied by construction — but the flag and its test exist so that
   * adding one later cannot silently double it.
   */
  get haloIsBaked(): boolean {
    return this.entries.some((entry) => entry.atlas.haloBaked === true);
  }

  /** True if the engine is drawing a halo of its own. Must stay false. */
  get drawsEngineHalo(): boolean {
    return false;
  }

  /**
   * The drawn size of the installed artwork, measured from what was built.
   *
   * Reported rather than recomputed from config, so the HUD and the inspection
   * tools cannot disagree with the geometry. `bodyHeightMetres` is what §6
   * calls the physical character body: it excludes the baked halo, because
   * `characterHeightFraction` is the body's fraction of the frame.
   */
  get quadMetrics(): {
    readonly quadHeightMetres: number;
    readonly bodyHeightMetres: number;
  } | null {
    const entry = this.entries.find((candidate) => candidate.mesh.visible) ?? this.entries[0];
    if (entry === undefined) {
      return null;
    }
    return {
      quadHeightMetres: entry.quadHeightMetres,
      bodyHeightMetres: entry.bodyHeightMetres,
    };
  }

  get lastDiagnostics(): CharacterSpriteDiagnostics {
    return this.diagnostics;
  }

  /**
   * Installs a delivery. An empty list removes the artwork entirely.
   *
   * One mesh per atlas, with only the active one visible. Switching a single
   * material's texture every frame would be fewer objects, but it risks a
   * shader relink whenever the two textures differ in any sampler-visible
   * property, and a relink mid-run is a visible stall in a game that must hold
   * its frame rate for hours.
   */
  setAtlases(atlases: readonly CharacterAtlas[]): void {
    this.disposeEntries();
    for (const atlas of atlases) {
      const isAura = atlas.auraForState !== undefined;
      // An aura declares no states of its own, so the usual rows calculation
      // gives zero and would skip it. Its rows are its directions.
      const rows = isAura
        ? atlas.directionDegrees.length
        : atlas.states.length * atlas.directionDegrees.length;
      if (rows <= 0 || atlas.framesPerRow <= 0) {
        continue;
      }
      const texture = atlas.texture;
      // The SPRITE decides filtering, not the loader. Minification stays
      // linear either way; only magnification is a style choice.
      texture.magFilter = this.config.pixelated ? NearestFilter : LinearFilter;
      texture.minFilter = LinearFilter;
      // Mipmaps are off for an atlas: at coarse levels they average across
      // frame boundaries, so a distant character would bleed the next
      // direction's artwork into its own. A02 has 14 px of clear padding top
      // and bottom and 85 px at the sides, which would survive a level or
      // two, but not the whole chain -- and the sprite is drawn near 1:1 at
      // the default camera, so there is nothing to gain.
      texture.generateMipmaps = false;
      texture.needsUpdate = true;
      texture.repeat.set(1 / atlas.framesPerRow, 1 / rows);

      const material = new MeshBasicMaterial({
        map: texture,
        transparent: true,
        // Depth is TESTED but not WRITTEN: the road still occludes the
        // character correctly, and the character's own soft edge blends with
        // whatever is behind it instead of punching a hole in it.
        depthWrite: false,
        // A tiny alpha test, not a high one. M1.4-A used 0.5, which was
        // correct for a procedural placeholder with a hard edge and wrong for
        // hand-drawn artwork: it discards the anti-aliased silhouette the art
        // agent deliberately preserved and leaves jaggies on every outline.
        alphaTest: this.config.alphaTest,
      });
      material.name = `character-sprite:${atlas.assetId}`;

      // The quad's height is the character's physical height divided by how
      // much of the frame the character occupies, so a frame drawn with
      // generous headroom does not make the character taller than the road is
      // wide.
      const quadHeight =
        (this.character.heightMetres * this.config.quadHeightScale) /
        Math.max(0.05, atlas.anchor.characterHeightFraction);
      const quadWidth = quadHeight * this.frameAspect(atlas, rows);
      // `characterHeightFraction` is the fraction of the frame the BODY
      // occupies, so this comes out at exactly
      // `heightMetres * quadHeightScale` of drawn body regardless of how much
      // empty space or halo the artwork carries above it. For A02:
      // 220.75/256 of a 2.030 m quad = 1.750 m of Goku.

      const geometry = new PlaneGeometry(quadWidth, quadHeight);
      // Move the pivot to the declared feet anchor. feetV is measured from the
      // TOP of the frame (image convention), so the offset from the quad's
      // centre is (feetV - 0.5) upward and (0.5 - feetU) rightward.
      geometry.translate(
        (0.5 - atlas.anchor.feetU) * quadWidth,
        (atlas.anchor.feetV - 0.5) * quadHeight,
        0,
      );
      const mesh = new Mesh(geometry, material);
      mesh.name = `${isAura ? 'character-aura-quad' : 'character-sprite-quad'}:${atlas.assetId}`;
      mesh.visible = false;
      // The aura draws BEHIND the body (§8). A lower render order with
      // depthWrite off is what puts it there: both quads sit at the same
      // depth, so the draw order is the only thing deciding which wins, and
      // an aura drawn after the body would paint over Goku's face.
      mesh.renderOrder = isAura ? this.config.renderOrder - 1 : this.config.renderOrder;
      this.root.add(mesh);
      const built: AtlasEntry = {
        atlas,
        mesh,
        material,
        rows,
        quadHeightMetres: quadHeight,
        bodyHeightMetres: quadHeight * atlas.anchor.characterHeightFraction,
      };
      if (isAura) {
        // Held separately, and deliberately NOT pushed into `entries`:
        // `resolveState` walks `entries`, so an aura that lived there could be
        // selected as a character atlas and drawn as a second Goku.
        this.auraEntry = built;
      } else {
        this.entries.push(built);
      }
    }

    const hasArtwork = this.entries.length > 0;
    this.root.visible = this.root.visible && hasArtwork;
    this.diagnostics = {
      ...this.diagnostics,
      hasArtwork,
      atlasCount: this.entries.length,
      drawnState: hasArtwork ? this.diagnostics.drawnState : 'none',
    };
  }

  /** Pixel aspect of one frame, width over height. */
  private frameAspect(atlas: CharacterAtlas, rows: number): number {
    const image = atlas.texture.image as { width?: number; height?: number } | undefined;
    const width = image?.width ?? 0;
    const height = image?.height ?? 0;
    if (width <= 0 || height <= 0 || rows <= 0) {
      return 1;
    }
    const frameWidth = width / atlas.framesPerRow;
    const frameHeight = height / rows;
    return frameHeight === 0 ? 1 : frameWidth / frameHeight;
  }

  setVisible(visible: boolean): void {
    this.root.visible = visible && this.hasArtwork;
    if (!this.root.visible) {
      this.shadow.visible = false;
      for (const entry of this.entries) {
        entry.mesh.visible = false;
      }
    }
  }

  get visible(): boolean {
    return this.root.visible;
  }

  update(options: CharacterSpriteUpdate): void {
    if (!this.root.visible || this.entries.length === 0) {
      return;
    }
    const { position, camera, movement } = options;
    // The visual offset lifts the DRAWING only. The contact shadow is placed
    // from the surface sample the caller supplies, so it stays on the road.
    this.root.position.set(position.x, position.y + this.config.verticalOffsetMetres, position.z);

    // Y-axis-only billboarding. Full billboarding would make the character
    // appear to roll when the camera rises over a crest.
    const toCameraX = camera.position.x - position.x;
    const toCameraZ = camera.position.z - position.z;
    this.root.rotation.set(0, Math.atan2(toCameraX, toCameraZ), 0);

    const relative = relativeFacingRadians(options.characterYawRadians, -toCameraX, -toCameraZ);

    const requestedState =
      this.config.forcedState ??
      chooseAnimationState(movement, {
        landingHoldSeconds: this.config.landingHoldSeconds,
        idleSpeedMetresPerSecond: this.config.idleSpeedMetresPerSecond,
        runThresholdMetresPerSecond: this.config.runThresholdMetresPerSecond,
        runThresholdHysteresisMetresPerSecond: this.config.runThresholdHysteresisMetresPerSecond,
        wasRunning: this.wasRunning,
        apexToleranceMetresPerSecond: this.config.apexToleranceMetresPerSecond,
        wasAscending: this.wasAscending,
      });
    this.wasRunning = requestedState === 'run' || requestedState === 'brake';
    if (requestedState === 'ascend' || requestedState === 'descend') {
      this.wasAscending = requestedState === 'ascend';
    }
    const resolved = this.resolveState(requestedState);

    const entry = resolved.entry;
    // FRAME COUNT FROM METADATA, never assumed (§4). A03 delivered six frames
    // where the specification asked for eight, and nothing here noticed.
    const frameCount = entry.atlas.framesPerRow;

    // PHASE RESETS ON STATE ENTRY ONLY (M1.4-C3 §5).
    //
    // "Do not continuously restart the animation while Space is held." The
    // ascent is a one-shot, so its phase must start at zero when the jump
    // begins and then be left alone. Keying the reset to a CHANGE of drawn
    // state is what makes that true: holding the jump key does not re-enter
    // the state, so nothing restarts. Re-entering genuinely -- a second jump
    // after landing -- does restart it, which is correct.
    const stateKey = `${entry.atlas.assetId}:${resolved.name}`;
    const entered = stateKey !== this.activeStateKey;
    if (entered) {
      this.activeStateKey = stateKey;
      this.phase = 0;
    }

    const framesPerSecond = this.playbackRate(resolved.name, entry.atlas, frameCount, movement);
    const cyclesPerSecond = frameCount <= 0 ? 0 : framesPerSecond / frameCount;
    const loops = entry.atlas.loops !== false;
    if (!this.config.animationPaused) {
      if (loops) {
        this.phase = advancePhase(this.phase, cyclesPerSecond, options.deltaSeconds);
      } else {
        // A one-shot runs the phase to 1 and STOPS there, so the final frame
        // is held (§5: "hold frame three until physical descent begins").
        // Clamping the phase rather than the frame index keeps the hold
        // visible for as long as the state lasts, however long that is.
        this.phase = Math.min(1, this.phase + cyclesPerSecond * Math.max(0, options.deltaSeconds));
      }
    }

    const availableAngles = entry.atlas.directionDegrees.map(
      (degrees) => (degrees * Math.PI) / 180,
    );
    const choice = chooseDirection(relative, availableAngles);
    const override = this.config.animationFrameOverride;
    let frame: number;
    if (override !== null) {
      frame = Math.min(frameCount - 1, Math.max(0, Math.floor(override)));
    } else if (loops) {
      frame = frameForPhase(this.phase, frameCount);
    } else {
      // `frameForPhase` wraps a phase of exactly 1 back to frame 0, which is
      // right for a loop and wrong for a hold -- it would snap the held apex
      // pose back to the launch pose. Clamped instead.
      frame = Math.min(frameCount - 1, Math.floor(this.phase * frameCount));
    }
    this.oneShotComplete = !loops && this.phase >= 1;

    for (const candidate of this.entries) {
      candidate.mesh.visible = candidate === entry;
    }
    const row = resolved.stateIndex * availableAngles.length + choice.index;
    // Row 0 is the TOP row of the image, so the V offset counts down from 1.
    entry.material.map?.offset.set(frame / entry.atlas.framesPerRow, 1 - (row + 1) / entry.rows);
    this.updateAura(requestedState, options.deltaSeconds, relative);

    const shadowAt = options.contactShadow;
    this.shadow.visible = shadowAt !== null;
    if (shadowAt !== null) {
      this.shadow.position.set(shadowAt.x, shadowAt.y, shadowAt.z);
      // §13: altitude-dependent opacity. Linear fade to a floor, so the cue
      // weakens through a jump and is gone in sustained flight. The shadow's
      // POSITION is untouched -- it stays on the surface sample the caller
      // supplied, so nothing here can move where the character lands.
      const fade = Math.max(0.001, this.config.contactShadowAltitudeFadeMetres);
      const floor = Math.min(1, Math.max(0, this.config.contactShadowMinimumOpacityFraction));
      const altitude = Math.max(0, options.altitudeMetres);
      const factor = altitude >= fade ? 0 : Math.max(floor, 1 - altitude / fade);
      const material = this.shadow.material;
      if (material instanceof MeshBasicMaterial) {
        material.opacity = this.config.contactShadowOpacity * factor;
      }
      // Fully faded means fully hidden, so a zero-opacity quad is not still
      // being submitted every frame.
      this.shadow.visible = factor > 0;
    }

    const errorDegrees = (choice.errorRadians * 180) / Math.PI;
    this.diagnostics = {
      hasArtwork: true,
      atlasCount: this.entries.length,
      directionCount: availableAngles.length,
      directionIndex: choice.index,
      directionErrorDegrees: errorDegrees,
      directionCoarse: Math.abs(errorDegrees) > this.config.directionErrorWarningDegrees,
      requestedState,
      drawnState: resolved.name,
      stateSubstituted: resolved.name !== requestedState,
      frame,
      cyclesPerSecond,
      framesPerSecond,
      frameCount,
      paused: this.config.animationPaused,
      loops,
      holdingFinalFrame: this.oneShotComplete,
      auraVisible: this.auraEntry?.mesh.visible === true,
      auraInstalled: this.auraEntry !== null,
      // The composited A07 already contains the ki field, so drawing the
      // independent aura on top of it would show two. `updateAura` hides the
      // aura whenever the composite is selected, and this reports whether that
      // actually held.
      drawsDuplicateAura:
        this.auraEntry?.mesh.visible === true && entry.atlas.variant === 'composited',
    };
  }

  /**
   * Finds the atlas and row block for a state, walking the fallback chain.
   *
   * Never returns null when there is at least one atlas: the last resort is
   * the first atlas's first state, which is reported as a substitution. A
   * character that vanished because the art agent had not drawn a flight pose
   * yet would be a worse answer than a running character in mid-air.
   */
  /**
   * Frames per second for the state being drawn.
   *
   * Three sources, in precedence order:
   *
   * 1. the developer override, if set;
   * 2. the run cadence curve, for the run state only (ADR-0026) — speed is
   *    the whole point there;
   * 3. the atlas's own declared rate from the manifest (M1.4-C3 §4), which is
   *    how A04's 8.3, A06's 7 and A07's 10 reach the engine.
   *
   * Only if a file declares no rate does this fall back to the pre-M1.4-C2
   * cycles-per-second model, which still governs the developer placeholder
   * atlas. Flight and the airborne poses are deliberately independent of
   * horizontal speed (§5: "remain independent of horizontal running speed").
   */
  private playbackRate(
    drawnState: CharacterAnimationState,
    atlas: CharacterAtlas,
    frameCount: number,
    movement: MovementSnapshot,
  ): number {
    const override = this.config.runFramesPerSecondOverride;
    if (override !== null) {
      return override;
    }
    const anchors = this.config.runRateAnchors;
    if (drawnState === 'run' && anchors !== null) {
      return runFramesPerSecond(movement.speedMetresPerSecond, anchors);
    }
    const declared = atlas.framesPerSecond;
    if (declared !== undefined && declared > 0) {
      return declared;
    }
    return (
      playbackCyclesPerSecond(
        drawnState,
        movement.speedMetresPerSecond,
        movement.walkSpeedMetresPerSecond,
        {
          walkCyclesPerSecond: this.config.walkCyclesPerSecond,
          runCyclesPerSecond: this.config.runCyclesPerSecond,
          maximumCyclesPerSecond: this.config.maximumCyclesPerSecond,
          idleCyclesPerSecond: this.config.idleCyclesPerSecond,
        },
      ) * frameCount
    );
  }

  /**
   * Draws the independent ki field behind the character (M1.4-C3 §8).
   *
   * Shown only for the state the aura atlas names, and only when the
   * independent approach is selected. It advances on its own phase, which is
   * what "allow independent animation timing" means: the aura's 10 FPS and the
   * body's 7 FPS are deliberately different, so they must not share a counter.
   *
   * The aura never participates in state resolution, so it cannot be chosen as
   * a body — that is enforced in the manifest validator too, because an aura
   * drawn as a character would be a second Goku.
   */
  private updateAura(
    requestedState: CharacterAnimationState,
    deltaSeconds: number,
    relative: number,
  ): void {
    const aura = this.auraEntry;
    if (aura === null) {
      return;
    }
    // Keyed on the REQUESTED state, not the drawn one. In the independent
    // approach the body resolves to `flight` (A06) while the state is still
    // `flight-accelerated`, so matching on the drawn state would never show
    // the aura at all.
    const wanted = aura.atlas.auraForState;
    const active = wanted !== undefined && wanted === requestedState && !this.config.compositedAura;
    aura.mesh.visible = active;
    if (!active) {
      return;
    }
    const frames = aura.atlas.framesPerRow;
    const rate = this.config.auraFramesPerSecondOverride ?? aura.atlas.framesPerSecond ?? 10;
    if (!this.config.animationPaused && frames > 0) {
      this.auraPhase = advancePhase(this.auraPhase, rate / frames, Math.max(0, deltaSeconds));
    }
    const override = this.config.animationFrameOverride;
    const frame =
      override === null
        ? frameForPhase(this.auraPhase, frames)
        : Math.min(frames - 1, Math.max(0, Math.floor(override)));
    const angles = aura.atlas.directionDegrees.map((degrees) => (degrees * Math.PI) / 180);
    const choice = chooseDirection(relative, angles);
    const row = choice.index;
    aura.material.map?.offset.set(frame / frames, 1 - (row + 1) / aura.rows);
  }

  private resolveState(requested: CharacterAnimationState): {
    readonly entry: AtlasEntry;
    readonly stateIndex: number;
    readonly name: CharacterAnimationState;
  } {
    const allowComposited = this.config.compositedAura;
    for (const candidate of STATE_FALLBACKS[requested]) {
      for (const entry of this.entries) {
        // A composited variant is only a candidate when the composited
        // approach is selected. Otherwise `flight-accelerated` falls through
        // to `flight` -- the A06 body -- and the independent aura supplies the
        // ki field. Without this skip the composite would always win its own
        // state and the aura would be drawn over an already-auraed Goku.
        if (entry.atlas.variant === 'composited' && !allowComposited) {
          continue;
        }
        const index = entry.atlas.states.indexOf(candidate);
        if (index >= 0) {
          return { entry, stateIndex: index, name: candidate };
        }
      }
    }
    const first = this.entries[0];
    if (first === undefined) {
      throw new Error('resolveState called with no atlases');
    }
    // Last resort: the first atlas's first state. Narrowed deliberately rather
    // than cast -- a manifest state name that is not a known animation state
    // would otherwise flow in as if it were one, and `playbackRate` switches
    // on it.
    const firstState = first.atlas.states[0];
    const known = KNOWN_STATES.find((state) => state === firstState) ?? 'idle';
    return { entry: first, stateIndex: 0, name: known };
  }

  /**
   * The contact shadow's drawn opacity, visibility and position.
   *
   * Reported from the live material and mesh rather than recomputed, so a test
   * of the §13 altitude fade is checking what is actually drawn. The position
   * accessor exists specifically to prove the fade touches opacity ALONE —
   * §13 requires the shadow stay rendering-only and never influence landing.
   */
  get shadowOpacity(): number {
    const material = this.shadow.material;
    return material instanceof MeshBasicMaterial ? material.opacity : 0;
  }

  get shadowVisible(): boolean {
    return this.shadow.visible;
  }

  get shadowPosition(): { readonly x: number; readonly y: number; readonly z: number } {
    return { x: this.shadow.position.x, y: this.shadow.position.y, z: this.shadow.position.z };
  }

  /** The asset id of the atlas currently drawn, or the empty string. */
  get activeAtlasId(): string {
    const entry = this.entries.find((candidate) => candidate.mesh.visible);
    return entry?.atlas.assetId ?? '';
  }

  /** The active frame's UV offset, for the anchoring and selection tests. */
  activeFrameOffset(): { readonly u: number; readonly v: number } | null {
    const entry = this.entries.find((candidate) => candidate.mesh.visible);
    const offset = entry?.material.map?.offset;
    return offset === undefined ? null : { u: offset.x, v: offset.y };
  }

  /** World position of the active quad's pivot — the feet. */
  pivotPosition(): { readonly x: number; readonly y: number; readonly z: number } {
    return { x: this.root.position.x, y: this.root.position.y, z: this.root.position.z };
  }

  private disposeEntries(): void {
    for (const entry of this.entries) {
      this.root.remove(entry.mesh);
      entry.mesh.geometry.dispose();
      entry.material.dispose();
    }
    this.entries = [];
    // The aura is held outside `entries` so it can never be resolved as a
    // character atlas, which means it has to be disposed explicitly too --
    // otherwise every `setConfig` would leak one quad and one material.
    const aura = this.auraEntry;
    if (aura !== null) {
      this.root.remove(aura.mesh);
      aura.mesh.geometry.dispose();
      aura.material.dispose();
      this.auraEntry = null;
    }
  }

  /**
   * World-space top and bottom of the drawn body, for screen-space
   * measurement (M1.4-C1-V §8).
   *
   * The quad is vertical, so the body spans world-up by exactly its drawn
   * height from the pivot. Returning the two points lets the caller project
   * them through the live camera and get the on-screen height including
   * perspective foreshortening, which is the number the brief asks for and
   * which no amount of config arithmetic can produce.
   */
  bodyWorldExtent(): {
    readonly bottom: { x: number; y: number; z: number };
    readonly top: { x: number; y: number; z: number };
  } | null {
    const metrics = this.quadMetrics;
    if (metrics === null) {
      return null;
    }
    const position = this.root.position;
    return {
      bottom: { x: position.x, y: position.y, z: position.z },
      top: { x: position.x, y: position.y + metrics.bodyHeightMetres, z: position.z },
    };
  }

  dispose(): void {
    this.disposeEntries();
    this.shadowTexture?.dispose();
    this.shadow.geometry.dispose();
    const shadowMaterial = this.shadow.material;
    if (!Array.isArray(shadowMaterial)) {
      shadowMaterial.dispose();
    }
  }
}
