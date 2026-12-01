/**
 * M1.5 §14/§15 — the Glancing Edge Deflection impact matrix.
 *
 * The mechanic is pure arithmetic over road coordinates, so the whole matrix
 * runs without a browser: every angle, every speed, both edges, forward and
 * backward travel.
 *
 * The angle convention is the owner's and is unusual, so it is restated here
 * because every assertion below depends on it: the impact angle is measured
 * against the edge TANGENT, so 0° is movement parallel to the edge and 90° is
 * movement straight at it. Protection applies STRICTLY below the threshold.
 *
 * Tolerances: there are almost none, deliberately. These are exact arithmetic
 * claims about a pure function, so the assertions are exact except where a
 * trigonometric round trip is involved, and those are justified where used.
 */

import { describe, expect, it } from 'vitest';
import { evaluateEdgeDeflection, type DeflectionOutcome } from '../../src/player/EdgeDeflection.js';
import { DEFAULT_CONFIG, type EdgeDeflectionConfig } from '../../src/config/GameConfig.js';

const CONFIG: EdgeDeflectionConfig = DEFAULT_CONFIG.edgeDeflection;
const HALF_WIDTH = 5.5;
const RADIUS = DEFAULT_CONFIG.character.radiusMetres;

/**
 * Drives one substep that crosses an edge at a chosen angle and speed.
 *
 * The heading offset is derived FROM the requested angle rather than chosen
 * independently, so the test states the thing the specification states: an
 * impact at N degrees to the tangent.
 *
 * Road coordinates: the lateral velocity component is `-speed * sin(theta)`
 * (CLAUDE.md §10). So to move outward toward the RIGHT edge (+lateral) the
 * heading offset must be negative, and toward the left edge positive.
 */
function impactAt(options: {
  readonly angleDegrees: number;
  readonly speed: number;
  readonly edge: 'left' | 'right';
  readonly backward?: boolean;
  readonly config?: EdgeDeflectionConfig;
  readonly suppressionRemainingSeconds?: number;
  readonly deflectionCount?: number;
}): DeflectionOutcome {
  const { angleDegrees, speed, edge } = options;
  const outwardSign = edge === 'right' ? 1 : -1;
  const backward = options.backward === true;
  const radians = (angleDegrees * Math.PI) / 180;
  // Heading whose lateral component points outward at the requested angle.
  // Forward travel: theta = -outwardSign * angle. Backward travel reverses the
  // tangential component, which is heading +/- pi.
  const heading = backward ? Math.PI + outwardSign * radians : -outwardSign * radians;
  // Start just inside and end just outside, so a crossing really happened.
  const previousLateral = outwardSign * (HALF_WIDTH - 0.01);
  const lateral = outwardSign * (HALF_WIDTH + 0.2);
  return evaluateEdgeDeflection({
    previousLateralMetres: previousLateral,
    lateralMetres: lateral,
    halfWidthMetres: HALF_WIDTH,
    speedMetresPerSecond: speed,
    headingOffsetRadians: heading,
    collisionRadiusMetres: RADIUS,
    suppressionRemainingSeconds: options.suppressionRemainingSeconds ?? 0,
    deflectionCount: options.deflectionCount ?? 0,
    config: options.config ?? CONFIG,
  });
}

/** The §14 matrix. */
const DEFLECTING_ANGLES = [1, 5, 10, 14, 14.9] as const;
const UNPROTECTED_ANGLES = [15.0, 15.1, 16, 30, 45, 60, 90] as const;
const SPEEDS = [5, 15, 30, 60, 100, 200, 300] as const;
const EDGES = ['left', 'right'] as const;

