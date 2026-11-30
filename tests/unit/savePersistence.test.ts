/**
 * M1.3 sections 13, 14, 15, 23, 24 — ordering, failure transactions, and
 * hostile saves.
 *
 * This is the file that tests the milestone's hardest requirement:
 *
 * > Once gameplay determines that an attempt has irreversibly failed, the save
 * > system must not ordinarily restore that attempt.
 *
 * Every mechanism that makes that true is exercised here against the
 * in-memory repository, which implements the same ordering rules as the
 * IndexedDB one and can be made to fail on demand. Section 5 asks for
 * persistence to be testable without a browser, and this is what that buys:
 * the ordering rules are properties, not timing accidents, so they can be
 * stated and checked in milliseconds.
 */

import { describe, expect, it } from 'vitest';
import { SessionOwnership } from '../../src/persistence/SessionOwnership.js';
import { cloneConfig, DEFAULT_CONFIG, DEFAULT_WORLD_SEED } from '../../src/config/GameConfig.js';
import { createGameState, type GameState } from '../../src/core/GameState.js';
import {
  InMemorySaveRepository,
  isNewer,
  RECOVERY_COPIES,
} from '../../src/persistence/SaveRepository.js';
import { SaveManager } from '../../src/persistence/SaveManager.js';
import { captureSave, restoreSave } from '../../src/persistence/SaveSerializer.js';
import { validateSaveRecord } from '../../src/persistence/SaveValidator.js';
import { assessCompatibility, migrateSaveRecord } from '../../src/persistence/SaveCompatibility.js';
import {
  compareToCurrent,
  MAXIMUM_IMPORT_BYTES,
  parseSaveFile,
  buildSaveFile,
  serialiseSaveFile,
  suggestedFilename,
} from '../../src/persistence/SaveTransfer.js';
import type {
  SaveAnchor,
  SaveRecord,
  SaveWorldIdentity,
} from '../../src/persistence/SaveSchema.js';

const config = cloneConfig(DEFAULT_CONFIG);
const world: SaveWorldIdentity = {
  generationVersion: 4,
  worldSeed: DEFAULT_WORLD_SEED,
  worldIdentityHash: 'a027a568c1923e4e',
  manifestIdentity: 'a027a568c1923e4e',
};
const anchor: SaveAnchor = { sectionIndex: 0, chunkIndex: 10 };

function stateAt(stationMetres: number, experienceMetres = 1_000): GameState {
  const state = createGameState();
  state.player.stationMetres = stationMetres;
  state.player.staminaUnits = 80;
  state.distances.routePositionMetres = stationMetres;
  state.distances.furthestRoutePositionMetres = stationMetres;
  state.progression.experienceMetres = experienceMetres;
  state.progression.eligibleRunningMetres = experienceMetres;
  state.attemptNumber = 1;
  return state;
}

/** A manager with deterministic ids and clock. */
function makeManager(repository: InMemorySaveRepository, startIds = 0): SaveManager {
  let nextId = startIds;
  let nextMillis = Date.UTC(2026, 10, 29);
  return new SaveManager({
    repository,
    profileId: 'p1',
    world,
    gameVersion: 'test',
    autosaveIntervalSeconds: 5,
    makeId: () => `id-${(nextId += 1)}`,
    now: () => new Date((nextMillis += 1000)),
  });
}

