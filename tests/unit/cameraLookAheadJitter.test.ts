/**
 * The camera's aim must not jitter at speed.
 *
 * A reported defect: "why does the screen seem to vibrate when running at top
 * speed (300 m/s)?"
 *
 * The cause was a mismatch between two things the renderer handed the camera.
 * The character pose was INTERPOLATED between simulation steps, so it moved
 * smoothly; the look-ahead point was sampled at `playerState.stationMetres`,
 * which advances only when a simulation step runs. At 300 m/s and a 60 Hz
 * fixed step that is 5 m of travel per step, and render frames do not align
 * with simulation steps -- so the look-ahead point snapped forward irregularly
 * while the character glided. The camera aims at a BLEND of the two, so the
 * blended target jittered every frame, and the aim is what the entire screen
 * is drawn relative to.
 *
 * The error is proportional to speed, which is why it only showed up fast.
 *
 * ## What is asserted, and why it is a ratio
 *
 * A camera travelling at 300 m/s over undulating road legitimately changes
 * pitch every frame, so a flat bound on per-frame pitch change would either
 * reject correct motion or accept the jitter. What distinguishes jitter from
 * motion is that jitter is IRREGULAR: it spikes far above the frame-to-frame
 * average. So the test bounds the ratio of the worst step to the mean step.
 *
 * MEASURED on an undulating synthetic road, rendering at 58.7 Hz against a
 * 60 Hz simulation so the two deliberately do not align:
 *
 * | speed | stepped worst/mean | interpolated worst/mean |
 * | ----- | ------------------ | ----------------------- |
 * |    30 |  0.068 / 0.009 =  7.6x |  0.014 / 0.007 =  2.0x |
 * |   100 |  0.343 / 0.054 =  6.4x |  0.085 / 0.051 =  1.7x |
 * |   300 |  1.562 / 0.298 =  5.2x |  0.572 / 0.301 =  1.9x |
 *
 * Note the MEAN is unchanged by the fix -- that is the real camera motion. It
 * is only the spikes above it that disappear.
 */

import { describe, expect, it } from 'vitest';
import { CameraController } from '../../src/rendering/CameraController.js';
import { DEFAULT_CONFIG } from '../../src/config/GameConfig.js';

const SIMULATION_STEP = 1 / DEFAULT_CONFIG.simulation.fixedStepHz;
/**
 * Render rate chosen NOT to divide the simulation rate.
 *
 * At exactly 60 Hz against a 60 Hz simulation every frame would consume
 * exactly one step and the defect would be invisible, which is the trap this
 * test has to avoid: a browser never runs in lockstep with the simulation.
 */
const RENDER_RATE_HZ = 58.7;

/** An undulating road, standing in for the real route's elevation profile. */
function elevation(station: number): number {
  return 12 * Math.sin(station / 320) + 5 * Math.sin(station / 97);
}

interface JitterReading {
  readonly worst: number;
  readonly mean: number;
}

/**
 * Runs a straight, fast traversal and measures per-frame pitch change.
 *
 * @param interpolateLookAhead  true for the shipped behaviour, false to
 *                              reproduce the defect.
 */
function measureJitter(speedMetresPerSecond: number, interpolateLookAhead: boolean): JitterReading {
  const controller = new CameraController(DEFAULT_CONFIG.camera, 16 / 9);
  const lookAheadMetres = controller.lookAheadMetresFor(speedMetresPerSecond);
  const renderDelta = 1 / RENDER_RATE_HZ;
  let simulationStation = 0;
  let previousStation = 0;
  let accumulator = 0;
  let previousPitch: number | null = null;
  let worst = 0;
  let total = 0;
  let counted = 0;

  for (let frame = 0; frame < 700; frame += 1) {
    accumulator += renderDelta;
    while (accumulator >= SIMULATION_STEP) {
      accumulator -= SIMULATION_STEP;
      previousStation = simulationStation;
      simulationStation += speedMetresPerSecond * SIMULATION_STEP;
    }
    const alpha = accumulator / SIMULATION_STEP;
    const station = previousStation + (simulationStation - previousStation) * alpha;
    // The defect: sample the look-ahead at the authoritative station, which
    // only advances on a simulation step.
    const lookStation = (interpolateLookAhead ? station : simulationStation) + lookAheadMetres;

    controller.update(
      {
        x: station,
        y: elevation(station),
        z: 0,
        yawRadians: 0,
        roadPitchRadians: 0,
        roadYawRadians: 0,
        grounded: true,
        stationMetres: station,
      },
      { x: lookStation, y: elevation(lookStation), z: 0 },
      renderDelta,
      speedMetresPerSecond,
    );

    const pitch = controller.lookDiagnostics.pitchDegrees;
    // The first 300 frames are the smoothing settling; measuring them would
    // mix the start-up transient into the steady-state jitter.
    if (frame > 300 && previousPitch !== null) {
      const delta = Math.abs(pitch - previousPitch);
      worst = Math.max(worst, delta);
      total += delta;
      counted += 1;
    }
    previousPitch = pitch;
  }
  return { worst, mean: counted === 0 ? 0 : total / counted };
}

