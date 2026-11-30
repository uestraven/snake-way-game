/**
 * M1.4-A section 17: the rendering foundation's unit coverage.
 *
 * Everything here runs without a browser, which is the point: the decisions
 * that can silently break a texture, a sprite or an asset handoff are
 * arithmetic, and arithmetic should not need a WebGL context to check.
 *
 * Tolerances used below, and what each represents:
 *  - **1e-9** for UV continuity. These are exact rational relationships
 *    (chunk length divided by tile length), so the only error is Float64
 *    rounding; anything larger would mean the relationship is not exact.
 *  - **1e-6 radians** (2e-5 degrees) for direction selection. Far below the
 *    1.4e-2 radian (0.8°) resolution at which a 16-direction atlas could
 *    possibly matter, and far above Float64 noise on `atan2`.
 *  - **1e-6 metres** for sprite anchoring. One micrometre: three orders of
 *    magnitude below the millimetre at which a character's feet could look
 *    wrong, and well above Float32 geometry noise at these magnitudes.
 */

import { describe, expect, it } from 'vitest';
import { Texture } from 'three';
import {
  ASSET_MANIFEST_VERSION,
  MAXIMUM_TEXTURE_DIMENSION,
  isLoadableArtwork,
  summariseManifest,
  validateManifest,
  type AssetRequirement,
  type ProductionAssetManifest,
} from '../../src/assets/AssetManifest.js';
import { parseProductionManifest } from '../../src/assets/loadProductionManifest.js';
import { DEFAULT_CONFIG, GRAPHICS_PRESETS } from '../../src/config/GameConfig.js';
import { AssetLoader, type DecodedImage } from '../../src/rendering/AssetLoader.js';
import { CharacterSprite, type CharacterAtlas } from '../../src/rendering/CharacterSprite.js';
import {
  isSeamless,
  periodicFractalNoise,
  periodicValueNoise,
  scaleRow,
  surfaceGrain,
} from '../../src/rendering/PatternMath.js';
import {
  TileLengthError,
  assertTileLengthDividesChunk,
  chunkEndV,
  isSeamlessAcrossBoundary,
  lateralU,
  longitudinalV,
  validateRoadUvConfig,
  worstCaseVPrecisionMetres,
} from '../../src/rendering/RoadUv.js';
import {
  advancePhase,
  chooseAnimationState,
  chooseDirection,
  evenlySpacedDirections,
  frameForPhase,
  playbackCyclesPerSecond,
  relativeFacingRadians,
  wrapSigned,
  type MovementSnapshot,
} from '../../src/rendering/SpriteDirection.js';

const CHUNK_LENGTH_METRES = DEFAULT_CONFIG.route.chunkLengthMetres;

describe('road UV mapping (section 6)', () => {
  it('is continuous across a chunk boundary for every shipping tile length', () => {
    const road = DEFAULT_CONFIG.visual.road;
    for (const tile of [
      road.surfaceTileLengthMetres,
      road.sideTileLengthMetres,
      road.undersideTileLengthMetres,
    ]) {
      const endV = chunkEndV(CHUNK_LENGTH_METRES, tile);
      // The next chunk starts at local station 0, so its first V is 0. Under
      // repeat wrapping the two sample the same texel row if and only if the
      // end V is a whole number of tiles.
      expect(isSeamlessAcrossBoundary(endV, 0)).toBe(true);
      expect(Math.abs(endV - Math.round(endV))).toBeLessThan(1e-9);
    }
  });

  it('refuses a tile length that would seam at every chunk boundary', () => {
    // 7 m does not divide 2,000 m: 285.714... repeats. The texture would jump
    // by 0.714 of a tile every two kilometres, 500,000 times over the route.
    expect(() => assertTileLengthDividesChunk(7, CHUNK_LENGTH_METRES, 'surface')).toThrow(
      TileLengthError,
    );
    // The message must name a usable alternative, because the next person to
    // hit this will be choosing a number.
    expect(() => assertTileLengthDividesChunk(7, CHUNK_LENGTH_METRES, 'surface')).toThrow(
      /Use a divisor/,
    );
    expect(() => assertTileLengthDividesChunk(8, CHUNK_LENGTH_METRES, 'surface')).not.toThrow();
  });

  it('validates the shipping configuration', () => {
    expect(() =>
      validateRoadUvConfig(DEFAULT_CONFIG.visual.road, CHUNK_LENGTH_METRES),
    ).not.toThrow();
  });

  it('keeps V small enough for Float32 to resolve a texel', () => {
    const tile = DEFAULT_CONFIG.visual.road.surfaceTileLengthMetres;
    const local = worstCaseVPrecisionMetres(CHUNK_LENGTH_METRES, tile);
    // Chunk-local V peaks at 250, where a Float32 ULP is about 2.4e-5 of a
    // tile -- 1.9e-4 m, a fifth of a millimetre. A 256-pixel tile has 31 mm
    // texels, so the error is 160x finer than one texel.
    expect(local).toBeLessThan(1e-3);

    // The rejected alternative, for the record: absolute station at the end of
    // the route. This is the measurement that decided the design.
    const absoluteV = 1_000_000_000 / tile;
    const exponent = Math.floor(Math.log2(absoluteV));
    const absoluteError = 2 ** (exponent - 23) * tile;
    expect(absoluteError).toBeGreaterThan(8);
    // Seven orders of magnitude between the two.
    expect(absoluteError / local).toBeGreaterThan(1e4);
  });

  it('maps U across the full road width regardless of width', () => {
    for (const halfWidth of [5.5, 8, 20]) {
      expect(lateralU(-halfWidth, halfWidth, 1)).toBeCloseTo(0, 12);
      expect(lateralU(0, halfWidth, 1)).toBeCloseTo(0.5, 12);
      expect(lateralU(halfWidth, halfWidth, 1)).toBeCloseTo(1, 12);
    }
    // Repeats multiply the range, so a design can tile across as well as along.
    expect(lateralU(0, 5.5, 4)).toBeCloseTo(2, 12);
  });

  it('does not wrap V per vertex', () => {
    // Wrapping per vertex would make the triangle spanning a tile boundary
    // interpolate backwards from 0.98 to 0.01 and smear the texture across it.
    // The sampler wraps; the attribute must not.
    expect(longitudinalV(100, 8)).toBeCloseTo(12.5, 12);
    expect(longitudinalV(1_999, 8)).toBeCloseTo(249.875, 12);
  });
});

