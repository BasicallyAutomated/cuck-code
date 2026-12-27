/**
 * verify-session-checks (A2b.16 and A4g.9, their session wiring): live sessions in the LOCAL app (SQLite,
 * LOCAL_MODULES, the in-process engine, the default local hosting with its project host on the project's folder and
 * the folder gate) are offered the check budget and co-editing. Only the vendor is a stand-in: a scripted model port.
 *
 *  A2b.16  a Balanced turn's checks are planned before its work (the plan and its why kept under the reply's id, the
 *          `checks` folder offered) and its reviewer runs through `checkBudgetHost` (a run recorded); under the
 *          project's Conservative preset the reviewer is skipped for the same low-risk turn and the action goes to the
 *          person instead (no reviewer call, no run recorded, the card says why). The supervisor's judgment (the
 *          app's own port, installed by the sessions host) and the ladder's no-tests review are skipped under
 *          Conservative and run under Full, each run recorded with what it caught.
 *  A4g.9   two sessions on one file: the first opens its shared copy, the second joins it and sees the first on it; the
 *          second's direct write_file of it is refused `shared_copy` (the disk keeps the copy's text); the Code tab's
 *          writeCodeFile of the same path is refused; the supervisor's share call groups two parts on one file.
 *
 *  A2b.16  (cc392) the local person, as the app builds them (no grant added by the proof), may pick Auto and the
 *          reviewer runs (the same person with no mode grant, which is the base before cc392, is refused Auto); with a
 *          definition of done the turn's verifier is `projectVerifier` with its definition on the budget: under
 *          Conservative a non-required check is not run, under Full it is; a session a workflow starts plans its tasks
 *          under that workflow (its Conservative level beats the project's Full); a subagent's planned checks are on
 *          its crew card (`SubagentNode.checks`).
 *  A4g.9   (cc392) the supervisor's split step: a reply that starts two coders on one feature whose tasks name the same
 *          file puts them on one shared copy at the second's start; each one's direct write is refused and both
 *          edits land in the one copy, which reaches the disk through release_shared.
 *
 * Mutants (./wiring-mutants.ts), each failing the check it names: `checkBudgetOff` (the decorators not attached)
 * fails the Balanced check; `guardDropped` (no write guard around the turn's host) fails the shared-copy check;
 * `definitionUnbudgeted` (the verifier's definition not passed through the budget) fails the verifier check;
 * `noSplit` (the split step never runs) fails the split check.
 */
import type { ModelEvent, ModelPort, ModelRequest } from '@cuckcode/agent-runtime';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  CheckBudgetView,
  CheckPlanList,
  PermissionRequestPart,
  StreamEvent,
} from '../../../src/api/contract/index.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { localPrincipal } from '../auth/local.ts';
import { REVIEWER_SKIPPED_REASON } from '@cuckcode/agent-runtime/checks';
import { doneDb } from '../done-definitions/repo.ts';
import type { SubagentList } from '../../../src/api/contract/index.ts';
import { coEditingOf } from '../co-editing/workspace.ts';
import { LOCAL_MODULES } from '../index.ts';
import { shareSplitWork } from '../supervisor/co-edit-share.ts';
import { defaultHosting, setSessionHosting } from './hosting.ts';
import { answerPermission, reply, startSession } from './service.ts';
import { setSessionWiringMutant, type SessionWiringMutant } from './wiring-mutants.ts';
import { sessionChecks } from './session-checks.ts';
import { budgetedJudgment, SUPERVISOR_SKIPPED_REASON } from '../check-budget/supervisor-judgment.ts';
import type { JudgmentPort } from '../supervisor/judgment.ts';
import { supervisorOf } from '../supervisor/state.ts';
import { LADDER_REVIEW_REASON } from '@cuckcode/agent-runtime/subagents';

const TOKEN = randomBytes(24).toString('hex');
const usage = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
const done = (stopReason: 'end_turn' | 'tool_use'): ModelEvent => ({
  type: 'done',
  stopReason,
  modelId: 'scripted',
  tier: 'standard',
  usage,
  hops: [],
});

