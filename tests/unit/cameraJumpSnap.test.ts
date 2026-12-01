/**
 * The camera must not snap its aim when the player jumps.
 *
 * A reported defect, found by the project owner: "when the space bar is
 * clicked ... the camera readjusts or bounces", and "it happens fast so its
 * hard to visually diagnose". It was one frame long, which is why.
 *
 * The cause: both the look-ahead blend and the look-target rise switched on
 * `grounded`, and the look target is deliberately NOT smoothed — smoothing it
 * costs the character out of frame during a fall, which is a worse defect and
 * is why it is unsmoothed. So the aim moved instantly. MEASURED in-engine
 * before the fix: **17.03° of pitch in one frame** from a standing jump,
 * 8.74° from a 60 m/s run, 7.83° back on landing.
 *
 * Tolerances here are derived, not chosen, and each is justified at its
 * assertion. The whole point of this file is that a per-frame bound exists.
 *
 * The camera framing changed in M1.4-D2-P: the owner set the field of view to
 * 45 degrees and the follow height to 3.5 m, from 55 and 6.5. That changes the
 * SIZE of the un-eased snap this file reproduces, because the look target
 * swings through a different angle from a lower camera -- measured 8.19
 * degrees now against 17.03 at the old framing. It does not change the defect
 * or the fix, and the per-frame bound below is unaffected.
 */

import { describe, expect, it } from 'vitest';
import { CameraController } from '../../src/rendering/CameraController.js';
import { DEFAULT_CONFIG, type CameraConfig } from '../../src/config/GameConfig.js';

const FIXED_STEP = 1 / 60;

/**
 * The largest per-frame aim change that still reads as motion rather than a
 * cut, in degrees.
 *
 * Derived rather than taste: the production camera's vertical field of view is
 * 45°, so 3° is about 6.7% of the frame height in one 16 ms step. A fast pan
 * crosses the screen in a few hundred milliseconds, which is roughly this per
 * frame; the un-eased step is more than twice it and crosses a seventh of the
 * screen at once.
 *
 * (The field of view was 55° when this was first derived, where 3° was about
 * 5% of frame height. The owner narrowed it to 45° in M1.4-D2-P, which makes
 * the same angular bound a slightly larger share of the frame -- so the bound
 * is marginally more permissive in screen terms than when it was set, and is
 * kept because it is still comfortably below a visible cut.)
 */
const MAX_PITCH_STEP_DEGREES = 3;

interface Sample {
  readonly pitchDegrees: number;
  readonly blend: number;
  readonly grounded: boolean;
}

/**
 * Runs a jump past the controller and returns the aim, frame by frame.
 *
 * A ballistic arc at the game's own gravity, on a level road, with the
 * look-ahead point 30 m ahead — which is what `Renderer` supplies. The
 * character's forward motion is included because the running case produced a
 * different step size from the standing one.
 */
function flyArc(
  config: CameraConfig,
  options: { readonly forwardSpeed: number; readonly launchSpeed: number },
): readonly Sample[] {
  const controller = new CameraController(config, 16 / 9);
  const gravity = DEFAULT_CONFIG.movement.gravityMetresPerSecondSquared;
  const samples: Sample[] = [];
  let x = 0;
  let y = 0;
  let vy = 0;
  let airborne = false;
  // Half a second grounded first, so the smoothing has settled before the
  // jump. Without this the first frames are still converging from the
  // controller's uninitialised state and would mask the step being measured.
  for (let step = 0; step < 90; step += 1) {
    if (step === 30) {
      airborne = true;
      vy = options.launchSpeed;
    }
    if (airborne) {
      vy -= gravity * FIXED_STEP;
      y += vy * FIXED_STEP;
      if (y <= 0) {
        y = 0;
        vy = 0;
        airborne = false;
      }
    }
    x += options.forwardSpeed * FIXED_STEP;
    controller.update(
      {
        x,
        y,
        z: 0,
        yawRadians: 0,
        // A level, straight road: the grade terms are zero so the only thing
        // moving the look target is the grounded transition under test.
        roadPitchRadians: 0,
        roadYawRadians: 0,
        grounded: !airborne,
        stationMetres: x,
      },
      // The look-ahead point stays on the ROAD, at y = 0. That is the whole
      // reason the airborne blend drops to zero: once the character is 10 m
      // up, aiming at a point on the road swings the camera off him.
      { x: x + 30, y: 0, z: 0 },
      FIXED_STEP,
      options.forwardSpeed,
    );
    const look = controller.lookDiagnostics;
    samples.push({
      pitchDegrees: look.pitchDegrees,
      blend: look.lookAheadBlend,
      grounded: !airborne,
    });
  }
  return samples;
}

