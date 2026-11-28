/**
 * Coordinate rebasing (M0-F / AC16).
 *
 * Tolerances. Route position is asserted EXACTLY equal across rebasing,
 * because rebasing never touches the station value; any difference at all
 * would be a design violation, not a rounding artefact. Geometric agreement
 * between anchors is asserted to 1e-6 m, which is below the 5 mm scale at
 * which a seam would be visible.
 */

import { describe, expect, it } from 'vitest';
import { cloneConfig, DEFAULT_CONFIG, DEFAULT_WORLD_SEED } from '../../src/config/GameConfig.js';
import { Simulation } from '../../src/core/Simulation.js';
import { FloatingOrigin } from '../../src/world/FloatingOrigin.js';
import { Route } from '../../src/world/Route.js';
import { composeFrames, transformPoint } from '../../src/world/Frames.js';
import { centreSeekingInput, travel } from '../helpers/simulate.js';

const GEOMETRY_TOLERANCE_METRES = 1e-6;

describe('FloatingOrigin', () => {
  it('counts rebases and reports the anchor', () => {
    const origin = new FloatingOrigin(0);
    expect(origin.anchorChunkIndex).toBe(0);
    expect(origin.setAnchor(0)).toBeNull();
    expect(origin.rebaseCount).toBe(0);

    const event = origin.setAnchor(1);
    expect(event).not.toBeNull();
    expect(event?.previousAnchorChunkIndex).toBe(0);
    expect(event?.anchorChunkIndex).toBe(1);
    expect(origin.rebaseCount).toBe(1);
  });

  it('resetAnchor does not count as a rebase', () => {
    const origin = new FloatingOrigin(5);
    origin.resetAnchor(0);
    expect(origin.anchorChunkIndex).toBe(0);
    expect(origin.rebaseCount).toBe(0);
  });
});

describe('route geometry is anchor independent', () => {
  const route = new Route(DEFAULT_WORLD_SEED, DEFAULT_CONFIG.route);

  it('gives the same relative geometry whichever anchor is used', () => {
    const stationA = 100_000;
    const stationB = 100_250;
    const separationForAnchor = (anchor: number): number => {
      const a = route.sampleAtStation(stationA, anchor);
      const b = route.sampleAtStation(stationB, anchor);
      return Math.hypot(
        b.position.x - a.position.x,
        b.position.y - a.position.y,
        b.position.z - a.position.z,
      );
    };

    const reference = separationForAnchor(48);
    expect(reference).toBeGreaterThan(0);
    for (const anchor of [49, 50, 51, 52]) {
      expect(Math.abs(separationForAnchor(anchor) - reference)).toBeLessThan(
        GEOMETRY_TOLERANCE_METRES,
      );
    }
  });

  it('transforms a point between anchors exactly as the frame says', () => {
    const station = 42_000;
    const fromAnchor = 20;
    const toAnchor = 23;
    const inFrom = route.sampleAtStation(station, fromAnchor);
    const inTo = route.sampleAtStation(station, toAnchor);
    const transform = route.chunkFrameRelativeTo(fromAnchor, toAnchor);
    const mapped = transformPoint(transform, inFrom.position);
    expect(Math.abs(mapped.x - inTo.position.x)).toBeLessThan(GEOMETRY_TOLERANCE_METRES);
    expect(Math.abs(mapped.y - inTo.position.y)).toBeLessThan(GEOMETRY_TOLERANCE_METRES);
    expect(Math.abs(mapped.z - inTo.position.z)).toBeLessThan(GEOMETRY_TOLERANCE_METRES);
  });

  it('composes forward and reverse anchor transforms to the identity', () => {
    const forward = route.chunkFrameRelativeTo(20, 23);
    const reverse = route.chunkFrameRelativeTo(23, 20);
    const identity = composeFrames(forward, reverse);
    expect(Math.hypot(identity.x, identity.y, identity.z)).toBeLessThan(GEOMETRY_TOLERANCE_METRES);
  });
});

describe('rebase invariance of journey progress', () => {
  /** 40,000 steps at 11 m/s is about 7.3 km: three chunk boundaries. */
  const TRAVEL_FRAMES = 40_000;

  it('crosses several chunk boundaries and counts the rebases', () => {
    const simulation = new Simulation(DEFAULT_WORLD_SEED, cloneConfig(DEFAULT_CONFIG));
    travel(simulation, TRAVEL_FRAMES);
    expect(simulation.state.fallCount).toBe(0);
    expect(simulation.state.player.stationMetres).toBeGreaterThan(
      DEFAULT_CONFIG.route.chunkLengthMetres * 3,
    );
    expect(simulation.floatingOrigin.rebaseCount).toBeGreaterThanOrEqual(3);
  });

  it('gives bit-identical route progress whether or not the anchor moves', () => {
    // Two runs of identical physics with identical inputs. One rebases
    // normally; the other has its anchor pinned to chunk zero, so the frame
    // walk grows instead. Route position must be bit-identical, because
    // rebasing is not an input to the station arithmetic at all.
    const config = cloneConfig(DEFAULT_CONFIG);
    const rebasing = new Simulation(DEFAULT_WORLD_SEED, config);
    const pinned = new Simulation(DEFAULT_WORLD_SEED, config);

    const stepSeconds = 1 / config.simulation.fixedStepHz;
    for (let i = 0; i < 20_000; i += 1) {
      const rebasingInput = centreSeekingInput(rebasing, { forward: true, run: true });
      rebasing.setInput(rebasingInput);
      rebasing.step(stepSeconds);

      const pinnedInput = centreSeekingInput(pinned, { forward: true, run: true });
      pinned.setInput(pinnedInput);
      pinned.step(stepSeconds);
      pinned.floatingOrigin.resetAnchor(0);
      pinned.drainRebaseTransforms();
    }

    expect(rebasing.floatingOrigin.rebaseCount).toBeGreaterThan(0);
    expect(pinned.state.player.stationMetres).toBe(rebasing.state.player.stationMetres);
    expect(pinned.state.distances.actualMovementMetres).toBe(
      rebasing.state.distances.actualMovementMetres,
    );
    expect(pinned.state.distances.lifetimeRunningMetres).toBe(
      rebasing.state.distances.lifetimeRunningMetres,
    );
    expect(pinned.state.distances.furthestRoutePositionMetres).toBe(
      rebasing.state.distances.furthestRoutePositionMetres,
    );
  });

  it('keeps local render coordinates bounded while travelling', () => {
    const simulation = new Simulation(DEFAULT_WORLD_SEED, cloneConfig(DEFAULT_CONFIG));
    let maxMagnitude = 0;
    travel(
      simulation,
      TRAVEL_FRAMES,
      { forward: true, run: true },
      {
        stopWhen: (sim) => {
          const pose = sim.currentPose;
          maxMagnitude = Math.max(
            maxMagnitude,
            Math.abs(pose.x),
            Math.abs(pose.y),
            Math.abs(pose.z),
          );
          return false;
        },
      },
    );
    expect(simulation.state.player.stationMetres).toBeGreaterThan(
      DEFAULT_CONFIG.route.chunkLengthMetres * 3,
    );
    expect(maxMagnitude).toBeLessThan(DEFAULT_CONFIG.route.chunkLengthMetres * 2);
  });
});