describe('M1.5 §14 the impact matrix', () => {
  it('deflects every shallow angle, at every speed, on both edges, both directions', () => {
    for (const edge of EDGES) {
      for (const backward of [false, true]) {
        for (const speed of SPEEDS) {
          for (const angleDegrees of DEFLECTING_ANGLES) {
            const outcome = impactAt({ angleDegrees, speed, edge, backward });
            const label = `${angleDegrees}° at ${speed} m/s on the ${edge} edge${
              backward ? ' travelling backward' : ''
            }`;
            expect(outcome.held, label).toBe(true);
            expect(outcome.impulseApplied, label).toBe(true);
            expect(outcome.reason, label).toBe('deflected');
            // The reported angle must be the angle asked for. 1e-9 is a
            // trigonometric round trip through atan2, not a tolerance on the
            // rule.
            expect(outcome.impact?.impactAngleDegrees, label).toBeCloseTo(angleDegrees, 9);
          }
        }
      }
    }
  });

  it('refuses every angle at or above the threshold', () => {
    for (const edge of EDGES) {
      for (const backward of [false, true]) {
        for (const speed of SPEEDS) {
          for (const angleDegrees of UNPROTECTED_ANGLES) {
            const outcome = impactAt({ angleDegrees, speed, edge, backward });
            const label = `${angleDegrees}° at ${speed} m/s on the ${edge} edge${
              backward ? ' travelling backward' : ''
            }`;
            expect(outcome.held, label).toBe(false);
            expect(outcome.reason, label).toBe('angle-too-steep');
            // And the position is left outside, so the caller falls.
            expect(Math.abs(outcome.lateralMetres), label).toBeGreaterThan(HALF_WIDTH);
          }
        }
      }
    }
  });

  it('treats the threshold as strictly less than, at the exact boundary', () => {
    // The specification says "strictly less than 15 degrees", so 15.0 falls.
    //
    // The boundary is resolved by a 1e-9 degree epsilon rather than by raw
    // comparison, because recovering the angle from the velocity components
    // through `atan2` returns 14.999999999999998 for a velocity constructed at
    // exactly 15 degrees -- strictly below, which would protect. See
    // ANGLE_EPSILON_DEGREES. So the assertions here are a millionth of a
    // degree either side, which is far finer than any input a player or the
    // physics can produce and far coarser than the float noise.
    expect(impactAt({ angleDegrees: 14.999999, speed: 30, edge: 'right' }).held).toBe(true);
    expect(impactAt({ angleDegrees: 15, speed: 30, edge: 'right' }).held).toBe(false);
    expect(impactAt({ angleDegrees: 15.000001, speed: 30, edge: 'right' }).held).toBe(false);
  });

  it('does not respond to movement parallel to the edge with no outward travel', () => {
    // §7.2: "Exactly parallel movement without an outward crossing attempt
    // must not trigger a deflection." Heading 0 means no lateral velocity, so
    // even standing on the boundary there is nothing to deflect.
    const outcome = evaluateEdgeDeflection({
      previousLateralMetres: HALF_WIDTH + 0.1,
      lateralMetres: HALF_WIDTH + 0.1,
      halfWidthMetres: HALF_WIDTH,
      speedMetresPerSecond: 50,
      headingOffsetRadians: 0,
      collisionRadiusMetres: RADIUS,
      suppressionRemainingSeconds: 0,
      deflectionCount: 0,
      config: CONFIG,
    });
    expect(outcome.held).toBe(false);
    expect(outcome.reason).toBe('not-moving-outward');
  });

  it('does not respond when the player is moving back inside', () => {
    // Can happen on the substep after a deflection: outside the boundary but
    // travelling inward. That is not an impact.
    const outcome = evaluateEdgeDeflection({
      previousLateralMetres: HALF_WIDTH + 0.3,
      lateralMetres: HALF_WIDTH + 0.1,
      halfWidthMetres: HALF_WIDTH,
      speedMetresPerSecond: 50,
      // Positive heading moves lateral NEGATIVE, i.e. inward from the right.
      headingOffsetRadians: 0.2,
      collisionRadiusMetres: RADIUS,
      suppressionRemainingSeconds: 0,
      deflectionCount: 0,
      config: CONFIG,
    });
    expect(outcome.reason).toBe('not-moving-outward');
  });
});

