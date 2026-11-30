/**
 * M1.3 section 23 — serialisation round trips.
 *
 * The property under test is the one the whole milestone rests on: a captured
 * save, restored into a fresh state, must reproduce the authoritative values
 * EXACTLY. Not approximately — these are float64 quantities copied, not
 * recomputed, so anything other than bit-equality means a field was dropped,
 * renamed or rounded, and the tolerances that appear elsewhere in this project
 * have no place here.
 *
 * The one deliberate exception is the derived maximum running speed, which is
 * recomputed from experience rather than restored (section 6), and is asserted
 * as such.
 */

import { describe, expect, it } from 'vitest';
import { cloneConfig, DEFAULT_CONFIG, DEFAULT_WORLD_SEED } from '../../src/config/GameConfig.js';
import { createGameState, type GameState } from '../../src/core/GameState.js';
import { maxRunSpeedForExperience } from '../../src/core/Progression.js';
import {
  captureSave,
  restoreSave,
  recomputeChecksum,
} from '../../src/persistence/SaveSerializer.js';
import {
  PROGRESSION_MODEL_VERSION,
  SAVE_FORMAT_ID,
  SAVE_SCHEMA_VERSION,
  type SaveAnchor,
  type SaveWorldIdentity,
} from '../../src/persistence/SaveSchema.js';
import { validateSaveRecord } from '../../src/persistence/SaveValidator.js';

const config = cloneConfig(DEFAULT_CONFIG);

const world: SaveWorldIdentity = {
  generationVersion: 4,
  worldSeed: DEFAULT_WORLD_SEED,
  worldIdentityHash: 'a027a568c1923e4e',
  manifestIdentity: 'a027a568c1923e4e',
};

const anchor: SaveAnchor = { sectionIndex: 0, chunkIndex: 1234 };

function capture(state: GameState) {
  return captureSave({
    state,
    anchor,
    world,
    profileId: 'test-profile',
    attemptId: 'attempt-1',
    attemptStartTick: 100,
    attemptStartedAtIso: '2026-11-29T00:00:00.000Z',
    attemptStatus: 'active',
    createdAtIso: '2026-11-29T00:00:00.000Z',
    savedAtIso: '2026-11-29T01:00:00.000Z',
    revision: 7,
    attemptEpoch: 2,
    gameVersion: 'test',
    resetCount: 3,
    lifetimeFurthestRoutePositionMetres: 999,
  });
}

/** A grounded state with every field set to something distinctive. */
function groundedState(): GameState {
  const state = createGameState();
  state.tick = 123_456;
  state.attemptNumber = 4;
  state.fallCount = 3;
  const player = state.player;
  player.stationMetres = 412_006.251_7;
  player.stationCompensationMetres = 1.25e-9;
  player.lateralMetres = -2.751;
  player.heightMetres = 0;
  player.headingOffsetRadians = 0.137;
  player.speedMetresPerSecond = 171.25;
  player.verticalSpeedMetresPerSecond = 0;
  player.grounded = true;
  player.movementState = 'running';
  player.sectionIndex = 0;
  player.runTargetMetresPerSecond = 150;
  player.staminaUnits = 73.5;
  state.progression.experienceMetres = 5_412_000;
  state.progression.eligibleRunningMetres = 5_412_000;
  state.progression.attemptExperienceMetres = 12_000;
  state.distances.routePositionMetres = 412_006.251_7;
  state.distances.furthestRoutePositionMetres = 500_000;
  state.distances.actualMovementMetres = 600_000;
  state.distances.lifetimeRunningMetres = 5_412_000;
  state.distances.bypassedForwardMetres = 1_250;
  state.distances.successfulLandings = 17;
  state.distances.poweredFlightMetres = 810;
  state.distances.flightActivations = 2;
  return state;
}

/** An airborne state, mid-jump. */
function airborneState(): GameState {
  const state = groundedState();
  const player = state.player;
  player.grounded = false;
  player.heightMetres = 9.75;
  player.movementState = 'airborne';
  player.stationFrozen = true;
  player.airborneCartesian = true;
  player.airPositionX = 1_234.5;
  player.airPositionY = 19.75;
  player.airPositionZ = -87.25;
  player.airVelocityX = 150.5;
  player.airVelocityY = -4.25;
  player.airVelocityZ = -12.75;
  player.airReferenceSurfaceY = 10;
  player.takeoffSpeedMetresPerSecond = 171.25;
  player.takeoffStationMetres = 411_800;
  player.takeoffSectionIndex = 0;
  player.flightHorizontalMetres = 206.25;
  player.jumpHoldRemainingSeconds = 0.12;
  return state;
}

