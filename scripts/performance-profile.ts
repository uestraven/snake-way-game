/**
 * M1.1 section 16 — sustained runtime performance.
 *
 * Run with:  npm run report:performance
 * Output:    stdout, and docs/evidence/performance-profile.txt
 *
 * This closes M1's AC13, which was PARTIAL because sustained movement at the
 * speed cap had never been profiled. It profiles SIMULATION cost only, with
 * the competent test controller holding the road, and it is explicit about
 * what that does and does not prove:
 *
 *  - it measures the simulation: physics, substepping, collision queries,
 *    chunk generation and the floating origin;
 *  - it does NOT measure rendering. There is no GPU here. Section 16 says not
 *    to present software-rendered browser numbers as proof of real hardware
 *    performance, and the same applies more strongly to a headless run with no
 *    renderer at all. Render cost is a human-validation item and the
 *    instructions for measuring it are in the M1.1 playtest guide.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { cloneConfig, DEFAULT_CONFIG, DEFAULT_WORLD_SEED } from '../src/config/GameConfig.js';
import { Simulation } from '../src/core/Simulation.js';
import { driveAlongRoad, isTrackingWell } from '../src/devtools/TestController.js';
import { hashSeedString } from '../src/core/Rng.js';
import {
  formationForCell,
  FORMATION_CATEGORY,
  FORMATION_CELL_LENGTH_METRES,
  type FormationCategory,
} from '../src/world/Formations.js';

const FIXED_STEP_SECONDS = 1 / 60;
const seedWord = hashSeedString(DEFAULT_WORLD_SEED);
const route = DEFAULT_CONFIG.route;

interface RunResult {
  readonly label: string;
  readonly targetSpeed: number;
  readonly steps: number;
  readonly simulatedSeconds: number;
  readonly distanceMetres: number;
  readonly meanStepMicros: number;
  readonly p50Micros: number;
  readonly p99Micros: number;
  readonly worstMicros: number;
  /** Steps whose cost exceeds a 60 Hz budget (16.67 ms). */
  readonly overBudgetSteps: number;
  readonly meanSubsteps: number;
  readonly maxSubsteps: number;
  readonly rebases: number;
  readonly chunksBuilt: number;
  readonly trackingFailures: number;
  readonly falls: number;
  readonly categoriesVisited: readonly FormationCategory[];
  readonly heapUsedMegabytes: number;
}

function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) {
    return 0;
  }
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0;
}

