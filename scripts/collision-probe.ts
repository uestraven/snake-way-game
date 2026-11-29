/**
 * M1.1 section 11 — reproduce the reported fall-through-road defect.
 *
 * Run with:  npm run report:collision
 * Output:    stdout, and docs/evidence/collision-probe.txt
 *
 * Runs a jump at every speed the brief lists, on the actual generated route,
 * at a representative station of every formation type plus the specific
 * conditions section 11 names: chunk boundaries, uphill, downhill, near a road
 * edge, and with air steering held. Each run is classified as a landing, a
 * legitimate missed landing, or a PENETRATION of a valid surface.
 *
 * The distinction is the whole point. A missed landing is the player's fault
 * and must keep working; a penetration is a defect.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { cloneConfig, DEFAULT_CONFIG, DEFAULT_WORLD_SEED } from '../src/config/GameConfig.js';
import { hashSeedString } from '../src/core/Rng.js';
import { probeJump, type ProbeResult } from '../src/devtools/CollisionProbe.js';
import {
  formationForCell,
  FORMATION_CELL_LENGTH_METRES,
  type Formation,
  type FormationType,
} from '../src/world/Formations.js';

const route = DEFAULT_CONFIG.route;
const seedWord = hashSeedString(DEFAULT_WORLD_SEED);

/** Speeds section 11 names. */
const SPEEDS = [30, 60, 100, 150, 200, 300, 400, 500] as const;

function findFormation(type: FormationType, fromCell = 1): Formation | null {
  for (let cell = fromCell; cell < fromCell + 6_000; cell += 1) {
    const formation = formationForCell(seedWord, cell, route);
    if (formation.type === type) {
      return formation;
    }
  }
  return null;
}

/** A station inside a formation, on its first long straight if it has one. */
function stationInside(formation: Formation, fraction: number): number {
  return formation.startStationMetres + FORMATION_CELL_LENGTH_METRES * fraction;
}

interface Site {
  readonly label: string;
  readonly stationMetres: number;
  readonly holdForward: boolean;
  readonly holdJump: boolean;
  readonly steer: number;
}

const sites: Site[] = [];

function addSite(
  label: string,
  stationMetres: number,
  options: { holdForward?: boolean; holdJump?: boolean; steer?: number } = {},
): void {
  sites.push({
    label,
    stationMetres,
    holdForward: options.holdForward ?? true,
    holdJump: options.holdJump ?? true,
    steer: options.steer ?? 0,
  });
}

// One site per formation type, in the middle of the cell where the formation's
// own geometry is.
for (const type of [
  'straightaway',
  'sweeping',
  'serpentine',
  'coil',
  'coil-gate',
  'hairpins',
  'vertical-stack',
] as const) {
  const formation = findFormation(type);
  if (formation !== null) {
    addSite(`${type}`, stationInside(formation, 0.45));
  }
}

// The specific conditions section 11 names.
const straight = findFormation('straightaway');
if (straight !== null) {
  const base = stationInside(straight, 0.45);
  // A chunk boundary: land squarely on one.
  const boundary = Math.ceil(base / route.chunkLengthMetres) * route.chunkLengthMetres;
  addSite('straight, taking off AT a chunk boundary', boundary - 1);
  addSite('straight, coasting (no forward held)', base, { holdForward: false, holdJump: false });
  addSite('straight, steering hard right in the air', base, { steer: 1 });
  addSite('straight, no hold (bare ballistic)', base, { holdJump: false });
}

// Uphill and downhill: find the steepest grades by sampling.
{
  let steepestUp = { station: 0, grade: 0 };
  let steepestDown = { station: 0, grade: 0 };
  for (let cell = 1; cell < 400; cell += 1) {
    const formation = formationForCell(seedWord, cell, route);
    for (const primitive of formation.plan.primitives) {
      if (primitive.grade > steepestUp.grade) {
        steepestUp = { station: stationInside(formation, 0.5), grade: primitive.grade };
      }
      if (primitive.grade < steepestDown.grade) {
        steepestDown = { station: stationInside(formation, 0.5), grade: primitive.grade };
      }
    }
  }
  if (steepestUp.grade > 0) {
    addSite(`uphill (grade +${(steepestUp.grade * 100).toFixed(1)}%)`, steepestUp.station);
  }
  if (steepestDown.grade < 0) {
    addSite(`downhill (grade ${(steepestDown.grade * 100).toFixed(1)}%)`, steepestDown.station);
  }
}

