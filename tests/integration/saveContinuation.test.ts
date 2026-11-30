/**
 * M1.3 section 23 — the deterministic continuation test.
 *
 * This is the strongest statement the milestone can make about restoration:
 *
 *   run a simulation; save; let one copy continue uninterrupted; restore a
 *   second copy from the save; feed both the same inputs; compare.
 *
 * If a field is missing from the schema, restored into the wrong place, or
 * recomputed when it should have been copied, the two simulations diverge and
 * the comparison fails. No amount of round-trip testing of the record itself
 * can catch a field the PHYSICS needs and the schema does not carry — only
 * running both forward can.
 *
 * ## Tolerances
 *
 * **Zero.** The comparison is exact (`toBe`), and that is a deliberate claim
 * rather than an aspiration: the simulation is deterministic, the restore
 * copies float64 values rather than recomputing them, and the inputs are
 * identical. A difference of one ULP would mean something was recomputed.
 *
 * The one documented exception is in the final test: the floating-origin
 * anchor affects the ANCHOR-FRAME coordinates of an airborne character, so a
 * save taken with one anchor and restored with another would not diverge in
 * the authoritative station but would in `airPositionX`. The anchor is
 * therefore part of the save, and the test asserts that restoring it is what
 * makes the airborne case exact.
 */

import { describe, expect, it } from 'vitest';
import {
  cloneConfig,
  DEFAULT_CONFIG,
  DEFAULT_WORLD_SEED,
  WORLD_GENERATION_VERSION,
  type GameConfig,
} from '../../src/config/GameConfig.js';
import { EMPTY_INPUT, type InputSnapshot } from '../../src/core/InputManager.js';
import { Simulation } from '../../src/core/Simulation.js';
import { worldIdentityHash } from '../../src/world/RouteManifest.js';
import { captureSave, restoreSave } from '../../src/persistence/SaveSerializer.js';
import { validateSaveRecord } from '../../src/persistence/SaveValidator.js';
import type { SaveRecord, SaveWorldIdentity } from '../../src/persistence/SaveSchema.js';

const FIXED_STEP = 1 / 60;

const config: GameConfig = {
  ...cloneConfig(DEFAULT_CONFIG),
  progression: { ...cloneConfig(DEFAULT_CONFIG).progression, enabled: true },
};

const world: SaveWorldIdentity = {
  generationVersion: WORLD_GENERATION_VERSION,
  worldSeed: DEFAULT_WORLD_SEED,
  worldIdentityHash: worldIdentityHash(DEFAULT_WORLD_SEED, WORLD_GENERATION_VERSION, config.route),
  manifestIdentity: 'test-manifest',
};

function held(overrides: Partial<InputSnapshot>): InputSnapshot {
  return { ...EMPTY_INPUT, ...overrides };
}

function run(simulation: Simulation, inputs: readonly InputSnapshot[]): void {
  for (const input of inputs) {
    simulation.setInput(input);
    simulation.step(FIXED_STEP);
  }
}

/** Repeats one input for `seconds` of simulated time. */
function hold(input: InputSnapshot, seconds: number): InputSnapshot[] {
  return new Array<InputSnapshot>(Math.round(seconds / FIXED_STEP)).fill(input);
}

function capture(simulation: Simulation): SaveRecord {
  return captureSave({
    state: simulation.state,
    anchor: simulation.anchor,
    world,
    profileId: 'continuation',
    attemptId: 'attempt-1',
    attemptStartTick: 0,
    attemptStartedAtIso: '2026-11-29T00:00:00.000Z',
    attemptStatus: 'active',
    createdAtIso: '2026-11-29T00:00:00.000Z',
    savedAtIso: '2026-11-29T00:00:00.000Z',
    revision: 1,
    attemptEpoch: 0,
    gameVersion: 'test',
    resetCount: 0,
    lifetimeFurthestRoutePositionMetres: simulation.state.distances.furthestRoutePositionMetres,
  });
}

