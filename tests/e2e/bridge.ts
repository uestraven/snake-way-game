/**
 * Shared access to the prototype's read-only debug bridge (`window.__snakeWay`).
 */

import type { Page } from '@playwright/test';

export interface Snapshot {
  tick: number;
  paused: boolean;
  movementState: string;
  speedMetresPerSecond: number;
  stationMetres: number;
  lateralMetres: number;
  heightMetres: number;
  grounded: boolean;
  routePositionMetres: number;
  actualMovementMetres: number;
  lifetimeRunningMetres: number;
  furthestRoutePositionMetres: number;
  attemptNumber: number;
  fallCount: number;
  resetCount: number;
  rebaseCount: number;
  anchorChunkIndex: number;
  totalSteps: number;
  inputClearedCount: number;
  worldSeed: string;
  localPosition: { x: number; y: number; z: number };
  // M0.1 additions.
  substeps: number;
  routeLabel: string;
  routeLengthMetres: number;
  halfWidthMetres: number;
  runSpeedMetresPerSecond: number;
  cameraLookAheadMetres: number;
  cameraFarPlaneMetres: number;
  spriteDirectionCount: number | null;
  // M0.2 additions.
  sectionCount: number;
  sectionIndex: number;
  airborneCartesian: boolean;
  jumpArmed: boolean;
  experienceMetres: number;
  attemptExperienceMetres: number;
  eligibleRunningMetres: number;
  maxRunSpeedMetresPerSecond: number;
  /** M1.1: the player's selected running-speed target; 0 means "use the max". */
  runTargetMetresPerSecond: number;
  /** M1.1: adaptive steering sensitivity at the current speed, 0..1. */
  steeringSensitivity: number;
  successfulLandings: number;
  crossSectionJumps: number;
  failedJumps: number;
  bypassedForwardMetres: number;
  bypassedBackwardMetres: number;
  // M1.2 additions.
  /** Stamina, 0..100 by default. */
  staminaUnits: number;
  /** True while powered flight is active. */
  flying: boolean;
  /** True once the attempt has been finalised as a failure. */
  attemptFailed: boolean;
  poweredFlightMetres: number;
  flightActivations: number;
  flightRecoveries: number;
  /** Absolute road elevation, or null in an authored test world. */
  roadElevationMetres: number | null;
  /** Height above the cloud surface; negative inside it. Null in test worlds. */
  cloudRelativeAltitudeMetres: number | null;
}

declare global {
  interface Window {
    __snakeWay?: {
      snapshot: () => Snapshot;
      isPaused: () => boolean;
      /** M1.2: sets stamina directly, so a test need not run for 16 minutes. */
      setStamina: (units: number) => void;
    };
  }
}

export async function waitForBoot(page: Page): Promise<void> {
  await page.waitForFunction(() => window.__snakeWay !== undefined, undefined, {
    timeout: 30_000,
  });
  await page.waitForFunction(() => (window.__snakeWay?.snapshot().tick ?? -1) >= 0, undefined, {
    timeout: 10_000,
  });
}

export async function snapshot(page: Page): Promise<Snapshot> {
  return page.evaluate(() => {
    const bridge = window.__snakeWay;
    if (bridge === undefined) {
      throw new Error('debug bridge missing');
    }
    return bridge.snapshot();
  });
}

export function collectConsoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') {
      errors.push(message.text());
    }
  });
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
}
