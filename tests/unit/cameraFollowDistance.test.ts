/**
 * The character must not shrink as the player speeds up.
 *
 * A reported defect: "Goku shrinking at high speeds". The cause was not the
 * speed-aware camera -- that is switched off -- but the position smoothing.
 * Exponential smoothing toward a MOVING target settles at a steady-state lag
 * behind it, proportional to speed, so the faster the player ran the further
 * back the camera sat.
 *
 * MEASURED before the fix, with the camera nominally 8.4 m from the character:
 *
 * |  speed | camera distance | height as % of frame | vs standing |
 * | ------ | --------------- | -------------------- | ----------- |
 * |      0 |          8.4 m  |                26.4% |        100% |
 * |     30 |         13.2 m  |                16.8% |         64% |
 * |    100 |         24.6 m  |                 9.0% |         34% |
 * |    300 |         57.5 m  |                 3.9% |         15% |
 *
 * The fix is velocity feed-forward: offset the DESIRED position forward by
 * exactly the lag, so the smoothed position settles at the true follow pose.
 * The smoothing is untouched, so the softness it gives on turns and grade
 * changes is unaffected.
 *
 * This file exists because the correction is easy to get subtly wrong -- two
 * plausible formulas overshot before the right one -- and because a slow drift
 * back to the old behaviour would be invisible until someone ran fast.
 */

import { describe, expect, it } from 'vitest';
import { CameraController } from '../../src/rendering/CameraController.js';
import { DEFAULT_CONFIG, type CameraConfig } from '../../src/config/GameConfig.js';

const STEP = 1 / 60;
/** The character's mid-height, which is what apparent size is measured about. */
const CHARACTER_MID_METRES = DEFAULT_CONFIG.character.heightMetres / 2;

/**
 * Runs a straight, level run at a constant speed and returns the settled
 * camera-to-character distance.
 *
 * Eight simulated seconds: the lag is a geometric series with a 0.12 s
 * half-life, so it is settled to well under a millimetre long before then.
 */
function settledDistance(config: CameraConfig, speedMetresPerSecond: number): number {
  const controller = new CameraController(config, 16 / 9);
  let x = 0;
  for (let step = 0; step < 480; step += 1) {
    x += speedMetresPerSecond * STEP;
    controller.update(
      {
        x,
        y: 0,
        z: 0,
        yawRadians: 0,
        roadPitchRadians: 0,
        roadYawRadians: 0,
        grounded: true,
        stationMetres: x,
      },
      { x: x + 30, y: 0, z: 0 },
      STEP,
      speedMetresPerSecond,
    );
  }
  const camera = controller.camera;
  return Math.hypot(
    camera.position.x - x,
    camera.position.y - CHARACTER_MID_METRES,
    camera.position.z,
  );
}

/** Apparent height of the character as a fraction of the frame. */
function apparentSize(config: CameraConfig, speedMetresPerSecond: number): number {
  const distance = settledDistance(config, speedMetresPerSecond);
  const fieldOfView = (config.fieldOfViewDegrees * Math.PI) / 180;
  return (2 * Math.atan(DEFAULT_CONFIG.character.heightMetres / 2 / distance)) / fieldOfView;
}

/** Every speed the game can reach on foot or in flight, in metres per second. */
const SPEEDS = [0, 11, 30, 60, 100, 200, 300] as const;

describe('the character keeps a constant apparent size at any speed', () => {
  const camera = DEFAULT_CONFIG.camera;

  it('settles at the same follow distance at every speed', () => {
    const standing = settledDistance(camera, 0);
    for (const speed of SPEEDS) {
      // 1% of the follow distance -- about 8 cm. Far tighter than the 49 m of
      // drift the defect produced at 300 m/s, and loose enough not to depend
      // on the last bits of a geometric series.
      expect(settledDistance(camera, speed), `distance at ${speed} m/s`).toBeCloseTo(standing, 1);
    }
  });

  it('keeps the character the same size on screen at every speed', () => {
    const standing = apparentSize(camera, 0);
    for (const speed of SPEEDS) {
      const ratio = apparentSize(camera, speed) / standing;
      // Within 2%. The defect took this to 15% at 300 m/s.
      expect(ratio, `apparent size at ${speed} m/s`).toBeGreaterThan(0.98);
      expect(ratio, `apparent size at ${speed} m/s`).toBeLessThan(1.02);
    }
  });

  it('reproduces the defect with the compensation disabled, which is why it is here', () => {
    // If this ever stops showing a large shrink, the feed-forward has stopped
    // doing anything and the test above is passing for the wrong reason.
    const uncompensated: CameraConfig = { ...camera, velocityFeedForwardFraction: 0 };
    const standing = apparentSize(uncompensated, 0);
    const fast = apparentSize(uncompensated, 300);
    expect(fast / standing).toBeLessThan(0.25);
  });

  it('scales with the configured fraction, so it can be tuned or switched off', () => {
    const half: CameraConfig = { ...camera, velocityFeedForwardFraction: 0.5 };
    const none: CameraConfig = { ...camera, velocityFeedForwardFraction: 0 };
    const full = settledDistance(camera, 300);
    const halfway = settledDistance(half, 300);
    const off = settledDistance(none, 300);
    // Half the compensation leaves half the lag, so the distance sits between
    // the two extremes rather than at either.
    expect(halfway).toBeGreaterThan(full + 1);
    expect(halfway).toBeLessThan(off - 1);
  });

  it('does not push the camera through the character at any speed', () => {
    // The failure mode of over-compensating: the camera overshoots forward and
    // ends up closer than the configured follow distance, or inside the
    // character. Two earlier formulas did exactly this -- one put the camera
    // at 6.1 m and the other at 4.0 m against a nominal 8.4 m.
    for (const speed of SPEEDS) {
      expect(settledDistance(camera, speed), `distance at ${speed} m/s`).toBeGreaterThan(
        camera.followDistanceMetres * 0.9,
      );
    }
  });

  it('holds at the accelerated flight ceiling', () => {
    // 1,000 km/h is 277.8 m/s, the fastest the game can move.
    const ceiling = DEFAULT_CONFIG.flight.acceleratedMaxSpeedMetresPerSecond;
    const ratio = apparentSize(camera, ceiling) / apparentSize(camera, 0);
    expect(ratio).toBeGreaterThan(0.98);
    expect(ratio).toBeLessThan(1.02);
  });
});
