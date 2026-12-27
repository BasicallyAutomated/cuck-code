/**
 * Test matrices (A4.5; DESIGN.md § Harness ideas 12): a matrix run shoots one page of a project in every target ×
 * viewport, each on a machine that fits (./plan.ts), and diffs every shot against that cell's last good version
 * (./baselines.ts, ./diff.ts), following the retry rules the contract states (src/api/contract/runs.ts › Test
 * matrices; ./plan.ts › retryRules words them per run). Runs live in memory like multi-machine runs; baselines are on
 * disk. Each cell's baseline, current shot and diff image are kept with the run for the diff view.
 */
import { randomUUID } from 'node:crypto';
import type {
  MatrixAttempt,
  MatrixCell,
  MatrixCellState,
  MatrixImage,
  MatrixImageKind,
  MatrixRun,
  MatrixRunState,
  StartMatrixRequest,
} from '../../../src/api/contract/runs.ts';
import { HttpError } from '../../core/errors.ts';
import type { BaselineStore } from './baselines.ts';
import { diffImages, overThreshold } from './diff.ts';
import {
  DEFAULT_RETRIES,
  DEFAULT_SETTLE_MS,
  DEFAULT_THRESHOLD,
  DEFAULT_TOLERANCE,
  matrixProblem,
  planCells,
  retryRules,
  type MatrixMachine,
  type PlannedCell,
} from './plan.ts';
import { decodePng, encodePng, type Rgba } from './png.ts';
import type { Shooter } from './shooter.ts';
import type { MatrixSource } from './worker-shooter.ts';

export interface MatrixPlace {
  readonly machine: MatrixMachine;
  readonly shooter: Shooter;
  /**
   * Called once when the run that asked for this place ends (a worker's lease, its synced copy and its shots go):
   * a place made for one run only. The server host's lives on and has none.
   */
  readonly finish?: () => Promise<void>;
}

/** Who started a run and what it is: what a place made for one run (a worker's lease) needs. */
export interface MatrixPlaceContext {
  readonly matrixId: string;
  readonly projectId: string;
  readonly request: StartMatrixRequest;
  /** The person (a worker lease is theirs: their level on the machine decides); null: the server host only. */
  readonly actor: MatrixActor | null;
  /** The project's branch a worker syncs; null: none to sync (no repository, a detached head, no workers asked). */
  readonly source: MatrixSource | null;
}

export interface MatrixActor {
  readonly userId: string;
  readonly serverAdmin: boolean;
}

export interface MatrixServiceDeps {
  /** The machines with a shooter, as they are now (asked at every start, for that run). */
  readonly places: (context: MatrixPlaceContext) => Promise<readonly MatrixPlace[]>;
  readonly baselines: BaselineStore;
  readonly now?: () => number;
  readonly newId?: () => string;
  /** Over the threshold (verify-test-matrices' `no-threshold` mutant replaces it). */
  readonly over?: (share: number, thresholdShare: number) => boolean;
  /** Rule 2's second shot; false only in verify-test-matrices' `no-reshoot` mutant. */
  readonly reshoot?: boolean;
}

interface CellRecord {
  readonly planned: PlannedCell;
  state: MatrixCellState;
  machine: MatrixMachine | null;
  attempts: MatrixAttempt[];
  diffShare: number | null;
  changedPixels: number | null;
  baselineAt: string | null;
  reason: string | null;
  images: Partial<Record<MatrixImageKind, { readonly png: Buffer; readonly width: number; readonly height: number }>>;
}

interface MatrixRecord {
  readonly id: string;
  readonly projectId: string;
  /** The agent session that started it (start_test_matrix), or null (the Runs tab). */
  readonly sessionId: string | null;
  readonly root: string;
  readonly request: StartMatrixRequest;
  readonly tolerance: number;
  readonly thresholdShare: number;
  readonly retries: number;
  readonly settleMs: number;
  state: MatrixRunState;
  readonly createdAt: number;
  endedAt: number | null;
  readonly cells: CellRecord[];
  readonly abort: AbortController;
  done: Promise<void>;
}