describe('procedural pattern arithmetic (sections 6 and 7)', () => {
  it('produces seamless periodic noise', () => {
    expect(isSeamless((u, v) => periodicValueNoise(u, v, 4, 0x1234))).toBe(true);
    expect(
      isSeamless((u, v) =>
        periodicFractalNoise(u, v, { octaves: 4, basePeriod: 3, persistence: 0.55, seed: 7 }),
      ),
    ).toBe(true);
    expect(isSeamless((u, v) => surfaceGrain(u, v, 0x5e9a))).toBe(true);
  });

  it('is deterministic, so screenshot evidence is reproducible', () => {
    const first = periodicFractalNoise(0.37, 0.61, {
      octaves: 4,
      basePeriod: 3,
      persistence: 0.55,
      seed: 99,
    });
    const second = periodicFractalNoise(0.37, 0.61, {
      octaves: 4,
      basePeriod: 3,
      persistence: 0.55,
      seed: 99,
    });
    expect(second).toBe(first);
  });

  it('stays within [0, 1], so a texture cannot clip', () => {
    for (let index = 0; index < 400; index += 1) {
      const u = (index * 0.0173) % 1;
      const v = (index * 0.0411) % 1;
      const value = periodicFractalNoise(u, v, {
        octaves: 4,
        basePeriod: 3,
        persistence: 0.55,
        seed: 5,
      });
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(1);
    }
  });

  it('tessellates scale rows with a half-scale offset on alternate rows', () => {
    const even = scaleRow(0, 4, 4);
    const odd = scaleRow(1, 4, 4);
    expect(even.centres).toHaveLength(4);
    expect(even.width).toBeCloseTo(0.25, 12);
    // Alternate rows offset by half a scale, which is how scales overlap.
    expect(odd.centres[0] ?? 0).toBeCloseTo((even.centres[0] ?? 0) + 0.125, 12);
    // Every centre stays inside the tile, so no scale is drawn off the edge
    // and lost.
    for (const centre of [...even.centres, ...odd.centres]) {
      expect(centre).toBeGreaterThanOrEqual(0);
      expect(centre).toBeLessThan(1);
    }
  });
});

