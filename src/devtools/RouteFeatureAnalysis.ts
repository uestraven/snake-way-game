/**
 * Measures which geometry features actually appear on a stretch of route.
 *
 * M0-E requires the prototype to demonstrate straights, sweeping curves,
 * alternating left/right curves, at least one tighter curve and at least one
 * elevation change. Rather than hand-authoring a scripted opening (which would
 * not be procedural) the default world seed was chosen by searching for a seed
 * whose opening kilometres contain all of them. This module is both the search
 * criterion and the test assertion, so the claim is checked rather than
 * asserted.
 */

import type { Route } from '../world/Route.js';

export interface FeatureThresholds {
  /** A straight is |curvature| below this. */
  readonly straightMaxCurvature: number;
  /** A sweeping curve is |curvature| above this. */
  readonly curveMinCurvature: number;
  /** A tight curve has radius at or below this. */
  readonly tightRadiusMetres: number;
  /** An elevation change has |grade| above this. */
  readonly gradeMin: number;
  /** Minimum contiguous length for a straight to count. */
  readonly minStraightMetres: number;
  /** Minimum contiguous length for a curve to count. */
  readonly minCurveMetres: number;
  /** Minimum contiguous length for an elevation change to count. */
  readonly minGradeRunMetres: number;
}

export const DEFAULT_FEATURE_THRESHOLDS: FeatureThresholds = {
  straightMaxCurvature: 1 / 2000,
  curveMinCurvature: 1 / 600,
  tightRadiusMetres: 220,
  gradeMin: 0.02,
  minStraightMetres: 200,
  minCurveMetres: 120,
  minGradeRunMetres: 100,
};

export interface RouteFeatureSummary {
  readonly fromStationMetres: number;
  readonly toStationMetres: number;
  readonly longestStraightMetres: number;
  readonly longestLeftCurveMetres: number;
  readonly longestRightCurveMetres: number;
  readonly tightestRadiusMetres: number;
  readonly maxAbsoluteGrade: number;
  readonly longestGradeRunMetres: number;
  /** Number of left<->right curve alternations. */
  readonly curveAlternations: number;
}

export function analyseRouteFeatures(
  route: Route,
  fromStationMetres: number,
  toStationMetres: number,
  sampleStepMetres = 2,
  thresholds: FeatureThresholds = DEFAULT_FEATURE_THRESHOLDS,
): RouteFeatureSummary {
  let longestStraight = 0;
  let longestLeft = 0;
  let longestRight = 0;
  let tightestRadius = Number.POSITIVE_INFINITY;
  let maxGrade = 0;
  let longestGradeRun = 0;
  let alternations = 0;

  let straightRun = 0;
  let leftRun = 0;
  let rightRun = 0;
  let gradeRun = 0;
  let lastCountedCurveSign = 0;

  for (let s = fromStationMetres; s <= toStationMetres; s += sampleStepMetres) {
    const sample = route.sampleAtStation(s, route.chunkIndexForStation(s));
    const curvature = sample.curvaturePerMetre;
    const grade = Math.abs(Math.tan(sample.pitchRadians));
    const absCurvature = Math.abs(curvature);

    if (absCurvature > 0) {
      tightestRadius = Math.min(tightestRadius, 1 / absCurvature);
    }
    maxGrade = Math.max(maxGrade, grade);

    if (absCurvature <= thresholds.straightMaxCurvature) {
      straightRun += sampleStepMetres;
      longestStraight = Math.max(longestStraight, straightRun);
    } else {
      straightRun = 0;
    }

    if (curvature >= thresholds.curveMinCurvature) {
      leftRun += sampleStepMetres;
      longestLeft = Math.max(longestLeft, leftRun);
      if (leftRun >= thresholds.minCurveMetres && lastCountedCurveSign !== 1) {
        if (lastCountedCurveSign !== 0) {
          alternations += 1;
        }
        lastCountedCurveSign = 1;
      }
    } else {
      leftRun = 0;
    }

    if (curvature <= -thresholds.curveMinCurvature) {
      rightRun += sampleStepMetres;
      longestRight = Math.max(longestRight, rightRun);
      if (rightRun >= thresholds.minCurveMetres && lastCountedCurveSign !== -1) {
        if (lastCountedCurveSign !== 0) {
          alternations += 1;
        }
        lastCountedCurveSign = -1;
      }
    } else {
      rightRun = 0;
    }

    if (grade >= thresholds.gradeMin) {
      gradeRun += sampleStepMetres;
      longestGradeRun = Math.max(longestGradeRun, gradeRun);
    } else {
      gradeRun = 0;
    }
  }

  return {
    fromStationMetres,
    toStationMetres,
    longestStraightMetres: longestStraight,
    longestLeftCurveMetres: longestLeft,
    longestRightCurveMetres: longestRight,
    tightestRadiusMetres: tightestRadius,
    maxAbsoluteGrade: maxGrade,
    longestGradeRunMetres: longestGradeRun,
    curveAlternations: alternations,
  };
}

export interface FeatureRequirementResult {
  readonly satisfied: boolean;
  readonly missing: readonly string[];
}

/** Checks a summary against the M0-E demonstration requirements. */
export function checkM0FeatureRequirements(
  summary: RouteFeatureSummary,
  thresholds: FeatureThresholds = DEFAULT_FEATURE_THRESHOLDS,
): FeatureRequirementResult {
  const missing: string[] = [];
  if (summary.longestStraightMetres < thresholds.minStraightMetres) {
    missing.push(
      `straight >= ${thresholds.minStraightMetres} m (got ${summary.longestStraightMetres.toFixed(0)} m)`,
    );
  }
  if (summary.longestLeftCurveMetres < thresholds.minCurveMetres) {
    missing.push(
      `left curve >= ${thresholds.minCurveMetres} m (got ${summary.longestLeftCurveMetres.toFixed(0)} m)`,
    );
  }
  if (summary.longestRightCurveMetres < thresholds.minCurveMetres) {
    missing.push(
      `right curve >= ${thresholds.minCurveMetres} m (got ${summary.longestRightCurveMetres.toFixed(0)} m)`,
    );
  }
  if (summary.curveAlternations < 1) {
    missing.push('at least one left/right alternation');
  }
  if (summary.tightestRadiusMetres > thresholds.tightRadiusMetres) {
    missing.push(
      `tight curve radius <= ${thresholds.tightRadiusMetres} m (got ${summary.tightestRadiusMetres.toFixed(0)} m)`,
    );
  }
  if (summary.longestGradeRunMetres < thresholds.minGradeRunMetres) {
    missing.push(
      `elevation change run >= ${thresholds.minGradeRunMetres} m at grade >= ${thresholds.gradeMin} (got ${summary.longestGradeRunMetres.toFixed(0)} m)`,
    );
  }
  return { satisfied: missing.length === 0, missing };
}