// A long run so the floating origin rebases mid-flight.
addSite('after a long approach (origin rebases)', 60_000);

const config = cloneConfig(DEFAULT_CONFIG);

const results: ProbeResult[] = [];
for (const site of sites) {
  for (const speed of SPEEDS) {
    results.push(
      probeJump({
        label: `${site.label} @ ${speed} m/s`,
        stationMetres: site.stationMetres,
        targetSpeedMetresPerSecond: speed,
        holdForward: site.holdForward,
        holdJump: site.holdJump,
        steer: site.steer,
        config,
        worldSeed: DEFAULT_WORLD_SEED,
      }),
    );
  }
}

const penetrations = results.filter((result) => result.outcome === 'PENETRATED');
const landed = results.filter((result) => result.outcome === 'landed');
const missed = results.filter((result) => result.outcome === 'missed-and-fell');
const never = results.filter((result) => result.outcome === 'never-left-ground');
const fellAccelerating = results.filter((result) => result.outcome === 'fell-while-accelerating');
const airborne = results.filter((result) => result.outcome === 'still-airborne');
const dipped = results.filter((result) => result.outcome === 'landed-after-dipping-below');
const resetAbove = results.filter((result) => result.outcome === 'RESET-WHILE-ABOVE-ROAD');

const lines: string[] = [];
lines.push('SNAKE WAY — HIGH-SPEED COLLISION PROBE (M1.1 section 11)');
lines.push('generated by scripts/collision-probe.ts');
lines.push('');
lines.push(`world seed            ${DEFAULT_WORLD_SEED}`);
lines.push(`sites                 ${sites.length}`);
lines.push(`speeds                ${SPEEDS.join(', ')} m/s`);
lines.push(`runs                  ${results.length}`);
lines.push('');
lines.push('A PENETRATION is a trajectory that was above a valid road surface before a');
lines.push('simulation step and below it after, with no landing registered. A MISSED LANDING');
lines.push("never crosses a surface at all: that is correct behaviour and the player's");
lines.push('responsibility, and it must keep working.');
lines.push('');
lines.push('Summary');
lines.push(`  landed                      ${landed.length}`);
lines.push(`  missed and fell (correct)   ${missed.length}`);
lines.push(`  PENETRATED (defect)         ${penetrations.length}`);
lines.push(
  `  RESET WHILE ABOVE ROAD      ${resetAbove.length}  (defect: reset as a fall with road below)`,
);
lines.push(`  landed after dipping below  ${dipped.length}  (recovered; a defect of degree)`);
lines.push(
  `  fell while accelerating     ${fellAccelerating.length}  (the road could not be run at that speed)`,
);
lines.push(`  never left the ground       ${never.length}`);
lines.push(`  still airborne at cutoff    ${airborne.length}`);
lines.push('');

if (penetrations.length > 0) {
  lines.push('PENETRATIONS');
  lines.push('');
  for (const result of penetrations) {
    const p = result.penetration;
    if (p === null) {
      continue;
    }
    lines.push(`  ${result.label}`);
    lines.push(
      `    takeoff            ${result.takeoffSpeedMetresPerSecond.toFixed(
        1,
      )} m/s at station ${result.takeoffStationMetres.toFixed(1)} m`,
    );
    lines.push(
      `    step ${String(p.before.step).padStart(4)} -> ${String(p.after.step).padStart(4)}   substeps ${
        p.after.substeps
      }`,
    );
    lines.push(
      `    height above road  ${p.before.heightAboveSurface?.toFixed(
        3,
      )} m  ->  ${p.after.heightAboveSurface?.toFixed(3)} m`,
    );
    lines.push(
      `    step displacement  vertical ${p.verticalStepMetres.toFixed(
        3,
      )} m, horizontal ${p.horizontalStepMetres.toFixed(3)} m`,
    );
    lines.push(
      `    velocity           vY ${p.after.velocityY.toFixed(
        2,
      )} m/s, horizontal ${p.after.horizontalSpeed.toFixed(2)} m/s`,
    );
    lines.push(
      `    surface            station ${p.after.surfaceStation?.toFixed(
        1,
      )} m, lateral ${p.after.surfaceLateral?.toFixed(2)} m`,
    );
    lines.push(`    penetration depth  ${p.penetrationDepthMetres.toFixed(3)} m`);
    lines.push('');
  }
}