describe('write ordering (sections 13, 14)', () => {
  it('orders by epoch first, then revision', () => {
    expect(isNewer({ attemptEpoch: 1, revision: 1 }, null)).toBe(true);
    expect(isNewer({ attemptEpoch: 1, revision: 5 }, { attemptEpoch: 1, revision: 4 })).toBe(true);
    expect(isNewer({ attemptEpoch: 1, revision: 4 }, { attemptEpoch: 1, revision: 4 })).toBe(false);
    expect(isNewer({ attemptEpoch: 1, revision: 3 }, { attemptEpoch: 1, revision: 4 })).toBe(false);
    // The epoch dominates, which is the whole mechanism: a save with a HUGE
    // revision from a superseded attempt still loses.
    expect(isNewer({ attemptEpoch: 1, revision: 9_999 }, { attemptEpoch: 2, revision: 1 })).toBe(
      false,
    );
    expect(isNewer({ attemptEpoch: 3, revision: 1 }, { attemptEpoch: 2, revision: 9_999 })).toBe(
      true,
    );
  });

  it('rejects a stale revision from a second session', () => {
    const repository = new InMemorySaveRepository();
    const first = makeManager(repository);
    const second = makeManager(repository, 100);

    return (async () => {
      const a = await first.saveNow(stateAt(1_000), anchor);
      expect(a.committed).toBe(true);
      const b = await first.saveNow(stateAt(2_000), anchor);
      expect(b.committed).toBe(true);

      // The second session never loaded, so it still thinks revision 1 is
      // next. The repository refuses it rather than losing 1 km of progress.
      const stale = await second.saveNow(stateAt(50), anchor);
      expect(stale.committed).toBe(false);
      if (!stale.committed) {
        expect(stale.rejection).toBe('stale-revision');
      }
      const stored = await repository.load('p1');
      expect(stored?.record.player.stationMetres).toBe(2_000);
    })();
  });

  it('serialises writes so captures commit in capture order', async () => {
    const repository = new InMemorySaveRepository();
    const manager = makeManager(repository);
    // Three saves issued without awaiting: the chain must order them.
    const first = manager.saveNow(stateAt(100), anchor);
    const second = manager.saveNow(stateAt(200), anchor);
    const third = manager.saveNow(stateAt(300), anchor);
    const outcomes = await Promise.all([first, second, third]);
    expect(outcomes.every((outcome) => outcome.committed)).toBe(true);
    const stored = await repository.load('p1');
    expect(stored?.record.player.stationMetres).toBe(300);
    expect(stored?.record.metadata.revision).toBe(3);
  });
});

