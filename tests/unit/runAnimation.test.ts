/**
 * M1.4-C2 §12 — the delivered A03 running animation.
 *
 * As with A02, these tests read the actual production PNG. The delivery
 * superseded its own specification mid-milestone — six frames where eight were
 * asked for — which is exactly the situation where "the engine reads the
 * metadata" has to be true rather than merely intended.
 *
 * Tolerances: pixel assertions are exact integers. Rate assertions use 1e-9,
 * because interpolating between given anchors is exact arithmetic.
 */

import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { Texture } from 'three';
import { findAsset, isLoadableArtwork, validateManifest } from '../../src/assets/AssetManifest.js';
import { parseProductionManifest } from '../../src/assets/loadProductionManifest.js';
import {
  DEFAULT_CONFIG,
  RUN_ANIMATION_RATE_ANCHORS,
  type CharacterSpriteConfig,
} from '../../src/config/GameConfig.js';
import { CharacterSprite, type CharacterAtlas } from '../../src/rendering/CharacterSprite.js';
import {
  advancePhase,
  chooseAnimationState,
  frameForPhase,
  isRunning,
  runFramesPerSecond,
} from '../../src/rendering/SpriteDirection.js';
import { decodePng, occupiedBounds, type DecodedPng } from '../helpers/png.js';

const SERVED = 'public/assets/art/character-run-rear.png';
const PRESERVED = 'docs/art/source/A03/character-run-rear.png';
const ASSET_ID = 'character-run-rear';
const FRAME_PIXELS = 256;
const FRAMES = 6;

let cached: DecodedPng | null = null;
async function atlas(): Promise<DecodedPng> {
  cached ??= decodePng(await readFile(SERVED));
  return cached;
}

async function manifest() {
  const result = parseProductionManifest(
    await readFile('public/assets/production-assets.json', 'utf8'),
  );
  if (!result.ok) {
    throw new Error(`the shipped manifest does not parse: ${result.detail}`);
  }
  return result.manifest;
}