if (dipped.length > 0) {
  // A recovered dip is not a penetration -- the landing did happen -- but it
  // is the same mechanism one step short of the defect, so the DEPTH is the
  // thing worth recording. A dip of a few centimetres is the swept solver
  // resolving contact inside the surface tolerance; a dip of metres would mean
  // the sweep is missing the crossing and the landing search is recovering it.
  lines.push('RECOVERED DIPS (landed, but went below the surface first)');
  lines.push('');
  for (const result of dipped) {
    const p = result.penetration;
    if (p === null) {
      continue;
    }
    lines.push(`  ${result.label}`);
    lines.push(
      `    height above road  ${p.before.heightAboveSurface?.toFixed(3)} m  ->  ${p.after.heightAboveSurface?.toFixed(
        3,
      )} m`,
    );
    lines.push(`    deepest dip        ${p.maximumDepthMetres.toFixed(3)} m below the surface`);
    lines.push(
      `    landing tolerance  ${DEFAULT_CONFIG.movement.landingToleranceMetres.toFixed(3)} m`,
    );
    // The decks of a vertical-stack formation are different STATIONS of the
    // same section, so the section index cannot tell a deck change from a
    // penetration. The station can: a jump of tens of metres between one step
    // and the next means the query found a different pass of the road, and a
    // negative height against that different pass is not a penetration of the
    // surface the character took off from.
    const beforeStation = p.before.surfaceStation;
    const afterStation = p.after.surfaceStation;
    const stationJump =
      beforeStation === null || afterStation === null
        ? null
        : Math.abs(afterStation - beforeStation);
    lines.push(
      `    nearest surface    section ${p.before.surfaceSectionIndex} station ${beforeStation?.toFixed(
        1,
      )} m  ->  section ${p.after.surfaceSectionIndex} station ${afterStation?.toFixed(1)} m`,
    );
    lines.push(
      `    station jump       ${stationJump === null ? 'n/a' : `${stationJump.toFixed(1)} m`}${
        stationJump !== null && stationJump > 20
          ? '  (a DIFFERENT pass of the road, not the takeoff surface)'
          : '  (the same stretch of road)'
      }`,
    );
    lines.push(
      `    step displacement  vertical ${p.verticalStepMetres.toFixed(
        3,
      )} m, horizontal ${p.horizontalStepMetres.toFixed(3)} m`,
    );
    lines.push('');
  }
}

lines.push('All runs');
lines.push('');
lines.push(
  '  site                                              speed  takeoff    path  station    apex  flight  outcome',
);
for (const result of results) {
  lines.push(
    `  ${result.label.padEnd(50)} ${String(result.targetSpeedMetresPerSecond).padStart(
      5,
    )} ${result.takeoffSpeedMetresPerSecond.toFixed(1).padStart(8)} ${result.flightPathMetres
      .toFixed(1)
      .padStart(7)} ${result.stationDeltaMetres.toFixed(1).padStart(8)} ${result.apexMetres
      .toFixed(2)
      .padStart(7)} ${result.flightSeconds.toFixed(2).padStart(6)}s  ${result.outcome}`,
  );
}
lines.push('');

// Range against takeoff speed, which is section 13's question about whether
// jumps get worse at speed.
lines.push('Range by speed, on the straightaway site (section 13)');
lines.push('');
lines.push('  speed   takeoff     path  station   apex   flight  outcome');
for (const result of results.filter((r) => r.label.startsWith('straightaway @'))) {
  lines.push(
    `  ${String(result.targetSpeedMetresPerSecond).padStart(5)} ${result.takeoffSpeedMetresPerSecond
      .toFixed(1)
      .padStart(9)} ${result.flightPathMetres.toFixed(1).padStart(8)} ${result.stationDeltaMetres
      .toFixed(1)
      .padStart(8)} ${result.apexMetres.toFixed(2).padStart(6)} ${result.flightSeconds
      .toFixed(2)
      .padStart(7)}s  ${result.outcome}`,
  );
}

const text = `${lines.join('\n')}\n`;
console.log(text);
const outputPath = resolve(process.cwd(), 'docs/evidence/collision-probe.txt');
mkdirSync(dirname(outputPath), { recursive: true });
writeFileSync(outputPath, text, 'utf8');
console.log(`written: ${outputPath}`);

if (penetrations.length > 0) {
  console.error(`\nREPRODUCED: ${penetrations.length} penetrations of a valid road surface.`);
}
