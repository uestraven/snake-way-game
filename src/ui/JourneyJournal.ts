/**
 * The journey journal (M1.3 section 20).
 *
 * Existing authoritative statistics, formatted. Nothing is invented: section
 * 20 forbids fabricating history that was not recorded, and forbids
 * achievements, rankings, unlockables and rewards. So this is a table, and a
 * deliberately plain one.
 *
 * The one derived figure is active playtime, computed as `ticks * fixedStep`.
 * That is SIMULATED time, which is the honest measure for this game: the loop
 * discards pending time rather than catching up, so a tab left open overnight
 * contributes nothing, and a player cannot accumulate playtime by not playing.
 * Wall-clock timestamps appear only as "last saved", which is metadata.
 */

import { ROUTE_LENGTH_METRES } from '../config/GameConfig.js';
import type { AttemptHistoryEntry, SaveRecord } from '../persistence/SaveSchema.js';

/** Fixed-step duration, for turning ticks into seconds. */
const FIXED_STEP_SECONDS = 1 / 60;

function formatDuration(seconds: number): string {
  if (seconds < 60) {
    return `${seconds.toFixed(0)} s`;
  }
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (hours === 0) {
    return `${minutes} min`;
  }
  return `${hours} h ${minutes.toString().padStart(2, '0')} min`;
}

function formatKilometres(metres: number, digits = 3): string {
  return `${(metres / 1000).toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })} km`;
}

function formatTimestamp(iso: string): string {
  if (iso.length === 0) {
    return 'never';
  }
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
}

export interface JournalRow {
  readonly label: string;
  readonly value: string;
}

export interface JournalSections {
  readonly currentJourney: readonly JournalRow[];
  readonly lifetime: readonly JournalRow[];
  readonly attempts: readonly AttemptHistoryEntry[];
}

/**
 * Builds the journal's contents from a save record and its history.
 *
 * Pure, and separate from the rendering, so the figures can be asserted in a
 * unit test without a DOM. That matters more than it sounds: the journal is
 * the place where a wrong unit or a mislabelled field is most visible to the
 * owner and least visible to a test.
 */
export function buildJournal(
  record: SaveRecord,
  history: readonly AttemptHistoryEntry[],
): JournalSections {
  const station = record.player.stationMetres;
  const remaining = Math.max(0, ROUTE_LENGTH_METRES - station);
  const attemptTicks = Math.max(0, record.statistics.totalTicks - record.attempt.startTick);

  return {
    currentJourney: [
      { label: 'route position', value: formatKilometres(station) },
      { label: 'remaining', value: formatKilometres(remaining, 0) },
      {
        label: 'completed',
        value: `${((station / ROUTE_LENGTH_METRES) * 100).toExponential(3)} %`,
      },
      { label: 'attempt', value: `#${record.attempt.attemptNumber}` },
      {
        label: 'this attempt, active',
        value: formatDuration(attemptTicks * FIXED_STEP_SECONDS),
      },
      {
        label: 'this attempt, travelled',
        value: formatKilometres(record.distances.actualMovementMetres),
      },
      {
        label: 'bypassed by shortcuts',
        value: formatKilometres(record.distances.bypassedForwardMetres, 3),
      },
      { label: 'stamina', value: record.player.staminaUnits.toFixed(1) },
    ],
    lifetime: [
      {
        label: 'running experience',
        value: formatKilometres(record.progression.experienceMetres),
      },
      {
        label: 'lifetime running',
        value: formatKilometres(record.distances.lifetimeRunningMetres),
      },
      {
        label: 'total active time',
        value: formatDuration(record.statistics.totalTicks * FIXED_STEP_SECONDS),
      },
      {
        label: 'furthest reached',
        value: formatKilometres(record.statistics.lifetimeFurthestRoutePositionMetres),
      },
      { label: 'failed attempts', value: String(record.statistics.fallCount) },
      { label: 'successful landings', value: String(record.distances.successfulLandings) },
      { label: 'cross-section jumps', value: String(record.distances.crossSectionJumps) },
      { label: 'failed jumps', value: String(record.distances.failedJumps) },
      {
        label: 'powered flight',
        value: `${formatKilometres(record.distances.poweredFlightMetres)} in ${record.distances.flightActivations} activations`,
      },
      { label: 'flight recoveries', value: String(record.distances.flightRecoveries) },
      { label: 'last saved', value: formatTimestamp(record.metadata.savedAtIso) },
    ],
    attempts: history,
  };
}

/** Renders the journal into a container. Replaces whatever was there. */
export function renderJournal(container: HTMLElement, sections: JournalSections): void {
  container.textContent = '';

  const table = (title: string, rows: readonly JournalRow[], testid: string): HTMLElement => {
    const wrapper = document.createElement('div');
    wrapper.className = 'journal-section';
    wrapper.dataset.testid = testid;
    const heading = document.createElement('h3');
    heading.textContent = title;
    wrapper.appendChild(heading);
    for (const row of rows) {
      const line = document.createElement('div');
      line.className = 'journal-row';
      const label = document.createElement('span');
      label.className = 'journal-label';
      label.textContent = row.label;
      const value = document.createElement('span');
      value.className = 'journal-value';
      value.textContent = row.value;
      line.append(label, value);
      wrapper.appendChild(line);
    }
    return wrapper;
  };

  container.appendChild(table('This journey', sections.currentJourney, 'journal-current'));
  container.appendChild(table('Lifetime', sections.lifetime, 'journal-lifetime'));

  const attempts = document.createElement('div');
  attempts.className = 'journal-section';
  attempts.dataset.testid = 'journal-attempts';
  const heading = document.createElement('h3');
  heading.textContent = 'Failed attempts';
  attempts.appendChild(heading);
  if (sections.attempts.length === 0) {
    const none = document.createElement('p');
    none.className = 'journal-empty';
    // Stated positively: an empty history is a fact about the journey, not a
    // missing feature.
    none.textContent = 'None yet. Every attempt so far is still running or still saved.';
    attempts.appendChild(none);
  } else {
    for (const entry of sections.attempts) {
      const line = document.createElement('div');
      line.className = 'journal-row';
      const label = document.createElement('span');
      label.className = 'journal-label';
      label.textContent = `#${entry.attemptNumber}`;
      const value = document.createElement('span');
      value.className = 'journal-value';
      value.textContent =
        `reached ${formatKilometres(entry.furthestRoutePositionMetres, 1)} · ` +
        `${formatDuration(entry.ticks * FIXED_STEP_SECONDS)} · ` +
        `${entry.failureReason === 'fell-below-boundary' ? 'fell from the road' : entry.failureReason} ` +
        `at ${formatKilometres(entry.failureRoutePositionMetres, 1)} · ` +
        formatTimestamp(entry.endedAtIso);
      line.append(label, value);
      attempts.appendChild(line);
    }
  }
  container.appendChild(attempts);
}
