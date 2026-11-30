/**
 * The main menu, the pause menu, and save management (M1.3 §§11, 17, 18, 19).
 *
 * Placeholder styling, as section 19 asks: no production artwork, no branding,
 * monospace text on a dark panel. What is NOT placeholder is the behaviour,
 * because every destructive path in this file is one the brief is specific
 * about:
 *
 *  - **New pilgrimage** must not silently delete a save. It confirms, and it
 *    offers to export first.
 *  - **Import** must not silently replace a save. It validates, summarises,
 *    says plainly when the backup is older and what that costs, and requires
 *    a second confirmation.
 *  - **Save and quit** must not claim success before the transaction commits,
 *    and must not discard the session if the save fails.
 *  - **Continue** appears only when a valid, compatible save exists.
 *
 * Everything here is deliberately plain DOM. The game has no UI framework and
 * this is not the milestone to introduce one.
 */

import { ROUTE_LENGTH_METRES } from '../config/GameConfig.js';
import type { AttemptHistoryEntry, SaveRecord } from '../persistence/SaveSchema.js';
import type { WriteOutcome } from '../persistence/SaveRepository.js';
import { buildJournal, renderJournal } from './JourneyJournal.js';

export interface SaveSummary {
  readonly record: SaveRecord;
  readonly history: readonly AttemptHistoryEntry[];
  /** Null when the save exists but cannot be loaded, with the reason. */
  readonly blockedReason: string | null;
}

export interface StorageReport {
  readonly persistent: boolean | null;
  readonly usageBytes: number | null;
  readonly quotaBytes: number | null;
  readonly available: boolean;
  readonly detail: string;
}

export interface MenuCallbacks {
  readonly onContinue: () => void;
  readonly onNewPilgrimage: () => void;
  readonly onExport: () => void;
  readonly onImport: (file: File) => Promise<void>;
  readonly onDeleteSave: () => Promise<void>;
  readonly onRequestPersistentStorage: () => Promise<boolean>;
  readonly onResume: () => void;
  readonly onSave: () => Promise<WriteOutcome>;
  readonly onSaveAndQuit: () => Promise<WriteOutcome>;
}

function button(label: string, testid: string, onClick: () => void): HTMLButtonElement {
  const element = document.createElement('button');
  element.type = 'button';
  element.textContent = label;
  element.dataset.testid = testid;
  element.addEventListener('click', onClick);
  return element;
}

function formatKilometres(metres: number, digits = 3): string {
  return `${(metres / 1000).toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })} km`;
}

function formatBytes(bytes: number | null): string {
  if (bytes === null) {
    return 'unknown';
  }
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} kB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * A modal panel. One implementation for every screen, because they differ in
 * contents rather than in behaviour.
 */
class Panel {
  readonly root: HTMLElement;
  readonly body: HTMLElement;

  constructor(container: HTMLElement, title: string, testid: string) {
    this.root = document.createElement('div');
    this.root.className = 'menu-overlay';
    this.root.dataset.testid = testid;
    this.root.hidden = true;

    const panel = document.createElement('div');
    panel.className = 'menu-panel';
    const heading = document.createElement('h1');
    heading.textContent = title;
    panel.appendChild(heading);
    this.body = document.createElement('div');
    this.body.className = 'menu-body';
    panel.appendChild(this.body);
    this.root.appendChild(panel);
    container.appendChild(this.root);
  }

  show(): void {
    this.root.hidden = false;
  }

  hide(): void {
    this.root.hidden = true;
  }

  get visible(): boolean {
    return !this.root.hidden;
  }
}

export class GameMenus {
  private readonly callbacks: MenuCallbacks;
  private readonly mainMenu: Panel;
  private readonly pauseMenu: Panel;
  private readonly journal: Panel;
  private readonly saveManagement: Panel;
  private readonly confirm: Panel;
  private summary: SaveSummary | null = null;
  private storage: StorageReport | null = null;
  private pendingImport: { readonly file: File } | null = null;