/** One scripted step: a tool call, or the closing words; a function reads the tool results so far (an id it got). */
type Fixed = { readonly tool: string; readonly input: unknown } | { readonly say: string };
type Step = Fixed | ((results: readonly string[]) => Fixed);

interface Script {
  steps: readonly Step[];
  /** A subagent's own steps, by the order it first asked (A4g.9's split check); empty: none run. */
  subagentSteps: readonly (readonly Step[])[];
  reviewerCalls: number;
  /** Every agent request's tool names, and the tool results it carried. */
  requests: ModelRequest[];
}

const script: Script = { steps: [], subagentSteps: [], reviewerCalls: 0, requests: [] };
/** The subagents in the order they first asked, and a gate their first step waits at until all of them have. */
const seen: string[] = [];
let allStarted: () => void = () => undefined;
let started: Promise<void> = Promise.resolve();

const resultsOf = (request: ModelRequest): string[] =>
  request.messages.flatMap((m) => m.content).flatMap((part) => (part.type === 'tool_result' ? [part.content] : []));

const model: ModelPort = {
  async *stream(request) {
    await new Promise((resolve) => setTimeout(resolve, 2));
    if (request.ledger.kind === 'reviewerCheck') {
      script.reviewerCalls += 1;
      yield { type: 'text.delta', text: '{"verdict":"allow"}' };
      yield done('end_turn');
      return;
    }
    if (request.tier?.reason === LADDER_REVIEW_REASON) {
      yield { type: 'text.delta', text: '{"verdict":"pass"}' };
      yield done('end_turn');
      return;
    }
    script.requests.push(request);
    const results = resultsOf(request);
    let steps = script.steps;
    if (request.ledger.kind === 'subagent') {
      const subagentId = request.ledger.subagentId;
      if (!seen.includes(subagentId)) seen.push(subagentId);
      if (seen.length >= script.subagentSteps.length) allStarted();
      // Every subagent's first step waits until all have started (the split happens as the last one starts).
      if (results.length === 0) await Promise.race([started, new Promise((resolve) => setTimeout(resolve, 20_000))]);
      steps = script.subagentSteps[seen.indexOf(subagentId)] ?? [];
    }
    const next = steps[results.length] ?? { say: 'Done.' };
    const step = typeof next === 'function' ? next(results) : next;
    if ('say' in step) {
      yield { type: 'text.delta', text: step.say };
      yield done('end_turn');
      return;
    }
    yield {
      type: 'tool_use',
      id: `c-${String(results.length)}-${String(Date.now())}-${String(Math.random()).slice(2, 8)}`,
      name: step.tool,
      input: step.input,
    };
    yield done('tool_use');
  },
};

class CheckFailed extends Error {}
const must = (ok: boolean, what: string): void => {
  if (!ok) throw new CheckFailed(what);
};