describe('directional sprite selection (section 10)', () => {
  it('reports zero relative angle when facing directly away from the camera', () => {
    // Camera behind the character: the vector from camera to character points
    // the same way the character faces.
    const yaw = 0.8;
    const forwardX = Math.cos(yaw);
    const forwardZ = -Math.sin(yaw);
    const relative = relativeFacingRadians(yaw, forwardX, forwardZ);
    expect(Math.abs(relative)).toBeLessThan(1e-6);
  });

  it('agrees with the project frame convention about which way is left', () => {
    // Increasing yaw is a LEFT turn (`Frames.ts`). A character that has turned
    // left relative to the view must therefore produce a POSITIVE relative
    // angle, or an atlas ordered by the specification would have the character
    // leaning into the wrong turn.
    const cameraToCharacterX = 1;
    const cameraToCharacterZ = 0;
    // With the view along +x, yaw 0 faces +x (away from the camera).
    expect(Math.abs(relativeFacingRadians(0, cameraToCharacterX, cameraToCharacterZ))).toBeLessThan(
      1e-6,
    );
    const turnedLeft = relativeFacingRadians(0.5, cameraToCharacterX, cameraToCharacterZ);
    expect(turnedLeft).toBeGreaterThan(0);
    expect(turnedLeft).toBeCloseTo(0.5, 6);
  });

  it('chooses the nearest of an evenly spaced set and bounds the error', () => {
    const sixteen = evenlySpacedDirections(16);
    const step = (Math.PI * 2) / 16;
    for (let index = 0; index < 200; index += 1) {
      const angle = wrapSigned(-Math.PI + (index / 200) * Math.PI * 2);
      const choice = chooseDirection(angle, sixteen);
      // Nearest-neighbour quantisation cannot be worse than half a step.
      expect(Math.abs(choice.errorRadians)).toBeLessThanOrEqual(step / 2 + 1e-9);
    }
  });

  it('handles the unevenly spaced four-view sample package', () => {
    // The first requested package: rear, two three-quarter views, front.
    const sample = [0, 45, -45, 180].map((degrees) => (degrees * Math.PI) / 180);
    expect(chooseDirection(0, sample).index).toBe(0);
    expect(chooseDirection(Math.PI / 4, sample).index).toBe(1);
    expect(chooseDirection(-Math.PI / 4, sample).index).toBe(2);
    expect(chooseDirection(Math.PI, sample).index).toBe(3);

    // The worst case is halfway between 45° and 180°: 67.5° of error. The
    // honest consequence of four views, and the HUD reports it rather than the
    // game hiding it.
    const worst = chooseDirection((112.5 * Math.PI) / 180, sample);
    expect(Math.abs((worst.errorRadians * 180) / Math.PI)).toBeGreaterThan(60);
  });

  it('refuses an atlas with no directions', () => {
    expect(() => chooseDirection(0, [])).toThrow(/at least one direction/);
  });
});

describe('animation state selection (sections 10 and 12)', () => {
  const base: MovementSnapshot = {
    speedMetresPerSecond: 0,
    grounded: true,
    flying: false,
    braking: false,
    secondsSinceLanding: 10,
    walkSpeedMetresPerSecond: 8,
    verticalSpeedMetresPerSecond: 0,
    flightAccelerated: false,
  };
  // M1.4-C2 added a run threshold with hysteresis, so the state decision now
  // needs to know what it decided last time. `wasRunning: false` is the
  // cold-start answer and keeps these cases testing the threshold itself.
  const config = {
    landingHoldSeconds: 0.18,
    idleSpeedMetresPerSecond: 0.1,
    runThresholdMetresPerSecond: 8,
    runThresholdHysteresisMetresPerSecond: 2,
    wasRunning: false,
    apexToleranceMetresPerSecond: 0.5,
    wasAscending: false,
  };

  it('orders the states so flight beats airborne and braking beats running', () => {
    expect(chooseAnimationState({ ...base, flying: true, grounded: false }, config)).toBe('flight');
    // M1.4-C3 §10 split `airborne` by the sign of the vertical velocity, so
    // being off the ground is no longer one state. `airborne` is still a
    // name an atlas may DECLARE, but nothing selects it any more -- a falling
    // character asks for `descend`, a rising one for `ascend`.
    expect(
      chooseAnimationState({ ...base, grounded: false, verticalSpeedMetresPerSecond: 6 }, config),
    ).toBe('ascend');
    expect(
      chooseAnimationState({ ...base, grounded: false, verticalSpeedMetresPerSecond: -6 }, config),
    ).toBe('descend');
    // Accelerated flight outranks ordinary flight (§10 priority 1).
    expect(
      chooseAnimationState(
        { ...base, flying: true, grounded: false, flightAccelerated: true },
        config,
      ),
    ).toBe('flight-accelerated');
    expect(
      chooseAnimationState({ ...base, speedMetresPerSecond: 200, braking: true }, config),
    ).toBe('brake');
    expect(chooseAnimationState({ ...base, speedMetresPerSecond: 200 }, config)).toBe('run');
    expect(chooseAnimationState({ ...base, speedMetresPerSecond: 4 }, config)).toBe('walk');
    expect(chooseAnimationState(base, config)).toBe('idle');
  });

  it('holds the landing pose briefly after touchdown', () => {
    expect(chooseAnimationState({ ...base, secondsSinceLanding: 0.05 }, config)).toBe('land');
    expect(chooseAnimationState({ ...base, secondsSinceLanding: 0.5 }, config)).toBe('idle');
  });

  it('does not brake-pose while standing still', () => {
    // Holding Ctrl at a standstill is a descend request in flight and a no-op
    // on the ground; posing as braking would be a lie.
    expect(chooseAnimationState({ ...base, braking: true }, config)).toBe('idle');
  });

  it('bounds the playback rate, which is section 12 as a number', () => {
    const rates = DEFAULT_CONFIG.visual.characterSprite;
    const config2 = {
      walkCyclesPerSecond: rates.walkCyclesPerSecond,
      runCyclesPerSecond: rates.runCyclesPerSecond,
      maximumCyclesPerSecond: rates.maximumCyclesPerSecond,
      idleCyclesPerSecond: rates.idleCyclesPerSecond,
    };
    // At the 300 m/s production ceiling an unbounded square-root rate would be
    // 15.9 cycles/s -- a quarter of a cycle per rendered frame at 60 fps,
    // which is a strobe rather than a run.
    const unbounded = rates.runCyclesPerSecond * Math.sqrt(300 / 8);
    expect(unbounded).toBeGreaterThan(rates.maximumCyclesPerSecond);
    expect(playbackCyclesPerSecond('run', 300, 8, config2)).toBe(rates.maximumCyclesPerSecond);
    // And it is monotonic below the cap, so the animation still responds to
    // speed where it can.
    expect(playbackCyclesPerSecond('run', 20, 8, config2)).toBeGreaterThan(
      playbackCyclesPerSecond('run', 10, 8, config2),
    );
    // Non-locomotion states never scale with speed at all.
    expect(playbackCyclesPerSecond('flight', 300, 8, config2)).toBe(rates.idleCyclesPerSecond);
  });

  it('advances and wraps the animation phase', () => {
    let phase = 0;
    for (let step = 0; step < 60; step += 1) {
      phase = advancePhase(phase, 2, 1 / 60);
      expect(phase).toBeGreaterThanOrEqual(0);
      expect(phase).toBeLessThan(1);
    }
    // Two cycles per second for one second is two whole cycles, so the phase
    // returns to where it started -- to within the accumulated error of sixty
    // additions of 1/60, which lands a hair BELOW 1 rather than at 0. Either
    // side of the wrap is correct and both map to a valid frame, so the
    // assertion is on the distance to the wrap point, not on the value.
    const distanceToWrap = Math.min(phase, 1 - phase);
    expect(distanceToWrap).toBeLessThan(1e-6);
    // A zero or negative delta must not move the animation: the renderer calls
    // this on a paused frame.
    expect(advancePhase(0.4, 3, 0)).toBe(0.4);
    expect(advancePhase(0.4, 3, -1)).toBe(0.4);
  });

  it('maps phase to frame without ever exceeding the frame count', () => {
    expect(frameForPhase(0, 8)).toBe(0);
    expect(frameForPhase(0.999999, 8)).toBe(7);
    expect(frameForPhase(1, 8)).toBe(7);
    expect(frameForPhase(0.5, 1)).toBe(0);
  });
});