  constructor(container: HTMLElement, callbacks: MenuCallbacks) {
    this.callbacks = callbacks;
    this.mainMenu = new Panel(container, 'SNAKE WAY', 'main-menu');
    this.pauseMenu = new Panel(container, 'PAUSED', 'pause-menu');
    this.journal = new Panel(container, 'JOURNEY JOURNAL', 'journal-panel');
    this.saveManagement = new Panel(container, 'SAVE MANAGEMENT', 'save-management');
    this.confirm = new Panel(container, 'CONFIRM', 'confirm-panel');
  }

  setSummary(summary: SaveSummary | null): void {
    this.summary = summary;
    if (this.mainMenu.visible) {
      this.renderMainMenu();
    }
  }

  setStorage(report: StorageReport): void {
    this.storage = report;
    if (this.saveManagement.visible) {
      this.renderSaveManagement();
    }
  }

  get anyVisible(): boolean {
    return (
      this.mainMenu.visible ||
      this.pauseMenu.visible ||
      this.journal.visible ||
      this.saveManagement.visible ||
      this.confirm.visible
    );
  }

  // ---- main menu (section 19) ---------------------------------------------

  showMainMenu(): void {
    this.hideAll();
    this.renderMainMenu();
    this.mainMenu.show();
  }

  private renderMainMenu(): void {
    const body = this.mainMenu.body;
    body.textContent = '';

    const summary = this.summary;
    if (summary === null) {
      const none = document.createElement('p');
      none.dataset.testid = 'main-menu-no-save';
      none.textContent = 'No saved pilgrimage. Snake Way is 1,000,000 km long. Start walking.';
      body.appendChild(none);
    } else if (summary.blockedReason !== null) {
      // Section 9: an incompatible or corrupt save is explained and retained,
      // never silently discarded and never silently loaded.
      const blocked = document.createElement('div');
      blocked.className = 'menu-warning';
      blocked.dataset.testid = 'main-menu-blocked';
      blocked.textContent = summary.blockedReason;
      body.appendChild(blocked);
      const hint = document.createElement('p');
      hint.textContent = 'Your save has been kept. You can export it from Manage save.';
      body.appendChild(hint);
    } else {
      const record = summary.record;
      const rows: ReadonlyArray<readonly [string, string]> = [
        ['route position', formatKilometres(record.player.stationMetres)],
        [
          'of Snake Way',
          `${((record.player.stationMetres / ROUTE_LENGTH_METRES) * 100).toExponential(3)} %`,
        ],
        ['lifetime running', formatKilometres(record.distances.lifetimeRunningMetres)],
        ['attempt', `#${record.attempt.attemptNumber}`],
        [
          'last saved',
          record.metadata.savedAtIso.length > 0
            ? new Date(record.metadata.savedAtIso).toLocaleString()
            : 'unknown',
        ],
      ];
      const table = document.createElement('div');
      table.dataset.testid = 'main-menu-summary';
      for (const [label, value] of rows) {
        const row = document.createElement('div');
        row.className = 'journal-row';
        const left = document.createElement('span');
        left.className = 'journal-label';
        left.textContent = label;
        const right = document.createElement('span');
        right.className = 'journal-value';
        right.textContent = value;
        row.append(left, right);
        table.appendChild(row);
      }
      body.appendChild(table);
    }

    const actions = document.createElement('div');
    actions.className = 'menu-actions';
    const canContinue = summary !== null && summary.blockedReason === null;
    if (canContinue) {
      actions.appendChild(
        button('Continue journey', 'menu-continue', () => {
          this.hideAll();
          this.callbacks.onContinue();
        }),
      );
    }
    actions.appendChild(
      button('New pilgrimage', 'menu-new', () => {
        if (summary === null) {
          this.callbacks.onNewPilgrimage();
          this.hideAll();
          return;
        }
        // Section 19: must not silently delete, must confirm, and must offer
        // an export first.
        this.askConfirm({
          testid: 'confirm-new-pilgrimage',
          heading: 'Replace your pilgrimage?',
          lines: [
            `You have a saved journey at ${formatKilometres(summary.record.player.stationMetres)} ` +
              `with ${formatKilometres(summary.record.progression.experienceMetres)} of running experience.`,
            'Starting a new pilgrimage replaces it. This cannot be undone.',
            'Export it first if you might want it back.',
          ],
          extraLabel: 'Export first',
          onExtra: () => this.callbacks.onExport(),
          confirmLabel: 'Replace my pilgrimage',
          onConfirm: () => {
            this.callbacks.onNewPilgrimage();
            this.hideAll();
          },
        });
      }),
    );
    actions.appendChild(
      button('Journey journal', 'menu-journal', () => this.showJournal(() => this.showMainMenu())),
    );
    actions.appendChild(
      button('Manage save', 'menu-manage', () =>
        this.showSaveManagement(() => this.showMainMenu()),
      ),
    );
    body.appendChild(actions);

    if (this.storage !== null && !this.storage.available) {
      // Section 18: the player must be told when persistent saving is
      // unavailable, and an unsaved session must never be presented as
      // persistent.
      const warning = document.createElement('div');
      warning.className = 'menu-warning';
      warning.dataset.testid = 'storage-unavailable';
      warning.textContent =
        `Saving is unavailable in this browser (${this.storage.detail}). ` +
        'Any progress this session will be lost when you close the page.';
      body.appendChild(warning);
    }
  }