describe('M1.5 §8.2 the response constraints', () => {
  it('never increases total horizontal speed', () => {
    for (const edge of EDGES) {
      for (const speed of SPEEDS) {
        for (const angleDegrees of DEFLECTING_ANGLES) {
          const outcome = impactAt({ angleDegrees, speed, edge });
          expect(
            outcome.speedMetresPerSecond,
            `${angleDegrees}° at ${speed} m/s on the ${edge} edge`,
          ).toBeLessThanOrEqual(speed);
        }
      }
    }
  });

  it('never reverses the longitudinal direction of travel', () => {
    for (const edge of EDGES) {
      for (const backward of [false, true]) {
        const outcome = impactAt({ angleDegrees: 10, speed: 60, edge, backward });
        const tangentialBefore = outcome.impact?.incomingTangentialMetresPerSecond ?? 0;
        const tangentialAfter =
          outcome.speedMetresPerSecond * Math.cos(outcome.headingOffsetRadians);
        expect(Math.sign(tangentialAfter), `${edge}, backward ${backward}`).toBe(
          Math.sign(tangentialBefore),
        );
      }
    }
  });

  it('removes the outward velocity and returns a small inward component', () => {
    for (const edge of EDGES) {
      const outwardSign = edge === 'right' ? 1 : -1;
      const outcome = impactAt({ angleDegrees: 10, speed: 100, edge });
      const lateralAfter = -outcome.speedMetresPerSecond * Math.sin(outcome.headingOffsetRadians);
      const outwardAfter = outwardSign * lateralAfter;
      // Strictly inward: the outward component is gone and reversed.
      expect(outwardAfter, edge).toBeLessThan(0);
      const incomingOutward = outcome.impact?.incomingOutwardMetresPerSecond ?? 0;
      // And the inward component is the configured small fraction of it.
      expect(Math.abs(outwardAfter), edge).toBeCloseTo(
        incomingOutward * CONFIG.inwardDeflectionRatio,
        6,
      );
    }
  });

  it('retains the configured fraction of tangential speed', () => {
    const outcome = impactAt({ angleDegrees: 10, speed: 100, edge: 'right' });
    const tangentialBefore = outcome.impact?.incomingTangentialMetresPerSecond ?? 0;
    const tangentialAfter = outcome.speedMetresPerSecond * Math.cos(outcome.headingOffsetRadians);
    expect(tangentialAfter).toBeCloseTo(tangentialBefore * CONFIG.tangentialRetention, 6);
  });

  it('resolves the player inside the boundary, clear of the edge', () => {
    for (const edge of EDGES) {
      const outcome = impactAt({ angleDegrees: 10, speed: 100, edge });
      // Inside, by the collision radius plus the configured clearance.
      expect(Math.abs(outcome.lateralMetres)).toBeLessThan(HALF_WIDTH);
      expect(Math.abs(outcome.lateralMetres)).toBeCloseTo(
        HALF_WIDTH - RADIUS - CONFIG.safeClearanceMetres,
        9,
      );
    }
  });

  it('does not teleport the player toward the road centre', () => {
    // §8.2 forbids it. The resolved position must stay near the edge it hit,
    // not be yanked inward: 0.4 m of a 5.5 m half-width.
    const outcome = impactAt({ angleDegrees: 10, speed: 100, edge: 'right' });
    const movedInward = HALF_WIDTH - Math.abs(outcome.lateralMetres);
    expect(movedInward).toBeLessThan(0.5);
  });

  it('reports the crossing fraction inside the substep', () => {
    const outcome = impactAt({ angleDegrees: 10, speed: 100, edge: 'right' });
    const fraction = outcome.impact?.crossingFraction ?? -1;
    expect(fraction).toBeGreaterThanOrEqual(0);
    expect(fraction).toBeLessThanOrEqual(1);
  });
});