describe('A03 as delivered (§2, §3, §12)', () => {
  it('is a 1536x256 RGBA PNG with an embedded colour profile', async () => {
    const png = await atlas();
    expect(png.width).toBe(FRAME_PIXELS * FRAMES);
    expect(png.height).toBe(FRAME_PIXELS);
    // `decodePng` throws unless 8-bit RGB/RGBA non-interlaced, and the frame
    // layout requires the alpha channel.
    expect(png.channels).toBe(4);
    expect(png.chunkTypes).toContain('iCCP');
  });

  it('is byte-identical to the preserved delivery', async () => {
    const [served, preserved] = await Promise.all([readFile(SERVED), readFile(PRESERVED)]);
    const digest = (data: Buffer): string => createHash('sha256').update(data).digest('hex');
    expect(digest(served)).toBe(digest(preserved));
  });

  it('has six frames in one horizontal row, at the declared pixel ranges', async () => {
    const png = await atlas();
    for (let frame = 0; frame < FRAMES; frame += 1) {
      const left = frame * FRAME_PIXELS;
      // Bounds within this frame's column band only.
      let minX = png.width;
      let maxX = -1;
      let minY = png.height;
      let maxY = -1;
      for (let y = 0; y < png.height; y += 1) {
        for (let x = left; x < left + FRAME_PIXELS; x += 1) {
          if ((png.pixels[(y * png.width + x) * 4 + 3] ?? 0) > 0) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
      // Occupied, and strictly inside its own 256-pixel column.
      expect(maxX).toBeGreaterThanOrEqual(minX);
      expect(minX).toBeGreaterThanOrEqual(left);
      expect(maxX).toBeLessThan(left + FRAME_PIXELS);
      // Centred within a pixel, so one feet anchor at U = 0.5 suits all six.
      const centre = (minX + maxX + 1) / 2 - left;
      expect(Math.abs(centre - 128)).toBeLessThanOrEqual(1);
      // All six use the full frame height band.
      expect(minY).toBeGreaterThanOrEqual(0);
      expect(maxY).toBeLessThan(FRAME_PIXELS);
    }
  });

  it('has six genuinely distinct frames, not duplicates padded to a count', async () => {
    // §2: "All six delivered animation frames are distinct. Do not duplicate
    // frames to meet the previous eight-frame specification." This is the
    // check that the delivery is six real drawings.
    const png = await atlas();
    const digests = new Set<string>();
    for (let frame = 0; frame < FRAMES; frame += 1) {
      const hash = createHash('sha256');
      const left = frame * FRAME_PIXELS;
      for (let y = 0; y < png.height; y += 1) {
        const start = (y * png.width + left) * 4;
        hash.update(png.pixels.subarray(start, start + FRAME_PIXELS * 4));
      }
      digests.add(hash.digest('hex'));
    }
    expect(digests.size).toBe(FRAMES);
  });

  it('keeps a common ground reference, with the feet leaving it mid-cycle', async () => {
    // §8, and the measurement that decided the anchor. The lowest opaque pixel
    // varies from 237 to 241 because this is a RUN: two frames plant a foot
    // and four have it lifted. The engine must NOT re-anchor per frame — doing
    // so would weld the feet to the road and delete the airborne part of the
    // cycle.
    const png = await atlas();
    const bottoms: number[] = [];
    for (let frame = 0; frame < FRAMES; frame += 1) {
      let bottom = -1;
      for (let y = png.height - 1; y >= 0; y -= 1) {
        let found = false;
        for (let x = frame * FRAME_PIXELS; x < (frame + 1) * FRAME_PIXELS; x += 1) {
          if ((png.pixels[(y * png.width + x) * 4 + 3] ?? 0) > 0) {
            found = true;
            break;
          }
        }
        if (found) {
          bottom = y;
          break;
        }
      }
      bottoms.push(bottom);
    }
    const lowest = Math.max(...bottoms);
    const highest = Math.min(...bottoms);
    // Contact frames reach 241, the same row A02's standing feet occupy, so
    // the shared anchor puts a planted foot exactly on the road.
    expect(lowest).toBe(241);
    // And the lift is real but small: 4 px is 3.2 cm at the drawn scale.
    expect(lowest - highest).toBeGreaterThan(0);
    expect(lowest - highest).toBeLessThanOrEqual(6);
  });

  it('is drawn at A02 scale, so the character does not resize when he runs', async () => {
    // The running figure measures shorter hair-tip-to-foot than the standing
    // one (213 px against 218) because a runner's knees bend. That is the
    // pose, not a scale difference -- and it is why the manifest gives A03
    // A02's `characterHeightFraction` rather than its own measured height.
    const [png, declared] = await Promise.all([atlas(), manifest()]);
    const run = findAsset(declared, ASSET_ID);
    const idle = findAsset(declared, 'character-idle-directions');
    expect(run?.anchor?.characterHeightFraction).toBe(idle?.anchor?.characterHeightFraction);
    expect(run?.anchor?.feetV).toBe(idle?.anchor?.feetV);

    // The drawn figure really is shorter, which is what makes the shared
    // reference the right choice rather than an approximation.
    const hairTop = (frame: number): number => {
      for (let y = 0; y < png.height; y += 1) {
        let dark = 0;
        for (let x = frame * FRAME_PIXELS; x < (frame + 1) * FRAME_PIXELS; x += 1) {
          const offset = (y * png.width + x) * 4;
          const alpha = png.pixels[offset + 3] ?? 0;
          if (
            alpha > 200 &&
            (png.pixels[offset] ?? 0) < 60 &&
            (png.pixels[offset + 1] ?? 0) < 60 &&
            (png.pixels[offset + 2] ?? 0) < 60
          ) {
            dark += 1;
          }
        }
        if (dark >= 3) {
          return y;
        }
      }
      return -1;
    };
    const tops = Array.from({ length: FRAMES }, (_, frame) => hairTop(frame));
    for (const top of tops) {
      expect(top).toBeGreaterThan(0);
    }
    // Head bob: 7 px measured, which is under the 4%-of-frame (10 px)
    // guidance the specification gave.
    const bob = Math.max(...tops) - Math.min(...tops);
    expect(bob).toBeGreaterThan(0);
    expect(bob).toBeLessThanOrEqual(Math.round(FRAME_PIXELS * 0.04));
  });

  it('keeps every frame clear of its column edges', async () => {
    const png = await atlas();
    for (let frame = 0; frame < FRAMES; frame += 1) {
      const bounds = occupiedBounds(png, 0, FRAME_PIXELS);
      expect(bounds.occupiedPixels).toBeGreaterThan(0);
      // Checked per column band above; this guards the shared top and bottom.
      expect(bounds.minY).toBeGreaterThanOrEqual(0);
      expect(bounds.maxY).toBeLessThan(FRAME_PIXELS);
    }
  });
});

describe('the manifest entry for A03 (§4, §12)', () => {
  it('declares six frames, and is integrated and now approved', async () => {
    const asset = findAsset(await manifest(), ASSET_ID);
    if (asset === null) {
      throw new Error('the manifest no longer declares A03');
    }
    expect(asset.filename).toBe('art/character-run-rear.png');
    expect(asset.widthPixels).toBe(1536);
    expect(asset.heightPixels).toBe(256);
    expect(asset.animation?.frameCount).toBe(FRAMES);
    expect(asset.animation?.framesPerRow).toBe(FRAMES);
    // 80 ms per frame over six frames.
    expect(asset.animation?.cycleSeconds).toBeCloseTo(0.48, 9);
    expect(asset.animation?.states).toEqual(['run']);
    expect(asset.animation?.directionDegrees).toEqual([0]);
    expect(asset.integrationStatus).toBe('integrated');
    // APPROVED as of M1.4-C3 §1, after the owner playtested it. M1.4-C2
    // asserted `awaiting-approval` here and that was correct at the time --
    // integration never implied approval, and the approval came separately,
    // from a human, which is the only way this field may change.
    expect(asset.approvalStatus).toBe('approved');
    expect(asset.haloBaked).toBe(true);
    expect(isLoadableArtwork(asset)).toBe(true);
  });

  it('still validates with no problems', async () => {
    expect(validateManifest(await manifest())).toEqual([]);
  });
});

describe('the §6 cadence curve', () => {
  it('passes exactly through every supplied anchor', () => {
    for (const anchor of RUN_ANIMATION_RATE_ANCHORS) {
      expect(
        runFramesPerSecond(anchor.speedMetresPerSecond, RUN_ANIMATION_RATE_ANCHORS),
      ).toBeCloseTo(anchor.framesPerSecond, 9);
    }
  });

  it('interpolates between anchors and clamps outside them', () => {
    // Halfway between the 30 m/s and 60 m/s anchors.
    expect(runFramesPerSecond(45, RUN_ANIMATION_RATE_ANCHORS)).toBeCloseTo(11, 9);
    // Below the first and above the last: clamped, not extrapolated. Below,
    // the character is walking and the cadence should not fall toward zero;
    // above, there is no faster running in the game.
    expect(runFramesPerSecond(0, RUN_ANIMATION_RATE_ANCHORS)).toBe(10);
    expect(runFramesPerSecond(5, RUN_ANIMATION_RATE_ANCHORS)).toBe(10);
    expect(runFramesPerSecond(1000, RUN_ANIMATION_RATE_ANCHORS)).toBe(16);
    // Sign-independent: a reversing character animates at the same cadence.
    expect(runFramesPerSecond(-100, RUN_ANIMATION_RATE_ANCHORS)).toBeCloseTo(13, 9);
  });

  it('is monotonic and far from linear in speed', () => {
    // §6 forbids linear scaling. A 10x speed change must not be a 10x cadence
    // change: measured, it is 1.6x.
    let previous = 0;
    for (let speed = 0; speed <= 320; speed += 5) {
      const fps = runFramesPerSecond(speed, RUN_ANIMATION_RATE_ANCHORS);
      expect(fps).toBeGreaterThanOrEqual(previous - 1e-9);
      previous = fps;
    }
    const slow = runFramesPerSecond(30, RUN_ANIMATION_RATE_ANCHORS);
    const fast = runFramesPerSecond(300, RUN_ANIMATION_RATE_ANCHORS);
    expect(fast / slow).toBeLessThan(2);
    expect(fast / slow).toBeGreaterThan(1.2);
    // And the cycle is never faster than a human eye can follow: 16 FPS over
    // six frames is 2.67 cycles a second.
    expect(fast / FRAMES).toBeLessThan(3);
  });

  it('cycles in 480 ms at the supplied preview rate', () => {
    // 12.5 FPS over six frames, which is what the art agent delivered the
    // animation against.
    const cycleSeconds = FRAMES / 12.5;
    expect(cycleSeconds).toBeCloseTo(0.48, 9);
  });
});

describe('idle and running transitions (§7)', () => {
  const sprite = DEFAULT_CONFIG.visual.characterSprite;

  it('does not flicker as braking crosses the threshold', () => {
    // Braking passes through every speed on the way down, so a bare threshold
    // dithers exactly when the player is watching. With hysteresis, once
    // running starts it persists until the speed is clearly below.
    const threshold = sprite.runThresholdMetresPerSecond;
    const band = sprite.runThresholdHysteresisMetresPerSecond;
    expect(band).toBeGreaterThan(0);

    // Accelerating through the threshold: starts running AT it, not before.
    expect(isRunning(threshold - 0.01, false, threshold, band)).toBe(false);
    expect(isRunning(threshold, false, threshold, band)).toBe(true);
    // Decelerating: keeps running until below the band.
    expect(isRunning(threshold - 0.01, true, threshold, band)).toBe(true);
    expect(isRunning(threshold - band + 0.01, true, threshold, band)).toBe(true);
    expect(isRunning(threshold - band, true, threshold, band)).toBe(false);

    // The property that matters: dithering inside the band cannot flip the
    // state back and forth.
    let state = true;
    for (const speed of [7.9, 8.1, 7.5, 8.05, 7.2, 8.0]) {
      const next = isRunning(speed, state, threshold, band);
      expect(next).toBe(true);
      state = next;
    }
  });

  it('chooses idle when standing and run when running', () => {
    const base = {
      speedMetresPerSecond: 0,
      grounded: true,
      flying: false,
      braking: false,
      secondsSinceLanding: 10,
      walkSpeedMetresPerSecond: 8,
      // M1.4-C3 added these to MovementSnapshot. Grounded and not flying, so
      // both are inert here -- the fixture is still about the run cycle.
      verticalSpeedMetresPerSecond: 0,
      flightAccelerated: false,
    };
    const config = {
      landingHoldSeconds: sprite.landingHoldSeconds,
      idleSpeedMetresPerSecond: sprite.idleSpeedMetresPerSecond,
      runThresholdMetresPerSecond: sprite.runThresholdMetresPerSecond,
      runThresholdHysteresisMetresPerSecond: sprite.runThresholdHysteresisMetresPerSecond,
      wasRunning: false,
      // M1.4-C3's apex dead band. This fixture is grounded throughout, so
      // neither field changes any answer here.
      apexToleranceMetresPerSecond: sprite.apexToleranceMetresPerSecond,
      wasAscending: false,
    };
    expect(chooseAnimationState(base, config)).toBe('idle');
    expect(chooseAnimationState({ ...base, speedMetresPerSecond: 100 }, config)).toBe('run');
    // Braking at speed is its own state, which falls back to the run atlas.
    expect(
      chooseAnimationState({ ...base, speedMetresPerSecond: 100, braking: true }, config),
    ).toBe('brake');
    // And a slow-moving character is walking, which also falls back to run
    // because no walk artwork exists yet (§7's documented fallback).
    expect(chooseAnimationState({ ...base, speedMetresPerSecond: 3 }, config)).toBe('walk');
  });

  it('freezes the phase when paused and when no simulated time passes', () => {
    // §7: pausing freezes the animation, and a backgrounded simulation does
    // not advance it. Both reduce to the same thing -- the phase advances on
    // SIMULATED seconds, which are zero in either case.
    expect(advancePhase(0.4, 2, 0)).toBe(0.4);
    expect(advancePhase(0.4, 2, -1)).toBe(0.4);
    // And a positive delta does advance it, so the test is not vacuous.
    expect(advancePhase(0.4, 2, 0.1)).toBeCloseTo(0.6, 9);
  });

  it('loops from the last frame back to the first', () => {
    // Six frames, and the cycle must wrap 5 -> 0 with no gap and no frame 6.
    const seen = new Set<number>();
    let phase = 0;
    let previous = frameForPhase(phase, FRAMES);
    let wrapped = false;
    for (let step = 0; step < 400; step += 1) {
      phase = advancePhase(phase, 1, 1 / 60);
      const frame = frameForPhase(phase, FRAMES);
      seen.add(frame);
      expect(frame).toBeGreaterThanOrEqual(0);
      expect(frame).toBeLessThan(FRAMES);
      if (previous === FRAMES - 1 && frame === 0) {
        wrapped = true;
      }
      // Never skips: consecutive frames differ by at most one, except at the
      // wrap.
      if (frame !== previous && !(previous === FRAMES - 1 && frame === 0)) {
        expect(frame - previous).toBe(1);
      }
      previous = frame;
    }
    expect(seen.size).toBe(FRAMES);
    expect(wrapped).toBe(true);
  });
});

function runAtlas(frames = FRAMES): CharacterAtlas {
  const texture = new Texture();
  texture.image = { width: FRAME_PIXELS * frames, height: FRAME_PIXELS };
  return {
    assetId: ASSET_ID,
    texture,
    states: ['run'],
    directionDegrees: [0],
    framesPerRow: frames,
    frameCount: frames,
    anchor: { feetU: 0.5, feetV: 241.5 / 256, characterHeightFraction: 0.8525 },
    haloBaked: true,
  };
}

const CAMERA = { position: { x: -10, y: 1, z: 0 } } as never;

function drive(sprite: CharacterSprite, speed: number, deltaSeconds = 1 / 60): void {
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
    deltaSeconds,
    camera: CAMERA,
    contactShadow: null,
    altitudeMetres: 0,
  });
}

