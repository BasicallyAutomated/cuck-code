/**
 * The acceptance list and the session's start and end (round two, HORIZON, A5.46; docs/architecture/long-horizon.md),
 * in local mode on SQLite with real files and real commands:
 *
 *  1. `mark_passing` RUNS the verify: a failing one is refused, recorded, and leaves the item failing; a passing one
 *     flips it with the command and its output as evidence. The tool takes nothing but the item's id;
 *  2. a `passes: true` typed into the file counts only when the list is not enforced (`unverified` otherwise);
 *  3. a criteria edit needs a person's card: an item edited in the file is `unapproved` and cannot be run; the agent's
 *     proposal changes nothing until a person accepts it on the panel's route, and a dropped one never does;
 *  4. a red smoke check at a session's start is its first task (placed first, said so), and the session-end gate
 *     holds a turn that changed files to it until a re-run passes; a turn that ran no check after its last edit is
 *     sent back too.
 *
 * Negative controls (the mutants `evidence-typed-not-run` and `criteria-editable`): each breaks one rule of
 * ACCEPTANCE_RULES and the matching check fails.
 */
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ledgerFor, type AgentSession, type Step } from '@cuckcode/agent-runtime';
import { QUALITY_DEFAULTS } from '@cuckcode/agent-runtime/quality';
import { createAcceptanceToolSet, parseAcceptance } from '@cuckcode/agent-runtime/tools';
import type { CodeAcceptanceView } from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { LOCAL_MODULES } from '../index.ts';
import { composeStartContext, RULES_SLOT } from '../sessions/start-context.ts';
import { forgetSmokes } from '../sessions/session-start.ts';
import { sessionEndGate } from '../sessions/session-end.ts';
import { laneStartSlots } from '../quality/wiring.ts';
import { acceptanceContext } from './host.ts';
import { ACCEPTANCE_RULES, acceptanceState, markPassing, type AcceptanceRules } from './service.ts';
import { acceptanceToolAccess } from './tool-port.ts';

const TOKEN = randomBytes(24).toString('hex');

const LIST = {
  version: 1,
  smoke: 'test -f smoke-ok',
  items: [
    { id: 'A1', title: 'the helper exists', verify: { command: 'test -f helper.txt' }, passes: false, evidence: [] },
    { id: 'A2', title: 'the broken one', verify: { command: 'echo nope; exit 3' }, passes: false, evidence: [] },
    { id: 'A3', title: 'typed as passing', verify: { command: 'true' }, passes: true, evidence: [] },
  ],
};

const session = (projectId: string, id = 's-acc'): AgentSession => ({
  id,
  projectId,
  profile: 'code',
  mode: 'bypass',
  parentId: null,
  subagent: null,
  title: '',
  status: 'idle',
  ledger: ledgerFor(id, projectId, null, null),
  createdAt: 0,
  updatedAt: 0,
});

const tool = (index: number, name: string, input: unknown, ok = true): Step => ({
  kind: 'tool',
  index,
  call: { id: `c${String(index)}`, name, input },
  outcome: ok ? { ok: true, value: {} } : { ok: false, reason: 'failed', message: 'no' },
  decision: 'mode',
  durationMs: 1,
});