/** A powered-flight state. */
function flyingState(): GameState {
  const state = airborneState();
  state.player.flying = true;
  state.player.movementState = 'flying';
  state.player.staminaUnits = 41.25;
  state.player.airVelocityY = 40;
  state.distances.poweredFlightMetres = 2_500;
  return state;
}

/** A recoverable fall: below the road, descending, not yet finalised. */
function fallingState(): GameState {
  const state = airborneState();
  state.player.heightMetres = -62.5;
  state.player.airVelocityY = -48.75;
  state.player.airPositionY = -52.5;
  state.player.flying = false;
  return state;
}

describe('save round trips', () => {
  for (const [name, build] of [
    ['grounded and running', groundedState],
    ['airborne', airborneState],
    ['powered flight', flyingState],
    ['a recoverable fall', fallingState],
  ] as const) {
    it(`restores ${name} exactly`, () => {
      const original = build();
      const record = capture(original);
      const restored = createGameState();
      const result = restoreSave(record, restored, config);

      // Every authoritative player field, compared exactly. `toBe` rather
      // than `toBeCloseTo` is the point: these are copied, not recomputed.
      for (const field of [
        'stationMetres',
        'stationCompensationMetres',
        'lateralMetres',
        'heightMetres',
        'headingOffsetRadians',
        'speedMetresPerSecond',
        'verticalSpeedMetresPerSecond',
        'grounded',
        'movementState',
        'stationFrozen',
        'sectionIndex',
        'airborneCartesian',
        'airPositionX',
        'airPositionY',
        'airPositionZ',
        'airVelocityX',
        'airVelocityY',
        'airVelocityZ',
        'airReferenceSurfaceY',
        'takeoffSpeedMetresPerSecond',
        'takeoffStationMetres',
        'takeoffSectionIndex',
        'flightHorizontalMetres',
        'jumpHoldRemainingSeconds',
        'runTargetMetresPerSecond',
        'staminaUnits',
        'flying',
      ] as const) {
        expect(restored.player[field], field).toBe(original.player[field]);
      }

      // Section 12: a recoverable fall is restored AS A FALL. Nothing moves
      // the player to the nearest road and nothing cancels the descent.
      if (name === 'a recoverable fall') {
        expect(restored.player.grounded).toBe(false);
        expect(restored.player.heightMetres).toBeLessThan(0);
        expect(restored.player.airVelocityY).toBeLessThan(0);
      }

      // The anchor comes back, which is what makes the airborne coordinates
      // mean anything: they are expressed relative to it.
      expect(result.anchor).toEqual(anchor);
      expect(result.attemptId).toBe('attempt-1');
      expect(result.resetCount).toBe(3);
    });
  }

  it('restores every ledger and statistic exactly', () => {
    const original = groundedState();
    const record = capture(original);
    const restored = createGameState();
    restoreSave(record, restored, config);

    for (const field of Object.keys(original.distances) as Array<keyof GameState['distances']>) {
      expect(restored.distances[field], field).toBe(original.distances[field]);
    }
    expect(restored.progression.experienceMetres).toBe(original.progression.experienceMetres);
    expect(restored.progression.eligibleRunningMetres).toBe(
      original.progression.eligibleRunningMetres,
    );
    expect(restored.progression.attemptExperienceMetres).toBe(
      original.progression.attemptExperienceMetres,
    );
    expect(restored.tick).toBe(original.tick);
    expect(restored.fallCount).toBe(original.fallCount);
    expect(restored.attemptNumber).toBe(original.attemptNumber);
  });

  it('recomputes the maximum running speed rather than restoring it', () => {
    // Section 6: the derived attribute must not be the authoritative source.
    // The test is that a save restored under a DIFFERENT curve gets the new
    // curve's answer, not the old one's.
    const original = groundedState();
    const record = capture(original);
    expect(record.progression.progressionModelVersion).toBe(PROGRESSION_MODEL_VERSION);

    const halvedCurve = {
      ...config,
      progression: {
        ...config.progression,
        anchors: (config.progression.anchors ?? []).map((point) => ({
          distanceMetres: point.distanceMetres,
          speedMetresPerSecond: point.speedMetresPerSecond / 2,
        })),
      },
    };
    const restored = createGameState();
    restoreSave(record, restored, halvedCurve);

    const expected = maxRunSpeedForExperience(
      original.progression.experienceMetres,
      halvedCurve.progression,
    );
    expect(restored.progression.maxRunSpeedMetresPerSecond).toBe(expected);
    // And it is genuinely different from what the original curve grants, so
    // the test would fail if the value had been restored from the save.
    expect(expected).not.toBe(
      maxRunSpeedForExperience(original.progression.experienceMetres, config.progression),
    );
  });

  it('never restores a finalised failure flag', () => {
    const original = groundedState();
    original.player.attemptFailed = true;
    const record = capture(original);
    const restored = createGameState();
    restored.player.attemptFailed = true;
    restoreSave(record, restored, config);
    // Section 12 and 13: a save never resurrects a finalised failure. The new
    // attempt the failure transaction wrote is what gets loaded instead.
    expect(restored.player.attemptFailed).toBe(false);
  });

  it('restores paused, so the player resumes deliberately', () => {
    const record = capture(groundedState());
    const restored = createGameState();
    restored.paused = false;
    restoreSave(record, restored, config);
    expect(restored.paused).toBe(true);
  });

  it('re-arms the jump, because held input is cleared on load', () => {
    const original = groundedState();
    original.player.jumpArmed = false;
    const record = capture(original);
    expect(record.player.jumpArmed).toBe(true);
    const restored = createGameState();
    restoreSave(record, restored, config);
    expect(restored.player.jumpArmed).toBe(true);
  });
});

