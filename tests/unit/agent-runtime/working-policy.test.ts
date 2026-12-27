/**
 * The working policy (A4g.14): one source, both choices, every rule with its reason; `run_tests` follows the setting
 * by itself; the starting context shows the policy's text.
 */
import { describe, expect, it } from 'vitest';
import {
  buildStartingContext,
  DEFAULT_TEST_POLICY,
  familyFor,
  TEST_POLICIES,
  TEST_STEPS,
  testSelection,
  WORKING_POLICY_RULES,
  workingPolicySection,
  workingPolicyText,
} from '@cuckcode/agent-runtime';
import { attachHostExtension, createCatalogue, TESTS, type AnyAgentTool } from '@cuckcode/agent-runtime/tools';
import { fakePorts, scriptedModel } from '@cuckcode/agent-runtime/testing';
import type { AgentSession, TestPolicy } from '@cuckcode/agent-runtime';

describe('the working policy', () => {
  it('defaults to speed first and selects per step', () => {
    expect(DEFAULT_TEST_POLICY).toBe('speed-first');
    const table = TEST_POLICIES.flatMap((policy) =>
      TEST_STEPS.map((step) => `${policy}/${step}:${testSelection(policy, step).targeted ? 'targeted' : 'full'}`),
    );
    expect(table).toEqual([
      'speed-first/change:targeted',
      'speed-first/merge:targeted',
      'speed-first/gate:full',
      'thorough/change:targeted',
      'thorough/merge:full',
      'thorough/gate:full',
    ]);
  });

  it('every rule has its reason, and the text names the project’s choice', () => {
    expect(WORKING_POLICY_RULES.every((rule) => rule.reason.length > 20)).toBe(true);
    expect(new Set(WORKING_POLICY_RULES.map((rule) => rule.id)).size).toBe(WORKING_POLICY_RULES.length);
    const speed = workingPolicyText('speed-first');
    const thorough = workingPolicyText('thorough');
    expect(speed.startsWith('# Working policy (speed first)')).toBe(true);
    expect(thorough).toContain('runs every test');
    expect(speed).not.toContain('runs every test');
    for (const rule of WORKING_POLICY_RULES) expect(speed).toContain(rule.reason);
  });

  it('holds the 2026-11-19 lessons: size to the change, capped containers, the desktop first, delivered not built', () => {
    const ids = WORKING_POLICY_RULES.map((rule) => rule.id);
    for (const id of [
      'policy.size',
      'policy.memory',
      'policy.containers',
      'policy.desktop',
      'policy.private-display',
      'policy.scripts',
      'policy.detached-env',
      'policy.spend',
      'policy.delivered',
    ])
      expect(ids).toContain(id);
    // A small change is one agent, proven by its own typecheck and tests; heavy proof and rebuilds batch.
    expect(ids.indexOf('policy.size')).toBe(ids.indexOf('policy.change') + 1);
    const speed = workingPolicyText('speed-first');
    expect(speed).toContain('--memory-swap');
    expect(speed).toContain('rebuilt once per batch');
  });

  it('holds the non-result lesson next to the waits rule: a step’s result is checked before it counts as done', () => {
    const ids = WORKING_POLICY_RULES.map((rule) => rule.id);
    expect(ids.indexOf('policy.results')).toBe(ids.indexOf('policy.waits') + 1);
    const speed = workingPolicyText('speed-first');
    expect(speed).toContain('Waiting on the monitor');
    expect(speed).toContain('139 files staged and uncommitted');
  });

  it('the starting context lists it with its text, and its text is in the system prompt', () => {
    const built = buildStartingContext({
      memoryBlock: null,
      sections: [workingPolicySection('speed-first'), { kind: 'instructions', label: 'AGENTS.md', text: 'x' }],
      family: familyFor(null),
      summary: null,
      tools: [],
    });
    expect(built.context.items[0]).toMatchObject({
      label: 'Working policy (speed first)',
      text: workingPolicyText('speed-first'),
    });
    expect(built.context.items[1]?.text).toBeUndefined();
    expect(built.system.startsWith(workingPolicyText('speed-first'))).toBe(true);
  });
});

const SESSION: AgentSession = {
  id: 'sess-1',
  projectId: 'proj-1',
  profile: 'code',
  mode: 'acceptEdits',
  parentId: null,
  subagent: null,
  title: 't',
  status: 'running',
  ledger: { kind: 'session', projectId: 'proj-1', sessionId: 'sess-1' },
  createdAt: 0,
  updatedAt: 0,
};

async function runTests(
  policy: TestPolicy | null,
  input: unknown,
  picked: { readonly files: readonly string[] | null; readonly note?: string } = { files: null },
): Promise<readonly unknown[]> {
  const started: unknown[] = [];
  const ports = fakePorts({ model: scriptedModel([]) });
  const job = {
    id: 'j',
    status: 'queued',
    snapshot: 'a',
    stale: false,
    cached: false,
    summary: null,
    waitingFor: null,
    output: null,
    ...picked,
  };
  attachHostExtension(ports, TESTS, {
    start: (_sessionId, options) => {
      started.push(options.targeted);
      return Promise.resolve({ ok: true, job });
    },
    get: () => Promise.resolve(job),
    ...(policy === null ? {} : { policy: () => Promise.resolve(policy) }),
  });
  const tool: AnyAgentTool | undefined = createCatalogue({ ports, jsonSchemaOf: () => ({}) }).get('run_tests');
  if (tool === undefined) throw new Error('no run_tests');
  const parsed = await tool.input['~standard'].validate(input);
  if (!('value' in parsed)) return [`invalid: ${String(parsed.issues[0]?.message)}`];
  const result = await tool.execute(
    {
      session: SESSION,
      ports,
      ledger: SESSION.ledger,
      signal: new AbortController().signal,
      emitPart: () => undefined,
    },
    parsed.value,
  );
  const selection = result.ok ? (result.value as { selection?: { why: string; targeted: boolean } }).selection : null;
  return [...started, selection?.why ?? 'refused', selection?.targeted];
}

describe('run_tests follows the project’s setting', () => {
  it('a merge is targeted under speed first and full under thorough; the gate is full; an override wins', async () => {
    expect((await runTests('speed-first', { step: 'merge' }))[0]).toBe(true);
    expect((await runTests('thorough', { step: 'merge' }))[0]).toBe(false);
    expect((await runTests(null, { step: 'merge' }))[0]).toBe(true);
    expect((await runTests('speed-first', { step: 'gate' }))[0]).toBe(false);
    expect((await runTests('thorough', {}))[0]).toBe(true);
    expect((await runTests('thorough', { step: 'merge', targeted: true }))[0]).toBe(true);
    expect((await runTests('thorough', { step: 'later' }))[0]).toMatch(/^invalid: step/);
  });

  it('never answers "targeted" for a run that runs every test: it says so and why (issue 2026-12-11)', async () => {
    const note = 'Every test runs: the change touched package.json, which no test imports by a relative path.';
    expect(await runTests('speed-first', { step: 'change' }, { files: null, note })).toEqual([true, note, false]);
    const [, why, targeted] = await runTests('speed-first', { step: 'change' }, { files: null });
    expect(why).toMatch(/^every test runs/);
    expect(targeted).toBe(false);
    expect(await runTests('speed-first', { step: 'change' }, { files: ['src/a.test.ts'] })).toEqual([
      true,
      'speed first: while changing, only the tests of the files you touched',
      true,
    ]);
  });
});
