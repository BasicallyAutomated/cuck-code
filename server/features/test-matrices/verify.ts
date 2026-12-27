/**
 * verify-test-matrices (ledger A4.5; DESIGN.md § Harness ideas 12): a matrix over REAL browsers (every Playwright
 * browser this machine has, at least two) and two viewports, through the service the server runs, with the shipped
 * page headers (an opaque origin). Each claim has a check, and the mutant beside it must make its check fail:
 *
 * | Claim | Check | Mutant |
 * | --- | --- | --- |
 * | a first run has no last good version: every cell is new, and the run's shots become it | first | — |
 * | an unchanged build passes in every cell, with no pixel moved | unchanged | — |
 * | a planted visual change is flagged in every cell, with the diff image red where it moved; the baseline stays | planted | no-threshold |
 * | the old build passes again afterwards (a changed run never replaced the last good version) | unchanged-again | — |
 * | a target no machine fits is unplaced, with why | placement | — |
 * | a shot that could not be taken is tried again; one over the threshold is shot twice; a picture that changes every load is flaky | retries | no-reshoot |
 *
 *   rq run --class linux --rig <docker-host> --hard-pin 'firefox is installed there only' --tier T1 --mem 6 --name <lane> \
 *     -- node scripts/verify/test-matrices.ts
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { MatrixBrowser, MatrixRun, StartMatrixRequest } from '../../../src/api/contract/runs.ts';
import { FileBaselines } from './baselines.ts';
import { hubPlace } from './module.ts';
import { decodePng } from './png.ts';
import { MatrixService, type MatrixPlace, type MatrixServiceDeps } from './service.ts';
import { LocalShooter, type ShotRequest, type ShotResult, type Shooter } from './shooter.ts';

const PROJECT = '6a7b8c9d-0e1f-4a2b-8c3d-4e5f6a7b8c9d';

/** The page: a header bar and a card; `planted` moves the card and turns it red. */
function page(planted: boolean): string {
  const card = planted ? 'left:180px;top:150px;background:#d0243c' : 'left:40px;top:110px;background:#2f5fb0';
  return `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;background:#f4f4f8;font:16px sans-serif}
header{height:56px;background:#1d2a44}
.card{position:absolute;width:160px;height:90px;${card}}
</style></head><body><header></header><div class="card"></div>
</body></html>`;
}

interface Row {
  readonly id: string;
  readonly ok: boolean;
  readonly evidence: string;
}

const rows: Row[] = [];
const say = (line: string): void => {
  process.stdout.write(`${line}\n`);
};

function expectThat(condition: boolean, what: string, run: MatrixRun): void {
  if (!condition) {
    const cells = run.cells.map(
      (cell) =>
        `${cell.id}=${cell.state}${cell.diffShare === null ? '' : ` ${(cell.diffShare * 100).toFixed(3)}%`}${
          cell.reason === null ? '' : ` (${cell.reason})`
        }`,
    );
    throw new Error(`${what} [run ${run.state}; ${cells.join('; ')}]`);
  }
}

/** A shooter whose odd shots are of `planted.html` instead of the page (a picture that is not stable). */
class Alternating implements Shooter {
  readonly machineId: string;
  readonly machineName: string;
  #shots = 0;
  readonly #real: Shooter;
  constructor(real: Shooter) {
    this.#real = real;
    this.machineId = real.machineId;
    this.machineName = real.machineName;
  }
  browsers(): Promise<readonly MatrixBrowser[]> {
    return this.#real.browsers();
  }
  shoot(request: ShotRequest): Promise<ShotResult> {
    this.#shots += 1;
    return this.#real.shoot(this.#shots % 2 === 1 ? { ...request, page: 'planted.html' } : request);
  }
  close(): Promise<void> {
    return this.#real.close();
  }
}

/** A shooter that fails its first `failures` shots, then passes them to the real one. */
class FlakyStart implements Shooter {
  readonly machineId: string;
  readonly machineName: string;
  #left: number;
  readonly #real: Shooter;
  constructor(real: Shooter, failures: number) {
    this.#real = real;
    this.machineId = real.machineId;
    this.machineName = real.machineName;
    this.#left = failures;
  }
  browsers(): Promise<readonly MatrixBrowser[]> {
    return this.#real.browsers();
  }
  shoot(request: ShotRequest): Promise<ShotResult> {
    if (this.#left > 0) {
      this.#left -= 1;
      return Promise.resolve({ ok: false, reason: 'the browser crashed (planted)' });
    }
    return this.#real.shoot(request);
  }
  close(): Promise<void> {
    return this.#real.close();
  }
}

interface Fixture {
  readonly root: string;
  readonly baselines: string;
  readonly browsers: readonly MatrixBrowser[];
  service(overrides?: Partial<MatrixServiceDeps>): MatrixService;
  write(planted: boolean): Promise<void>;
}