/** Restores a record into a fresh simulation, anchor included. */
function restoreInto(record: SaveRecord): Simulation {
  const simulation = new Simulation(DEFAULT_WORLD_SEED, config);
  const result = restoreSave(record, simulation.state, config);
  simulation.restoreAnchor(result.anchor.sectionIndex, result.anchor.chunkIndex);
  return simulation;
}

/**
 * Every authoritative value two simulations must agree on.
 *
 * Deliberately not "the whole state": `paused` differs by design (a restored
 * session is paused) and the render poses are derived. Everything the physics
 * reads is here.
 */
function authoritative(simulation: Simulation): Record<string, number | boolean | string> {
  const player = simulation.state.player;
  const distances = simulation.state.distances;
  const progression = simulation.state.progression;
  return {
    tick: simulation.state.tick,
    stationMetres: player.stationMetres,
    stationCompensationMetres: player.stationCompensationMetres,
    lateralMetres: player.lateralMetres,
    heightMetres: player.heightMetres,
    headingOffsetRadians: player.headingOffsetRadians,
    speedMetresPerSecond: player.speedMetresPerSecond,
    verticalSpeedMetresPerSecond: player.verticalSpeedMetresPerSecond,
    grounded: player.grounded,
    movementState: player.movementState,
    sectionIndex: player.sectionIndex,
    airborneCartesian: player.airborneCartesian,
    airPositionX: player.airPositionX,
    airPositionY: player.airPositionY,
    airPositionZ: player.airPositionZ,
    airVelocityX: player.airVelocityX,
    airVelocityY: player.airVelocityY,
    airVelocityZ: player.airVelocityZ,
    airReferenceSurfaceY: player.airReferenceSurfaceY,
    takeoffSpeedMetresPerSecond: player.takeoffSpeedMetresPerSecond,
    staminaUnits: player.staminaUnits,
    flying: player.flying,
    runTargetMetresPerSecond: player.runTargetMetresPerSecond,
    routePositionMetres: distances.routePositionMetres,
    actualMovementMetres: distances.actualMovementMetres,
    lifetimeRunningMetres: distances.lifetimeRunningMetres,
    poweredFlightMetres: distances.poweredFlightMetres,
    experienceMetres: progression.experienceMetres,
    maxRunSpeedMetresPerSecond: progression.maxRunSpeedMetresPerSecond,
    fallCount: simulation.state.fallCount,
  };
}

interface ContinuationCase {
  readonly name: string;
  /** Inputs that set up the state to be saved. */
  readonly setup: readonly InputSnapshot[];
  /** Inputs applied identically to both simulations after the save. */
  readonly after: readonly InputSnapshot[];
  /** Asserted about the state at the moment of the save. */
  readonly expectAtSave?: (simulation: Simulation) => void;
}

const cases: readonly ContinuationCase[] = [
  {
    name: 'grounded and running',
    setup: hold(held({ forward: true, run: true }), 6),
    after: hold(held({ forward: true, run: true }), 4),
    expectAtSave: (simulation) => {
      expect(simulation.state.player.grounded).toBe(true);
      expect(simulation.state.player.speedMetresPerSecond).toBeGreaterThan(10);
    },
  },
  {
    name: 'mid-jump',
    setup: [
      ...hold(held({ forward: true, run: true }), 4),
      held({ forward: true, run: true, jump: true }),
      ...hold(held({ forward: true, run: true }), 0.3),
    ],
    after: hold(held({ forward: true, run: true }), 3),
    expectAtSave: (simulation) => {
      expect(simulation.state.player.grounded).toBe(false);
      expect(simulation.state.player.airborneCartesian).toBe(true);
    },
  },
  {
    name: 'powered flight',
    setup: [
      ...hold(held({ forward: true, run: true }), 3),
      held({ flightToggles: 1 }),
      ...hold(held({ jump: true }), 1),
      ...hold(held({ forward: true, run: true }), 1),
    ],
    after: hold(held({ forward: true, run: true }), 3),
    expectAtSave: (simulation) => {
      expect(simulation.state.player.flying).toBe(true);
      expect(simulation.state.player.staminaUnits).toBeLessThan(100);
    },
  },
  {
    name: 'braking',
    setup: [...hold(held({ forward: true, run: true }), 6), ...hold(held({ brake: true }), 0.2)],
    after: hold(held({ brake: true }), 1),
    expectAtSave: (simulation) => {
      expect(simulation.state.player.movementState).toBe('braking');
    },
  },
  {
    name: 'standing still with a lowered speed target',
    setup: [held({ runTargetDelta: -2 }), ...hold(held({}), 1)],
    after: hold(held({ forward: true, run: true }), 4),
    expectAtSave: (simulation) => {
      expect(simulation.state.player.runTargetMetresPerSecond).toBeGreaterThan(0);
    },
  },
];

