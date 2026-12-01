/**
 * M1.5 corrections §5, §6 — the repeated-impact contract.
 *
 * The question the owner asked is precise and worth restating, because it is
 * not the same as "does the budget work": *a legitimate second shallow impact
 * following a completed recovery should remain eligible for protection*, while
 * *a player continuously steering outward must not be able to exploit the edge
 * indefinitely*. Those two requirements pull in opposite directions and the
 * mechanism has to tell them apart.
 *
 * It does, and the discriminator is POSITION rather than time or contact
 * count: the budget refills when the player's lateral offset comes back inside
 * `halfWidth * contactResetLateralFraction`. A player who corrects a steering
 * mistake crosses that line in the ordinary course of correcting it. A player
 * holding the key outward never does, because the deflection only nudges them
 * 10% of their outward velocity back inboard — far less than the 40% of the
 * half-width the reset demands.
 *
 * Two time-based forms were tried first and both failed, which is why this is
 * worth a file of its own rather than a line in a comment:
 *
 *  - a contact-TIME budget: the scraper simply bounced intermittently, and
 *    each bounce reset the clock;
 *  - a continuous-CLEAR-time reset: the same exploit at a longer rhythm.
 *
 * Every scenario below records the quantities §6 asks for. They are printed as
 * a table rather than only asserted, because the owner asked for the behaviour
 * to be documented before any change is proposed.
 */

import { describe, expect, it } from 'vitest';
import { cloneConfig, DEFAULT_CONFIG, DEFAULT_WORLD_SEED } from '../../src/config/GameConfig.js';
import { Simulation } from '../../src/core/Simulation.js';
import { held } from '../helpers/simulate.js';
import type { InputSnapshot } from '../../src/core/InputManager.js';

const STEP = 1 / DEFAULT_CONFIG.simulation.fixedStepHz;
const DEFLECTION = DEFAULT_CONFIG.edgeDeflection;

function makeSimulation(): Simulation {
  return new Simulation(DEFAULT_WORLD_SEED, cloneConfig(DEFAULT_CONFIG));
}

function halfWidth(simulation: Simulation): number {
  const player = simulation.state.player;
  return simulation.world.routeOf(player.sectionIndex).halfWidthAtStation(player.stationMetres);
}

/** A heading whose lateral component points outward at `degrees` to the tangent. */
function outwardHeading(degrees: number, edge: 'left' | 'right' = 'right'): number {
  const outwardSign = edge === 'right' ? 1 : -1;
  return -outwardSign * ((degrees * Math.PI) / 180);
}

interface ImpactRecord {
  readonly label: string;
  readonly angleDegrees: number;
  readonly incomingSpeed: number;
  readonly outgoingSpeed: number;
  readonly secondsSincePrevious: number;
  readonly metresSincePrevious: number;
  readonly budgetBefore: number;
  readonly budgetAfter: number;
  readonly suppressionAfter: number;
  readonly grounded: boolean;
  readonly reason: string;
  readonly held: boolean;
}

/**
 * Runs a scenario and returns one record per boundary crossing.
 *
 * The driver places the character on a precise approach, then steps with a
 * given input until the configured number of crossings has been seen or the
 * step budget runs out. Crossings are detected from the simulation's own
 * latched diagnostic rather than by re-deriving them here, so what is recorded
 * is what the physics decided.
 */