function worstStep(samples: readonly Sample[]): { degrees: number; index: number } {
  let worst = { degrees: 0, index: -1 };
  for (let index = 1; index < samples.length; index += 1) {
    const delta = Math.abs(
      (samples[index]?.pitchDegrees ?? 0) - (samples[index - 1]?.pitchDegrees ?? 0),
    );
    if (delta > worst.degrees) {
      worst = { degrees: delta, index };
    }
  }
  return worst;
}

describe('the camera does not snap when the player jumps', () => {
  const camera = DEFAULT_CONFIG.camera;

  it('keeps every frame of a standing jump under the per-frame bound', () => {
    const samples = flyArc(camera, { forwardSpeed: 0, launchSpeed: 15 });
    const worst = worstStep(samples);
    // This is the assertion the defect would have failed: 17.03° measured.
    expect(worst.degrees).toBeLessThan(MAX_PITCH_STEP_DEGREES);
  });

  it('keeps every frame of a running jump under the per-frame bound', () => {
    // 60 m/s, the speed the in-engine measurement used.
    const samples = flyArc(camera, { forwardSpeed: 60, launchSpeed: 15 });
    expect(worstStep(samples).degrees).toBeLessThan(MAX_PITCH_STEP_DEGREES);
  });

  it('is smooth across the landing as well as the takeoff', () => {
    // Landing was the mirror of the same defect: 7.83° measured. The arc here
    // runs long enough to touch down, so both transitions are covered.
    const samples = flyArc(camera, { forwardSpeed: 30, launchSpeed: 9 });
    const landed = samples.findIndex((sample, index) => index > 35 && sample.grounded);
    expect(landed).toBeGreaterThan(35);
    expect(worstStep(samples).degrees).toBeLessThan(MAX_PITCH_STEP_DEGREES);
  });

  it('still drops the look-ahead blend to nothing while airborne', () => {
    // The fix must not cost the behaviour the instant switch was protecting.
    // The blend exists to stop the camera aiming at a look-ahead point that
    // stays on the road the character has left; easing it is only acceptable
    // if it still gets there, and quickly.
    const samples = flyArc(camera, { forwardSpeed: 0, launchSpeed: 15 });
    const airborne = samples.filter((sample) => !sample.grounded);
    expect(airborne.length).toBeGreaterThan(30);
    // Within a third of a second -- 20 frames at 60 Hz -- the blend is down to
    // under 5% of its grounded value. MEASURED 0.0145 against a configured
    // 0.3, which is 4.8%; an exponential never reaches zero, so the assertion
    // is a fraction of the starting value rather than an absolute epsilon.
    //
    // The measured rise of a standing jump is 1.15 s, so the blend is
    // effectively gone within the first third of the climb -- which is what
    // makes easing it an acceptable substitute for switching it.
    const configured = camera.lookAheadBlend;
    const after20 = airborne[20]?.blend ?? configured;
    expect(after20 / configured).toBeLessThan(0.06);
    // And by half a second it is negligible by any measure.
    const after30 = airborne[30]?.blend ?? configured;
    expect(after30 / configured).toBeLessThan(0.02);
  });

  it('reaches exactly the old endpoints, so the framing is unchanged', () => {
    // The easing interpolates between the previous grounded and airborne
    // expressions; it does not introduce a third behaviour. Settled on the
    // ground, the blend is the configured value; settled in the air, zero.
    // Smootherstep reaches both endpoints EXACTLY, where the exponential only
    // approached them -- which is why the airborne assertions above now
    // measure 0% rather than a few percent.
    const samples = flyArc(camera, { forwardSpeed: 0, launchSpeed: 15 });
    const settledGrounded = samples[29];
    expect(settledGrounded?.grounded).toBe(true);
    expect(settledGrounded?.blend).toBeCloseTo(camera.lookAheadBlend, 6);
  });

  it('would fail without the easing, which is why it is here', () => {
    // The defect, reproduced: a transition half-life short enough to be an
    // instant switch restores the snap. If this test ever stops seeing a big
    // step, the easing has stopped doing anything and this file is no longer
    // protecting against the reported bug.
    // The transition is driven by `lookTargetTransitionSeconds` now, not the
    // exponential half-life: see the derivation in `CameraController.update`.
    // A duration of effectively zero is an instant switch, which is the
    // original defect.
    const instant: CameraConfig = { ...camera, lookTargetTransitionSeconds: 1e-9 };
    const samples = flyArc(instant, { forwardSpeed: 0, launchSpeed: 15 });
    const worst = worstStep(samples);
    // The bound is expressed as a MULTIPLE of the per-frame limit rather than
    // an absolute angle, because the absolute angle depends on the camera
    // framing and the owner changes that: it was 17.03° measured in-engine at
    // the original 55°/6.5 m framing and is 8.19° in this synthetic arc at the
    // current 45°/3.5 m framing. What must remain true is that removing the
    // easing produces a step the per-frame bound would reject outright, by a
    // wide margin -- twice it, not a fraction over.
    expect(worst.degrees).toBeGreaterThan(MAX_PITCH_STEP_DEGREES * 2);
  });
});