describe('M1.5 §12 repeated impacts', () => {
  it('suppresses the impulse but never the protection', () => {
    // The distinction §12 forbids getting wrong: a suppressed contact must NOT
    // become a fall. It still holds the player on the road; it just does not
    // charge the speed penalty again.
    const outcome = impactAt({
      angleDegrees: 5,
      speed: 80,
      edge: 'right',
      suppressionRemainingSeconds: 0.05,
    });
    expect(outcome.held).toBe(true);
    expect(outcome.impulseApplied).toBe(false);
    expect(outcome.reason).toBe('held-without-impulse');
    expect(Math.abs(outcome.lateralMetres)).toBeLessThan(HALF_WIDTH);
  });

  it('does not compound the speed penalty while suppressed', () => {
    // Sustained contact must not be charged 10% of its speed every tick. A
    // suppressed contact keeps the tangential speed it arrived with.
    const suppressed = impactAt({
      angleDegrees: 5,
      speed: 80,
      edge: 'right',
      suppressionRemainingSeconds: 0.05,
    });
    const tangentialIn = suppressed.impact?.incomingTangentialMetresPerSecond ?? 0;
    expect(suppressed.speedMetresPerSecond).toBeCloseTo(Math.abs(tangentialIn), 9);
  });

  it('arms the suppression timer on an impulse and leaves it alone otherwise', () => {
    expect(impactAt({ angleDegrees: 5, speed: 80, edge: 'right' }).suppressionSeconds).toBe(
      CONFIG.suppressionSeconds,
    );
    expect(
      impactAt({
        angleDegrees: 5,
        speed: 80,
        edge: 'right',
        suppressionRemainingSeconds: 0.05,
      }).suppressionSeconds,
    ).toBe(0.05);
  });

  it('cannot be used to gain speed, however many times it fires', () => {
    // §12: not "a way to gain speed". Repeated deflections must be monotonically
    // lossy, so wall-following cannot be faster than running the line.
    let speed = 100;
    for (let contact = 0; contact < 40; contact += 1) {
      const outcome = impactAt({ angleDegrees: 8, speed, edge: 'right' });
      expect(outcome.speedMetresPerSecond).toBeLessThanOrEqual(speed);
      speed = outcome.speedMetresPerSecond;
    }
    // After forty shallow contacts the player is slower, not faster.
    expect(speed).toBeLessThan(100);
  });
});