function runScenario(options: {
  readonly label: string;
  readonly speedMetresPerSecond: number;
  readonly approachDegrees: number;
  readonly edge?: 'left' | 'right';
  readonly input?: InputSnapshot;
  /** Called every step; may re-place the character or change the input. */
  readonly onStep?: (simulation: Simulation, step: number) => InputSnapshot | undefined;
  readonly steps: number;
}): { readonly records: ImpactRecord[]; readonly simulation: Simulation } {
  const simulation = makeSimulation();
  const player = simulation.state.player;
  const edge = options.edge ?? 'right';
  const outwardSign = edge === 'right' ? 1 : -1;
  player.lateralMetres = outwardSign * (halfWidth(simulation) - 0.02);
  player.speedMetresPerSecond = options.speedMetresPerSecond;
  player.headingOffsetRadians = outwardHeading(options.approachDegrees, edge);

  let input = options.input ?? held({ forward: true, run: true });
  simulation.setInput(input);

  const records: ImpactRecord[] = [];
  let lastTick: number | null = null;
  let lastStation = player.stationMetres;
  let seenTick = -1;

  for (let step = 0; step < options.steps; step += 1) {
    const override = options.onStep?.(simulation, step);
    if (override !== undefined) {
      input = override;
      simulation.setInput(input);
    }
    // Captured AFTER `onStep`, which is where a scenario re-places the
    // character. Capturing before it recorded the speed the PREVIOUS step
    // ended at and compared it against the deflection's output, which made a
    // perfectly ordinary momentum loss look like the mechanic adding speed.
    const budgetBefore = player.edgeDeflectionCount;
    const speedBefore = player.speedMetresPerSecond;
    simulation.step(STEP);
    const latched = simulation.lastEdgeDeflection;
    if (latched !== null && latched.tick !== seenTick && latched.outcome.impact !== null) {
      seenTick = latched.tick;
      records.push({
        label: `${options.label} #${records.length + 1}`,
        angleDegrees: latched.outcome.impact.impactAngleDegrees,
        incomingSpeed: speedBefore,
        outgoingSpeed: player.speedMetresPerSecond,
        secondsSincePrevious: lastTick === null ? 0 : (latched.tick - lastTick) * STEP,
        metresSincePrevious: player.stationMetres - lastStation,
        budgetBefore,
        budgetAfter: player.edgeDeflectionCount,
        suppressionAfter: player.edgeDeflectionSuppressionSeconds,
        grounded: player.grounded,
        reason: latched.outcome.reason,
        held: latched.outcome.held,
      });
      lastTick = latched.tick;
      lastStation = player.stationMetres;
    }
  }
  return { records, simulation };
}

function table(title: string, records: readonly ImpactRecord[]): string {
  if (records.length === 0) {
    return `${title}\n  (no boundary crossing)`;
  }
  const lines = records.map(
    (r) =>
      `  ${r.label.padEnd(34)} ${r.angleDegrees.toFixed(2).padStart(6)}deg` +
      ` ${r.incomingSpeed.toFixed(1).padStart(6)}->${r.outgoingSpeed.toFixed(1).padStart(6)} m/s` +
      ` dt=${r.secondsSincePrevious.toFixed(3)}s` +
      ` dx=${r.metresSincePrevious.toFixed(2)}m` +
      ` budget ${r.budgetBefore}->${r.budgetAfter}` +
      ` supp=${r.suppressionAfter.toFixed(3)}s` +
      ` grounded=${String(r.grounded).padEnd(5)}` +
      ` ${r.held ? 'HELD' : 'fell'} ${r.reason}`,
  );
  return `${title}\n${lines.join('\n')}`;
}

const report: string[] = [];

describe('corrections §5 the budget, stated exactly', () => {
  it('is one deflection, consumed only by an applied impulse', () => {
    expect(DEFLECTION.maxConsecutiveDeflections).toBe(1);
    const { records } = runScenario({
      label: 'A single qualifying impact',
      speedMetresPerSecond: 60,
      approachDegrees: 5,
      steps: 1,
    });
    report.push(table('A. SINGLE QUALIFYING SHALLOW IMPACT', records));
    expect(records).toHaveLength(1);
    expect(records[0]?.held).toBe(true);
    expect(records[0]?.reason).toBe('deflected');
    expect(records[0]?.budgetBefore).toBe(0);
    expect(records[0]?.budgetAfter).toBe(1);
  });

  it('is replenished by POSITION, not by time', () => {
    // The exact rule, asserted against the config rather than described: the
    // player must come back inside this fraction of the half-width.
    expect(DEFLECTION.contactResetLateralFraction).toBe(0.6);
    const simulation = makeSimulation();
    const player = simulation.state.player;
    const width = halfWidth(simulation);
    player.edgeDeflectionCount = 1;

    // Sitting just inside the edge, where a deflection leaves you: no reset,
    // however long you wait. Ten seconds of it.
    player.lateralMetres = width - 0.1;
    player.headingOffsetRadians = 0;
    player.speedMetresPerSecond = 40;
    simulation.setInput(held({ forward: true, run: true }));
    for (let step = 0; step < 600; step += 1) {
      simulation.step(STEP);
      if (Math.abs(player.lateralMetres) <= width * DEFLECTION.contactResetLateralFraction) {
        break;
      }
      player.lateralMetres = width - 0.1;
    }
    expect(player.edgeDeflectionCount).toBe(1);

    // One step inside the reset line: replenished.
    player.lateralMetres = width * DEFLECTION.contactResetLateralFraction - 0.01;
    simulation.step(STEP);
    expect(player.edgeDeflectionCount).toBe(0);
  });
});