/** A texture with a declared pixel size and no GPU behind it. */
function fakeTexture(width: number, height: number): Texture {
  const texture = new Texture();
  texture.image = { width, height };
  return texture;
}

describe('sprite anchoring and partial deliveries (sections 10 and 11)', () => {
  const idleAtlas: CharacterAtlas = {
    assetId: 'character-idle-directions',
    texture: fakeTexture(256, 1024),
    states: ['idle'],
    directionDegrees: [0, 45, -45, 180],
    framesPerRow: 1,
    frameCount: 1,
    anchor: { feetU: 0.5, feetV: 0.94, characterHeightFraction: 0.72 },
  };
  const runAtlas: CharacterAtlas = {
    assetId: 'character-run-rear',
    texture: fakeTexture(2048, 256),
    states: ['run'],
    directionDegrees: [0],
    framesPerRow: 8,
    frameCount: 8,
    anchor: { feetU: 0.5, feetV: 0.94, characterHeightFraction: 0.72 },
  };

  it('puts the quad pivot at the declared feet anchor', () => {
    const sprite = new CharacterSprite(
      DEFAULT_CONFIG.character,
      DEFAULT_CONFIG.visual.characterSprite,
    );
    sprite.setAtlases([idleAtlas]);
    const quad = sprite.root.children[0];
    if (quad === undefined || !('geometry' in quad)) {
      throw new Error('expected the sprite to build a quad');
    }
    const geometry = (quad as { geometry: { boundingBox: unknown; computeBoundingBox(): void } })
      .geometry as {
      computeBoundingBox(): void;
      boundingBox: { min: { x: number; y: number }; max: { x: number; y: number } } | null;
    };
    geometry.computeBoundingBox();
    const box = geometry.boundingBox;
    if (box === null) {
      throw new Error('expected a bounding box');
    }
    const quadHeight = box.max.y - box.min.y;
    // feetV = 0.94 means the feet sit 6% of the frame above its bottom edge,
    // so the pivot (y = 0) must be 6% of the quad's height above the quad's
    // bottom. One micrometre of tolerance; see the header.
    expect(box.min.y).toBeCloseTo(-quadHeight * (1 - 0.94), 6);
    expect(Math.abs(box.min.y + box.max.y - quadHeight * (0.94 - 0.5) * 2)).toBeLessThan(1e-6);
    // Horizontally centred, because feetU is 0.5.
    expect(box.min.x + box.max.x).toBeCloseTo(0, 6);
    sprite.dispose();
  });

  it('scales the quad so the character is its physical height', () => {
    const sprite = new CharacterSprite(
      DEFAULT_CONFIG.character,
      DEFAULT_CONFIG.visual.characterSprite,
    );
    sprite.setAtlases([idleAtlas]);
    const quad = sprite.root.children[0] as unknown as {
      geometry: {
        computeBoundingBox(): void;
        boundingBox: { min: { y: number }; max: { y: number } } | null;
      };
    };
    quad.geometry.computeBoundingBox();
    const box = quad.geometry.boundingBox;
    if (box === null) {
      throw new Error('expected a bounding box');
    }
    const quadHeight = box.max.y - box.min.y;
    // The character occupies 72% of the frame, so the drawn character is 72%
    // of the quad -- and that must come out at the configured character height
    // times the quad scale.
    const drawnCharacterHeight = quadHeight * 0.72;
    expect(drawnCharacterHeight).toBeCloseTo(
      DEFAULT_CONFIG.character.heightMetres * DEFAULT_CONFIG.visual.characterSprite.quadHeightScale,
      6,
    );
    sprite.dispose();
  });

  it('renders every movement state from the four-view, one-animation sample', () => {
    const sprite = new CharacterSprite(
      DEFAULT_CONFIG.character,
      DEFAULT_CONFIG.visual.characterSprite,
    );
    sprite.setAtlases([idleAtlas, runAtlas]);
    sprite.setVisible(true);
    expect(sprite.hasArtwork).toBe(true);

    const camera = { position: { x: 0, y: 5, z: -10 } } as never;
    const states: readonly [Partial<MovementSnapshot>, string][] = [
      [{ speedMetresPerSecond: 0 }, 'idle'],
      [{ speedMetresPerSecond: 100 }, 'run'],
      [{ speedMetresPerSecond: 100, braking: true }, 'run'],
      // AIRBORNE NOW PREFERS IDLE OVER RUN, and that is M1.4-C3 §6 as a
      // fallback chain: "do not use the running animation while falling."
      // This sample has no airborne artwork at all, so a falling character
      // draws the standing pose -- wrong, but reported, and not the specific
      // wrongness the brief forbids. Before M1.4-C3 both of these drew the
      // run cycle and a falling Goku pedalled.
      [{ speedMetresPerSecond: 100, grounded: false, verticalSpeedMetresPerSecond: -9 }, 'idle'],
      [{ speedMetresPerSecond: 100, grounded: false, verticalSpeedMetresPerSecond: 9 }, 'idle'],
      // Flight is unchanged: §6 constrains FALLING, and a flying character
      // with no flight artwork still degrades to the run cycle as it did in
      // M1.4-C2. With A06 installed this case never arises in the real game.
      [{ speedMetresPerSecond: 100, grounded: false, flying: true }, 'run'],
      [{ speedMetresPerSecond: 0, secondsSinceLanding: 0 }, 'idle'],
    ];
    for (const [movement, expected] of states) {
      sprite.update({
        position: { x: 0, y: 0, z: 0 },
        characterYawRadians: 0,
        movement: {
          speedMetresPerSecond: 0,
          grounded: true,
          flying: false,
          braking: false,
          secondsSinceLanding: 10,
          walkSpeedMetresPerSecond: 8,
          verticalSpeedMetresPerSecond: 0,
          flightAccelerated: false,
          ...movement,
        },
        deltaSeconds: 1 / 60,
        camera,
        contactShadow: null,
        altitudeMetres: 0,
      });
      const diagnostics = sprite.lastDiagnostics;
      // Every state resolves to something drawable -- which is the whole point
      // of section 11's "smaller art sample" requirement.
      expect(diagnostics.drawnState).toBe(expected);
      // And a substitution is REPORTED, not hidden.
      if (diagnostics.requestedState !== expected) {
        expect(diagnostics.stateSubstituted).toBe(true);
      }
    }
    sprite.dispose();
  });

  it('selects the run atlas for running and the idle atlas for standing', () => {
    const sprite = new CharacterSprite(
      DEFAULT_CONFIG.character,
      DEFAULT_CONFIG.visual.characterSprite,
    );
    sprite.setAtlases([idleAtlas, runAtlas]);
    sprite.setVisible(true);
    // Behind the character, which at yaw 0 means on the NEGATIVE x axis: the
    // forward vector under this project's frame convention is
    // (cos yaw, 0, -sin yaw), so yaw 0 faces +x.
    const camera = { position: { x: -10, y: 5, z: 0 } } as never;
    const update = (speed: number): void => {
      sprite.update({
        position: { x: 0, y: 0, z: 0 },
        characterYawRadians: 0,
        movement: {
          speedMetresPerSecond: speed,
          grounded: true,
          flying: false,
          braking: false,
          secondsSinceLanding: 10,
          walkSpeedMetresPerSecond: 8,
          verticalSpeedMetresPerSecond: 0,
          flightAccelerated: false,
        },
        deltaSeconds: 1 / 60,
        camera,
        contactShadow: null,
        altitudeMetres: 0,
      });
    };
    update(0);
    // Only the idle atlas's quad is visible, and it has one direction row of
    // four, so the rear view is the top row: V offset 1 - 1/4.
    expect(sprite.lastDiagnostics.directionCount).toBe(4);
    expect(sprite.activeFrameOffset()?.v).toBeCloseTo(0.75, 9);
    update(100);
    // The run atlas has one direction, so the only row fills the texture.
    expect(sprite.lastDiagnostics.directionCount).toBe(1);
    expect(sprite.activeFrameOffset()?.v).toBeCloseTo(0, 9);
    sprite.dispose();
  });

  it('draws nothing at all with no artwork', () => {
    const sprite = new CharacterSprite(
      DEFAULT_CONFIG.character,
      DEFAULT_CONFIG.visual.characterSprite,
    );
    expect(sprite.hasArtwork).toBe(false);
    sprite.setVisible(true);
    // Section 15: no silent substitution. With no atlas the sprite refuses to
    // become visible, and the renderer therefore keeps the labelled primitive
    // placeholder.
    expect(sprite.visible).toBe(false);
    sprite.setAtlases([idleAtlas]);
    sprite.setVisible(true);
    expect(sprite.visible).toBe(true);
    sprite.setAtlases([]);
    expect(sprite.hasArtwork).toBe(false);
    expect(sprite.visible).toBe(false);
    sprite.dispose();
  });
});