const KEEP = 20;

export class MatrixService {
  readonly #deps: MatrixServiceDeps;
  readonly #runs = new Map<string, MatrixRecord>();
  readonly #now: () => number;

  constructor(deps: MatrixServiceDeps) {
    this.#deps = deps;
    this.#now = deps.now ?? Date.now;
  }

  async start(input: {
    readonly projectId: string;
    readonly root: string;
    readonly request: StartMatrixRequest;
    readonly actor?: MatrixActor | null;
    readonly sessionId?: string | null;
    readonly source?: MatrixSource | null;
  }): Promise<MatrixRun> {
    const problem = matrixProblem(input.request);
    if (problem !== null) throw new HttpError('validation', problem);
    const id = (this.#deps.newId ?? randomUUID)();
    const places = await this.#deps.places({
      matrixId: id,
      projectId: input.projectId,
      request: input.request,
      actor: input.actor ?? null,
      source: input.source ?? null,
    });
    const byMachine = new Map(places.map((place) => [place.machine.id, place]));
    const cells = planCells(
      input.request,
      places.map((place) => place.machine),
    ).map((planned): CellRecord => ({
      planned,
      state: planned.fits.length === 0 ? 'unplaced' : 'waiting',
      machine: null,
      attempts: [],
      diffShare: null,
      changedPixels: null,
      baselineAt: null,
      reason: planned.why,
      images: {},
    }));
    const record: MatrixRecord = {
      id,
      projectId: input.projectId,
      sessionId: input.sessionId ?? null,
      root: input.root,
      request: input.request,
      tolerance: input.request.tolerance ?? DEFAULT_TOLERANCE,
      thresholdShare: input.request.thresholdShare ?? DEFAULT_THRESHOLD,
      retries: input.request.retries ?? DEFAULT_RETRIES,
      settleMs: input.request.settleMs ?? DEFAULT_SETTLE_MS,
      state: 'running',
      createdAt: this.#now(),
      endedAt: null,
      cells,
      abort: new AbortController(),
      done: Promise.resolve(),
    };
    this.#runs.set(record.id, record);
    this.#forgetOld();
    record.done = (async () => {
      let state: MatrixRunState;
      try {
        state = await this.#execute(record, byMachine);
      } catch (error) {
        state = 'failed';
        for (const cell of record.cells)
          if (cell.state === 'waiting' || cell.state === 'shooting') {
            cell.state = 'failed';
            cell.reason = error instanceof Error ? error.message : String(error);
          }
      }
      // A place made for this run only (a worker's lease) goes when it ends, whatever happened, and the run is
      // `running` until it has: an ended run holds nothing on any machine.
      await Promise.all(places.map((place) => place.finish?.().catch(() => undefined) ?? Promise.resolve()));
      record.state = state;
      record.endedAt = this.#now();
    })();
    return this.#view(record);
  }

  async #shoot(record: MatrixRecord, cell: CellRecord, place: MatrixPlace, outcome: 'shot' | 'reshot') {
    cell.machine = place.machine;
    const result = await place.shooter.shoot({
      root: record.root,
      page: record.request.page.path,
      browser: cell.planned.target.browser,
      viewport: cell.planned.viewport,
      settleMs: record.settleMs,
      signal: record.abort.signal,
    });
    cell.attempts.push({
      at: new Date(this.#now()).toISOString(),
      machineName: place.machine.name,
      outcome: result.ok ? outcome : 'error',
      note: result.ok ? (result.note ?? `${String(result.png.length)} bytes`) : result.reason,
    });
    return result;
  }

  /** One cell, by the retry rules. */
  async #cell(record: MatrixRecord, cell: CellRecord, byMachine: ReadonlyMap<string, MatrixPlace>): Promise<void> {
    const fits = cell.planned.fits
      .map((machine) => byMachine.get(machine.id))
      .filter((place): place is MatrixPlace => place !== undefined);
    if (fits.length === 0) return;
    cell.state = 'shooting';
    const over = this.#deps.over ?? overThreshold;
    const options = { tolerance: record.tolerance, thresholdShare: record.thresholdShare };
    // Rule 1: a shot that could not be taken is tried again, on the next machine that fits when there is one.
    let first: { readonly place: MatrixPlace; readonly png: Buffer } | null = null;
    for (let attempt = 0; attempt <= record.retries && first === null; attempt += 1) {
      if (record.abort.signal.aborted) break;
      const place = fits[attempt % fits.length];
      if (place === undefined) break;
      const shot = await this.#shoot(record, cell, place, 'shot');
      if (shot.ok) first = { place, png: shot.png };
    }
    if (first === null) {
      cell.state = 'failed';
      cell.reason = `No shot after ${String(cell.attempts.length)} tries: ${cell.attempts.at(-1)?.note ?? 'stopped'}`;
      return;
    }
    const current = decodePng(first.png);
    this.#keep(cell, 'current', first.png, current);
    const baseline = await this.#deps.baselines.get(record.projectId, record.request.name, cell.planned.id);
    if (baseline === null) {
      cell.state = 'new';
      cell.reason = 'No last good version yet: this shot becomes it when the run passes.';
      return;
    }
    const base = decodePng(baseline.png);
    cell.baselineAt = baseline.takenAt;
    this.#keep(cell, 'baseline', baseline.png, base);
    const diff = diffImages(base, current, options, over);
    this.#record(cell, diff);
    // Rule 3: under the threshold passes, never retried.
    if (!diff.changed) {
      cell.state = 'passed';
      cell.reason = null;
      return;
    }
    if (this.#deps.reshoot === false) {
      cell.state = 'changed';
      cell.reason = `${percent(diff.share)} of pixels moved against the last good version.`;
      return;
    }
    // Rule 2: over it, shot once more on the same machine.
    const again = await this.#shoot(record, cell, first.place, 'reshot');
    if (!again.ok) {
      cell.state = 'flaky';
      cell.reason = `Changed, and the second shot could not be taken: ${again.reason}`;
      return;
    }
    const second = decodePng(again.png);
    const secondDiff = diffImages(base, second, options, over);
    const between = diffImages(current, second, options, over);
    if (between.changed || !secondDiff.changed) {
      cell.state = 'flaky';
      cell.reason = `The two shots differ from each other (${percent(between.share)} of pixels): not a stable picture.`;
      return;
    }
    this.#keep(cell, 'current', again.png, second);
    this.#record(cell, secondDiff);
    cell.state = 'changed';
    cell.reason = `${percent(secondDiff.share)} of pixels moved against the last good version, in both shots.`;
  }

  #record(cell: CellRecord, diff: ReturnType<typeof diffImages>): void {
    cell.diffShare = diff.share;
    cell.changedPixels = diff.changedPixels;
    this.#keep(cell, 'diff', encodePng(diff.diff), diff.diff);
  }

  #keep(cell: CellRecord, kind: MatrixImageKind, png: Buffer, image: Rgba): void {
    cell.images[kind] = { png, width: image.width, height: image.height };
  }

  /** Every cell by the retry rules; answers the run's state (the caller sets it once its places are released). */
  async #execute(record: MatrixRecord, byMachine: ReadonlyMap<string, MatrixPlace>): Promise<MatrixRunState> {
    for (const cell of record.cells) {
      if (record.abort.signal.aborted) break;
      await this.#cell(record, cell, byMachine);
    }
    const states = record.cells.map((cell) => cell.state);
    const state: MatrixRunState = states.some(
      (state) => state === 'failed' || state === 'unplaced' || state === 'waiting',
    )
      ? 'failed'
      : states.some((state) => state === 'changed' || state === 'flaky')
        ? 'changed'
        : 'passed';
    // The last good version moves only on a run with nothing changed, failed or flaky.
    if (state === 'passed') {
      const at = new Date(this.#now()).toISOString();
      for (const cell of record.cells) {
        const current = cell.images.current;
        if (current !== undefined)
          await this.#deps.baselines.put(record.projectId, record.request.name, cell.planned.id, current.png, at);
      }
    }
    return state;
  }

  /** A person takes a changed (or new, or flaky) cell's shot as its last good version. */
  async accept(matrixId: string, cellId: string): Promise<MatrixRun> {
    const record = this.#record_(matrixId);
    const cell = record.cells.find((candidate) => candidate.planned.id === cellId);
    if (cell === undefined) throw new HttpError('not_found', 'No such cell.');
    const current = cell.images.current;
    if (current === undefined || !['changed', 'flaky', 'new'].includes(cell.state))
      throw new HttpError('conflict', 'Only a changed, flaky or new shot can be accepted.');
    await this.#deps.baselines.put(
      record.projectId,
      record.request.name,
      cell.planned.id,
      current.png,
      new Date(this.#now()).toISOString(),
    );
    cell.state = 'accepted';
    cell.reason = 'Accepted as the last good version.';
    return this.#view(record);
  }

  #record_(matrixId: string): MatrixRecord {
    const record = this.#runs.get(matrixId);
    if (record === undefined) throw new HttpError('not_found', 'No such matrix run.');
    return record;
  }

  projectOf(matrixId: string): string {
    return this.#record_(matrixId).projectId;
  }

  /** The agent session that started it, or null. */
  sessionOf(matrixId: string): string | null {
    return this.#record_(matrixId).sessionId;
  }

  view(matrixId: string): MatrixRun {
    return this.#view(this.#record_(matrixId));
  }

  async settled(matrixId: string): Promise<MatrixRun> {
    const record = this.#record_(matrixId);
    await record.done;
    return this.#view(record);
  }

  list(projectId: string): readonly MatrixRun[] {
    return [...this.#runs.values()]
      .filter((record) => record.projectId === projectId)
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((record) => this.#view(record));
  }

  image(matrixId: string, cellId: string, kind: MatrixImageKind): MatrixImage {
    const cell = this.#record_(matrixId).cells.find((candidate) => candidate.planned.id === cellId);
    const image = cell?.images[kind];
    if (image === undefined) throw new HttpError('not_found', 'No such image.');
    return { kind, width: image.width, height: image.height, pngBase64: image.png.toString('base64') };
  }

  async close(): Promise<void> {
    for (const record of this.#runs.values()) record.abort.abort();
    await Promise.all([...this.#runs.values()].map((record) => record.done));
  }

  #forgetOld(): void {
    const ended = [...this.#runs.values()]
      .filter((record) => record.endedAt !== null)
      .sort((a, b) => a.createdAt - b.createdAt);
    while (this.#runs.size > KEEP && ended.length > 0) {
      const oldest = ended.shift();
      if (oldest !== undefined) this.#runs.delete(oldest.id);
    }
  }

  #view(record: MatrixRecord): MatrixRun {
    const iso = (at: number | null) => (at === null ? null : new Date(at).toISOString());
    return {
      id: record.id,
      projectId: record.projectId,
      name: record.request.name,
      page: record.request.page,
      state: record.state,
      createdAt: new Date(record.createdAt).toISOString(),
      endedAt: iso(record.endedAt),
      tolerance: record.tolerance,
      thresholdShare: record.thresholdShare,
      retries: record.retries,
      retryRules: retryRules(record.retries, record.thresholdShare, record.tolerance),
      cells: record.cells.map((cell): MatrixCell => ({
        id: cell.planned.id,
        browser: cell.planned.target.browser,
        os: cell.planned.target.os,
        viewport: cell.planned.viewport,
        machineId: cell.machine?.id ?? null,
        machineName: cell.machine?.name ?? null,
        state: cell.state,
        attempts: [...cell.attempts],
        diffShare: cell.diffShare,
        changedPixels: cell.changedPixels,
        baselineAt: cell.baselineAt,
        reason: cell.reason,
        images: {
          baseline: cell.images.baseline !== undefined,
          current: cell.images.current !== undefined,
          diff: cell.images.diff !== undefined,
        },
      })),
    };
  }
}

const percent = (share: number): string => `${(share * 100).toFixed(2)} %`;
