import { describe, expect, it } from 'vitest';
import { critiquePlan } from './critic.ts';
import type { PlanDocument } from './types.ts';

const step = (id: string, files: { path: string; isNew: boolean }[]): PlanDocument['steps'][number] =>
  ({ id, title: `step ${id}`, check: 'unit test', files }) as unknown as PlanDocument['steps'][number];
const plan = (steps: PlanDocument['steps']): PlanDocument => ({ steps, lanes: [] }) as unknown as PlanDocument;
const run = (p: PlanDocument, onDisk: string[]) =>
  critiquePlan(
    p,
    { probe: { exists: (path) => Promise.resolve(onDisk.includes(path)) }, forbidden: [] },
    new AbortController().signal,
  );

describe('plan critic and files', () => {
  it('lets a later step edit a file an earlier step creates', async () => {
    const result = await run(
      plan([step('1', [{ path: 'src/a.ts', isNew: true }]), step('2', [{ path: 'src/a.ts', isNew: false }])]),
      [],
    );
    expect(result.problems).toEqual([]);
  });
  it('rejects a step that creates a file which already exists', async () => {
    const result = await run(plan([step('1', [{ path: 'src/a.ts', isNew: true }])]), ['src/a.ts']);
    expect(result.problems.map((p) => p.kind)).toEqual(['file_exists']);
  });
  it('still rejects an edit of a file that exists nowhere', async () => {
    const result = await run(plan([step('1', [{ path: 'src/b.ts', isNew: false }])]), []);
    expect(result.problems.map((p) => p.kind)).toEqual(['missing_file']);
  });
});