  // ---- pause menu (section 11) --------------------------------------------

  showPauseMenu(): void {
    this.hideAll();
    const body = this.pauseMenu.body;
    body.textContent = '';

    const note = document.createElement('p');
    note.textContent = 'No progress accrues while paused.';
    body.appendChild(note);

    const status = document.createElement('div');
    status.className = 'menu-status';
    status.dataset.testid = 'pause-save-status';
    body.appendChild(status);

    const actions = document.createElement('div');
    actions.className = 'menu-actions';
    actions.appendChild(
      button('Resume', 'pause-resume', () => {
        this.hideAll();
        this.callbacks.onResume();
      }),
    );
    actions.appendChild(
      button('Save', 'pause-save', () => {
        status.textContent = 'saving…';
        void this.callbacks.onSave().then((outcome) => {
          status.textContent = outcome.committed
            ? 'Saved.'
            : `Save failed: ${outcome.rejection} — ${outcome.detail}`;
          status.dataset.outcome = outcome.committed ? 'saved' : 'failed';
        });
      }),
    );
    actions.appendChild(
      button('Save and quit', 'pause-save-quit', () => {
        status.textContent = 'saving…';
        void this.callbacks.onSaveAndQuit().then((outcome) => {
          if (outcome.committed) {
            this.showMainMenu();
            return;
          }
          // Section 11: if saving fails, say so, and do NOT discard the
          // session. The player stays in the pause menu with their journey
          // intact and can retry.
          status.textContent =
            `Save failed: ${outcome.rejection} — ${outcome.detail}. ` +
            'Your journey is still here. Try again, or export it from Manage save.';
          status.dataset.outcome = 'failed';
        });
      }),
    );
    actions.appendChild(
      button('Journey journal', 'pause-journal', () =>
        this.showJournal(() => this.showPauseMenu()),
      ),
    );
    actions.appendChild(
      button('Save management', 'pause-manage', () =>
        this.showSaveManagement(() => this.showPauseMenu()),
      ),
    );
    body.appendChild(actions);
    this.pauseMenu.show();
  }

  // ---- journal (section 20) -----------------------------------------------

  showJournal(onBack: () => void): void {
    this.hideAll();
    const body = this.journal.body;
    body.textContent = '';
    if (this.summary === null) {
      const none = document.createElement('p');
      none.textContent = 'No journey recorded yet.';
      body.appendChild(none);
    } else {
      const content = document.createElement('div');
      renderJournal(content, buildJournal(this.summary.record, this.summary.history));
      body.appendChild(content);
    }
    const actions = document.createElement('div');
    actions.className = 'menu-actions';
    actions.appendChild(button('Back', 'journal-back', onBack));
    body.appendChild(actions);
    this.journal.show();
  }