describe('deterministic continuation (section 23)', () => {
  for (const testCase of cases) {
    it(`continues identically after restoring ${testCase.name}`, () => {
      const original = new Simulation(DEFAULT_WORLD_SEED, config);
      run(original, testCase.setup);
      testCase.expectAtSave?.(original);

      const record = capture(original);
      // A save that would not pass validation is not a valid comparison.
      expect(
        validateSaveRecord(record, { maximumStamina: config.stamina.maximum }).problems,
      ).toEqual([]);

      const restored = restoreInto(record);

      // The restored simulation must agree with the original BEFORE either
      // moves, or the continuation comparison would be meaningless.
      expect(authoritative(restored)).toEqual(authoritative(original));

      run(original, testCase.after);
      run(restored, testCase.after);

      // Exactly. Not approximately.
      expect(authoritative(restored)).toEqual(authoritative(original));
    });
  }

  it('is exact over a long continuation, not just a few steps', () => {
    const original = new Simulation(DEFAULT_WORLD_SEED, config);
    run(original, hold(held({ forward: true, run: true }), 10));
    const record = capture(original);
    const restored = restoreInto(record);

    // Sixty seconds of simulated running, with a jump and a flight in it, to
    // give any divergence time to grow into something visible.
    const script: InputSnapshot[] = [
      ...hold(held({ forward: true, run: true }), 20),
      held({ forward: true, run: true, jump: true }),
      ...hold(held({ forward: true, run: true }), 5),
      held({ flightToggles: 1 }),
      ...hold(held({ jump: true }), 2),
      held({ flightToggles: 1 }),
      ...hold(held({ forward: true, run: true }), 30),
    ];
    run(original, script);
    run(restored, script);

    expect(authoritative(restored)).toEqual(authoritative(original));
    // And it actually went somewhere, so the equality is not trivial.
    expect(restored.state.player.stationMetres).toBeGreaterThan(record.player.stationMetres + 500);
  });

  /**
   * 30 seconds, not the default 5, and the reason is part of the finding.
   *
   * Simulating with a wrong anchor is pathologically slow: every surface query
   * searches chunks around an anchor the character is 300 km from, so the
   * spatial search generates and scans geometry that cannot possibly be
   * relevant. Measured at about seven seconds for two and a half simulated
   * seconds, against milliseconds for the correct anchor. A restore that got
   * the anchor wrong would therefore not only relocate the player, it would
   * also drop the frame rate through the floor -- which is a diagnostic worth
   * knowing if it is ever seen in the wild.
   */
  it('needs the anchor: without it, an airborne save silently relocates', () => {
    // The documented reason the anchor is in the schema (section 8). Airborne
    // coordinates are anchor-frame, so the same numbers mean different places
    // under different anchors.
    const original = new Simulation(DEFAULT_WORLD_SEED, config);
    original.devJumpToStation(300_000);
    run(original, [
      ...hold(held({ forward: true, run: true }), 4),
      held({ forward: true, run: true, jump: true }),
      ...hold(held({ forward: true, run: true }), 0.3),
    ]);
    expect(original.state.player.grounded).toBe(false);
    const record = capture(original);
    expect(record.anchor.chunkIndex).toBeGreaterThan(0);

    // Restored WITH the anchor: identical.
    const correct = restoreInto(record);
    expect(authoritative(correct)).toEqual(authoritative(original));

    // Restored WITHOUT it (anchor left at chunk 0): the authoritative station
    // still matches, because station is rebase-invariant -- but the airborne
    // Cartesian position now refers to a frame 300 km away.
    const wrong = new Simulation(DEFAULT_WORLD_SEED, config);
    restoreSave(record, wrong.state, config);
    // Deliberately not calling `restoreAnchor`.
    expect(wrong.anchor.chunkIndex).toBe(0);
    expect(correct.anchor.chunkIndex).toBe(record.anchor.chunkIndex);

    // The divergence is in COLLISION, not in position, and that took two
    // attempts to state correctly.
    //
    // The airborne integrator moves `airPosition` by `airVelocity`, which does
    // not involve the anchor at all, so both simulations advance the same
    // numbers. What the anchor decides is which chunks `findSurface` searches:
    // with the wrong anchor the character is effectively 300 km from any road,
    // finds nothing to land on, and keeps falling until the boundary resets
    // it. With the right anchor it lands.
    //
    // So the assertion is about the outcome of the flight. (Comparing a few
    // seconds of full state does NOT work: both eventually reset to kilometre
    // zero and then compare equal, which is how the first version of this test
    // managed to fail while demonstrating the hazard it describes.)
    run(correct, hold(held({ forward: true, run: true }), 2.5));
    run(wrong, hold(held({ forward: true, run: true }), 2.5));

    expect(correct.state.player.grounded).toBe(true);
    expect(correct.state.fallCount).toBe(0);
    // It lands where it took off from, 300 km along the route.
    expect(correct.state.player.stationMetres).toBeGreaterThan(299_000);

    // The wrong-anchor simulation ALSO lands -- and that is the hazard, not a
    // reprieve. The anchor frame near chunk 0 also contains road, so the
    // search finds some, the character lands on it, and `land` resolves the
    // station from the surface it hit. The result is a silent relocation to a
    // different part of Snake Way, which is precisely what section 8 forbids
    // ("a save must never silently load into incompatible geometry").
    expect(wrong.state.player.grounded).toBe(true);
    expect(wrong.state.player.stationMetres).toBeLessThan(10_000);
    expect(
      Math.abs(wrong.state.player.stationMetres - correct.state.player.stationMetres),
    ).toBeGreaterThan(250_000);
  }, 30_000);

  it('does not advance the simulation while capturing', () => {
    // Section 10: "Do not advance gameplay during saving."
    const simulation = new Simulation(DEFAULT_WORLD_SEED, config);
    run(simulation, hold(held({ forward: true, run: true }), 3));
    const before = authoritative(simulation);
    capture(simulation);
    capture(simulation);
    capture(simulation);
    expect(authoritative(simulation)).toEqual(before);
  });

  it('restores a recoverable fall as a fall, still descending', () => {
    // Section 12: "Restore the actual falling state. Do not move the player to
    // the nearest road or cancel their downward velocity."
    const simulation = new Simulation(DEFAULT_WORLD_SEED, config);
    simulation.devJumpToStation(4_000);
    let guard = 0;
    while (simulation.state.player.heightMetres > -40 && guard < 60 * 40) {
      simulation.setInput(held({ forward: true, run: true, steerRight: true }));
      simulation.step(FIXED_STEP);
      guard += 1;
      if (simulation.state.fallCount > 0) {
        break;
      }
    }
    expect(simulation.state.fallCount).toBe(0);
    expect(simulation.state.player.grounded).toBe(false);
    expect(simulation.state.player.heightMetres).toBeLessThan(-20);
    const descending = simulation.state.player.airVelocityY;
    expect(descending).toBeLessThan(0);

    const restored = restoreInto(capture(simulation));
    expect(restored.state.player.grounded).toBe(false);
    expect(restored.state.player.heightMetres).toBe(simulation.state.player.heightMetres);
    expect(restored.state.player.airVelocityY).toBe(descending);

    // And it continues to fall identically, rather than being rescued.
    run(simulation, hold(held({}), 1));
    run(restored, hold(held({}), 1));
    expect(authoritative(restored)).toEqual(authoritative(simulation));
  });
});