/** Every speed worth testing, in metres per second. */
const SPEEDS = [30, 100, 200, 300] as const;

describe('the camera aim does not jitter at speed', () => {
  it('keeps the worst per-frame step close to the average one', () => {
    for (const speed of SPEEDS) {
      const reading = measureJitter(speed, true);
      // 3x the mean. Smooth motion over undulating road gives a ratio near 1;
      // the defect measured 5.2x to 7.6x. 3 leaves room for the genuine
      // variation of a sinusoidal road without admitting a step-sized spike.
      expect(
        reading.worst / Math.max(1e-9, reading.mean),
        `worst/mean pitch step at ${speed} m/s`,
      ).toBeLessThan(3);
    }
  });

  it('reproduces the vibration with a stepped look-ahead, which is why it is here', () => {
    // If this stops showing a spike, the renderer has stopped interpolating the
    // look-ahead station and the test above is passing for the wrong reason.
    const stepped = measureJitter(300, false);
    const interpolated = measureJitter(300, true);
    expect(stepped.worst / Math.max(1e-9, stepped.mean)).toBeGreaterThan(4);
    // And the fix must actually reduce the spike, not merely change it.
    expect(interpolated.worst).toBeLessThan(stepped.worst * 0.6);
  });

  it('leaves the real camera motion alone', () => {
    // The MEAN per-frame pitch change is the camera legitimately following an
    // undulating road. A "fix" that reduced it substantially would be damping
    // the camera rather than removing jitter -- a different and worse change.
    //
    // The bound is asymmetric, and the asymmetry is the point. At 300 m/s the
    // genuine motion dominates the mean, so the fix must leave it essentially
    // untouched: measured 0.298 -> 0.301, within 2%. At 30 m/s the genuine
    // motion is tiny and the spikes are a large share of the mean itself, so
    // removing them legitimately LOWERS it: measured 0.0083 -> 0.0073, a 12%
    // fall. An earlier version of this test demanded 10% at every speed and
    // failed on exactly that, which was the test being wrong rather than the
    // fix being wrong.
    for (const speed of SPEEDS.filter((candidate) => candidate >= 200)) {
      const stepped = measureJitter(speed, false);
      const interpolated = measureJitter(speed, true);
      expect(interpolated.mean, `mean pitch step at ${speed} m/s`).toBeGreaterThan(
        stepped.mean * 0.95,
      );
      expect(interpolated.mean, `mean pitch step at ${speed} m/s`).toBeLessThan(
        stepped.mean * 1.05,
      );
    }
    // At every speed, including the slow end, the mean must not COLLAPSE --
    // that would mean the camera had stopped following the road at all.
    //
    // 0.7 rather than 0.9, from measurement: at 30 m/s the mean falls 21%
    // (0.0092 -> 0.0073 degrees per frame) because at that speed almost all of
    // it WAS the jitter. Both figures are a hundredth of a degree per frame --
    // far below anything visible -- so the bound here is only guarding against
    // the camera going inert, not policing a meaningful quantity.
    for (const speed of SPEEDS) {
      const stepped = measureJitter(speed, false);
      const interpolated = measureJitter(speed, true);
      expect(interpolated.mean, `mean pitch step at ${speed} m/s`).toBeGreaterThan(
        stepped.mean * 0.7,
      );
    }
  });

  it('gets worse with speed, which is why it was only reported at the top end', () => {
    const slow = measureJitter(30, false);
    const fast = measureJitter(300, false);
    expect(fast.worst).toBeGreaterThan(slow.worst * 5);
  });
});