describe('the failure transaction (section 13)', () => {
  async function runToFailure(repository: InMemorySaveRepository) {
    const manager = makeManager(repository);
    // Progress, then autosave.
    await manager.saveNow(stateAt(80_000, 5_000), anchor);

    // The simulation resets; the new attempt starts at kilometre zero with the
    // experience retained (R08).
    const afterReset = stateAt(0, 5_000);
    afterReset.attemptNumber = 2;
    afterReset.fallCount = 1;

    const outcome = await manager.commitFailure({
      state: afterReset,
      anchor: { sectionIndex: 0, chunkIndex: 0 },
      failedAttempt: {
        attemptNumber: 1,
        furthestRoutePositionMetres: 80_000,
        failureRoutePositionMetres: 80_000,
        ticks: 12_000,
        reason: 'fell-below-boundary',
        experienceAtEndMetres: 5_000,
      },
    });
    return { manager, outcome, afterReset };
  }

  it('records the attempt and the new state atomically, bumping the epoch', async () => {
    const repository = new InMemorySaveRepository();
    const { outcome } = await runToFailure(repository);
    expect(outcome.committed).toBe(true);

    const stored = await repository.load('p1');
    expect(stored?.record.metadata.attemptEpoch).toBe(1);
    expect(stored?.record.player.stationMetres).toBe(0);
    expect(stored?.record.attempt.attemptNumber).toBe(2);
    // R08: the experience survived.
    expect(stored?.record.progression.experienceMetres).toBe(5_000);

    const history = await repository.attemptHistory('p1');
    expect(history).toHaveLength(1);
    expect(history[0]?.attemptNumber).toBe(1);
    expect(history[0]?.furthestRoutePositionMetres).toBe(80_000);
    expect(history[0]?.failureReason).toBe('fell-below-boundary');
  });

  it('REJECTS an older autosave that arrives after the failure', async () => {
    // The single most important test in the milestone. An autosave captured
    // during the attempt that just ended must not resurrect it, whether it
    // was queued before the failure or arrives afterwards.
    const repository = new InMemorySaveRepository();
    const manager = makeManager(repository);

    const duringAttempt = stateAt(80_000, 5_000);
    await manager.saveNow(duringAttempt, anchor);

    // Capture a save of the doomed attempt and hold on to it.
    const staleRecord = manager.capture(duringAttempt, anchor);

    const afterReset = stateAt(0, 5_000);
    afterReset.attemptNumber = 2;
    await manager.commitFailure({
      state: afterReset,
      anchor: { sectionIndex: 0, chunkIndex: 0 },
      failedAttempt: {
        attemptNumber: 1,
        furthestRoutePositionMetres: 80_000,
        failureRoutePositionMetres: 80_000,
        ticks: 12_000,
        reason: 'fell-below-boundary',
        experienceAtEndMetres: 5_000,
      },
    });

    // Now the stale autosave lands.
    const rejected = await repository.commitSave(staleRecord);
    expect(rejected.committed).toBe(false);
    if (!rejected.committed) {
      expect(rejected.rejection).toBe('stale-epoch');
    }

    // The failure stands: the stored save is still the new attempt.
    const stored = await repository.load('p1');
    expect(stored?.record.player.stationMetres).toBe(0);
    expect(stored?.record.metadata.attemptEpoch).toBe(1);
  });

  it('blocks continuation when the failure transaction cannot be committed', async () => {
    const repository = new InMemorySaveRepository();
    const manager = makeManager(repository);
    await manager.saveNow(stateAt(80_000, 5_000), anchor);

    let reported = '';
    const blocking = new SaveManager({
      repository,
      profileId: 'p1',
      world,
      gameVersion: 'test',
      makeId: () => 'id-x',
      now: () => new Date(0),
      events: { onFailureUncommitted: (detail) => (reported = detail) },
    });
    const loaded = await repository.load('p1');
    if (loaded === null) {
      throw new Error('the save that was just written is missing');
    }
    blocking.adoptLoadedSave(loaded.record);

    repository.failNextWrite = 'quota-exceeded';
    const afterReset = stateAt(0, 5_000);
    const outcome = await blocking.commitFailure({
      state: afterReset,
      anchor,
      failedAttempt: {
        attemptNumber: 1,
        furthestRoutePositionMetres: 80_000,
        failureRoutePositionMetres: 80_000,
        ticks: 1,
        reason: 'fell-below-boundary',
        experienceAtEndMetres: 5_000,
      },
    });

    expect(outcome.committed).toBe(false);
    expect(reported).toContain('quota-exceeded');
    // Section 13: "prevent ambiguous continuation". Saving is blocked, so the
    // session cannot quietly carry on writing a journey whose failure the
    // storage does not know about.
    expect(blocking.isBlocked).toBe(true);
    expect(blocking.status).toBe('blocked');
    const refused = await blocking.saveNow(afterReset, anchor);
    expect(refused.committed).toBe(false);

    // And it can be retried once storage recovers.
    const retried = await blocking.retryFailureCommit(afterReset, anchor, {
      attemptNumber: 1,
      furthestRoutePositionMetres: 80_000,
      failureRoutePositionMetres: 80_000,
      ticks: 1,
      reason: 'fell-below-boundary',
      experienceAtEndMetres: 5_000,
    });
    expect(retried.committed).toBe(true);
    expect(blocking.isBlocked).toBe(false);
  });

  it('survives repeated failures, incrementing the epoch each time', async () => {
    const repository = new InMemorySaveRepository();
    const manager = makeManager(repository);
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      const during = stateAt(attempt * 1_000, attempt * 100);
      during.attemptNumber = attempt;
      await manager.saveNow(during, anchor);
      const after = stateAt(0, attempt * 100);
      after.attemptNumber = attempt + 1;
      const outcome = await manager.commitFailure({
        state: after,
        anchor,
        failedAttempt: {
          attemptNumber: attempt,
          furthestRoutePositionMetres: attempt * 1_000,
          failureRoutePositionMetres: attempt * 1_000,
          ticks: 100,
          reason: 'fell-below-boundary',
          experienceAtEndMetres: attempt * 100,
        },
      });
      expect(outcome.committed, `attempt ${attempt}`).toBe(true);
    }
    const stored = await repository.load('p1');
    expect(stored?.record.metadata.attemptEpoch).toBe(4);
    const history = await repository.attemptHistory('p1');
    expect(history).toHaveLength(4);
    // Newest first.
    expect(history[0]?.attemptNumber).toBe(4);
  });

  it('does not adopt the new attempt when the transaction fails', async () => {
    // If the manager adopted the new epoch before the commit landed, the next
    // autosave would overwrite the still-current old attempt with the new
    // attempt's state -- losing the player's progress to a FAILED write.
    const repository = new InMemorySaveRepository();
    const manager = makeManager(repository);
    await manager.saveNow(stateAt(80_000, 5_000), anchor);
    const epochBefore = manager.attemptEpoch;

    repository.failNextWrite = 'transaction-aborted';
    await manager.commitFailure({
      state: stateAt(0, 5_000),
      anchor,
      failedAttempt: {
        attemptNumber: 1,
        furthestRoutePositionMetres: 80_000,
        failureRoutePositionMetres: 80_000,
        ticks: 1,
        reason: 'fell-below-boundary',
        experienceAtEndMetres: 5_000,
      },
    });
    expect(manager.attemptEpoch).toBe(epochBefore);
    const stored = await repository.load('p1');
    expect(stored?.record.player.stationMetres).toBe(80_000);
  });
});