describe('the production asset manifest (section 15)', () => {
  const minimal = (overrides: Partial<AssetRequirement> = {}): AssetRequirement => ({
    id: 'test',
    filename: 'test.png',
    kind: 'texture',
    format: 'png',
    widthPixels: 512,
    heightPixels: 512,
    colourSpace: 'srgb',
    transparency: false,
    usage: 'test',
    tiling: 'repeat-both',
    integrationStatus: 'missing',
    approvalStatus: 'not-submitted',
    purpose: 'test',
    acceptanceCriteria: ['seamless'],
    ...overrides,
  });
  const wrap = (assets: readonly AssetRequirement[]): ProductionAssetManifest => ({
    manifestVersion: ASSET_MANIFEST_VERSION,
    worldIdentityHash: 'a027a568c1923e4e',
    assets,
  });

  it('accepts the shipped manifest with no problems', async () => {
    const { readFile } = await import('node:fs/promises');
    const text = await readFile('public/assets/production-assets.json', 'utf8');
    const result = parseProductionManifest(text);
    if (!result.ok) {
      throw new Error(`the shipped manifest failed to parse: ${result.detail}`);
    }
    expect(result.problems).toEqual([]);
    // And it declares the three things section 11 asks for first.
    const ids = result.manifest.assets.map((asset) => asset.id);
    expect(ids).toContain('character-master-reference');
    expect(ids).toContain('character-idle-directions');
    expect(ids).toContain('character-run-rear');
  });

  it('requires a tiling texture to be power-of-two, for mipmaps', () => {
    // A non-power-of-two repeating texture cannot be mipmapped in WebGL, and
    // an unmipmapped road at this camera angle shimmers violently.
    const problems = validateManifest(wrap([minimal({ widthPixels: 500 })]));
    expect(problems.map((problem) => problem.problem).join(' ')).toMatch(/power-of-two/);
    // A clamped texture has no such constraint.
    expect(validateManifest(wrap([minimal({ widthPixels: 500, tiling: 'clamp' })]))).toEqual([]);
  });

  it('rejects an atlas whose frames do not divide its image', () => {
    const problems = validateManifest(
      wrap([
        minimal({
          kind: 'sprite-atlas',
          tiling: 'clamp',
          widthPixels: 300,
          heightPixels: 256,
          animation: {
            frameCount: 8,
            cycleSeconds: 0.5,
            framesPerRow: 8,
            states: ['run'],
            directionDegrees: [0],
          },
          anchor: { feetU: 0.5, feetV: 0.94, characterHeightFraction: 0.72 },
        }),
      ]),
    );
    expect(problems.map((problem) => problem.problem).join(' ')).toMatch(/frame width/);
  });

  it('rejects an atlas with no anchor, because the feet would be a guess', () => {
    const problems = validateManifest(
      wrap([
        minimal({
          kind: 'sprite-atlas',
          tiling: 'clamp',
          animation: {
            frameCount: 1,
            cycleSeconds: 1,
            framesPerRow: 1,
            states: ['idle'],
            directionDegrees: [0],
          },
        }),
      ]),
    );
    expect(problems.map((problem) => problem.problem).join(' ')).toMatch(/feet anchor/);
  });

  it('rejects contradictory and oversized declarations', () => {
    const problems = validateManifest(
      wrap([
        minimal({
          id: 'huge',
          widthPixels: MAXIMUM_TEXTURE_DIMENSION * 2,
          heightPixels: 512,
        }),
        minimal({ id: 'opaque-jpg', format: 'jpg', transparency: true, tiling: 'clamp' }),
        minimal({ id: 'uncriticised', acceptanceCriteria: [] }),
        // The contradictions that are REAL: artwork wired into the game that
        // was rejected, or never submitted for approval at all.
        minimal({
          id: 'rejected-but-live',
          integrationStatus: 'integrated',
          approvalStatus: 'rejected',
        }),
        minimal({
          id: 'live-but-unsubmitted',
          integrationStatus: 'integrated',
          approvalStatus: 'not-submitted',
        }),
      ]),
    );
    const text = problems.map((problem) => problem.problem).join(' | ');
    expect(text).toMatch(/exceeds the/);
    expect(text).toMatch(/jpg cannot carry transparency/);
    expect(text).toMatch(/acceptance criterion/);
    expect(text).toMatch(/rejected artwork must not be integrated/);
    expect(text).toMatch(/cannot be unsubmitted/);
  });

  it('accepts approved artwork that has no loadable file, because A05 is that', () => {
    // M1.4-C3 removed the old "approved and missing" rule. The owner approved
    // the A05 descent pose from source artwork and directed its simplification
    // from three frames to one; the engine-ready 256x256 sprite was then not
    // delivered. Both facts are true at once, and the two status axes exist
    // precisely so the manifest can say so instead of lying on one of them.
    //
    // Keeping the old rule would have forced either "unapproved" (false) or
    // "supplied" (worse: `isLoadableArtwork` turns true, the loader fetches a
    // 404, and a healthy build reports an asset failure -- D-28).
    const problems = validateManifest(
      wrap([minimal({ integrationStatus: 'missing', approvalStatus: 'approved' })]),
    );
    expect(problems).toEqual([]);
  });

  it('counts statuses, and never counts a placeholder as artwork', () => {
    const summary = summariseManifest(
      wrap([
        minimal({ id: 'a', integrationStatus: 'missing' }),
        minimal({ id: 'b', integrationStatus: 'technical-placeholder' }),
        minimal({ id: 'c', integrationStatus: 'supplied' }),
        minimal({ id: 'd', integrationStatus: 'integrated', approvalStatus: 'approved' }),
      ]),
    );
    expect(summary).toEqual({
      total: 4,
      missing: 1,
      technicalPlaceholder: 1,
      supplied: 1,
      integrated: 1,
      approved: 1,
    });
  });

  it('never treats a reference sheet or a placeholder as loadable', () => {
    expect(isLoadableArtwork(minimal({ integrationStatus: 'missing' }))).toBe(false);
    expect(isLoadableArtwork(minimal({ integrationStatus: 'technical-placeholder' }))).toBe(false);
    expect(isLoadableArtwork(minimal({ integrationStatus: 'supplied' }))).toBe(true);
    expect(isLoadableArtwork(minimal({ integrationStatus: 'integrated' }))).toBe(true);
    // A reference sheet is never loaded even when it has been delivered.
    expect(isLoadableArtwork(minimal({ kind: 'reference', integrationStatus: 'integrated' }))).toBe(
      false,
    );
  });

  it('reports a malformed manifest rather than throwing', () => {
    expect(parseProductionManifest('{').ok).toBe(false);
    expect(parseProductionManifest('{"manifestVersion":1}').ok).toBe(false);
    const result = parseProductionManifest('[]');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe('shape-invalid');
    }
  });
});

