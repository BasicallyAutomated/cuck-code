/**
 * Test matrices (A4.5), pure and against a fake shooter: PNG in and out, the diff (tolerance, threshold, a size
 * change), placement by capability (an operating system nobody reports, a browser nobody has), and the service's
 * retry rules: a first run is new and becomes the last good version; an unchanged shot passes; a change is shot twice
 * and flagged, keeping the baseline; two shots that differ are flaky; a failed shot moves to the next machine; Accept
 * replaces the baseline. The real browsers are verify-test-matrices'.
 */
import { describe, expect, it } from 'vitest';
import type { MatrixBrowser, StartMatrixRequest } from '../../../src/api/contract/runs.ts';
import type { BaselineStore, Baseline } from '../../../server/features/test-matrices/baselines.ts';
import { diffImages } from '../../../server/features/test-matrices/diff.ts';
import { matrixProblem, misfit, planCells, type MatrixMachine } from '../../../server/features/test-matrices/plan.ts';
import { decodePng, encodePng, type Rgba } from '../../../server/features/test-matrices/png.ts';
import { MatrixService, type MatrixPlace } from '../../../server/features/test-matrices/service.ts';
import type { ShotRequest, ShotResult, Shooter } from '../../../server/features/test-matrices/shooter.ts';

function image(
  width: number,
  height: number,
  paint: (x: number, y: number) => readonly [number, number, number],
): Rgba {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1) {
      const [r, g, b] = paint(x, y);
      data.set([r, g, b, 255], (y * width + x) * 4);
    }
  return { width, height, data };
}

const PLAIN = image(40, 30, () => [240, 240, 240]);
const BOX = image(40, 30, (x, y) => (x > 10 && x < 30 && y > 5 && y < 20 ? [200, 30, 40] : [240, 240, 240]));
const DOT = image(40, 30, (x, y) => (x === 0 && y === 0 ? [0, 0, 0] : [240, 240, 240]));
const NUDGED = image(40, 30, () => [250, 236, 244]);

const linux = (name: string, browsers: readonly MatrixBrowser[], online = true): MatrixMachine => ({
  id: name,
  name,
  online,
  browsers,
  capabilities: {
    os: 'linux',
    osVersion: null,
    arch: 'x86_64',
    cpu: { cores: 4, model: null },
    memoryBytes: 8 * 1024 ** 3,
    gpus: [],
  },
});

describe('png and the diff', () => {
  it('round-trips RGBA through PNG', () => {
    const back = decodePng(encodePng(BOX));
    expect(back.width).toBe(40);
    expect(Buffer.from(back.data).equals(Buffer.from(BOX.data))).toBe(true);
  });

  it('a change over the threshold is changed, its diff red where it moved; under the tolerance nothing moved', () => {
    const changed = diffImages(PLAIN, BOX, { tolerance: 24, thresholdShare: 0.002 });
    expect(changed.changed).toBe(true);
    expect(changed.changedPixels).toBe(19 * 14);
    expect([...changed.diff.data.subarray((6 * 40 + 11) * 4, (6 * 40 + 11) * 4 + 3)]).toEqual([230, 20, 60]);
    expect(diffImages(PLAIN, NUDGED, { tolerance: 24, thresholdShare: 0 }).changedPixels).toBe(0);
    // One pixel of 1200 is under a 0.2 % threshold.
    expect(diffImages(PLAIN, DOT, { tolerance: 24, thresholdShare: 0.002 }).changed).toBe(false);
    // The threshold ignored (never over): the box would pass, which is what the verify's mutant does.
    expect(diffImages(PLAIN, BOX, { tolerance: 24, thresholdShare: 0.002 }, () => false).changed).toBe(false);
  });

  it('a size change is always changed', () => {
    const smaller = image(30, 30, () => [240, 240, 240]);
    expect(diffImages(PLAIN, smaller, { tolerance: 24, thresholdShare: 1 }).changed).toBe(true);
  });
});

