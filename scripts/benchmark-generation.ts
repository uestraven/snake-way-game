/**
 * Measures chunk generation cost, which bounds how fast the player can travel
 * before chunk streaming becomes the limiting factor.
 *
 * Run with:  npm run report:generation
 * Output:    stdout, and docs/evidence/generation-benchmark.txt
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DEFAULT_CONFIG, DEFAULT_WORLD_SEED } from '../src/config/GameConfig.js';
import { Route } from '../src/world/Route.js';

function timeChunkBuilds(sampleSpacingMetres: number, chunkLengthMetres: number, count: number) {
  const config = { ...DEFAULT_CONFIG.route, sampleSpacingMetres, chunkLengthMetres };
  const route = new Route(DEFAULT_WORLD_SEED, { ...config, chunkCacheSize: 1 });
  // Warm up the JIT.
  for (let i = 0; i < 20; i += 1) {
    route.getChunk(900_000 + i);
  }
  const start = performance.now();
  for (let i = 0; i < count; i += 1) {
    route.getChunk(i * 7 + 1000);
  }
  const elapsed = performance.now() - start;
  return { perChunkMs: elapsed / count, totalMs: elapsed };
}

const lines: string[] = [];
lines.push('SNAKE WAY — CHUNK GENERATION BENCHMARK');
lines.push(`node ${process.version}`);
lines.push('');
lines.push('chunk len(m)  sample(m)  samples/chunk   ms/chunk   chunks/s   max speed (m/s)');

for (const chunkLengthMetres of [500, 2000, 8000]) {
  for (const sampleSpacingMetres of [1, 2, 5]) {
    const samples = chunkLengthMetres / sampleSpacingMetres + 1;
    const { perChunkMs } = timeChunkBuilds(sampleSpacingMetres, chunkLengthMetres, 300);
    const chunksPerSecond = 1000 / perChunkMs;
    // If the generator may use at most 10% of a 60 Hz frame budget (1.67 ms)
    // the sustainable travel speed is that many chunk lengths per second.
    const budgetMsPerFrame = (1000 / 60) * 0.1;
    const chunksPerFrame = budgetMsPerFrame / perChunkMs;
    const maxSpeed = chunksPerFrame * chunkLengthMetres * 60;
    lines.push(
      [
        String(chunkLengthMetres).padStart(12),
        String(sampleSpacingMetres).padStart(10),
        String(samples).padStart(14),
        perChunkMs.toFixed(3).padStart(11),
        chunksPerSecond.toFixed(0).padStart(10),
        maxSpeed.toExponential(2).padStart(17),
      ].join(' '),
    );
  }
}

lines.push('');
lines.push('"max speed" is the travel speed at which chunk generation would consume 10% of a');
lines.push('60 Hz frame budget, assuming one new chunk is needed per chunk length travelled.');

const text = `${lines.join('\n')}\n`;
console.log(text);
const outputPath = resolve(process.cwd(), 'docs/evidence/generation-benchmark.txt');
mkdirSync(dirname(outputPath), { recursive: true });
writeFileSync(outputPath, text, 'utf8');
console.log(`written: ${outputPath}`);
