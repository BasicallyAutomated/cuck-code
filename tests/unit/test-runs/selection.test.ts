/**
 * Background tests (A2.22): targeted selection from the import graph (everything when a change cannot be placed),
 * and the placement port over the hub's admission queue (a job waits for a slot, starts when one frees).
 */
import { FIXTURE_FOLDER } from '../../fixtures/brands/project-folder.ts';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Admission } from '../../../server/features/fleet/admission.ts';
import { admissionPlacement } from '../../../server/features/test-runs/placement.ts';
import { affectedTests, importGraph } from '../../../server/features/test-runs/selection.ts';

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function tree(files: Readonly<Record<string, string>>): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'cc-sel-'));
  dirs.push(dir);
  for (const [file, content] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, file)), { recursive: true });
    await writeFile(path.join(dir, file), content);
  }
  return dir;
}

describe('targeted selection', () => {
  it('picks the tests that reach a change through the import graph', async () => {
    const dir = await tree({
      'src/a.ts': "export * from './b.js';\n",
      'src/b.ts': 'export const b = 1;\n',
      'src/c.ts': 'export const c = 1;\n',
      'src/a.test.ts': "import { b } from './a.ts';\n",
      'src/c.test.ts': "const c = await import('./c');\n",
      'src/lazy.test.ts': "const { b } = require('./b');\n",
      'node_modules/x/index.test.ts': "import '../../src/b.ts';\n",
    });
    const graph = await importGraph(dir, FIXTURE_FOLDER);
    expect(affectedTests(graph, ['src/b.ts'])).toEqual(['src/a.test.ts', 'src/lazy.test.ts']);
    expect(affectedTests(graph, ['src/c.ts'])).toEqual(['src/c.test.ts']);
    expect(affectedTests(graph, ['src/c.test.ts'])).toEqual(['src/c.test.ts']);
    expect(affectedTests(graph, [])).toEqual([]);
    // A change the graph cannot place runs everything.
    expect(affectedTests(graph, ['package.json'])).toBeNull();
  });
});

describe('placement over admission', () => {
  it('queues a job past the reservation and places it when a slot frees', async () => {
    const admission = new Admission({
      machineId: 'hub',
      label: 'hub',
      reservation: { memoryBytes: 8 * 1024 ** 3, cores: 4, maxJobs: 1 },
      probe: () =>
        Promise.resolve({ someAvg10: 0, fullAvg10: 0, availableBytes: 64 * 1024 ** 3, totalBytes: 128 * 1024 ** 3 }),
    });
    const placement = admissionPlacement(
      {
        admit: (_m, job) => admission.admit(job),
        release: (_m, id) => void admission.release(id),
        cancel: (_m, id) => void admission.cancel(id),
        queued: () => admission.snapshot().queue,
      },
      'hub',
    );
    const request = {
      kind: 'test' as const,
      ledger: { kind: 'project' as const, projectId: 'p' },
      resources: { memoryBytes: 1024 ** 3, cpus: 1, gpu: false },
      machineId: null,
      label: 'tests',
    };
    const first = await placement.placed((await placement.place(request, new AbortController().signal)).ticketId);
    expect(first.status).toEqual({ state: 'placed', machineId: 'hub' });
    const second = await placement.place(request, new AbortController().signal);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect((await placement.status(second.ticketId)).status).toEqual({ state: 'queued', position: 1 });
    await placement.release(first.ticketId);
    expect((await placement.placed(second.ticketId)).status.state).toBe('placed');
    await placement.release(second.ticketId);
    admission.close();
  });
});