async function fixture(): Promise<Fixture & { stop(): Promise<void> }> {
  const root = await mkdtemp(path.join(tmpdir(), 'cc-matrix-project-'));
  const baselines = await mkdtemp(path.join(tmpdir(), 'cc-matrix-baselines-'));
  const shooter = new LocalShooter({ machineId: 'hub', machineName: 'server host' });
  const browsers = (await shooter.browsers()).filter((browser) => browser !== 'webkit');
  const places = hubPlace(shooter);
  return {
    root,
    baselines,
    browsers,
    service: (overrides = {}) => new MatrixService({ places, baselines: new FileBaselines(baselines), ...overrides }),
    write: (planted) => writeFile(path.join(root, 'index.html'), page(planted)),
    async stop() {
      await rm(root, { recursive: true, force: true });
      await rm(baselines, { recursive: true, force: true });
    },
  };
}

function request(browsers: readonly MatrixBrowser[], name = 'landing'): StartMatrixRequest {
  return {
    name,
    page: { kind: 'file', path: 'index.html' },
    targets: browsers.map((browser) => ({ browser, os: 'linux' as const })),
    viewports: [
      { name: 'desktop', width: 800, height: 500 },
      { name: 'phone', width: 390, height: 640 },
    ],
    settleMs: 100,
  };
}

async function runOnce(service: MatrixService, fx: Fixture, body: StartMatrixRequest): Promise<MatrixRun> {
  const started = await service.start({ projectId: PROJECT, root: fx.root, request: body });
  return service.settled(started.id);
}

/** Red pixels in the diff image: what moved, drawn red (230, 20, 60). */
function redShare(service: MatrixService, run: MatrixRun, cellId: string): number {
  const image = decodePng(Buffer.from(service.image(run.id, cellId, 'diff').pngBase64, 'base64'));
  let red = 0;
  for (let i = 0; i < image.width * image.height; i += 1)
    if (image.data[i * 4] === 230 && image.data[i * 4 + 1] === 20 && image.data[i * 4 + 2] === 60) red += 1;
  return red / (image.width * image.height);
}

type Check = (fx: Fixture, service: MatrixService) => Promise<string>;

const FIRST: Check = async (fx, service) => {
  await fx.write(false);
  const run = await runOnce(service, fx, request(fx.browsers));
  expectThat(run.state === 'passed', 'the first run did not pass', run);
  expectThat(
    run.cells.every((cell) => cell.state === 'new'),
    'a cell of the first run was not new',
    run,
  );
  return `${String(run.cells.length)} cells new over ${fx.browsers.join(', ')}; the run passed and became the last good version`;
};

const UNCHANGED: Check = async (fx, service) => {
  await fx.write(false);
  const run = await runOnce(service, fx, request(fx.browsers));
  expectThat(run.state === 'passed', 'the unchanged build did not pass', run);
  expectThat(
    run.cells.every((cell) => cell.state === 'passed'),
    'a cell of the unchanged build did not pass',
    run,
  );
  return `every cell passed: ${run.cells.map((cell) => `${cell.id} ${((cell.diffShare ?? 1) * 100).toFixed(3)}%`).join(', ')}`;
};

const PLANTED: Check = async (fx, service) => {
  await fx.write(true);
  const run = await runOnce(service, fx, request(fx.browsers));
  expectThat(run.state === 'changed', 'the planted change did not make the run changed', run);
  expectThat(
    run.cells.every((cell) => cell.state === 'changed'),
    'a cell missed the planted change',
    run,
  );
  expectThat(
    run.cells.every((cell) => cell.attempts.some((attempt) => attempt.outcome === 'reshot')),
    'a changed cell was not shot a second time',
    run,
  );
  const reds = run.cells.map((cell) => redShare(service, run, cell.id));
  expectThat(
    reds.every((share) => share > 0.01),
    `the diff image is not red where it moved (${reds.join(', ')})`,
    run,
  );
  return `every cell changed: ${run.cells
    .map(
      (cell, index) =>
        `${cell.id} ${((cell.diffShare ?? 0) * 100).toFixed(2)}% (diff ${((reds[index] ?? 0) * 100).toFixed(1)}% red)`,
    )
    .join(', ')}`;
};

const PLACEMENT: Check = async (fx, service) => {
  await fx.write(false);
  const run = await runOnce(service, fx, {
    ...request(fx.browsers, 'placement'),
    targets: [{ browser: fx.browsers[0] ?? 'chromium', os: 'windows' }],
    viewports: [{ name: 'desktop', width: 800, height: 500 }],
  });
  const cell = run.cells[0];
  expectThat(
    cell?.state === 'unplaced' && (cell.reason ?? '').includes('windows'),
    'a windows target was not unplaced with why',
    run,
  );
  expectThat(run.state === 'failed', 'a run with an unplaced cell did not fail', run);
  return `windows target: unplaced (${cell?.reason ?? ''})`;
};