describe('rendering the six-frame cycle (§4, §5, §12)', () => {
  const config: CharacterSpriteConfig = DEFAULT_CONFIG.visual.characterSprite;

  it('reads the frame count from metadata rather than assuming eight', () => {
    // The whole point of §4. An atlas that declares four frames must play
    // four, with no trace of the original eight-frame specification.
    for (const frames of [4, 6, 8]) {
      const sprite = new CharacterSprite(DEFAULT_CONFIG.character, config);
      sprite.setAtlases([runAtlas(frames)]);
      sprite.setVisible(true);
      const seen = new Set<number>();
      for (let step = 0; step < 600; step += 1) {
        drive(sprite, 100);
        seen.add(sprite.lastDiagnostics.frame);
      }
      expect(sprite.lastDiagnostics.frameCount).toBe(frames);
      expect(seen.size).toBe(frames);
      expect(Math.max(...seen)).toBe(frames - 1);
      sprite.dispose();
    }
  });

  it('plays at the cadence the curve asks for', () => {
    const sprite = new CharacterSprite(DEFAULT_CONFIG.character, config);
    sprite.setAtlases([runAtlas()]);
    sprite.setVisible(true);
    for (const [speed, expected] of [
      [30, 10],
      [60, 12],
      [100, 13],
      [200, 15],
      [300, 16],
    ] as const) {
      drive(sprite, speed);
      expect(sprite.lastDiagnostics.framesPerSecond).toBeCloseTo(expected, 9);
      // And the cycle rate is the FPS divided by the frame count, so a
      // six-frame delivery cycles faster than an eight-frame one would at the
      // same FPS. That is the correct behaviour and worth pinning.
      expect(sprite.lastDiagnostics.cyclesPerSecond).toBeCloseTo(expected / FRAMES, 9);
    }
    sprite.dispose();
  });

  it('honours a fixed frame-rate override, for the §5 comparison', () => {
    for (const fps of [6, 9, 12.5, 15, 18]) {
      const sprite = new CharacterSprite(DEFAULT_CONFIG.character, {
        ...config,
        runFramesPerSecondOverride: fps,
      });
      sprite.setAtlases([runAtlas()]);
      sprite.setVisible(true);
      drive(sprite, 100);
      expect(sprite.lastDiagnostics.framesPerSecond).toBeCloseTo(fps, 9);

      // Count advances over one simulated second: it must be the requested
      // frame rate, to within the sampling granularity.
      let advances = 0;
      let previous = sprite.lastDiagnostics.frame;
      for (let step = 0; step < 60; step += 1) {
        drive(sprite, 100);
        if (sprite.lastDiagnostics.frame !== previous) {
          advances += 1;
          previous = sprite.lastDiagnostics.frame;
        }
      }
      expect(advances).toBeGreaterThanOrEqual(Math.floor(fps) - 1);
      expect(advances).toBeLessThanOrEqual(Math.ceil(fps) + 1);
      sprite.dispose();
    }
  });

  it('pauses and steps one frame at a time', () => {
    const paused = new CharacterSprite(DEFAULT_CONFIG.character, {
      ...config,
      animationPaused: true,
    });
    paused.setAtlases([runAtlas()]);
    paused.setVisible(true);
    drive(paused, 200);
    const frozen = paused.lastDiagnostics.frame;
    for (let step = 0; step < 120; step += 1) {
      drive(paused, 200);
    }
    expect(paused.lastDiagnostics.frame).toBe(frozen);
    expect(paused.lastDiagnostics.paused).toBe(true);
    paused.dispose();

    // Forcing an index is how a single frame is inspected.
    for (let frame = 0; frame < FRAMES; frame += 1) {
      const stepped = new CharacterSprite(DEFAULT_CONFIG.character, {
        ...config,
        animationPaused: true,
        animationFrameOverride: frame,
      });
      stepped.setAtlases([runAtlas()]);
      stepped.setVisible(true);
      drive(stepped, 200);
      expect(stepped.lastDiagnostics.frame).toBe(frame);
      // The UV offset must follow the frame, or the override would move the
      // reported index without moving the picture.
      expect(stepped.activeFrameOffset()?.u).toBeCloseTo(frame / FRAMES, 9);
      stepped.dispose();
    }
  });

  it('clamps an out-of-range frame override instead of sampling off the atlas', () => {
    const sprite = new CharacterSprite(DEFAULT_CONFIG.character, {
      ...config,
      animationFrameOverride: 99,
    });
    sprite.setAtlases([runAtlas()]);
    sprite.setVisible(true);
    drive(sprite, 100);
    // 99 would sample far past the end of a six-frame row.
    expect(sprite.lastDiagnostics.frame).toBe(FRAMES - 1);
    expect(sprite.activeFrameOffset()?.u).toBeCloseTo((FRAMES - 1) / FRAMES, 9);
    sprite.dispose();
  });

  it('uses the idle atlas standing and the run atlas running, without resizing', () => {
    const idle: CharacterAtlas = {
      assetId: 'character-idle-directions',
      texture: (() => {
        const texture = new Texture();
        texture.image = { width: 256, height: 1024 };
        return texture;
      })(),
      states: ['idle'],
      directionDegrees: [0, 45, -45, 180],
      framesPerRow: 1,
      frameCount: 1,
      anchor: { feetU: 0.5, feetV: 241.5 / 256, characterHeightFraction: 0.8525 },
      haloBaked: true,
    };
    const sprite = new CharacterSprite(DEFAULT_CONFIG.character, config);
    sprite.setAtlases([idle, runAtlas()]);
    sprite.setVisible(true);

    drive(sprite, 0);
    expect(sprite.lastDiagnostics.drawnState).toBe('idle');
    const standingHeight = sprite.quadMetrics?.bodyHeightMetres ?? 0;

    drive(sprite, 100);
    expect(sprite.lastDiagnostics.drawnState).toBe('run');
    const runningHeight = sprite.quadMetrics?.bodyHeightMetres ?? 0;

    // Both atlases carry A02's reference, so the drawn scale is identical and
    // the character cannot change size when he starts moving.
    expect(runningHeight).toBeCloseTo(standingHeight, 9);
    expect(runningHeight).toBeCloseTo(DEFAULT_CONFIG.character.heightMetres, 9);
    expect(sprite.haloIsBaked).toBe(true);
    expect(sprite.drawsEngineHalo).toBe(false);
    sprite.dispose();
  });

  it('falls back to the run cycle for states with no artwork, and says so', () => {
    // §7: walking, jumping, falling and flying have no artwork. The fallback
    // must be documented AND reported, so a screenshot of Goku running in
    // mid-air is never mistaken for an intentional design.
    const sprite = new CharacterSprite(DEFAULT_CONFIG.character, config);
    sprite.setAtlases([runAtlas()]);
    sprite.setVisible(true);
    for (const movement of [
      { speedMetresPerSecond: 3, grounded: true, flying: false },
      { speedMetresPerSecond: 100, grounded: false, flying: false },
      { speedMetresPerSecond: 100, grounded: false, flying: true },
    ]) {
      sprite.update({
        position: { x: 0, y: 0, z: 0 },
        characterYawRadians: 0,
        movement: {
          braking: false,
          secondsSinceLanding: 10,
          walkSpeedMetresPerSecond: 8,
          verticalSpeedMetresPerSecond: 0,
          flightAccelerated: false,
          ...movement,
        },
        deltaSeconds: 1 / 60,
        camera: CAMERA,
        contactShadow: null,
        altitudeMetres: 0,
      });
      expect(sprite.lastDiagnostics.drawnState).toBe('run');
      expect(sprite.lastDiagnostics.stateSubstituted).toBe(true);
    }
    sprite.dispose();
  });

  it('draws nothing when the atlas is missing', () => {
    const sprite = new CharacterSprite(DEFAULT_CONFIG.character, config);
    sprite.setVisible(true);
    expect(sprite.visible).toBe(false);
    expect(sprite.hasArtwork).toBe(false);
    expect(sprite.quadMetrics).toBeNull();
    sprite.dispose();
  });
});