function profile(options: {
  readonly label: string;
  readonly targetSpeed: number;
  readonly simulatedSeconds: number;
  readonly startStationMetres: number;
}): RunResult {
  const base = cloneConfig(DEFAULT_CONFIG);
  // The run speed is set directly and progression disabled, so the whole run
  // happens at the speed being profiled rather than ramping toward it.
  const config = {
    ...base,
    movement: { ...base.movement, runSpeedMetresPerSecond: options.targetSpeed },
    progression: { ...base.progression, enabled: false },
  };
  const simulation = new Simulation(DEFAULT_WORLD_SEED, config);
  simulation.devJumpToStation(options.startStationMetres);

  const steps = Math.round(options.simulatedSeconds / FIXED_STEP_SECONDS);
  const stepMicros: number[] = [];
  let substepTotal = 0;
  let maxSubsteps = 0;
  let trackingFailures = 0;
  let overBudget = 0;
  const categories = new Set<FormationCategory>();
  const startStation = simulation.state.player.stationMetres;

  // Warm up: the first steps pay for chunk generation and JIT, and reporting
  // them as steady-state cost would overstate it.
  for (let i = 0; i < 120; i += 1) {
    simulation.setInput(driveAlongRoad(simulation.state, { run: true }));
    simulation.step(FIXED_STEP_SECONDS);
  }

  for (let i = 0; i < steps; i += 1) {
    simulation.setInput(driveAlongRoad(simulation.state, { run: true }));
    const began = performance.now();
    simulation.step(FIXED_STEP_SECONDS);
    const micros = (performance.now() - began) * 1000;
    stepMicros.push(micros);
    if (micros > 16_667) {
      overBudget += 1;
    }
    substepTotal += simulation.lastSubstepCount;
    maxSubsteps = Math.max(maxSubsteps, simulation.lastSubstepCount);
    if (!isTrackingWell(simulation.state, route.roadWidthMetres / 2)) {
      trackingFailures += 1;
    }
    const cell = Math.floor(simulation.state.player.stationMetres / FORMATION_CELL_LENGTH_METRES);
    categories.add(FORMATION_CATEGORY[formationForCell(seedWord, cell, route).type]);
  }

  return {
    label: options.label,
    targetSpeed: options.targetSpeed,
    steps,
    simulatedSeconds: options.simulatedSeconds,
    distanceMetres: simulation.state.player.stationMetres - startStation,
    meanStepMicros: stepMicros.reduce((a, b) => a + b, 0) / Math.max(1, stepMicros.length),
    p50Micros: percentile(stepMicros, 0.5),
    p99Micros: percentile(stepMicros, 0.99),
    worstMicros: Math.max(...stepMicros),
    overBudgetSteps: overBudget,
    meanSubsteps: substepTotal / Math.max(1, steps),
    maxSubsteps,
    rebases: simulation.floatingOrigin.rebaseCount,
    chunksBuilt: simulation.route.builtChunkCount,
    trackingFailures,
    falls: simulation.state.fallCount,
    categoriesVisited: [...categories],
    heapUsedMegabytes: process.memoryUsage().heapUsed / (1024 * 1024),
  };
}

/** The first station in a category, so a run starts where it is meant to. */
function stationInCategory(category: FormationCategory, fromCell = 2): number {
  for (let cell = fromCell; cell < fromCell + 4_000; cell += 1) {
    const formation = formationForCell(seedWord, cell, route);
    if (FORMATION_CATEGORY[formation.type] === category) {
      return formation.startStationMetres + FORMATION_CELL_LENGTH_METRES * 0.1;
    }
  }
  return 60_000;
}

const straightStart = stationInCategory('straightaway');
const tightStart = stationInCategory('tight');

const runs: RunResult[] = [];
// High speed is profiled where high speed is MEANT to be used. The first
// version of this script started every run at station 60,000, which happens to
// be tight terrain: the controller lost the road at 250 and 500 m/s, the
// character reset, and the "distance travelled" came out negative. Those
// numbers measured a crash, not sustained travel.
for (const speed of [100, 250, 500] as const) {
  runs.push(
    profile({
      label: `${speed} m/s, 60 s, on a straightaway`,
      targetSpeed: speed,
      simulatedSeconds: 60,
      startStationMetres: straightStart,
    }),
  );
}

// The extended stress run section 16 asks for: long enough to cross several
// formation categories, at the cap.
runs.push(
  profile({
    label: '500 m/s, 600 s, extended stress run across formations',
    targetSpeed: 500,
    simulatedSeconds: 600,
    startStationMetres: straightStart,
  }),
);

// And the limit, stated rather than avoided: the same speed in terrain it is
// not for.
runs.push(
  profile({
    label: '500 m/s, 60 s, in TIGHT terrain (expected to fail)',
    targetSpeed: 500,
    simulatedSeconds: 60,
    startStationMetres: tightStart,
  }),
);
runs.push(
  profile({
    label: '100 m/s, 60 s, in TIGHT terrain',
    targetSpeed: 100,
    simulatedSeconds: 60,
    startStationMetres: tightStart,
  }),
);