describe('autosave behaviour (section 10)', () => {
  it('saves on simulated time, not wall-clock time', async () => {
    const repository = new InMemorySaveRepository();
    const manager = makeManager(repository);
    const state = stateAt(500);

    // Four seconds of simulated time: not yet.
    expect(manager.tick(state, anchor, 4)).toBeNull();
    // One more second crosses the five-second interval.
    const record = manager.tick(state, anchor, 1);
    expect(record).not.toBeNull();
    await manager.drain();
    expect(repository.writeCount).toBe(1);

    // And the timer restarted, so the next tick does not immediately save.
    expect(manager.tick(state, anchor, 1)).toBeNull();
  });

  it('keeps later changes eligible for the next save', async () => {
    // Section 10: "If additional state changes occur during a save operation,
    // ensure they remain eligible for subsequent saving."
    const repository = new InMemorySaveRepository();
    const manager = makeManager(repository);
    const state = stateAt(100);
    manager.tick(state, anchor, 5);
    // The simulation moves on while the write is in flight.
    state.player.stationMetres = 900;
    await manager.drain();
    expect((await repository.load('p1'))?.record.player.stationMetres).toBe(100);

    // The next autosave picks up the newer position.
    manager.tick(state, anchor, 5);
    await manager.drain();
    expect((await repository.load('p1'))?.record.player.stationMetres).toBe(900);
  });

  it('reports failure rather than claiming success', async () => {
    const repository = new InMemorySaveRepository();
    const manager = makeManager(repository);
    repository.failNextWrite = 'quota-exceeded';
    const outcome = await manager.saveNow(stateAt(1), anchor);
    expect(outcome.committed).toBe(false);
    expect(manager.status).toBe('failed');
    expect(manager.statusMessage).toContain('quota-exceeded');
    expect(manager.lastSavedAtIso).toBeNull();
  });

  it('does not treat a superseded write as a failure', async () => {
    // A stale write is the ordering rule working. Reporting it as "save
    // failed" would train the player to ignore the indicator.
    const repository = new InMemorySaveRepository();
    const first = makeManager(repository);
    const second = makeManager(repository, 100);
    await first.saveNow(stateAt(1_000), anchor);
    await second.saveNow(stateAt(10), anchor);
    expect(second.status).toBe('idle');
    expect(second.statusMessage).toContain('superseded');
  });

  it('refuses to save when another tab owns writes', async () => {
    const repository = new InMemorySaveRepository();
    const manager = makeManager(repository);
    manager.setOwnsWrites(false);
    const outcome = await manager.saveNow(stateAt(1), anchor);
    expect(outcome.committed).toBe(false);
    if (!outcome.committed) {
      expect(outcome.rejection).toBe('not-owner');
    }
    expect(manager.tick(stateAt(1), anchor, 10)).toBeNull();
  });

  it('continues a loaded save rather than restarting its revision', async () => {
    const repository = new InMemorySaveRepository();
    const first = makeManager(repository);
    await first.saveNow(stateAt(1_000), anchor);
    await first.saveNow(stateAt(2_000), anchor);
    const storedBefore = await repository.load('p1');
    if (storedBefore === null) {
      throw new Error('expected a stored save');
    }
    const stored = storedBefore.record;

    const resumed = makeManager(repository, 500);
    resumed.adoptLoadedSave(stored);
    expect(resumed.revision).toBe(stored.metadata.revision);
    const outcome = await resumed.saveNow(stateAt(3_000), anchor);
    expect(outcome.committed).toBe(true);
    expect((await repository.load('p1'))?.record.player.stationMetres).toBe(3_000);
  });
});