describe('verify-session-checks (local app, sqlite)', () => {
  let t: TestServer;
  let root: string;
  let projectId: string;
  let projectDir: string;
  let principal: Principal;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'cc-session-checks-'));
    // Its scripted model answers turns, not a reviewer, a critic or a plan gate: the old defaults (`tierA`).
    t = await testServer(
      { LOCAL_TOKEN: TOKEN, PROJECTS_ROOT: root, LOCAL_SANDBOX: 'off', CUCK_QUALITY_ARM: 'tierA' },
      LOCAL_MODULES,
    );
    const services = t.built.services;
    // The real local hosting (the project's host on its folder, the folder gate); only the vendor is scripted.
    setSessionHosting(services, { ...defaultHosting(services), model: () => model });
    const project = await call<{ id: string; dir?: string }>('POST', '/v1/code/projects', {
      name: 'Checks',
      source: { kind: 'empty' },
    });
    projectId = project.id;
    // The local person as the app builds them: their Auto grant is the app's own (cc392), not the proof's.
    const local = await localPrincipal(t.handle.db, new Date());
    principal = local;
    const { openForCode } = await import('../code/workspace.ts');
    projectDir = (await openForCode(t.handle.db, services, local, projectId, 'read')).dir;
  });
  afterAll(async () => {
    setSessionWiringMutant(t.built.services, null);
    setSessionHosting(t.built.services, null);
    await t.close();
    await rm(root, { recursive: true, force: true });
  });

  async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
    const response = await t.request(method, url, { token: TOKEN, ...(body === undefined ? {} : { body }) });
    if (response.statusCode !== 200)
      throw new Error(`${method} ${url}: ${String(response.statusCode)} ${response.body}`);
    return (response.body === '' ? null : response.json<T>()) as T;
  }

  /** Runs one reply to its end, allowing every card it shows (and returning them). */
  async function turn(
    sessionId: string,
    runKey: string,
    steps: readonly Step[],
  ): Promise<{ readonly events: StreamEvent[]; readonly cards: PermissionRequestPart[] }> {
    script.steps = steps;
    script.requests = [];
    const events: StreamEvent[] = [];
    const cards: PermissionRequestPart[] = [];
    for await (const event of reply(
      t.built.services,
      principal,
      sessionId,
      runKey,
      'touch a.md',
      AbortSignal.timeout(60_000),
    )) {
      events.push(event);
      if (
        event.type === 'message.part' &&
        event.part.type === 'permission_request' &&
        event.part.status === 'pending'
      ) {
        cards.push(event.part);
        answerPermission(t.built.services, sessionId, event.part.id, 'allow_once');
      }
    }
    return { events, cards };
  }

  const reviewerRuns = async (): Promise<number> =>
    (await call<CheckBudgetView>('GET', `/v1/code/projects/${projectId}/check-budget`)).spend.find(
      (entry) => entry.kind === 'reviewer',
    )?.runs ?? 0;

  const planOf = async (sessionId: string, taskId: string) =>
    (
      await call<CheckPlanList>('GET', `/v1/code/projects/${projectId}/check-budget/plans?sessionId=${sessionId}`)
    ).data.find((plan) => plan.taskId === taskId) ?? null;

  const offered = (name: string): boolean =>
    script.requests.some((request) => request.tools.some((tool) => tool.name === name));

  const toolResults = (): string[] =>
    script.requests.flatMap((request) =>
      request.messages.flatMap((m) => m.content).flatMap((part) => (part.type === 'tool_result' ? [part.content] : [])),
    );

  async function setPreset(preset: 'balanced' | 'conservative' | 'full'): Promise<void> {
    await call('PUT', `/v1/code/projects/${projectId}/check-budget/levels`, { scope: 'project', preset, switches: {} });
  }

  let runs = 0;
  const runKey = (name: string): string => {
    runs += 1;
    return `${name}-${String(runs)}`;
  };

  /** A2b.16, Balanced: the turn's plan and why are kept, `checks` offered, the reviewer runs through the budget. */
  async function balancedCheck(): Promise<void> {
    await setPreset('balanced');
    const session = await startSession(t.built.services, principal, projectId, { mode: 'auto', title: 'balanced' });
    const before = await reviewerRuns();
    const reviewerBefore = script.reviewerCalls;
    const key = runKey('balanced');
    const { cards } = await turn(session.id, key, [{ tool: 'run_command', input: { command: 'touch a.md' } }]);
    const plan = await planOf(session.id, key);
    must(plan !== null, 'the reply has a plan kept under its id');
    must(plan?.preset === 'balanced', `the plan is Balanced (got ${String(plan?.preset)})`);
    must((plan?.summary ?? '') !== '' && (plan?.reasons.length ?? 0) > 0, 'the plan says why');
    must(plan?.checks.find((check) => check.kind === 'reviewer')?.run === true, 'Balanced plans the reviewer');
    must(offered('get_check_budget'), 'the checks folder is offered');
    must(script.reviewerCalls > reviewerBefore, 'the reviewer was asked');
    must(cards.length === 0, 'the reviewer allowed the action: no card');
    must((await reviewerRuns()) === before + 1, 'the reviewer run is recorded through checkBudgetHost');
  }

  /** A2b.16, Conservative: the same low-risk turn skips the reviewer; the person decides instead. */
  async function conservativeCheck(): Promise<void> {
    await setPreset('conservative');
    const session = await startSession(t.built.services, principal, projectId, { mode: 'auto', title: 'conservative' });
    const before = await reviewerRuns();
    const reviewerBefore = script.reviewerCalls;
    const key = runKey('conservative');
    const { cards } = await turn(session.id, key, [{ tool: 'run_command', input: { command: 'touch b.md' } }]);
    const plan = await planOf(session.id, key);
    must(plan?.preset === 'conservative', 'the plan is Conservative');
    must(plan?.checks.find((check) => check.kind === 'reviewer')?.run === false, 'Conservative skips the reviewer');
    must(script.reviewerCalls === reviewerBefore, 'no reviewer call');
    must((await reviewerRuns()) === before, 'no reviewer run recorded');
    must(
      cards.some((card) => (card.reason ?? '').includes(REVIEWER_SKIPPED_REASON)),
      'the action went to the person, saying the budget skipped the reviewer',
    );
  }

  /** A4g.9: two sessions on one file share its copy; a direct write and a tree save of it are refused. */
  async function sharedCopyCheck(): Promise<void> {
    const file = `shared-${String(runs)}.ts`;
    await writeFile(path.join(projectDir, file), 'export const a = 1;\n');
    const first = await startSession(t.built.services, principal, projectId, { mode: 'acceptEdits', title: 'first' });
    const second = await startSession(t.built.services, principal, projectId, { mode: 'acceptEdits', title: 'second' });
    await turn(first.id, runKey('first'), [{ tool: 'open_shared_file', input: { path: file } }]);
    must(offered('open_shared_file'), 'the co-edit folder is offered');
    must(coEditingOf(t.built.services).service.isShared(projectId, file), 'the first session opened the shared copy');
    await turn(second.id, runKey('second'), [
      { tool: 'open_shared_file', input: { path: file } },
      { tool: 'write_file', input: { path: file, content: 'export const a = 2;\n' } },
    ]);
    const [opened, written] = toolResults().slice(-2);
    must((opened ?? '').includes('first'), 'the second session sees the first on the shared copy');
    must((written ?? '').includes('is shared'), `the direct write is refused shared_copy (got ${String(written)})`);
    must(
      (await readFile(path.join(projectDir, file), 'utf8')) === 'export const a = 1;\n',
      'the disk keeps the shared copy’s text',
    );
    const saved = await t.request('PUT', `/v1/code/projects/${projectId}/file`, {
      token: TOKEN,
      body: { path: file, content: 'x', baseEtag: null },
    });
    must(saved.statusCode === 403 && saved.body.includes('is shared'), `writeCodeFile is refused (${saved.body})`);
  }

  /** A2b.16 (d): the local person may pick Auto and its reviewer runs; with no mode grant (the base) Auto is refused. */
  async function localAutoCheck(): Promise<void> {
    await setPreset('balanced');
    const fresh = await localPrincipal(t.handle.db, new Date());
    const session = await startSession(t.built.services, fresh, projectId, { mode: 'auto', title: 'local auto' });
    must(session.mode === 'auto', `the local person's session runs in Auto (got ${session.mode})`);
    const reviewerBefore = script.reviewerCalls;
    script.steps = [{ tool: 'run_command', input: { command: 'touch auto.md' } }];
    for await (const _event of reply(
      t.built.services,
      fresh,
      session.id,
      runKey('auto'),
      'touch auto.md',
      AbortSignal.timeout(60_000),
    ));
    must(script.reviewerCalls > reviewerBefore, 'the reviewer decided the local Auto session’s action');
    const ungranted: Principal = { ...fresh, server: { permissions: new Set() } };
    let refused = false;
    try {
      await startSession(t.built.services, ungranted, projectId, { mode: 'auto', title: 'no grant' });
    } catch {
      refused = true;
    }
    must(refused, 'with no mode grant (the base) Auto is refused');
  }

  const verdictsOf = async (sessionId: string): Promise<readonly string[][]> =>
    (
      await doneDb(t.handle.db)
        .selectFrom('code_done_verdicts')
        .select(['results'])
        .where('session_id', '=', sessionId)
        .orderBy('at', 'asc')
        .execute()
    ).map((row) =>
      (typeof row.results === 'string'
        ? (JSON.parse(row.results) as { checkId: string }[])
        : (row.results as { checkId: string }[])
      ).map((result) => result.checkId),
    );

  /** A2b.16 (a): the turn's verifier is the project's, its definition through `host.definition`. */
  async function verifierCheck(): Promise<void> {
    await call('PUT', `/v1/code/projects/${projectId}/done`, {
      // A preview check: with no preview here it answers `skipped` at once, so whether it RAN is the only question.
      checks: [{ kind: 'preview', id: 'lint-ish', path: '/', expectStatus: 200, screenshot: false }],
      required: [],
      mutation: { enabled: false, maxMutants: 5, timeoutMs: 60_000 },
      baseVersion:
        (await call<{ definition: { version: number } | null }>('GET', `/v1/code/projects/${projectId}/done`))
          .definition?.version ?? null,
    });
    await setPreset('conservative');
    const lean = await startSession(t.built.services, principal, projectId, { mode: 'acceptEdits', title: 'lean' });
    await turn(lean.id, runKey('lean'), [{ tool: 'write_file', input: { path: 'v1.md', content: 'v1\n' } }]);
    const leanVerdicts = await verdictsOf(lean.id);
    must(leanVerdicts.length === 1, `the verifier ran once at the turn's end (got ${String(leanVerdicts.length)})`);
    must(
      !(leanVerdicts[0] ?? []).includes('lint-ish'),
      'Conservative: the non-required check is not run (the definition came through the budget)',
    );
    await setPreset('full');
    const deep = await startSession(t.built.services, principal, projectId, { mode: 'acceptEdits', title: 'deep' });
    await turn(deep.id, runKey('deep'), [{ tool: 'write_file', input: { path: 'v2.md', content: 'v2\n' } }]);
    must((await verdictsOf(deep.id))[0]?.includes('lint-ish') === true, 'Full: the same check runs');
  }

  /** A2b.16 (c): a session a workflow starts plans its tasks under that workflow's level. */
  async function workflowCheck(): Promise<void> {
    await setPreset('full');
    const workflowId = `wf-${String(runs)}`;
    await call('PUT', `/v1/code/projects/${projectId}/check-budget/levels`, {
      scope: 'workflow',
      scopeId: workflowId,
      preset: 'conservative',
      switches: {},
    });
    const session = await startSession(t.built.services, principal, projectId, {
      mode: 'acceptEdits',
      title: 'from a workflow',
      workflowId,
    });
    const { sessionWorkflowOf } = await import('./workflow-of.ts');
    must(
      (await sessionWorkflowOf(
        t.built.services,
        { userId: principal.userId, orgId: principal.org?.id ?? null },
        session.id,
      )) === workflowId,
      'the session records the workflow that started it',
    );
    const key = runKey('workflow');
    await turn(session.id, key, [{ say: 'nothing to do' }]);
    must((await planOf(session.id, key))?.preset === 'conservative', 'its task is planned under the workflow’s level');
    const plain = await startSession(t.built.services, principal, projectId, { mode: 'acceptEdits', title: 'plain' });
    const plainKey = runKey('plain');
    await turn(plain.id, plainKey, [{ say: 'nothing to do' }]);
    must((await planOf(plain.id, plainKey))?.preset === 'full', 'a session no workflow started keeps the project’s');
  }

  /** A4g.9: the supervisor splits two coders of one feature on one file onto one shared copy. */
  async function splitCheck(): Promise<void> {
    await setPreset('balanced');
    const file = `feature-${String(runs)}.ts`;
    const original = 'export const a = 1;\nexport const b = 1;\n';
    await writeFile(path.join(projectDir, file), original);
    seen.length = 0;
    started = new Promise<void>((resolve) => {
      allStarted = resolve;
    });
    const uuid = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/;
    const idIn = (text: string | undefined): string => uuid.exec(text ?? '')?.[0] ?? '';
    const claimIn = (text: string | undefined): string => /"id":"([^"]+)"/.exec(text ?? '')?.[1] ?? '';
    const coder = (name: string): readonly Step[] => [
      { tool: 'write_file', input: { path: file, content: `export const ${name} = 9;\n` } },
      { tool: 'open_shared_file', input: { path: file } },
      { tool: 'claim_region', input: { path: file, excerpt: `export const ${name} = 1;` } },
      (results) => ({
        tool: 'edit_shared',
        input: { path: file, claimId: claimIn(results[2]), oldText: `${name} = 1`, newText: `${name} = 2` },
      }),
      { tool: 'release_shared', input: { path: file, then: 'write' } },
    ];
    script.subagentSteps = [coder('a'), coder('b')];
    const session = await startSession(t.built.services, principal, projectId, { mode: 'acceptEdits', title: 'split' });
    await turn(session.id, runKey('split'), [
      { tool: 'start_subagent', input: { role: 'coder', title: 'part a', task: `Change a in ${file}.` } },
      { tool: 'start_subagent', input: { role: 'coder', title: 'part b', task: `Change b in ${file}.` } },
      (results) => ({ tool: 'wait_for_subagent', input: { subagentId: idIn(results[0]) } }),
      (results) => ({ tool: 'wait_for_subagent', input: { subagentId: idIn(results[1]) } }),
      { say: 'Both parts are done.' },
    ]);
    script.subagentSteps = [];
    const subResults = script.requests
      .filter((request) => request.ledger.kind === 'subagent')
      .map(resultsOf)
      .filter((results) => results.length >= 1);
    must(
      subResults.length > 0 && subResults.every((results) => (results[0] ?? '').includes('is shared')),
      `each part's direct write is refused: the split shared the file (${JSON.stringify(subResults.map((r) => r[0]))})`,
    );
    const opened = subResults
      .filter((results) => results.length >= 2)
      .map((results) => (JSON.parse(results[1] ?? '{}') as { agents?: readonly string[] }).agents ?? []);
    must(
      opened.length >= 2 && opened.every((agents) => agents.length === 2),
      `the split opened one shared copy with both parts on it (${JSON.stringify(opened)})`,
    );
    must(
      (await readFile(path.join(projectDir, file), 'utf8')) === 'export const a = 2;\nexport const b = 2;\n',
      'both parts’ edits reached the disk through the one copy’s release_shared',
    );
    // Backlog shared-file-stale-slots-wedge: both parts have ended, so neither holds a slot and the copy has ended.
    must(
      coEditingOf(t.built.services).service.get(projectId, file) === null,
      'the parts left the shared copy as their runs ended, and the copy ended',
    );
    const crew = await call<SubagentList>('GET', `/v1/code/sessions/${session.id}/subagents`);
    must(
      crew.data.length === 2 && crew.data.every((node) => node.checks?.preset === 'balanced'),
      `each subagent's card carries its planned checks (${JSON.stringify(crew.data.map((node) => node.checks))})`,
    );
  }

  it('A2b.16: the local person may pick Auto and its reviewer runs (no grant: refused)', localAutoCheck, 120_000);
  it('A2b.16: the turn’s done verifier takes its definition through the budget', () => verifierCheck(), 120_000);
  it('A2b.16: a workflow-started session plans under the workflow’s level', workflowCheck, 120_000);
  it('A4g.9: the supervisor’s split puts two coders of one feature on one shared copy', splitCheck, 180_000);
  it('A2b.16: a Balanced turn plans its checks and runs its reviewer through the budget', balancedCheck, 120_000);
  it('A2b.16: under Conservative the same turn skips the reviewer and asks the person', conservativeCheck, 120_000);
  it('A4g.9: two sessions share one file; direct writes and tree saves of it are refused', sharedCopyCheck, 120_000);

  it('A4g.9: the supervisor’s share call groups two parts of one feature on one file', () => {
    const plan = shareSplitWork(t.built.services, projectId, [
      { agentId: 'a', featureId: 'f', files: ['planned.ts'] },
      { agentId: 'b', featureId: 'f', files: ['planned.ts', 'other.ts'] },
    ]);
    expect(plan?.groups.map((group) => [group.path, group.agents])).toEqual([['planned.ts', ['a', 'b']]]);
  });

  it('A2b.16: the supervisor’s judgment and the ladder review are on the budget', async () => {
    const services = t.built.services;
    const session = await startSession(services, principal, projectId, { mode: 'auto', title: 'one-call checks' });
    const ledger = { kind: 'session' as const, projectId, sessionId: session.id };
    const owner = { userId: principal.userId, orgId: principal.org?.id ?? null };
    let judged = 0;
    const inner: JudgmentPort = {
      judge: () => {
        judged += 1;
        return Promise.resolve({ verdict: 'drifting', reason: 'scripted' });
      },
    };
    const review = { tier: { tier: 'standard' as const, reason: LADDER_REVIEW_REASON } };
    let reviewed = 0;
    const reviewer: ModelPort = {
      // eslint-disable-next-line @typescript-eslint/require-await -- an async generator is the stream's shape
      async *stream() {
        reviewed += 1;
        yield { type: 'text.delta', text: '{"verdict":"fail","reason":"scripted"}' };
        yield done('end_turn');
      },
    };
    const request = (): ModelRequest => ({
      ledger: { kind: 'subagent', projectId, sessionId: session.id, subagentId: 'sub-1' },
      ...review,
      modelId: null,
      system: '',
      messages: [],
      tools: [],
      signal: AbortSignal.timeout(10_000),
    });
    const drain = async (port: ModelPort): Promise<string> => {
      let text = '';
      for await (const event of port.stream(request())) if (event.type === 'text.delta') text += event.text;
      return text;
    };
    // Conservative: the supervisor (auto) and the ladder review (off) are skipped for a low-risk task.
    await setPreset('conservative');
    const checks = sessionChecks(services, principal, session, 'task-1');
    expect(checks).not.toBeNull();
    await checks?.planTask({ taskId: 'task-1', subagentId: null, input: 'rename a', mode: 'auto' });
    await checks?.planTask({ taskId: 'sub-1', subagentId: 'sub-1', input: 'rename a', mode: 'auto' });
    const skipped = await budgetedJudgment(services, inner).judge(
      { goal: 'g', trail: [], ledger, owner },
      AbortSignal.timeout(5_000),
    );
    expect([skipped.reason, judged]).toEqual([SUPERVISOR_SKIPPED_REASON, 0]);
    // The app's own supervisor port is the budgeted one (installed by the sessions host): it skips too, no call.
    const installed = await supervisorOf(services).judgment?.judge(
      { goal: 'g', trail: [], ledger, owner },
      AbortSignal.timeout(5_000),
    );
    expect(installed?.reason).toBe(SUPERVISOR_SKIPPED_REASON);
    expect([await drain(checks?.ladderModel(reviewer) ?? reviewer), reviewed]).toEqual(['', 0]);
    // Full: both run, and each records what it caught.
    await setPreset('full');
    await checks?.planTask({ taskId: 'task-1', subagentId: null, input: 'rename a', mode: 'auto' });
    await checks?.planTask({ taskId: 'sub-1', subagentId: 'sub-1', input: 'rename a', mode: 'auto' });
    const ran = await budgetedJudgment(services, inner).judge(
      { goal: 'g', trail: [], ledger, owner },
      AbortSignal.timeout(5_000),
    );
    expect([ran.verdict, judged]).toEqual(['drifting', 1]);
    expect(await drain(checks?.ladderModel(reviewer) ?? reviewer)).toContain('fail');
    const view = await call<CheckBudgetView>('GET', `/v1/code/projects/${projectId}/check-budget`);
    const runsOf = (kind: string) => view.spend.find((entry) => entry.kind === kind);
    expect([runsOf('supervisor')?.runs, runsOf('supervisor')?.caught]).toEqual([1, 1]);
    expect([runsOf('ladderReview')?.runs, runsOf('ladderReview')?.caught]).toEqual([1, 1]);
  });

  const MUTANTS: readonly (readonly [SessionWiringMutant, () => Promise<void>])[] = [
    ['checkBudgetOff', balancedCheck],
    ['guardDropped', sharedCopyCheck],
    ['definitionUnbudgeted', verifierCheck],
    ['noSplit', splitCheck],
  ];
  for (const [mutant, check] of MUTANTS) {
    it(`mutant ${mutant} is caught by its check`, async () => {
      setSessionWiringMutant(t.built.services, mutant);
      try {
        await expect(check()).rejects.toBeInstanceOf(CheckFailed);
      } finally {
        setSessionWiringMutant(t.built.services, null);
      }
    }, 120_000);
  }
});