const lines: string[] = [];
lines.push('SNAKE WAY — SUSTAINED SIMULATION PERFORMANCE (M1.1 section 16)');
lines.push('generated by scripts/performance-profile.ts');
lines.push(`node ${process.version}`);
// The seed decides the terrain each run crosses, so a profile is only readable
// against the world it was measured in.
lines.push(`world seed            ${DEFAULT_WORLD_SEED}`);
lines.push('');
lines.push('WHAT THIS MEASURES: the simulation only -- physics, substepping, collision');
lines.push('queries, chunk generation and the floating origin -- driven by the competent');
lines.push('test controller so the character stays on the road.');
lines.push('');
lines.push('WHAT IT DOES NOT MEASURE: rendering. There is no GPU in this process. Section 16');
lines.push('forbids presenting software-rendered browser numbers as hardware proof, and a');
lines.push("headless run with no renderer at all is weaker still. Frame-rate on the owner's");
lines.push('machine is a human-validation item; the instructions are in the M1.1 playtest');
lines.push('guide.');
lines.push('');
lines.push('The 60 Hz budget for one simulation step is 16,667 microseconds. Simulation and');
lines.push('rendering share that budget in the real game, so the simulation using a small');
lines.push('fraction of it is the thing to look for.');
lines.push('');

for (const run of runs) {
  lines.push(`=== ${run.label} ===`);
  const valid = run.falls === 0;
  lines.push(
    `  travelled              ${
      valid
        ? `${(run.distanceMetres / 1000).toFixed(1)} km`
        : 'n/a (the attempt reset, so the station difference is meaningless)'
    } in ${run.simulatedSeconds} s of simulated time (${run.steps.toLocaleString('en-US')} steps)`,
  );
  lines.push(
    `  VALID AS SUSTAINED?    ${
      valid ? 'yes' : 'NO -- the character fell, so this is not a measurement of sustained travel'
    }`,
  );
  lines.push(
    `  step cost              mean ${run.meanStepMicros.toFixed(1)} us, p50 ${run.p50Micros.toFixed(
      1,
    )} us, p99 ${run.p99Micros.toFixed(1)} us, worst ${run.worstMicros.toFixed(1)} us`,
  );
  lines.push(
    `  share of the budget    ${((run.meanStepMicros / 16_667) * 100).toFixed(
      2,
    )}% mean, ${((run.p99Micros / 16_667) * 100).toFixed(2)}% at p99`,
  );
  lines.push(`  steps over budget      ${run.overBudgetSteps}`);
  lines.push(
    `  substeps               mean ${run.meanSubsteps.toFixed(2)}, max ${run.maxSubsteps}`,
  );
  lines.push(`  origin rebases         ${run.rebases}`);
  lines.push(`  chunks built           ${run.chunksBuilt.toLocaleString('en-US')}`);
  lines.push(
    `  chunk build rate       ${(run.chunksBuilt / run.simulatedSeconds).toFixed(2)} per simulated second`,
  );
  lines.push(`  heap after the run     ${run.heapUsedMegabytes.toFixed(1)} MB`);
  lines.push(
    `  controller tracking    ${run.trackingFailures} steps outside 80% of the half-width, ${run.falls} falls`,
  );
  lines.push(`  terrain crossed        ${run.categoriesVisited.join(', ')}`);
  lines.push('');
}

lines.push('Reading this');
lines.push('  Substep count is the thing that scales with speed: the budget bounds each');
lines.push('  substep to 1.5 m of displacement, so 500 m/s needs six substeps where 100 m/s');
lines.push('  needs two. Collision queries scale with it, and the swept landing test added');
lines.push('  in M1.1 doubles the surface queries per airborne substep -- which is why the');
lines.push('  airborne cost matters more than it used to.');
lines.push('  A fall or a tracking failure invalidates a run as a measurement of SUSTAINED');
lines.push('  travel, which is why both are reported rather than filtered out.');

const text = `${lines.join('\n')}\n`;
console.log(text);
const outputPath = resolve(process.cwd(), 'docs/evidence/performance-profile.txt');
mkdirSync(dirname(outputPath), { recursive: true });
writeFileSync(outputPath, text, 'utf8');
console.log(`written: ${outputPath}`);