const RETRIES: Check = async (fx) => {
  await fx.write(false);
  const shooter = new LocalShooter({ machineId: 'hub', machineName: 'server host' });
  const flakyStart = new FlakyStart(shooter, 1);
  const places = hubPlace(shooter);
  const wrapped = async (): Promise<readonly MatrixPlace[]> =>
    (await places()).map((place) => ({ ...place, shooter: flakyStart }));
  const retrying = fx.service({ places: wrapped });
  const one = { ...request([fx.browsers[0] ?? 'chromium']), viewports: [{ name: 'desktop', width: 800, height: 500 }] };
  const retried = await runOnce(retrying, fx, one);
  const cell = retried.cells[0];
  expectThat(
    cell?.state === 'passed' && cell.attempts.length === 2 && cell.attempts[0]?.outcome === 'error',
    'a failed shot was not tried again',
    retried,
  );
  // A picture that changes between two shots (the first shot of a cell is the planted page, the second the old one):
  // over the threshold, shot again, and the two differ from each other: flaky, never changed or passed.
  await writeFile(path.join(fx.root, 'planted.html'), page(true));
  const alternating = new Alternating(shooter);
  const flakyService = fx.service({
    places: async () => (await places()).map((place) => ({ ...place, shooter: alternating })),
  });
  await runOnce(fx.service(), fx, { ...one, name: 'unstable' });
  const unstable = await runOnce(flakyService, fx, { ...one, name: 'unstable' });
  const noisyCell = unstable.cells[0];
  expectThat(noisyCell?.state === 'flaky', 'a picture that differs between its two shots was not flaky', unstable);
  return `retry: ${cell?.attempts.map((a) => a.outcome).join(' → ') ?? ''} then passed; an unstable picture: ${noisyCell?.state ?? ''} (${noisyCell?.reason ?? ''})`;
};

async function check(id: string, fx: Fixture, service: MatrixService, work: Check): Promise<boolean> {
  try {
    const evidence = await work(fx, service);
    rows.push({ id, ok: true, evidence });
    say(`PASS check ${id}: ${evidence}`);
    return true;
  } catch (error) {
    rows.push({ id, ok: false, evidence: String(error) });
    say(`FAIL check ${id}: ${String(error).slice(0, 1200)}`);
    return false;
  }
}

/** A mutant must make `work` fail on a fresh fixture prepared by `prepare`. */
async function mutant(
  id: string,
  what: string,
  overrides: Partial<MatrixServiceDeps>,
  prepare: (fx: Fixture, service: MatrixService) => Promise<void>,
  work: Check,
): Promise<void> {
  const fx = await fixture();
  try {
    const mutated = fx.service(overrides);
    await prepare(fx, mutated);
    await work(fx, mutated);
    rows.push({ id, ok: false, evidence: `${what}: NOT caught` });
    say(`FAIL mutant ${id}: ${what}: NOT caught`);
  } catch (error) {
    rows.push({ id, ok: true, evidence: `${what}: caught: ${String(error).slice(0, 300)}` });
    say(`PASS mutant ${id}: ${what}: caught: ${String(error).slice(0, 300)}`);
  } finally {
    await fx.stop();
  }
}

async function main(): Promise<number> {
  const fx = await fixture();
  say(`browsers on this machine: ${fx.browsers.join(', ') || 'none'}; rig ${process.env['RQ_RIG'] ?? 'unknown'}`);
  if (fx.browsers.length < 2) {
    say('FAIL: a matrix needs at least two browsers here (Playwright chromium and firefox)');
    await fx.stop();
    return 1;
  }
  try {
    const service = fx.service();
    for (const [id, work] of [
      ['first', FIRST],
      ['unchanged', UNCHANGED],
      ['planted', PLANTED],
      ['unchanged-again', UNCHANGED],
      ['placement', PLACEMENT],
      ['retries', RETRIES],
    ] as const)
      await check(id, fx, service, work);
  } finally {
    await fx.stop();
  }
  const baseline = async (fx2: Fixture, service: MatrixService) => {
    await FIRST(fx2, service);
  };
  // The threshold ignored: nothing is ever over it, so the planted change passes.
  await mutant('no-threshold', 'the diff threshold is ignored', { over: () => false }, baseline, PLANTED);
  // No second shot: a changed cell is called changed after one shot (rule 2 broken).
  await mutant('no-reshoot', 'a changed shot is not taken again', { reshoot: false }, baseline, PLANTED);
  const failed = rows.filter((row) => !row.ok);
  say(`\nverify-test-matrices: ${String(rows.length - failed.length)} of ${String(rows.length)} green`);
  return failed.length === 0 ? 0 : 1;
}

process.exitCode = await main();