  // ---- save management (sections 16, 17, 18) ------------------------------

  showSaveManagement(onBack: () => void): void {
    this.hideAll();
    this.renderSaveManagement(onBack);
    this.saveManagement.show();
  }

  private renderSaveManagement(onBack?: () => void): void {
    const body = this.saveManagement.body;
    body.textContent = '';

    // Section 18: an honest statement about what browser storage is, every
    // time the player looks at this screen.
    const caveat = document.createElement('div');
    caveat.className = 'menu-warning';
    caveat.dataset.testid = 'storage-caveat';
    caveat.textContent =
      'Saves live in this browser, on this device. Clearing site data, private ' +
      'browsing, storage eviction under pressure, or moving to another browser will ' +
      'lose access to them. Export a backup from time to time.';
    body.appendChild(caveat);

    const report = this.storage;
    const storageRows = document.createElement('div');
    storageRows.dataset.testid = 'storage-report';
    const rows: ReadonlyArray<readonly [string, string]> = [
      ['storage available', report === null ? 'checking…' : report.available ? 'yes' : 'no'],
      [
        'persistent',
        report === null
          ? 'checking…'
          : report.persistent === null
            ? 'not reported by this browser'
            : report.persistent
              ? 'yes — the browser has agreed not to evict it'
              : 'no — the browser may evict it under storage pressure',
      ],
      ['used', formatBytes(report?.usageBytes ?? null)],
      ['quota', formatBytes(report?.quotaBytes ?? null)],
    ];
    for (const [label, value] of rows) {
      const row = document.createElement('div');
      row.className = 'journal-row';
      const left = document.createElement('span');
      left.className = 'journal-label';
      left.textContent = label;
      const right = document.createElement('span');
      right.className = 'journal-value';
      right.textContent = value;
      row.append(left, right);
      storageRows.appendChild(row);
    }
    body.appendChild(storageRows);

    const status = document.createElement('div');
    status.className = 'menu-status';
    status.dataset.testid = 'manage-status';
    body.appendChild(status);

    const actions = document.createElement('div');
    actions.className = 'menu-actions';

    actions.appendChild(
      button('Export save', 'manage-export', () => {
        this.callbacks.onExport();
        status.textContent = 'Exported. Check your downloads.';
      }),
    );

    // A file input, hidden behind a button, because a bare file input looks
    // like a form and this is a menu.
    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = '.json,application/json';
    fileInput.hidden = true;
    fileInput.dataset.testid = 'manage-import-input';
    fileInput.addEventListener('change', () => {
      const file = fileInput.files?.[0];
      if (file === undefined) {
        return;
      }
      this.pendingImport = { file };
      status.textContent = 'Reading…';
      void this.callbacks.onImport(file).finally(() => {
        fileInput.value = '';
      });
    });
    body.appendChild(fileInput);
    actions.appendChild(button('Import save', 'manage-import', () => fileInput.click()));

    if (report !== null && report.persistent === false) {
      actions.appendChild(
        button('Request persistent storage', 'manage-persist', () => {
          status.textContent = 'Asking the browser…';
          void this.callbacks.onRequestPersistentStorage().then((granted) => {
            status.textContent = granted
              ? 'Granted. The browser has agreed not to evict your saves.'
              : 'The browser declined. Export backups instead.';
          });
        }),
      );
    }

    if (this.summary !== null) {
      actions.appendChild(
        button('Delete save', 'manage-delete', () => {
          this.askConfirm({
            testid: 'confirm-delete',
            heading: 'Delete your pilgrimage?',
            lines: [
              `This permanently deletes the journey at ` +
                `${formatKilometres(this.summary?.record.player.stationMetres ?? 0)} and all of its history.`,
              'Export it first if there is any chance you want it back.',
            ],
            extraLabel: 'Export first',
            onExtra: () => this.callbacks.onExport(),
            confirmLabel: 'Delete permanently',
            onConfirm: () => {
              void this.callbacks.onDeleteSave().then(() => this.showMainMenu());
            },
          });
        }),
      );
    }

    if (onBack !== undefined) {
      actions.appendChild(button('Back', 'manage-back', onBack));
    }
    body.appendChild(actions);
  }

