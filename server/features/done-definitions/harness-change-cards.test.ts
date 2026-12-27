/**
 * The done gate's harness check and `propose_test_change` agree (backlog approval-card-pending-stall): every file the
 * gate calls a harness change (tsconfig, vite.config, a runner config, package.json's test script) can be proposed on
 * a card, and a change a PERSON approved on such a card is no longer red; only the files the card names, and a change
 * nobody approved stays red (../sessions/session-verifier.ts › withHarnessCheck, ./harness-change.ts).
 */
import { describe, expect, it } from 'vitest';
import { fakePorts, scriptedModel } from '@cuckcode/agent-runtime/testing';
import type { DoneTask, DoneVerifier } from '../../../packages/agent-runtime/src/verifier/index.ts';
import {
  createTestChangeToolSet,
  type TestChangeProposal,
} from '../../../packages/agent-runtime/src/tools/tests/propose-change.ts';
import { withHarnessCheck } from '../sessions/session-verifier.ts';
import { harnessChanges } from './harness-change.ts';

const GREEN: DoneVerifier = {
  verify: () =>
    Promise.resolve({
      reasons: [],
      report: {
        checksRun: [],
        checksSkipped: [],
        changedPaths: [],
        coveredPaths: [],
        definitionVersion: null,
        results: [],
        mutation: null,
        agrees: true,
      },
    }),
};

const task: DoneTask = {
  id: 't',
  sessionId: 's-worker',
  projectId: 'p',
  changedPaths: ['vite.config.ts', 'tsconfig.json', 'src/app.ts'],
  addedTests: [],
};

const before: Readonly<Record<string, string>> = {
  'vite.config.ts': 'export default { server: {} };',
  'tsconfig.json': '{ "include": ["src"] }',
  'src/app.ts': 'export const a = 1;',
};
const now: Readonly<Record<string, string>> = {
  'vite.config.ts': 'export default { server: { cors: true } };',
  'tsconfig.json': '{ "include": ["src", "scripts"] }',
  'src/app.ts': 'export const a = 2;',
};
const changesOf = (changed: DoneTask) =>
  harnessChanges(
    changed.changedPaths,
    (file) => Promise.resolve(now[file] ?? null),
    (file) => Promise.resolve(before[file] ?? null),
  );

describe('the done gate honours the person’s approved test-change cards', () => {
  it('a harness change on an approved card is not red; one nobody approved still is', async () => {
    const unapproved = await withHarnessCheck(GREEN, changesOf).verify(task, new AbortController().signal);
    expect(unapproved.report.agrees).toBe(false);
    expect(unapproved.reasons.filter((reason) => reason.startsWith('harness change'))).toHaveLength(2);

    const approvedFor: string[] = [];
    const onlyVite = withHarnessCheck(GREEN, changesOf, (asked) => {
      approvedFor.push(asked.sessionId);
      return Promise.resolve(new Set(['vite.config.ts']));
    });
    const partly = await onlyVite.verify(task, new AbortController().signal);
    expect(approvedFor).toEqual(['s-worker']);
    expect(partly.report.agrees).toBe(false);
    expect(partly.reasons.some((reason) => reason.includes('vite.config.ts'))).toBe(false);
    expect(partly.reasons.some((reason) => reason.includes('tsconfig.json'))).toBe(true);

    const both = withHarnessCheck(GREEN, changesOf, () =>
      Promise.resolve(new Set(['./vite.config.ts', 'tsconfig.json'])),
    );
    const green = await both.verify(task, new AbortController().signal);
    expect(green.report.agrees).toBe(true);
    expect(green.reasons).toEqual([]);
  });
});

describe('propose_test_change takes every file the done gate calls a harness change', () => {
  const toolOf = () => {
    const seen: TestChangeProposal[] = [];
    const [tool] = createTestChangeToolSet({
      propose: (_session, proposal) => {
        seen.push(proposal);
        return Promise.resolve({ ok: true, card: { id: 'a', status: 'pending', paths: proposal.paths, next: '' } });
      },
      list: () => Promise.resolve([]),
    }).create({ ports: fakePorts({ model: scriptedModel([]) }), jsonSchemaOf: () => ({ type: 'object' }) });
    if (tool === undefined) throw new Error('no tool');
    const propose = (paths: readonly string[]) =>
      tool.execute(
        { session: { id: 's' }, signal: new AbortController().signal } as unknown as Parameters<typeof tool.execute>[0],
        { paths, reason: 'the dev server needs CORS for the preview', change: 'cors: true' },
      );
    return { seen, propose };
  };

  it.each([
    'vite.config.ts',
    'tsconfig.json',
    'tsconfig.app.json',
    'packages/web/jsconfig.json',
    'mypy.ini',
    'vitest.config.ts',
    'package.json',
    'pyproject.toml',
  ])('%s can be proposed', async (file) => {
    const { seen, propose } = toolOf();
    const answer = await propose([file]);
    expect(answer.ok).toBe(true);
    expect(seen[0]?.paths).toEqual([file]);
  });

  it('ordinary code is still refused (edit it directly)', async () => {
    const { seen, propose } = toolOf();
    const answer = await propose(['src/app.ts']);
    expect(answer.ok).toBe(false);
    expect(seen).toHaveLength(0);
  });
});