describe('placement by capability', () => {
  const request: StartMatrixRequest = {
    name: 'page',
    page: { kind: 'file', path: 'index.html' },
    targets: [
      { browser: 'chromium', os: 'linux' },
      { browser: 'webkit', os: 'macos' },
      { browser: 'firefox', os: null },
    ],
    viewports: [{ name: 'desktop', width: 800, height: 500 }],
  };

  it('places a target only where the OS was reported and the browser exists; says why otherwise', () => {
    const cells = planCells(request, [linux('atlas', ['chromium']), linux('down', ['chromium', 'firefox'], false)]);
    expect(cells.map((cell) => [cell.id, cell.fits.map((m) => m.name)])).toEqual([
      ['chromium-linux-desktop', ['atlas']],
      ['webkit-macos-desktop', []],
      ['firefox-any-desktop', []],
    ]);
    expect(cells[1]?.why).toMatch(/atlas is not macos/);
    expect(cells[2]?.why).toMatch(/atlas has no firefox.*down is offline/);
    expect(misfit({ ...linux('x', ['chromium']), capabilities: null }, { browser: 'chromium', os: 'linux' })).toMatch(
      /not reported/,
    );
  });

  it('a worker that cannot shoot (no lease, no sandbox) fits nothing, and says why before anything else', () => {
    const refused = { ...linux('scratch', ['chromium']), online: false, unavailable: 'you may use it up to direct' };
    expect(misfit(refused, { browser: 'chromium', os: 'linux' })).toBe('scratch: you may use it up to direct');
    const cells = planCells({ ...request, targets: [{ browser: 'firefox', os: 'linux' }] }, [
      linux('hub', ['chromium']),
      refused,
    ]);
    expect(cells[0]?.fits).toEqual([]);
    expect(cells[0]?.why).toMatch(/hub has no firefox.*scratch: you may use it up to direct/);
  });

  it('a request naming one worker twice is refused', () => {
    const worker = { machineId: '7c9e6679-7425-40de-944b-e07fc1f90ae7', folder: '/srv/p' };
    expect(matrixProblem({ ...request, workers: [worker, worker] })).toMatch(/named twice/);
    expect(matrixProblem({ ...request, workers: [worker] })).toBeNull();
  });
});

class MemoryBaselines implements BaselineStore {
  readonly saved = new Map<string, Baseline>();
  get(projectId: string, matrix: string, cell: string): Promise<Baseline | null> {
    return Promise.resolve(this.saved.get(`${projectId}/${matrix}/${cell}`) ?? null);
  }
  put(projectId: string, matrix: string, cell: string, png: Buffer, takenAt: string): Promise<void> {
    this.saved.set(`${projectId}/${matrix}/${cell}`, { png, takenAt });
    return Promise.resolve();
  }
}

/** Shoots the next picture from `script` (an image, or an error), per call. */
class ScriptedShooter implements Shooter {
  readonly machineId: string;
  readonly machineName: string;
  readonly script: (Rgba | string)[] = [];
  shots = 0;
  constructor(name: string) {
    this.machineId = name;
    this.machineName = name;
  }
  browsers(): Promise<readonly MatrixBrowser[]> {
    return Promise.resolve(['chromium']);
  }
  shoot(_request: ShotRequest): Promise<ShotResult> {
    this.shots += 1;
    const next = this.script.shift() ?? 'nothing scripted';
    return Promise.resolve(typeof next === 'string' ? { ok: false, reason: next } : { ok: true, png: encodePng(next) });
  }
  close(): Promise<void> {
    return Promise.resolve();
  }
}

const ONE: StartMatrixRequest = {
  name: 'page',
  page: { kind: 'file', path: 'index.html' },
  targets: [{ browser: 'chromium', os: 'linux' }],
  viewports: [{ name: 'desktop', width: 40, height: 30 }],
  retries: 2,
};