describe('corrections §6 the eight scenarios', () => {
  it('B. two consecutive impacts without recovery: the second falls', () => {
    const { records } = runScenario({
      label: 'B no recovery',
      speedMetresPerSecond: 60,
      approachDegrees: 5,
      steps: 2,
      onStep: (simulation, step) => {
        if (step === 1) {
          // Re-place on the same approach without having come inboard, which
          // is the definition of "no meaningful recovery".
          const player = simulation.state.player;
          player.lateralMetres = halfWidth(simulation) - 0.02;
          player.speedMetresPerSecond = 60;
          player.headingOffsetRadians = outwardHeading(5);
        }
        return undefined;
      },
    });
    report.push(table('B. TWO CONSECUTIVE IMPACTS, NO RECOVERY', records));
    expect(records).toHaveLength(2);
    expect(records[0]?.held).toBe(true);
    expect(records[1]?.held).toBe(false);
    expect(records[1]?.reason).toBe('budget-exhausted');
  });

  it('C. impact, inward recovery, second impact: the second is PROTECTED', () => {
    // The requirement that matters most: a player who corrects their mistake
    // and later makes another one is not punished for the first.
    //
    // THE RECOVERY HAS TO TAKE REAL TIME. The first version of this test
    // recovered in a single fixed step and the second impact came back as
    // `held-without-impulse` rather than `deflected` -- which is correct
    // behaviour and was still the wrong test. Two separate gates have to
    // clear: the positional budget reset, and the 0.12 s impulse suppression
    // that stops one contact being charged twice. A real player steering back
    // to the middle of an 11 m road and out again spends far longer than
    // 0.12 s doing it, so the realistic case is the one asserted here, and
    // the compressed case is asserted separately below.
    const recoverySteps = Math.ceil(DEFLECTION.suppressionSeconds / STEP) + 2;
    const { records } = runScenario({
      label: 'C recovered',
      speedMetresPerSecond: 60,
      approachDegrees: 5,
      steps: recoverySteps + 2,
      onStep: (simulation, step) => {
        const player = simulation.state.player;
        if (step >= 1 && step <= recoverySteps) {
          // The recovery: steer properly back onto the road, well inside the
          // reset line, and stay there long enough to count.
          player.lateralMetres = 0;
          player.headingOffsetRadians = 0;
        }
        if (step === recoverySteps + 1) {
          player.lateralMetres = halfWidth(simulation) - 0.02;
          player.speedMetresPerSecond = 60;
          player.headingOffsetRadians = outwardHeading(5);
        }
        return undefined;
      },
    });
    report.push(
      table(`C. IMPACT, ${(recoverySteps * STEP).toFixed(2)}s RECOVERY, SECOND IMPACT`, records),
    );
    expect(records).toHaveLength(2);
    expect(records[0]?.held).toBe(true);
    expect(records[0]?.reason).toBe('deflected');
    // THE KEY ASSERTION OF THIS FILE: a recovered player gets the full
    // response again, impulse included.
    expect(records[1]?.held).toBe(true);
    expect(records[1]?.reason).toBe('deflected');
    expect(records[1]?.budgetBefore).toBe(0);
  });

  it('C2. a recovery faster than the suppression window still PROTECTS', () => {
    // The boundary of the case above, and the reason it is not a defect: a
    // player who somehow crosses back and returns inside 0.12 s is still kept
    // on the road. What they do not get is the inward impulse and the speed
    // penalty a second time for what the mechanism treats as one contact.
    //
    // §12 forbids both of the alternatives by name -- a temporary hole in
    // protection, and forcing a qualifying impact to become a fall -- so
    // `held-without-impulse` is the only remaining behaviour, and it is the
    // safe one.
    const { records } = runScenario({
      label: 'C2 instant',
      speedMetresPerSecond: 60,
      approachDegrees: 5,
      steps: 3,
      onStep: (simulation, step) => {
        const player = simulation.state.player;
        if (step === 1) {
          player.lateralMetres = 0;
          player.headingOffsetRadians = 0;
        }
        if (step === 2) {
          player.lateralMetres = halfWidth(simulation) - 0.02;
          player.speedMetresPerSecond = 60;
          player.headingOffsetRadians = outwardHeading(5);
        }
        return undefined;
      },
    });
    report.push(table('C2. RECOVERY INSIDE THE SUPPRESSION WINDOW', records));
    expect(records).toHaveLength(2);
    expect(records[1]?.held).toBe(true);
    expect(records[1]?.reason).toBe('held-without-impulse');
    expect(records[1]?.grounded).toBe(true);
  });

  it('D. sustained outward steering: cannot be ridden', () => {
    const { records, simulation } = runScenario({
      label: 'D sustained',
      speedMetresPerSecond: 60,
      approachDegrees: 5,
      input: held({ forward: true, run: true, steerRight: true }),
      steps: 600,
    });
    report.push(table('D. SUSTAINED OUTWARD STEERING', records.slice(0, 4)));
    // The player leaves the road. What is forbidden is riding the rim.
    expect(simulation.state.player.grounded).toBe(false);
    // And the exploit cannot be converted into speed either. Bounded by the
    // greater of the earned run speed and the speed the scenario started at:
    // this scenario is placed at 60 m/s, which is already above the earned
    // run speed, so comparing against the run speed alone would fail on the
    // entry speed rather than on anything the lip did.
    const peak = Math.max(...records.map((r) => r.outgoingSpeed), 0);
    const ceiling = Math.max(60, DEFAULT_CONFIG.movement.runSpeedMetresPerSecond);
    expect(peak).toBeLessThanOrEqual(ceiling + 1e-6);
  });

  it('E. alternating edges: each is protected, because crossing IS recovery', () => {
    // Crossing the road to reach the other edge necessarily passes inside the
    // reset line, so the budget is refilled by the journey itself. That is a
    // consequence of a positional rule rather than a special case for it.
    const simulation = makeSimulation();
    const player = simulation.state.player;
    simulation.setInput(held({ forward: true, run: true }));
    const records: ImpactRecord[] = [];
    let seenTick = -1;
    let lastTick: number | null = null;
    let lastStation = player.stationMetres;
    for (const edge of ['right', 'left', 'right', 'left'] as const) {
      const width = halfWidth(simulation);
      const outwardSign = edge === 'right' ? 1 : -1;
      // Travel across the road to the other side. Long enough for BOTH gates
      // to clear -- the positional budget reset and the impulse suppression
      // -- because crossing an 11 m road at a survivable angle genuinely
      // takes longer than 0.12 s.
      const crossingSteps = Math.ceil(DEFLECTION.suppressionSeconds / STEP) + 2;
      for (let step = 0; step < crossingSteps; step += 1) {
        player.lateralMetres = 0;
        player.headingOffsetRadians = 0;
        simulation.step(STEP);
      }
      player.lateralMetres = outwardSign * (width - 0.02);
      player.speedMetresPerSecond = 60;
      player.headingOffsetRadians = outwardHeading(5, edge);
      const budgetBefore = player.edgeDeflectionCount;
      simulation.step(STEP);
      const latched = simulation.lastEdgeDeflection;
      if (latched !== null && latched.tick !== seenTick && latched.outcome.impact !== null) {
        seenTick = latched.tick;
        records.push({
          label: `E ${edge} edge`,
          angleDegrees: latched.outcome.impact.impactAngleDegrees,
          incomingSpeed: 60,
          outgoingSpeed: player.speedMetresPerSecond,
          secondsSincePrevious: lastTick === null ? 0 : (latched.tick - lastTick) * STEP,
          metresSincePrevious: player.stationMetres - lastStation,
          budgetBefore,
          budgetAfter: player.edgeDeflectionCount,
          suppressionAfter: player.edgeDeflectionSuppressionSeconds,
          grounded: player.grounded,
          reason: latched.outcome.reason,
          held: latched.outcome.held,
        });
        lastTick = latched.tick;
        lastStation = player.stationMetres;
      }
    }
    report.push(table('E. ALTERNATING EDGES', records));
    expect(records).toHaveLength(4);
    for (const record of records) {
      expect(record.held, record.label).toBe(true);
      expect(record.reason, record.label).toBe('deflected');
    }
    expect(records.map((r) => r.label)).toEqual([
      'E right edge',
      'E left edge',
      'E right edge',
      'E left edge',
    ]);
  });

  it('F. repeated qualifying contacts on a serpentine curve', () => {
    // Curvature is what makes this different from a straight: the heading is
    // re-corrected by the local curvature every step, so an approach set once
    // does not stay at the same angle. The angle reported is the angle at the
    // moment of crossing, which is what §7.1 defines.
    const simulation = new Simulation(DEFAULT_WORLD_SEED, cloneConfig(DEFAULT_CONFIG));
    // A station where the route is actually turning. Picked by searching
    // rather than hard-coded, so a route regeneration cannot silently turn
    // this into a straight-line test.
    const route = simulation.world.routeOf(0);
    let curvedStation = -1;
    for (let station = 2_000; station < 60_000; station += 200) {
      if (Math.abs(route.curvatureAtStation(station)) > 1e-3) {
        curvedStation = station;
        break;
      }
    }
    expect(curvedStation, 'a curved station must exist on the route').toBeGreaterThan(0);
    simulation.devJumpToStation(curvedStation);
    const player = simulation.state.player;
    simulation.setInput(held({ forward: true, run: true }));
    const records: ImpactRecord[] = [];
    let seenTick = -1;
    let lastTick: number | null = null;
    let lastStation = player.stationMetres;
    const recoverySteps = Math.ceil(DEFLECTION.suppressionSeconds / STEP) + 2;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const width = halfWidth(simulation);
      // A real recovery between attempts, for the same reason scenario C
      // needs one: otherwise this measures the suppression window rather
      // than the curve.
      for (let step = 0; step < recoverySteps; step += 1) {
        player.lateralMetres = 0;
        player.headingOffsetRadians = 0;
        simulation.step(STEP);
      }
      player.lateralMetres = width - 0.02;
      player.speedMetresPerSecond = 60;
      player.headingOffsetRadians = outwardHeading(5);
      const budgetBefore = player.edgeDeflectionCount;
      simulation.step(STEP);
      const latched = simulation.lastEdgeDeflection;
      if (latched !== null && latched.tick !== seenTick && latched.outcome.impact !== null) {
        seenTick = latched.tick;
        records.push({
          label: `F curve attempt ${attempt + 1}`,
          angleDegrees: latched.outcome.impact.impactAngleDegrees,
          incomingSpeed: 60,
          outgoingSpeed: player.speedMetresPerSecond,
          secondsSincePrevious: lastTick === null ? 0 : (latched.tick - lastTick) * STEP,
          metresSincePrevious: player.stationMetres - lastStation,
          budgetBefore,
          budgetAfter: player.edgeDeflectionCount,
          suppressionAfter: player.edgeDeflectionSuppressionSeconds,
          grounded: player.grounded,
          reason: latched.outcome.reason,
          held: latched.outcome.held,
        });
        lastTick = latched.tick;
        lastStation = player.stationMetres;
      }
    }
    report.push(
      table(
        `F. SERPENTINE CURVE (station ${curvedStation} m,` +
          ` curvature ${route.curvatureAtStation(curvedStation).toExponential(2)} /m)`,
        records,
      ),
    );
    expect(records.length).toBeGreaterThan(0);
    for (const record of records) {
      expect(record.held, record.label).toBe(true);
      // On a curve the measured angle is not exactly the set angle, because
      // the curvature correction has already been applied. Half a degree of
      // slack: enough to absorb the correction at this curvature, far less
      // than the 10 degrees of margin to the threshold.
      expect(record.angleDegrees, record.label).toBeLessThan(
        DEFLECTION.impactAngleThresholdDegrees,
      );
      expect(Math.abs(record.angleDegrees - 5), record.label).toBeLessThan(0.5);
    }
  });

  it('G. a qualifying impact followed by a steep one: the steep one falls', () => {
    const { records } = runScenario({
      label: 'G then steep',
      speedMetresPerSecond: 60,
      approachDegrees: 5,
      steps: 4,
      onStep: (simulation, step) => {
        const player = simulation.state.player;
        if (step === 1) {
          player.lateralMetres = 0;
          player.headingOffsetRadians = 0;
        }
        if (step === 2) {
          player.lateralMetres = halfWidth(simulation) - 0.02;
          player.speedMetresPerSecond = 60;
          player.headingOffsetRadians = outwardHeading(30);
        }
        return undefined;
      },
    });
    report.push(table('G. QUALIFYING THEN STEEP', records));
    expect(records.length).toBeGreaterThanOrEqual(2);
    expect(records[0]?.held).toBe(true);
    // A full budget does not buy a steep departure: the angle is checked
    // first, which is also why the reason is the useful one.
    expect(records[1]?.held).toBe(false);
    expect(records[1]?.reason).toBe('angle-too-steep');
    expect(records[1]?.budgetBefore).toBe(0);
  });

  it('H. repeated shallow impacts at 30, 100 and 300 m/s', () => {
    const rows: ImpactRecord[] = [];
    for (const speed of [30, 100, 300] as const) {
      const { records } = runScenario({
        label: `H ${speed} m/s`,
        speedMetresPerSecond: speed,
        approachDegrees: 5,
        steps: 3,
        onStep: (simulation, step) => {
          const player = simulation.state.player;
          if (step === 1) {
            player.lateralMetres = 0;
            player.headingOffsetRadians = 0;
          }
          if (step === 2) {
            player.lateralMetres = halfWidth(simulation) - 0.02;
            player.speedMetresPerSecond = speed;
            player.headingOffsetRadians = outwardHeading(5);
          }
          return undefined;
        },
      });
      expect(records.length, `${speed} m/s crossings`).toBeGreaterThanOrEqual(2);
      for (const record of records) {
        expect(record.held, `${speed} m/s ${record.label}`).toBe(true);
        expect(record.grounded, `${speed} m/s grounded`).toBe(true);
        // Momentum preservation (§7). 90% of the tangential component, and at
        // 5 degrees the tangential component is 99.6% of the speed, so the
        // floor is just under 90%.
        expect(record.outgoingSpeed / record.incomingSpeed).toBeGreaterThan(0.85);
        expect(record.outgoingSpeed).toBeLessThanOrEqual(record.incomingSpeed);
      }
      rows.push(...records);
    }
    report.push(table('H. REPEATED SHALLOW IMPACTS BY SPEED', rows));
  });
});

describe('corrections §6 the report', () => {
  it('prints the recorded behaviour', () => {
    // Not an assertion: the owner asked for this behaviour to be documented
    // rather than changed, and this is the record. Runs last because vitest
    // executes `it` blocks in declaration order within a file.
    console.log(
      '\n=== M1.5 REPEATED-IMPACT BEHAVIOUR ===\n' +
        `budget ${DEFLECTION.maxConsecutiveDeflections}, ` +
        `reset inside ${(DEFLECTION.contactResetLateralFraction * 100).toFixed(0)}% of the ` +
        `half-width, suppression ${DEFLECTION.suppressionSeconds}s, ` +
        `threshold ${DEFLECTION.impactAngleThresholdDegrees}deg\n\n` +
        report.join('\n\n') +
        '\n',
    );
    expect(report.length).toBeGreaterThan(0);
  });
});