describe('recovery copies (section 15)', () => {
  it('keeps a bounded number of previous saves', async () => {
    const repository = new InMemorySaveRepository();
    const manager = makeManager(repository);
    for (let i = 1; i <= RECOVERY_COPIES + 4; i += 1) {
      await manager.saveNow(stateAt(i * 100), anchor);
    }
    const stored = await repository.load('p1');
    expect(stored?.recovery.length).toBe(RECOVERY_COPIES);
    // Newest first, and none of them is the current record.
    expect(stored?.recovery[0]?.player.stationMetres).toBe((RECOVERY_COPIES + 3) * 100);
  });

  it('cannot resurrect a failed attempt through a recovery copy', async () => {
    // Section 15: "Do not automatically recover an older snapshot that would
    // resurrect an already failed attempt." The ordering rule is what enforces
    // it: a recovery copy from a superseded epoch loses like any other write.
    const repository = new InMemorySaveRepository();
    const manager = makeManager(repository);
    await manager.saveNow(stateAt(80_000, 5_000), anchor);
    const doomed = await repository.load('p1');
    if (doomed === null) {
      throw new Error('expected a stored save');
    }
    const copyOfDoomedAttempt = doomed.record;

    await manager.commitFailure({
      state: stateAt(0, 5_000),
      anchor,
      failedAttempt: {
        attemptNumber: 1,
        furthestRoutePositionMetres: 80_000,
        failureRoutePositionMetres: 80_000,
        ticks: 1,
        reason: 'fell-below-boundary',
        experienceAtEndMetres: 5_000,
      },
    });

    const attempt = await repository.commitSave(copyOfDoomedAttempt);
    expect(attempt.committed).toBe(false);
    if (!attempt.committed) {
      expect(attempt.rejection).toBe('stale-epoch');
    }
  });
});

describe('world compatibility (sections 8, 9)', () => {
  function recordWithWorld(overrides: Partial<SaveWorldIdentity>): SaveRecord {
    return captureSave({
      state: stateAt(1_000),
      anchor,
      world: { ...world, ...overrides },
      profileId: 'p1',
      attemptId: 'a',
      attemptStartTick: 0,
      attemptStartedAtIso: '2026-01-01T00:00:00.000Z',
      attemptStatus: 'active',
      createdAtIso: '2026-01-01T00:00:00.000Z',
      savedAtIso: '2026-01-01T00:00:00.000Z',
      revision: 1,
      attemptEpoch: 0,
      gameVersion: 'test',
      resetCount: 0,
      lifetimeFurthestRoutePositionMetres: 1_000,
    });
  }

  it('accepts a save from the same world', () => {
    const result = assessCompatibility(recordWithWorld({}), world);
    expect(result.verdict).toBe('compatible');
  });

  it('refuses a save from a different world and keeps it for export', () => {
    const result = assessCompatibility(
      recordWithWorld({ worldIdentityHash: 'deadbeefdeadbeef', generationVersion: 3 }),
      world,
    );
    expect(result.verdict).toBe('world-mismatch');
    expect(result.retainForExport).toBe(true);
    // The message is for the player, so it must not be a hash dump.
    expect(result.message).toContain('different Snake Way');
    expect(result.differences.join(' ')).toContain('generation version 3 -> 4');
  });

  it('tolerates a manifest rebuild, which does not move the road', () => {
    const result = assessCompatibility(
      recordWithWorld({ manifestIdentity: 'rebuilt0000000000' }),
      world,
    );
    expect(result.verdict).toBe('compatible');
    // Reported, so the UI can mention it, but not acted on.
    expect(result.differences.join(' ')).toContain('manifest');
  });

  it('refuses a save from a newer build rather than guessing', () => {
    const record = recordWithWorld({});
    const newer = {
      ...record,
      metadata: { ...record.metadata, schemaVersion: 99 },
    } as SaveRecord;
    const result = assessCompatibility(newer, world);
    expect(result.verdict).toBe('schema-too-new');
    expect(result.retainForExport).toBe(true);
  });

  it('migrates nothing at schema version 1, and says so when it cannot', () => {
    const record = recordWithWorld({});
    const same = migrateSaveRecord(JSON.parse(JSON.stringify(record)) as Record<string, unknown>);
    expect(same.ok).toBe(true);
    if (same.ok) {
      expect(same.applied).toEqual([]);
    }

    // A hypothetical version 0 has no migration registered, so it is refused
    // with a reason rather than silently loaded.
    const older = JSON.parse(JSON.stringify(record)) as Record<string, unknown>;
    (older.metadata as Record<string, unknown>).schemaVersion = 0;
    const result = migrateSaveRecord(older);
    expect(result.ok).toBe(false);
  });
});

