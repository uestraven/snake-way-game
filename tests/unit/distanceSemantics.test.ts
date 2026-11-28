/**
 * Distance semantics (M0-F).
 *
 * Tolerances. On a straight road with a constant step, route progress is
 * `speed * dt` summed exactly, so comparisons against the analytic value use
 * 1e-9 m relative. Where acceleration is involved the test asserts bounds
 * rather than an exact figure, because the acceleration ramp is part of the
 * prototype tuning and must be free to change.
 */

import { describe, expect, it } from 'vitest';
import { cloneConfig, DEFAULT_CONFIG } from '../../src/config/GameConfig.js';
import { createGameState } from '../../src/core/GameState.js';
import { drive, FIXED_STEP_SECONDS, input, syntheticWorld } from '../helpers/synthetic.js';

const config = cloneConfig(DEFAULT_CONFIG);
const straight = syntheticWorld({ curvaturePerMetre: 0 });

describe('forward route progression', () => {
  it('advances route position while forward is held', () => {
    const result = drive({ road: straight, snapshot: input({ forward: true }), seconds: 3 });
    expect(result.state.player.stationMetres).toBeGreaterThan(5);
    expect(result.state.distances.routePositionMetres).toBe(result.state.player.stationMetres);
    expect(result.state.distances.furthestRoutePositionMetres).toBe(
      result.state.player.stationMetres,
    );
  });

  it('matches the analytic distance once at terminal walking speed', () => {
    const state = createGameState();
    state.player.speedMetresPerSecond = config.movement.walkSpeedMetresPerSecond;
    const seconds = 5;
    drive({ road: straight, snapshot: input({ forward: true }), seconds, state });
    const expected = config.movement.walkSpeedMetresPerSecond * seconds;
    expect(Math.abs(state.player.stationMetres - expected) / expected).toBeLessThan(1e-9);
  });

  it('does not advance the route when no input is held', () => {
    const result = drive({ road: straight, seconds: 5 });
    expect(result.state.player.stationMetres).toBe(0);
    expect(result.state.distances.actualMovementMetres).toBe(0);
  });
});

describe('backward route progression', () => {
  it('reduces route position when walking backward', () => {
    const state = createGameState();
    state.player.stationMetres = 500;
    drive({ road: straight, snapshot: input({ backward: true }), seconds: 4, state });
    expect(state.player.stationMetres).toBeLessThan(500);
    expect(state.distances.routePositionMetres).toBe(state.player.stationMetres);
  });

  it('keeps the furthest route position when walking backward', () => {
    const state = createGameState();
    state.player.stationMetres = 500;
    state.distances.furthestRoutePositionMetres = 500;
    drive({ road: straight, snapshot: input({ backward: true }), seconds: 4, state });
    expect(state.distances.furthestRoutePositionMetres).toBe(500);
    expect(state.player.stationMetres).toBeLessThan(500);
  });

  it('still accumulates actual movement when walking backward', () => {
    const state = createGameState();
    state.player.stationMetres = 500;
    drive({ road: straight, snapshot: input({ backward: true }), seconds: 4, state });
    expect(state.distances.actualMovementMetres).toBeGreaterThan(1);
  });

  it('clamps at station zero rather than going negative', () => {
    const state = createGameState();
    drive({ road: straight, snapshot: input({ backward: true }), seconds: 5, state });
    expect(state.player.stationMetres).toBe(0);
  });
});

describe('lateral movement does not create false forward progress', () => {
  it('produces exactly zero route progress when facing exactly sideways', () => {
    const state = createGameState();
    // -90 degrees of heading offset points along the road's +lateral (right)
    // direction, because the lateral velocity is -speed * sin(headingOffset).
    state.player.headingOffsetRadians = -Math.PI / 2;
    state.player.speedMetresPerSecond = config.movement.walkSpeedMetresPerSecond;
    // Three steps only, so the character stays on the road.
    drive({
      road: straight,
      snapshot: input({ forward: true }),
      seconds: FIXED_STEP_SECONDS * 3,
      state,
    });
    expect(Math.abs(state.player.stationMetres)).toBeLessThan(1e-12);
    expect(state.player.lateralMetres).toBeGreaterThan(0);
    expect(state.distances.actualMovementMetres).toBeGreaterThan(0);
  });

  it('walking the full width of the road yields negligible route progress', () => {
    const state = createGameState();
    state.player.headingOffsetRadians = -Math.PI / 2;
    const road = syntheticWorld({ curvaturePerMetre: 0, halfWidthMetres: 5.5 });
    drive({ road, snapshot: input({ forward: true }), seconds: 2, state });
    expect(Math.abs(state.player.stationMetres)).toBeLessThan(1e-9);
  });
});

describe('lifetime running distance', () => {
  it('accumulates only while running', () => {
    const walked = drive({ road: straight, snapshot: input({ forward: true }), seconds: 4 });
    expect(walked.state.distances.lifetimeRunningMetres).toBe(0);

    const ran = drive({
      road: straight,
      snapshot: input({ forward: true, run: true }),
      seconds: 4,
    });
    expect(ran.state.distances.lifetimeRunningMetres).toBeGreaterThan(0);
    expect(ran.state.distances.lifetimeRunningMetres).toBeLessThanOrEqual(
      ran.state.distances.actualMovementMetres + 1e-9,
    );
  });

  it('does not accumulate while holding Shift without forward input', () => {
    const result = drive({ road: straight, snapshot: input({ run: true }), seconds: 4 });
    expect(result.state.distances.lifetimeRunningMetres).toBe(0);
    expect(result.state.distances.actualMovementMetres).toBe(0);
  });
});

describe('actual movement versus route position', () => {
  it('diverges when the player moves off the centreline', () => {
    const state = createGameState();
    state.player.headingOffsetRadians = Math.PI / 4;
    const road = syntheticWorld({ curvaturePerMetre: 0, halfWidthMetres: 1000 });
    drive({ road, snapshot: input({ forward: true }), seconds: 6, state });
    expect(state.distances.actualMovementMetres).toBeGreaterThan(state.player.stationMetres + 1);
  });
});