  /**
   * The import confirmation (section 17).
   *
   * Shown only after the file has been parsed and validated, so the summary
   * describes something real. The warning about an older backup is produced by
   * `compareToCurrent` and is passed in rather than computed here.
   */
  showImportConfirmation(options: {
    readonly lines: readonly string[];
    readonly warning: string | null;
    readonly onConfirm: () => void;
    readonly onCancel: () => void;
  }): void {
    this.askConfirm({
      testid: 'confirm-import',
      heading: 'Restore this backup?',
      lines: options.lines,
      warning: options.warning,
      confirmLabel: 'Replace my save with this backup',
      onConfirm: options.onConfirm,
      onCancelled: options.onCancel,
    });
  }

  /** Reports a failed import without touching the stored save. */
  showImportRejection(detail: string): void {
    this.askConfirm({
      testid: 'import-rejected',
      heading: 'That file could not be used',
      lines: [detail, 'Your existing save has not been changed.'],
      confirmLabel: 'Close',
      onConfirm: () => this.showSaveManagement(() => this.showMainMenu()),
    });
  }

  private askConfirm(options: {
    readonly testid: string;
    readonly heading: string;
    readonly lines: readonly string[];
    readonly warning?: string | null;
    readonly confirmLabel: string;
    readonly onConfirm: () => void;
    readonly extraLabel?: string;
    readonly onExtra?: () => void;
    readonly onCancelled?: () => void;
  }): void {
    const previous = this.visibleReturn();
    this.hideAll();
    const body = this.confirm.body;
    body.textContent = '';
    body.dataset.testid = options.testid;

    const heading = document.createElement('h2');
    heading.textContent = options.heading;
    body.appendChild(heading);

    for (const line of options.lines) {
      const paragraph = document.createElement('p');
      paragraph.textContent = line;
      body.appendChild(paragraph);
    }
    if (options.warning !== null && options.warning !== undefined && options.warning.length > 0) {
      const warning = document.createElement('div');
      warning.className = 'menu-warning';
      warning.dataset.testid = 'confirm-warning';
      warning.textContent = options.warning;
      body.appendChild(warning);
    }

    const actions = document.createElement('div');
    actions.className = 'menu-actions';
    if (options.extraLabel !== undefined && options.onExtra !== undefined) {
      actions.appendChild(button(options.extraLabel, 'confirm-extra', options.onExtra));
    }
    actions.appendChild(
      button(options.confirmLabel, 'confirm-accept', () => {
        this.confirm.hide();
        options.onConfirm();
      }),
    );
    actions.appendChild(
      button('Cancel', 'confirm-cancel', () => {
        this.confirm.hide();
        if (options.onCancelled !== undefined) {
          options.onCancelled();
        } else {
          previous();
        }
      }),
    );
    body.appendChild(actions);
    this.confirm.show();
  }

  /** How to get back to whichever screen was open. */
  private visibleReturn(): () => void {
    if (this.pauseMenu.visible) {
      return () => this.showPauseMenu();
    }
    if (this.saveManagement.visible) {
      return () => this.showSaveManagement(() => this.showMainMenu());
    }
    return () => this.showMainMenu();
  }

  hideAll(): void {
    this.mainMenu.hide();
    this.pauseMenu.hide();
    this.journal.hide();
    this.saveManagement.hide();
    this.confirm.hide();
  }

  get hasPendingImport(): boolean {
    return this.pendingImport !== null;
  }
}