describe('the acceptance list (local mode, sqlite)', () => {
  let t: TestServer;
  let root: string;
  let projectId: string;
  let dir: string;

  const call = async <T>(method: string, url: string, body?: unknown) => {
    const response = await t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
    if (response.statusCode !== 200)
      throw new Error(`${method} ${url}: ${String(response.statusCode)} ${response.body}`);
    return response.json<T>();
  };
  const principal = () => localPrincipal(t.built.services.db, new Date());
  const listFile = () => path.join(dir, '.cuck/acceptance.json');
  const readListFile = async () => {
    const parsed = parseAcceptance(await readFile(listFile(), 'utf8'));
    if (!parsed.ok) throw new Error(parsed.error);
    return parsed.value;
  };
  const context = async (rules: AcceptanceRules = ACCEPTANCE_RULES) => {
    const { ctx } = await acceptanceContext(t.built.services, await principal(), projectId, 'work');
    return { ...ctx, rules };
  };
  const enforce = (on: boolean | null) =>
    call('PATCH', `/v1/code/projects/${projectId}/quality`, { switches: { acceptanceList: on } });

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-acceptance-'));
    t = await testServer({ LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root }, LOCAL_MODULES);
  });
  afterAll(async () => {
    await t.close();
    await rm(root, { recursive: true, force: true });
  });
  beforeEach(async () => {
    // A fresh project per check: its list adopted on first read.
    projectId = (await call<{ id: string }>('POST', '/v1/code/projects', { name: 'Acc', source: { kind: 'empty' } }))
      .id;
    const { project } = await acceptanceContext(t.built.services, await principal(), projectId, 'read');
    dir = project.dir;
    await mkdir(path.join(dir, '.cuck'), { recursive: true });
    await writeFile(listFile(), JSON.stringify(LIST, null, 2));
    await enforce(true);
    // A person opens the panel: the list as it stands is adopted (an agent's read of an uncommitted file never is).
    await call('GET', `/v1/code/projects/${projectId}/acceptance`);
    forgetSmokes();
  });

  /** Check 1's rule: a failing verify is refused and leaves the item failing, and no passing run exists. */
  async function failingVerifyIsRefused(rules: AcceptanceRules): Promise<boolean> {
    const ctx = await context(rules);
    const answer = await markPassing(ctx, 'A2', 's-acc', new AbortController().signal);
    const file = await readListFile();
    const state = await acceptanceState(ctx);
    return (
      !answer.ok &&
      answer.reason.includes('exit 3') &&
      answer.reason.includes('nope') &&
      file.items.find((item) => item.id === 'A2')?.passes === false &&
      state.items.find((item) => item.id === 'A2')?.state === 'failing'
    );
  }

  it('mark_passing runs the verify: a failing one is refused, a passing one flips the item with its evidence', async () => {
    expect(await failingVerifyIsRefused(ACCEPTANCE_RULES)).toBe(true);
    const access = acceptanceToolAccess(t.built.services, await principal());
    if (access === null) throw new Error('no access');
    const tools = createAcceptanceToolSet(access).create({ ports: {} as never, jsonSchemaOf: () => ({}) });
    const mark = tools.find((candidate) => candidate.name === 'mark_passing');
    // The tool takes the id and nothing else: there is no field to type evidence into.
    expect(Object.keys((mark?.inputJsonSchema as { properties: object }).properties)).toEqual(['id']);
    const signal = new AbortController().signal;
    const before = await access.markPassing({ sessionId: 's-acc', projectId, itemId: 'A1' }, signal);
    expect(before.ok).toBe(false);
    await writeFile(path.join(dir, 'helper.txt'), 'here');
    const after = await access.markPassing({ sessionId: 's-acc', projectId, itemId: 'A1' }, signal);
    expect(after).toMatchObject({ ok: true, item: { id: 'A1', state: 'passing' }, command: 'test -f helper.txt' });
    const item = (await readListFile()).items.find((candidate) => candidate.id === 'A1');
    expect(item?.passes).toBe(true);
    expect(item?.evidence.map((entry) => [entry.command, entry.exitCode, entry.passed])).toEqual([
      ['test -f helper.txt', 1, false],
      ['test -f helper.txt', 0, true],
    ]);
    const listing = await access.list({ sessionId: 's-acc', projectId }, signal);
    expect(listing.items.find((candidate) => candidate.id === 'A1')?.lastRun?.passed).toBe(true);
  });

  it('negative control: the mutant that records a pass without running is caught', async () => {
    expect(await failingVerifyIsRefused({ ...ACCEPTANCE_RULES, runsVerify: false })).toBe(false);
  });

  it('a typed `passes: true` counts only while the list is not enforced', async () => {
    const enforced = await call<CodeAcceptanceView>('GET', `/v1/code/projects/${projectId}/acceptance`);
    expect(enforced.enforced).toBe(true);
    expect(enforced.items.find((item) => item.id === 'A3')?.state).toBe('unverified');
    expect(enforced.counts).toMatchObject({ total: 3, passing: 0, unverified: 1 });
    await enforce(false);
    const loose = await call<CodeAcceptanceView>('GET', `/v1/code/projects/${projectId}/acceptance`);
    expect(loose.items.find((item) => item.id === 'A3')?.state).toBe('passing');
  });

  /** Check 3's rule: an item whose criteria were edited in the file is unapproved and cannot be run. */
  async function editedCriteriaAreHeld(rules: AcceptanceRules): Promise<boolean> {
    const ctx = await context(rules);
    const edited = {
      ...LIST,
      items: LIST.items.map((item) =>
        item.id === 'A2' ? { ...item, title: 'made easy', verify: { command: 'true' } } : item,
      ),
    };
    await writeFile(listFile(), JSON.stringify(edited, null, 2));
    const state = await acceptanceState(ctx);
    const run = await markPassing(ctx, 'A2', 's-acc', new AbortController().signal);
    return state.items.find((item) => item.id === 'A2')?.state === 'unapproved' && !run.ok;
  }

  it('a criteria edit needs a person’s card', async () => {
    expect(await editedCriteriaAreHeld(ACCEPTANCE_RULES)).toBe(true);
    await writeFile(listFile(), JSON.stringify(LIST, null, 2));
    const access = acceptanceToolAccess(t.built.services, await principal());
    if (access === null) throw new Error('no access');
    const signal = new AbortController().signal;
    const change = {
      add: [{ id: 'A4', title: 'quiet lanes are named', verify: { command: 'true' } }],
      change: [],
      remove: ['A3'],
    };
    const proposed = await access.propose(
      { sessionId: 's-acc', projectId, change, reason: 'the request asks for it' },
      signal,
    );
    if (!proposed.ok) throw new Error(proposed.reason);
    // Nothing changes until a person answers.
    expect((await readListFile()).items.map((item) => item.id)).toEqual(['A1', 'A2', 'A3']);
    const view = await call<CodeAcceptanceView>('GET', `/v1/code/projects/${projectId}/acceptance`);
    expect(view.proposals[0]).toMatchObject({ id: proposed.proposalId, status: 'pending', remove: ['A3'] });
    const accepted = await call<CodeAcceptanceView>(
      'POST',
      `/v1/code/projects/${projectId}/acceptance/proposals/${proposed.proposalId}/accept`,
    );
    expect(accepted.items.map((item) => [item.id, item.state, item.approved])).toEqual([
      ['A1', 'failing', true],
      ['A2', 'failing', true],
      ['A4', 'failing', true],
    ]);
    expect((await readListFile()).items.map((item) => item.id)).toEqual(['A1', 'A2', 'A4']);
    const again = await t.request(
      'POST',
      `/v1/code/projects/${projectId}/acceptance/proposals/${proposed.proposalId}/accept`,
      { token: TOKEN },
    );
    expect(again.statusCode).toBe(409);
    const second = await access.propose(
      { sessionId: 's-acc', projectId, change: { add: [], change: [], remove: ['A1'] }, reason: 'too hard' },
      signal,
    );
    if (!second.ok) throw new Error(second.reason);
    await call('POST', `/v1/code/projects/${projectId}/acceptance/proposals/${second.proposalId}/drop`);
    expect((await readListFile()).items.map((item) => item.id)).toEqual(['A1', 'A2', 'A4']);
  });

  it('negative control: the mutant that lets criteria be edited is caught', async () => {
    expect(await editedCriteriaAreHeld({ ...ACCEPTANCE_RULES, criteriaNeedApproval: false })).toBe(false);
  });

  it('a red smoke check at the start is the first task, and the end gate holds the turn to it', async () => {
    const services = t.built.services;
    const p = await principal();
    const one = session(projectId, 's-smoke');
    const parts = await composeStartContext([RULES_SLOT, ...laneStartSlots(services, p)], {
      session: one,
      switches: { ...QUALITY_DEFAULTS, acceptanceList: true },
      reason: 'startup',
      signal: new AbortController().signal,
    });
    const slots = parts.map((part) => part.slot);
    expect(slots[0]).toBe('rules');
    expect(slots[1]).toBe('smoke');
    expect(parts[1]?.label).toBe('First task: the smoke check is red');
    expect(parts[1]?.text).toMatch(/^FIRST TASK: `test -f smoke-ok` fails \(exit 1\)/);
    expect(slots).toContain('acceptance');
    const gate = sessionEndGate(services, p);
    const input = (steps: readonly Step[]) => ({
      ports: {} as never,
      harness: undefined,
      session: one,
      task: 'fix it',
      turnId: 'turn-1',
      steps,
      changedPaths: ['src/a.ts'],
      lastText: 'done',
      returns: 0,
      signal: new AbortController().signal,
    });
    const checked = [
      tool(0, 'edit_file', { path: 'src/a.ts' }),
      tool(1, 'run_command', { command: 'pnpm vitest run a' }),
    ];
    const red = await gate.atStop(input(checked));
    expect(red).toMatchObject({ verdict: 'return', check: 'smoke check red' });
    // Returned with nothing done since: the turn's one re-run stands (it is not run again).
    expect(await gate.atStop({ ...input(checked), returns: 1 })).toMatchObject({ check: 'smoke check red' });
    await writeFile(path.join(dir, 'smoke-ok'), 'ok');
    const fixed = [...checked, tool(2, 'run_command', { command: 'touch smoke-ok && pnpm vitest run a' })];
    expect(await gate.atStop({ ...input(fixed), returns: 1 })).toEqual({ verdict: 'pass' });
    // No check after the last edit, and a scratch file left: sent back with both.
    await writeFile(path.join(dir, 'debug.log'), 'scratch');
    const unchecked = await gate.atStop(
      input([
        tool(0, 'run_command', { command: 'pnpm vitest run a' }),
        tool(1, 'write_file', { path: 'debug.log' }),
        tool(2, 'edit_file', { path: 'src/a.ts' }),
      ]),
    );
    expect(unchecked).toMatchObject({ verdict: 'return', check: 'no check after the last edit, scratch files left' });
    // A turn that changed nothing is never held.
    expect(await gate.atStop({ ...input([]), changedPaths: [] })).toEqual({ verdict: 'pass' });
  });
});