describe('export and import (sections 16, 17)', () => {
  function sampleRecord(stationMetres = 412_000, revision = 9): SaveRecord {
    return captureSave({
      state: stateAt(stationMetres, 5_000_000),
      anchor,
      world,
      profileId: 'p1',
      attemptId: 'a',
      attemptStartTick: 0,
      attemptStartedAtIso: '2026-01-01T00:00:00.000Z',
      attemptStatus: 'active',
      createdAtIso: '2026-01-01T00:00:00.000Z',
      savedAtIso: '2026-11-29T12:00:00.000Z',
      revision,
      attemptEpoch: 2,
      gameVersion: 'test',
      resetCount: 1,
      lifetimeFurthestRoutePositionMetres: stationMetres,
    });
  }

  const parseOptions = { maximumStamina: config.stamina.maximum, routeLengthMetres: 1e9 };

  it('round trips through the file format', () => {
    const record = sampleRecord();
    const file = buildSaveFile(record, [], '2026-11-29T12:00:00.000Z');
    const text = serialiseSaveFile(file);
    const result = parseSaveFile(text, parseOptions);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.file.save.player.stationMetres).toBe(record.player.stationMetres);
      expect(result.summary.experienceMetres).toBe(5_000_000);
      expect(result.summary.revision).toBe(9);
      expect(result.summary.worldSeed).toBe(DEFAULT_WORLD_SEED);
    }
  });

  it('suggests a filename containing the date and revision', () => {
    const name = suggestedFilename(sampleRecord(), new Date('2026-11-29T12:00:00.000Z'));
    expect(name).toContain('2026-11-29');
    expect(name).toContain('r9');
    expect(name.endsWith('.snakeway-save.json')).toBe(true);
  });

  it('contains nothing about the device', () => {
    // Section 16 forbids browser credentials or device information. The
    // assertion is over the serialised text, because that is what leaves the
    // machine.
    const text = serialiseSaveFile(buildSaveFile(sampleRecord(), [], 'now'));
    for (const forbidden of ['userAgent', 'navigator', 'platform', 'language', 'screen']) {
      expect(text).not.toContain(forbidden);
    }
  });

  it('rejects a file that is not JSON', () => {
    const result = parseSaveFile('{ not json', parseOptions);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.rejection).toBe('not-json');
    }
  });

  it('rejects a file of the wrong format', () => {
    const result = parseSaveFile(JSON.stringify({ formatId: 'something-else' }), parseOptions);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.rejection).toBe('wrong-format');
    }
  });

  it('rejects an excessively large file without parsing it', () => {
    const huge = `{"formatId":"snakeway-save","padding":"${'x'.repeat(MAXIMUM_IMPORT_BYTES)}"}`;
    const result = parseSaveFile(huge, parseOptions);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.rejection).toBe('too-large');
    }
  });

  it('rejects a file whose checksum has been modified', () => {
    const record = sampleRecord();
    const text = serialiseSaveFile(buildSaveFile(record, [], 'now')).replace(
      record.metadata.checksum,
      '0000000000000000',
    );
    const result = parseSaveFile(text, parseOptions);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.rejection).toBe('invalid-save');
      expect(result.problems?.some((problem) => problem.code === 'checksum-mismatch')).toBe(true);
    }
  });

  it('rejects a truncated file', () => {
    const text = serialiseSaveFile(buildSaveFile(sampleRecord(), [], 'now'));
    const result = parseSaveFile(text.slice(0, Math.floor(text.length / 2)), parseOptions);
    expect(result.ok).toBe(false);
  });

  it('warns when a backup is older, and quantifies what is lost', () => {
    const current = sampleRecord(500_000, 40);
    const backup = sampleRecord(100_000, 12);
    const comparison = compareToCurrent(backup, current);
    expect(comparison.age).toBe('older');
    expect(comparison.message).toContain('OLDER');
    expect(comparison.message).toContain('400.0 km');
  });

  it('breaks a revision tie on actual progress', () => {
    // An exported file carries the last COMMITTED revision, so a file taken
    // after some running ties with the save it came from while containing
    // different content. The tie is broken on progress, which is the honest
    // discriminator -- and getting this wrong meant a backup from 300 m
    // earlier compared as "same" and no warning appeared.
    const current = sampleRecord(500_000, 40);
    const sameRevisionButBehind = sampleRecord(100_000, 40);
    const comparison = compareToCurrent(sameRevisionButBehind, current);
    expect(comparison.age).toBe('older');
    expect(comparison.message).toContain('OLDER');

    // And a genuine match is still a match.
    expect(compareToCurrent(current, current).age).toBe('same');
  });

  it('recognises a newer backup and an identical one', () => {
    const current = sampleRecord(100_000, 12);
    expect(compareToCurrent(sampleRecord(500_000, 40), current).age).toBe('newer');
    expect(compareToCurrent(current, current).age).toBe('same');
    expect(compareToCurrent(current, null).age).toBe('no-current-save');
  });
});