function setup(...names: string[]) {
  const shooters = names.map((name) => new ScriptedShooter(name));
  const places: MatrixPlace[] = shooters.map((shooter) => ({
    machine: linux(shooter.machineName, ['chromium']),
    shooter,
  }));
  const baselines = new MemoryBaselines();
  const service = new MatrixService({ places: () => Promise.resolve(places), baselines });
  const run = async (request: StartMatrixRequest = ONE) => {
    const started = await service.start({ projectId: 'p1', root: '/tmp/x', request });
    return service.settled(started.id);
  };
  return { shooters, baselines, service, run };
}

describe('the retry rules', () => {
  it('first run: new, and the shot becomes the last good version; then unchanged passes', async () => {
    const { shooters, baselines, run } = setup('atlas');
    shooters[0]?.script.push(PLAIN);
    const first = await run();
    expect(first.cells[0]?.state).toBe('new');
    expect(first.state).toBe('passed');
    expect(baselines.saved.size).toBe(1);
    shooters[0]?.script.push(PLAIN);
    const second = await run();
    expect(second.cells[0]?.state).toBe('passed');
    expect(second.cells[0]?.diffShare).toBe(0);
    expect(shooters[0]?.shots).toBe(2);
  });

  it('a change is shot twice and flagged; the last good version stays; Accept replaces it', async () => {
    const { shooters, baselines, service, run } = setup('atlas');
    shooters[0]?.script.push(PLAIN);
    await run();
    const before = [...baselines.saved.values()][0]?.png;
    shooters[0]?.script.push(BOX, BOX);
    const changed = await run();
    const cell = changed.cells[0];
    expect(cell?.state).toBe('changed');
    expect(cell?.attempts.map((attempt) => attempt.outcome)).toEqual(['shot', 'reshot']);
    expect(changed.state).toBe('changed');
    expect([...baselines.saved.values()][0]?.png.equals(before ?? Buffer.alloc(0))).toBe(true);
    expect(cell?.images).toEqual({ baseline: true, current: true, diff: true });
    await service.accept(changed.id, cell?.id ?? '');
    expect([...baselines.saved.values()][0]?.png.equals(before ?? Buffer.alloc(0))).toBe(false);
    expect(service.view(changed.id).cells[0]?.state).toBe('accepted');
  });

  it('two shots that differ from each other are flaky, never a pass', async () => {
    const { shooters, run } = setup('atlas');
    shooters[0]?.script.push(PLAIN);
    await run();
    shooters[0]?.script.push(BOX, PLAIN);
    const flaky = await run();
    expect(flaky.cells[0]?.state).toBe('flaky');
    expect(flaky.state).toBe('changed');
  });

  it('a failed shot is tried again on the next machine that fits, up to the retries; then the cell fails', async () => {
    const { shooters, run } = setup('atlas', 'vega');
    shooters[0]?.script.push('chromium crashed');
    shooters[1]?.script.push(PLAIN);
    const moved = await run();
    expect(moved.cells[0]?.state).toBe('new');
    expect(moved.cells[0]?.attempts.map((attempt) => `${attempt.machineName}:${attempt.outcome}`)).toEqual([
      'atlas:error',
      'vega:shot',
    ]);
    shooters[0]?.script.push('a', 'b');
    shooters[1]?.script.push('c');
    const failed = await run();
    expect(failed.cells[0]?.state).toBe('failed');
    expect(failed.cells[0]?.attempts).toHaveLength(3);
    expect(failed.state).toBe('failed');
  });

  it('states its retry rules with the run’s own numbers', async () => {
    const { shooters, run } = setup('atlas');
    shooters[0]?.script.push(PLAIN);
    const done = await run({ ...ONE, retries: 1, thresholdShare: 0.01 });
    expect(done.retryRules[0]).toMatch(/up to 1 times/);
    expect(done.retryRules[1]).toMatch(/1\.00 %/);
  });
});