describe('asset loading failures (section 17)', () => {
  const asset: AssetRequirement = {
    id: 'road-surface',
    filename: 'art/surface.png',
    kind: 'texture',
    format: 'png',
    widthPixels: 1024,
    heightPixels: 1024,
    colourSpace: 'srgb',
    transparency: false,
    usage: 'road',
    tiling: 'repeat-both',
    integrationStatus: 'supplied',
    approvalStatus: 'awaiting-approval',
    purpose: 'road',
    acceptanceCriteria: ['seamless'],
  };
  const manifest: ProductionAssetManifest = {
    manifestVersion: ASSET_MANIFEST_VERSION,
    worldIdentityHash: 'a027a568c1923e4e',
    assets: [asset],
  };

  // Promise.resolve rather than `async`: these decoders are deliberately
  // synchronous, and an `async` function with nothing to await is exactly what
  // the lint rule exists to flag.
  const decoder = (image: DecodedImage) => () => Promise.resolve(image);

  it('loads a file that matches its specification', async () => {
    const loader = new AssetLoader(manifest, {
      baseUrl: './assets/',
      decoder: decoder({ width: 1024, height: 1024, source: {} as TexImageSource }),
    });
    const result = await loader.load(asset);
    expect(result.ok).toBe(true);
    expect(loader.genuineFailures).toHaveLength(0);
  });

  it('refuses a file whose dimensions disagree with the specification', async () => {
    const loader = new AssetLoader(manifest, {
      baseUrl: './assets/',
      decoder: decoder({ width: 512, height: 1024, source: {} as TexImageSource }),
    });
    const result = await loader.load(asset);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure).toBe('dimension-mismatch');
      // The message must say what to do, because the fix belongs to someone
      // else: the engine does not rescale artwork.
      expect(result.detail).toMatch(/does not rescale/);
    }
  });

  it('distinguishes a missing file from a corrupt one', async () => {
    const missing = new AssetLoader(manifest, {
      baseUrl: './assets/',
      decoder: () => Promise.reject(new Error('HTTP 404')),
    });
    const first = await missing.load(asset);
    expect(first.ok).toBe(false);
    if (!first.ok) {
      expect(first.failure).toBe('fetch-failed');
    }

    const corrupt = new AssetLoader(manifest, {
      baseUrl: './assets/',
      decoder: () => Promise.reject(new Error('unsupported image format')),
    });
    const second = await corrupt.load(asset);
    expect(second.ok).toBe(false);
    if (!second.ok) {
      expect(second.failure).toBe('decode-failed');
    }
  });

  it('does not fetch an asset the manifest says is not there', async () => {
    let fetches = 0;
    const loader = new AssetLoader(
      { ...manifest, assets: [{ ...asset, integrationStatus: 'missing' }] },
      {
        baseUrl: './assets/',
        decoder: () => {
          fetches += 1;
          return Promise.resolve({
            width: 1024,
            height: 1024,
            source: {} as TexImageSource,
          });
        },
      },
    );
    const result = await loader.load({ ...asset, integrationStatus: 'missing' });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure).toBe('not-loadable');
    }
    expect(fetches).toBe(0);
    // And an asset nobody has drawn yet is NOT a failure. Counting it as one
    // made the HUD report ten refusals on a healthy build.
    expect(loader.genuineFailures).toHaveLength(0);
    expect(loader.allRejections).toHaveLength(1);
  });

  it('does not retry a failure every frame', async () => {
    let attempts = 0;
    const loader = new AssetLoader(manifest, {
      baseUrl: './assets/',
      decoder: () => {
        attempts += 1;
        return Promise.reject(new Error('HTTP 404'));
      },
    });
    await loader.load(asset);
    await loader.load(asset);
    await loader.load(asset);
    // One absent file must not become a network loop at 60 Hz.
    expect(attempts).toBe(1);
    expect(loader.genuineFailures).toHaveLength(1);
  });

  it('reports rather than throws when nothing can decode', async () => {
    const loader = new AssetLoader(manifest, { baseUrl: './assets/' });
    const result = await loader.load(asset);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.failure).toBe('no-decoder');
    }
  });
});