describe('adversarial saves (section 24)', () => {
  const options = { maximumStamina: config.stamina.maximum };

  function validRecord(): Record<string, unknown> {
    const record = captureSave({
      state: stateAt(1_000),
      anchor,
      world,
      profileId: 'p1',
      attemptId: 'a',
      attemptStartTick: 0,
      attemptStartedAtIso: '2026-01-01T00:00:00.000Z',
      attemptStatus: 'active',
      createdAtIso: '2026-01-01T00:00:00.000Z',
      savedAtIso: '2026-01-01T00:00:00.000Z',
      revision: 1,
      attemptEpoch: 0,
      gameVersion: 'test',
      resetCount: 0,
      lifetimeFurthestRoutePositionMetres: 1_000,
    });
    return JSON.parse(JSON.stringify(record)) as Record<string, unknown>;
  }

  function mutate(path: readonly string[], value: unknown): Record<string, unknown> {
    const record = validRecord();
    let target = record;
    for (const key of path.slice(0, -1)) {
      target = target[key] as Record<string, unknown>;
    }
    const last = path[path.length - 1];
    if (last !== undefined) {
      target[last] = value;
    }
    return record;
  }

  const cases: ReadonlyArray<readonly [string, Record<string, unknown>, string]> = [
    ['NaN velocity', mutate(['player', 'speedMetresPerSecond'], Number.NaN), 'not-finite'],
    [
      'infinite air velocity',
      mutate(['player', 'airVelocityY'], Number.POSITIVE_INFINITY),
      'not-finite',
    ],
    ['negative stamina', mutate(['player', 'staminaUnits'], -5), 'out-of-range'],
    ['stamina above the maximum', mutate(['player', 'staminaUnits'], 10_000), 'out-of-range'],
    ['route position past the endpoint', mutate(['player', 'stationMetres'], 2e9), 'out-of-range'],
    ['negative route position', mutate(['player', 'stationMetres'], -1), 'out-of-range'],
    ['missing attempt identity', mutate(['attempt', 'attemptId'], ''), 'missing-field'],
    ['invalid movement state', mutate(['player', 'movementState'], 'swimming'), 'invalid-enum'],
    ['invalid section index', mutate(['player', 'sectionIndex'], -3), 'out-of-range'],
    [
      'negative lifetime distance',
      mutate(['distances', 'lifetimeRunningMetres'], -10),
      'out-of-range',
    ],
    [
      'a modified checksum',
      mutate(['metadata', 'checksum'], '0000000000000000'),
      'checksum-mismatch',
    ],
    ['a future schema version', mutate(['metadata', 'schemaVersion'], 99), 'schema-too-new'],
    ['a negative revision', mutate(['metadata', 'revision'], -1), 'out-of-range'],
    ['an empty profile id', mutate(['metadata', 'profileId'], ''), 'missing-field'],
  ];

  for (const [name, record, expectedCode] of cases) {
    it(`rejects ${name}`, () => {
      const result = validateSaveRecord(record, options);
      expect(result.valid).toBe(false);
      expect(
        result.problems.map((problem) => problem.code),
        JSON.stringify(result.problems),
      ).toContain(expectedCode);
    });
  }

  it('rejects contradictory grounded and flight states', () => {
    const contradictions: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
      ['grounded and flying', mutate(['player', 'flying'], true)],
      [
        'flying without the Cartesian chart',
        (() => {
          const record = validRecord();
          const player = record.player as Record<string, unknown>;
          player.grounded = false;
          player.flying = true;
          player.airborneCartesian = false;
          player.heightMetres = 5;
          return record;
        })(),
      ],
      ['grounded with a non-zero height', mutate(['player', 'heightMetres'], 12)],
    ];
    for (const [name, record] of contradictions) {
      const result = validateSaveRecord(record, options);
      expect(result.valid, name).toBe(false);
      expect(
        result.problems.map((problem) => problem.code),
        name,
      ).toContain('contradictory-state');
    }
  });

  it('rejects a save that is not an object at all', () => {
    for (const candidate of [null, 42, 'a string', []]) {
      expect(validateSaveRecord(candidate, options).valid).toBe(false);
    }
  });

  it('reports every problem it finds, not just the first', () => {
    const record = validRecord();
    const player = record.player as Record<string, unknown>;
    player.speedMetresPerSecond = Number.NaN;
    player.staminaUnits = -1;
    player.stationMetres = -5;
    const result = validateSaveRecord(record, options);
    expect(result.problems.length).toBeGreaterThanOrEqual(3);
  });

  it('never restores a rejected save into live state', () => {
    // The guarantee the validator exists for, stated as a test: a caller that
    // checks `valid` before calling `restoreSave` cannot be given a NaN.
    const record = mutate(['player', 'speedMetresPerSecond'], Number.NaN);
    const result = validateSaveRecord(record, options);
    expect(result.valid).toBe(false);

    const state = createGameState();
    const before = state.player.speedMetresPerSecond;
    if (result.valid) {
      restoreSave(record as unknown as SaveRecord, state, config);
    }
    expect(state.player.speedMetresPerSecond).toBe(before);
    expect(Number.isNaN(state.player.speedMetresPerSecond)).toBe(false);
  });
});

