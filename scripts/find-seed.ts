/**
 * Deterministic search for a default world seed whose opening kilometres
 * contain every geometry feature M0-E has to demonstrate.
 *
 * Run with:  npm run find:seed
 *
 * The search itself is deterministic: candidates are `snake-way-NNNN` for
 * NNNN = 0001.. in order, so re-running it reproduces the same answer.
 */

import { DEFAULT_CONFIG } from '../src/config/GameConfig.js';
import {
  analyseRouteFeatures,
  checkM0FeatureRequirements,
} from '../src/devtools/RouteFeatureAnalysis.js';
import { Route } from '../src/world/Route.js';

const DEMONSTRATION_SPAN_METRES = 6000;
const MAX_CANDIDATES = 400;

let found: string | null = null;

for (let candidate = 1; candidate <= MAX_CANDIDATES; candidate += 1) {
  const seed = `snake-way-${String(candidate).padStart(4, '0')}`;
  const route = new Route(seed, DEFAULT_CONFIG.route);
  const summary = analyseRouteFeatures(route, 0, DEMONSTRATION_SPAN_METRES);
  const result = checkM0FeatureRequirements(summary);
  if (result.satisfied) {
    found = seed;
    console.log(`MATCH  ${seed}`);
    console.log(`  longest straight      ${summary.longestStraightMetres.toFixed(0)} m`);
    console.log(`  longest left curve    ${summary.longestLeftCurveMetres.toFixed(0)} m`);
    console.log(`  longest right curve   ${summary.longestRightCurveMetres.toFixed(0)} m`);
    console.log(`  curve alternations    ${summary.curveAlternations}`);
    console.log(`  tightest radius       ${summary.tightestRadiusMetres.toFixed(1)} m`);
    console.log(`  max grade             ${(summary.maxAbsoluteGrade * 100).toFixed(2)} %`);
    console.log(`  longest grade run     ${summary.longestGradeRunMetres.toFixed(0)} m`);
    break;
  }
  if (candidate <= 12) {
    console.log(`reject ${seed}: ${result.missing.join('; ')}`);
  }
}

if (found === null) {
  console.error(`No seed among the first ${MAX_CANDIDATES} candidates satisfied the requirements.`);
  process.exitCode = 1;
}