describe('graphics presets (section 14)', () => {
  it('orders the presets monotonically in every cost that matters', () => {
    const { low, medium, high } = GRAPHICS_PRESETS;
    expect(low.cloudLayerCount).toBeLessThanOrEqual(medium.cloudLayerCount);
    expect(medium.cloudLayerCount).toBeLessThanOrEqual(high.cloudLayerCount);
    expect(low.cloudTexturePixels).toBeLessThanOrEqual(medium.cloudTexturePixels);
    expect(low.chunksAhead).toBeLessThanOrEqual(high.chunksAhead);
    expect(low.maximumPixelRatio).toBeLessThanOrEqual(high.maximumPixelRatio);
    // A coarser preset uses a LARGER stride, so the inequality reverses.
    expect(low.nearMeshSampleStride).toBeGreaterThanOrEqual(high.nearMeshSampleStride);
  });

  it('never lets a preset reduce the chunk window below the collision window', () => {
    // The renderer's window is a graphics setting; collision is not, and uses
    // the route rather than the meshes. But a window of zero ahead would mean
    // the player ran into undrawn road, which is a different bug and this is
    // where it would be noticed.
    for (const preset of Object.values(GRAPHICS_PRESETS)) {
      expect(preset.chunksAhead).toBeGreaterThanOrEqual(2);
      expect(preset.chunksBehind).toBeGreaterThanOrEqual(1);
    }
  });
});