describe('session ownership, with a slow lock grant (D-33)', () => {
  /**
   * Installs a fake `navigator.locks` and returns a restore function.
   *
   * `grantAfterMs` is how long the browser takes to invoke the callback — the
   * variable that broke this. The original implementation raced the grant
   * against a 250 ms timer and declared itself an observer if the timer won,
   * which is what a single tab did while its own 1.5 MB bundle was parsing.
   */
  function withFakeLocks(options: {
    readonly grantAfterMs: number;
    readonly available: boolean;
  }): () => void {
    const navigatorLike = globalThis.navigator as unknown as Record<string, unknown>;
    const had = Object.prototype.hasOwnProperty.call(navigatorLike, 'locks');
    const previous = navigatorLike['locks'];
    navigatorLike['locks'] = {
      request: (
        name: string,
        requestOptions: { readonly ifAvailable?: boolean; readonly signal?: AbortSignal },
        callback: (lock: { name: string } | null) => Promise<void>,
      ): Promise<void> => {
        // The real API throws for this combination, so the fake does too: the
        // first attempt at the fix passed both and sent every request to the
        // catch branch.
        if (requestOptions.ifAvailable === true && requestOptions.signal !== undefined) {
          throw new TypeError('signal and ifAvailable are mutually exclusive');
        }
        return new Promise((resolve) => {
          globalThis.setTimeout(() => {
            void callback(options.available ? { name } : null).then(resolve, resolve);
          }, options.grantAfterMs);
        });
      },
    };
    return () => {
      if (had) {
        navigatorLike['locks'] = previous;
      } else {
        delete navigatorLike['locks'];
      }
    };
  }

  it('claims ownership even when the grant takes far longer than the old deadline', async () => {
    // 600 ms is well past the 250 ms the first implementation allowed, and
    // well inside what a loading page can take.
    const restore = withFakeLocks({ grantAfterMs: 600, available: true });
    try {
      const ownership = new SessionOwnership('slow-grant');
      const state = await ownership.claim();
      expect(state).toBe('owner');
      ownership.release();
    } finally {
      restore();
    }
  });

  it('reports an observer when the lock is genuinely held elsewhere', async () => {
    const restore = withFakeLocks({ grantAfterMs: 5, available: false });
    try {
      const ownership = new SessionOwnership('held-elsewhere');
      expect(await ownership.claim()).toBe('observer');
    } finally {
      restore();
    }
  });

  it('reports `unsupported` rather than throwing when Web Locks is absent', async () => {
    const navigatorLike = globalThis.navigator as unknown as Record<string, unknown>;
    const had = Object.prototype.hasOwnProperty.call(navigatorLike, 'locks');
    const previous = navigatorLike['locks'];
    delete navigatorLike['locks'];
    try {
      const ownership = new SessionOwnership('no-locks');
      // Writes are allowed in this case and correctness rests on the
      // repository's ordering rule alone, which the UI says plainly.
      expect(await ownership.claim()).toBe('unsupported');
    } finally {
      if (had) {
        navigatorLike['locks'] = previous;
      }
    }
  });
});