describe('save metadata and checksums', () => {
  it('writes the format, schema and world identity', () => {
    const record = capture(groundedState());
    expect(record.metadata.formatId).toBe(SAVE_FORMAT_ID);
    expect(record.metadata.schemaVersion).toBe(SAVE_SCHEMA_VERSION);
    expect(record.metadata.world).toEqual(world);
    expect(record.metadata.revision).toBe(7);
    expect(record.metadata.attemptEpoch).toBe(2);
  });

  it('produces a checksum that verifies, and that any edit breaks', () => {
    const record = capture(groundedState());
    expect(recomputeChecksum(record)).toBe(record.metadata.checksum);

    const tampered = {
      ...record,
      player: { ...record.player, stationMetres: record.player.stationMetres + 1 },
    };
    expect(recomputeChecksum(tampered)).not.toBe(record.metadata.checksum);
  });

  it('produces the same checksum regardless of key order', () => {
    // The checksum must depend on the VALUES, not on the order the serialiser
    // happened to build the object in. Otherwise a refactor that reorders a
    // literal invalidates every existing save.
    const record = capture(groundedState());
    const reordered = JSON.parse(
      JSON.stringify({
        extensions: record.extensions,
        statistics: record.statistics,
        progression: record.progression,
        distances: record.distances,
        player: record.player,
        attempt: record.attempt,
        metadata: record.metadata,
        anchor: record.anchor,
      }),
    ) as typeof record;
    expect(recomputeChecksum(reordered)).toBe(record.metadata.checksum);
  });

  it('passes its own validator', () => {
    const record = capture(groundedState());
    const result = validateSaveRecord(record, { maximumStamina: config.stamina.maximum });
    expect(result.problems).toEqual([]);
    expect(result.valid).toBe(true);
  });

  it('is frozen, so an async write cannot observe a mutated record', () => {
    // Section 7's requirement, as a property: the record handed to storage
    // cannot change underneath it.
    const record = capture(groundedState());
    expect(Object.isFrozen(record)).toBe(true);
    expect(Object.isFrozen(record.metadata)).toBe(true);
  });

  it('does not alias live state', () => {
    const state = groundedState();
    const record = capture(state);
    const stationAtCapture = record.player.stationMetres;
    // The simulation moves on.
    state.player.stationMetres += 5_000;
    state.player.staminaUnits = 1;
    expect(record.player.stationMetres).toBe(stationAtCapture);
    expect(record.player.staminaUnits).not.toBe(1);
  });
});