describe('M1.5 §15 edge cases', () => {
  it('handles zero and near-zero speed explicitly', () => {
    for (const speed of [0, 1e-9, 1e-4]) {
      const outcome = impactAt({ angleDegrees: 5, speed, edge: 'right' });
      expect(outcome.reason, `speed ${speed}`).toBe('negligible-speed');
      expect(outcome.held, `speed ${speed}`).toBe(false);
    }
  });

  it('does nothing when the player has not crossed the boundary', () => {
    const outcome = evaluateEdgeDeflection({
      previousLateralMetres: 1,
      lateralMetres: 2,
      halfWidthMetres: HALF_WIDTH,
      speedMetresPerSecond: 50,
      headingOffsetRadians: -0.1,
      collisionRadiusMetres: RADIUS,
      suppressionRemainingSeconds: 0,
      deflectionCount: 0,
      config: CONFIG,
    });
    expect(outcome.reason).toBe('no-crossing');
    expect(outcome.lateralMetres).toBe(2);
  });

  it('can be switched off entirely', () => {
    const outcome = impactAt({
      angleDegrees: 5,
      speed: 50,
      edge: 'right',
      config: { ...CONFIG, enabled: false },
    });
    expect(outcome.reason).toBe('disabled');
    expect(outcome.held).toBe(false);
    // And it still REPORTS the impact it refused to act on. The diagnostic
    // exists to answer "why did I just fall?", and "you switched this off,
    // and it was a 5 degree glance that would otherwise have been held" is
    // the most useful form of that answer. An earlier version returned before
    // measuring anything, so the panel said "no crossing" to a player who had
    // visibly just left the road.
    expect(outcome.impact).not.toBeNull();
    expect(outcome.impact?.impactAngleDegrees).toBeCloseTo(5, 6);
    expect(outcome.impact?.edge).toBe('right');
  });

  it('reports no impact for a crossing that is not outward', () => {
    // The companion case, asserted so the change above is not mistaken for
    // "always build an impact". A player drifting back inside has not hit
    // anything, and giving it an angle would put a meaningless number on the
    // panel -- which is worse than an empty line.
    const outcome = impactAt({
      angleDegrees: -5,
      speed: 50,
      edge: 'right',
      config: CONFIG,
    });
    expect(outcome.reason).toBe('not-moving-outward');
    expect(outcome.impact).toBeNull();
  });

  it('is independent of the size of the step that produced the crossing', () => {
    // §14: the response must not depend on framerate. The same velocity
    // crossing the same boundary must produce the same corrected state whether
    // the substep overshot by a centimetre or by five metres.
    const shallow = evaluateEdgeDeflection({
      previousLateralMetres: HALF_WIDTH - 0.001,
      lateralMetres: HALF_WIDTH + 0.001,
      halfWidthMetres: HALF_WIDTH,
      speedMetresPerSecond: 300,
      headingOffsetRadians: -(10 * Math.PI) / 180,
      collisionRadiusMetres: RADIUS,
      suppressionRemainingSeconds: 0,
      deflectionCount: 0,
      config: CONFIG,
    });
    const deep = evaluateEdgeDeflection({
      previousLateralMetres: HALF_WIDTH - 0.001,
      lateralMetres: HALF_WIDTH + 5,
      halfWidthMetres: HALF_WIDTH,
      speedMetresPerSecond: 300,
      headingOffsetRadians: -(10 * Math.PI) / 180,
      collisionRadiusMetres: RADIUS,
      suppressionRemainingSeconds: 0,
      deflectionCount: 0,
      config: CONFIG,
    });
    expect(deep.speedMetresPerSecond).toBeCloseTo(shallow.speedMetresPerSecond, 12);
    expect(deep.headingOffsetRadians).toBeCloseTo(shallow.headingOffsetRadians, 12);
    expect(deep.lateralMetres).toBeCloseTo(shallow.lateralMetres, 12);
  });

  it('works on a narrow road as well as a wide one', () => {
    // Road width is frozen this milestone, but the function takes it as a
    // parameter and must not assume the nominal value.
    for (const halfWidth of [2, 5.5, 20]) {
      const outcome = evaluateEdgeDeflection({
        previousLateralMetres: halfWidth - 0.01,
        lateralMetres: halfWidth + 0.2,
        halfWidthMetres: halfWidth,
        speedMetresPerSecond: 60,
        headingOffsetRadians: -(8 * Math.PI) / 180,
        collisionRadiusMetres: RADIUS,
        suppressionRemainingSeconds: 0,
        deflectionCount: 0,
        config: CONFIG,
      });
      expect(outcome.held, `half width ${halfWidth}`).toBe(true);
      expect(Math.abs(outcome.lateralMetres), `half width ${halfWidth}`).toBeLessThan(halfWidth);
    }
  });

  it('never produces a vertical component, because it cannot', () => {
    // §8.2 forbids an upward impulse. The function returns only lateral speed
    // and heading, so there is no vertical term to get wrong -- asserted here
    // so that a future change which adds one fails this test.
    const outcome = impactAt({ angleDegrees: 5, speed: 100, edge: 'right' });
    expect(Object.keys(outcome).sort()).toEqual(
      [
        'headingOffsetRadians',
        'held',
        'impact',
        'impulseApplied',
        'lateralMetres',
        'reason',
        'speedMetresPerSecond',
        'suppressionSeconds',
      ].sort(),
    );
  });
});
