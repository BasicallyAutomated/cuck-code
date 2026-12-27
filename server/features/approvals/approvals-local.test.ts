/**
 * Approvals in LOCAL mode (SQLite, one person; ./service.ts): the person answers the cards their agents file, from
 * the same machine (its fixed "session" is never the filing session), and every rule that needs no second person
 * holds as in the old hosted build: the hash they saw, the actions and scopes offered, edits checked against the form,
 * executing exactly once, bulk for low risk only, reassigning (the person, or the owner's role that stands for
 * them), cancelling, the expiry and escalation jobs, policies and their evaluation, and hand-back cards (Run once,
 * exactly that command). The second-person parts of ./approvals.test.ts (members, other organisations, another
 * session, a recent sign-in) are the old hosted build's.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  ApprovalBatchResult,
  ApprovalCounts,
  ApprovalCreated,
  ApprovalExecutionClaim,
  ApprovalRequest,
  ApprovalRouting,
  CursorPage,
  HandBackPart,
  TrustEvaluation,
  TrustPolicy,
  TrustPolicyList,
} from '../../../src/api/contract/index.ts';
import { testServer, type TestServer } from '../../test/harness.ts';
import { LOCAL_ORG_ID, LOCAL_USER_ID } from '../auth/local.ts';
import { notificationsDb } from '../notifications/repo.ts';
import { offerHandBack, setHandBackRunner } from './hand-backs.ts';
import { approvalsDb } from './repo.ts';
import { hashArgs } from './service.ts';

const TOKEN = randomBytes(24).toString('hex');
const MINUTE = 60_000;

describe('approvals (local mode, sqlite)', () => {
  let t: TestServer;
  let askAll: string;

  beforeAll(async () => {
    t = await testServer({ LOCAL_TOKEN: TOKEN });
    const policy = await t.request('POST', '/v1/approval-policies', {
      token: TOKEN,
      body: { scope: 'org', subject: { kind: 'default', id: null, name: null }, level: 'ask_all' },
    });
    expect(policy.statusCode, policy.body).toBe(200);
    askAll = policy.json<TrustPolicy>().id;
  });
  afterAll(async () => t.close());

  const agent = { kind: 'agent', id: 'local-agent', name: 'Your agent', ownerId: LOCAL_USER_ID };
  const file = (extra: Record<string, unknown> = {}) =>
    t.request('POST', '/v1/approvals', {
      token: TOKEN,
      body: {
        tool: 'shell.run',
        title: 'Run the migration',
        args: { command: 'pnpm db:migrate' },
        preview: { kind: 'command', data: {} },
        risk: 'low',
        source: 'agent',
        requester: agent,
        ...extra,
      },
    });
  const created = async (extra: Record<string, unknown> = {}) => {
    const response = await file(extra);
    if (response.statusCode !== 200) throw new Error(`${String(response.statusCode)}: ${response.body}`);
    return response.json<ApprovalCreated>();
  };
  const decide = (approval: ApprovalRequest, body: Record<string, unknown> = {}) =>
    t.request('POST', `/v1/approvals/${approval.id}/decision`, {
      token: TOKEN,
      body: { actionId: 'approve', argsHash: approval.argsHash, ...body },
    });
  const code = (response: { json: () => unknown }) => (response.json() as { error: { code: string } }).error.code;
  const row = (id: string) =>
    approvalsDb(t.handle.db).selectFrom('approval_requests').selectAll().where('id', '=', id).executeTakeFirstOrThrow();
  const runJobsOf = async (type: string) => {
    await sql`update jobs set run_at = now() where type = ${type}`.execute(t.handle.db);
    await t.runJobs();
  };

  it('files a pending card for the person, lists, gets and counts it, and notifies them', async () => {
    const { approval, executionToken } = await created();
    expect(approval).toMatchObject({
      status: 'pending',
      argsHash: hashArgs({ command: 'pnpm db:migrate' }),
      assignee: { kind: 'user', id: LOCAL_USER_ID, name: 'You' },
      policy: { level: 'ask_all', policyId: askAll },
    });
    expect((await row(approval.id)).token_hash).not.toContain(executionToken);
    // The machine's fixed session id is not recorded as the filing session.
    expect((await row(approval.id)).created_session).toBeNull();
    const page = (await t.request('GET', '/v1/approvals?limit=50&state=pending', { token: TOKEN })).json<
      CursorPage<ApprovalRequest>
    >();
    expect(page.data.map((item) => item.id)).toContain(approval.id);
    expect((await t.request('GET', `/v1/approvals/${approval.id}`, { token: TOKEN })).json<ApprovalRequest>().id).toBe(
      approval.id,
    );
    const counts = (await t.request('GET', '/v1/approvals/counts', { token: TOKEN })).json<ApprovalCounts>();
    expect(counts.assignedToMe).toBeGreaterThanOrEqual(1);
    const notified = await notificationsDb(t.handle.db)
      .selectFrom('notifications')
      .select(['user_id', 'org_id', 'kind'])
      .where('user_id', '=', LOCAL_USER_ID)
      .execute();
    expect(notified).toContainEqual({ user_id: LOCAL_USER_ID, org_id: LOCAL_ORG_ID, kind: 'review' });
    expect(code(await t.request('GET', `/v1/approvals/${randomUUID()}`, { token: TOKEN }))).toBe('not_found');
  });

  it('the person answers their agent: a stale hash and an unknown action are refused, and it decides once', async () => {
    const { approval } = await created();
    expect(code(await decide(approval, { argsHash: '0'.repeat(64) }))).toBe('conflict');
    expect(code(await decide(approval, { actionId: 'nope' }))).toBe('validation');
    const decided = await decide(approval, { comment: 'fine' });
    expect(decided.statusCode, decided.body).toBe(200);
    expect(decided.json<ApprovalRequest>()).toMatchObject({
      status: 'approved',
      decision: { effect: 'approve', comment: 'fine', decidedBy: { kind: 'user', id: LOCAL_USER_ID } },
    });
    expect(code(await decide(approval))).toBe('conflict');
  });

  it('checks edits against the form, binds the approved hash to them, and an "always" grant applies next time', async () => {
    const { approval } = await created({
      fields: { type: 'object', properties: { command: { type: 'string', maxLength: 30 } } },
      actions: [
        { id: 'approve', effect: 'approve', scopes: ['tool'] },
        { id: 'reject', effect: 'reject', requireComment: true },
      ],
    });
    expect(code(await decide(approval, { actionId: 'reject' }))).toBe('validation');
    expect(code(await decide(approval, { scope: 'conversation' }))).toBe('validation');
    expect(code(await decide(approval, { editedArgs: { command: 'x'.repeat(40) } }))).toBe('validation');
    const edited = { command: 'pnpm db:migrate --dry' };
    const decided = (await decide(approval, { editedArgs: edited, scope: 'tool' })).json<ApprovalRequest>();
    expect(decided.decision).toMatchObject({ editedArgs: edited, scope: 'tool', approvedArgsHash: hashArgs(edited) });
    expect((await created()).approval).toMatchObject({
      status: 'approved',
      decision: { decidedBy: { kind: 'grant' } },
    });
    await approvalsDb(t.handle.db).deleteFrom('approval_grants').execute();
  });

  it('executes once: the right token and hash claim it; a second claim, a wrong token, a dry run do not', async () => {
    const { approval, executionToken } = await created();
    await decide(approval);
    const claim = (token: string, argsHash = approval.argsHash, id = approval.id) =>
      t.request('POST', `/v1/approvals/${id}/execution`, { token: TOKEN, body: { executionToken: token, argsHash } });
    expect(code(await claim('x'.repeat(43)))).toBe('forbidden');
    expect(code(await claim(executionToken, '1'.repeat(64)))).toBe('conflict');
    expect((await claim(executionToken)).json<ApprovalExecutionClaim>()).toMatchObject({
      approval: { status: 'running' },
      args: approval.args,
    });
    expect(code(await claim(executionToken))).toBe('conflict');
    const done = await t.request('POST', `/v1/approvals/${approval.id}/result`, {
      token: TOKEN,
      body: { executionToken, status: 'done', result: 'migrated' },
    });
    expect(done.json<ApprovalRequest>()).toMatchObject({ status: 'done', execution: { result: 'migrated' } });
    const dry = await created({ mode: 'dry_run' });
    expect(code(await claim(dry.executionToken, dry.approval.argsHash, dry.approval.id))).toBe('conflict');
  });

  it('approves high risk without a sign-in to repeat (the person is at the machine); bulk takes low risk only', async () => {
    const high = await created({ risk: 'high' });
    const low = await created();
    t.advance(11 * MINUTE);
    const bulk = await t.request('POST', '/v1/approvals/decisions', {
      token: TOKEN,
      body: {
        effect: 'approve',
        items: [
          { id: high.approval.id, argsHash: high.approval.argsHash },
          { id: low.approval.id, argsHash: low.approval.argsHash },
        ],
      },
    });
    const results = bulk.json<ApprovalBatchResult>().results;
    expect(results[0]).toMatchObject({ approval: null, error: { code: 'validation' } });
    expect(results[1]).toMatchObject({ approval: { status: 'approved' }, error: null });
    expect((await decide(high.approval)).json<ApprovalRequest>().status).toBe('approved');
  });

  it("reassigns to the person or the owner's role (nobody else exists), and cancels pending cards only", async () => {
    const { approval } = await created();
    const toRole = await t.request('POST', `/v1/approvals/${approval.id}/assignee`, {
      token: TOKEN,
      body: { assignee: { kind: 'role', id: 'owner', name: '' } },
    });
    expect(toRole.json<ApprovalRequest>().assignee).toEqual({ kind: 'role', id: 'owner', name: 'Owner' });
    for (const assignee of [
      { kind: 'user', id: randomUUID(), name: '' },
      { kind: 'role', id: 'member', name: '' },
    ]) {
      const refused = await t.request('POST', `/v1/approvals/${approval.id}/assignee`, {
        token: TOKEN,
        body: { assignee },
      });
      expect(code(refused)).toBe('validation');
    }
    const back = await t.request('POST', `/v1/approvals/${approval.id}/assignee`, {
      token: TOKEN,
      body: { assignee: { kind: 'user', id: LOCAL_USER_ID, name: '' } },
    });
    expect(back.json<ApprovalRequest>().assignee).toEqual({ kind: 'user', id: LOCAL_USER_ID, name: 'You' });
    const cancelled = await t.request('POST', `/v1/approvals/${approval.id}/cancel`, { token: TOKEN });
    expect(cancelled.json<ApprovalRequest>().status).toBe('cancelled');
    expect(code(await t.request('POST', `/v1/approvals/${approval.id}/cancel`, { token: TOKEN }))).toBe('conflict');
  });

  it('expires pending cards by the job (rejects, approves low risk when asked), idempotently', async () => {
    const rejected = await created({ expiresInMinutes: 5 });
    const approved = await created({ expiresInMinutes: 5, expiryAction: 'approve' });
    expect(code(await file({ risk: 'high', expiryAction: 'approve' }))).toBe('validation');
    t.advance(6 * MINUTE);
    await runJobsOf('approvals.expire');
    expect((await row(rejected.approval.id)).status).toBe('expired');
    const auto = await row(approved.approval.id);
    expect(auto.status).toBe('approved');
    expect(auto.decision?.decidedBy).toEqual({ kind: 'expiry', id: null, name: null });
    await runJobsOf('approvals.expire');
    expect((await row(rejected.approval.id)).status).toBe('expired');
  });

  it("escalates by the routing to the owner's role (the person)", async () => {
    const routing = await t.request('PATCH', '/v1/approval-routing', {
      token: TOKEN,
      body: { escalateAfterMinutes: 2, escalateTo: { kind: 'role', id: 'owner', name: '' } },
    });
    expect(routing.json<ApprovalRouting>()).toMatchObject({
      escalateAfterMinutes: 2,
      escalateTo: { kind: 'role', id: 'owner', name: 'Owner' },
    });
    const { approval } = await created();
    t.advance(3 * MINUTE);
    await runJobsOf('approvals.escalate');
    const escalated = await row(approval.id);
    expect(escalated.assignee).toMatchObject({ kind: 'role', id: 'owner' });
    expect(escalated.escalated_at).not.toBeNull();
    const cleared = await t.request('PATCH', '/v1/approval-routing', {
      token: TOKEN,
      body: { escalateAfterMinutes: null, escalateTo: null },
    });
    expect(cleared.json<ApprovalRouting>()).toMatchObject({ escalateAfterMinutes: null, escalateTo: null });
  });

  it('edits and evaluates policies, and applies them (autonomous, then dry run)', async () => {
    const policy = (
      await t.request('POST', '/v1/approval-policies', {
        token: TOKEN,
        body: {
          scope: 'org',
          subject: { kind: 'agent', id: 'local-agent', name: 'Your agent' },
          level: 'autonomous',
          // A rate cap makes filing count the unasked actions, which reads the decision JSON (`->`, `->>`).
          rateCap: { count: 1, perMinutes: 60 },
        },
      })
    ).json<TrustPolicy>();
    const own = await t.request('POST', '/v1/approval-policies', {
      token: TOKEN,
      body: { scope: 'user', subject: { kind: 'default', id: null, name: null }, level: 'ask_all' },
    });
    expect(own.json<TrustPolicy>().scope).toBe('user');
    const list = (await t.request('GET', '/v1/approval-policies', { token: TOKEN })).json<TrustPolicyList>();
    expect(list.canEditOrg).toBe(true);
    expect(list.policies).toHaveLength(3);
    const evaluated = await t.request('POST', '/v1/approval-policies/evaluate', {
      token: TOKEN,
      body: { requester: agent, tool: 'shell.run', risk: 'high' },
    });
    expect(evaluated.json<TrustEvaluation>()).toMatchObject({ outcome: 'execute', policyId: policy.id });
    expect((await created({ risk: 'high' })).approval).toMatchObject({
      status: 'approved',
      decision: { decidedBy: { kind: 'policy', id: policy.id } },
    });
    // One ran unasked within the hour: the cap is reached, so the next one asks.
    expect((await created({ risk: 'high' })).approval.status).toBe('pending');
    const capped = await t.request('PATCH', `/v1/approval-policies/${policy.id}`, {
      token: TOKEN,
      body: { level: 'dry_run' },
    });
    expect(capped.json<TrustPolicy>().level).toBe('dry_run');
    expect((await created()).approval).toMatchObject({ mode: 'dry_run', status: 'pending' });
    expect((await t.request('DELETE', `/v1/approval-policies/${policy.id}`, { token: TOKEN })).statusCode).toBe(204);
    expect(code(await t.request('DELETE', `/v1/approval-policies/${randomUUID()}`, { token: TOKEN }))).toBe(
      'not_found',
    );
  });

  it('hand-backs: Run runs exactly that command once, then a second Run and a changed command are refused', async () => {
    const ran: string[] = [];
    setHandBackRunner(t.built.services, {
      run: (input) => {
        ran.push(input.command);
        return Promise.resolve({ exitCode: 0, output: 'ok', durationMs: 1 });
      },
    });
    const part = await offerHandBack(
      t.handle.db,
      t.built.services,
      { userId: LOCAL_USER_ID, orgId: LOCAL_ORG_ID, displayName: 'You' },
      { sessionId: randomUUID(), projectId: randomUUID(), command: 'ls -la', refusal: null },
    );
    const run = (command: string, argsHash = part.argsHash) =>
      t.request('POST', `/v1/hand-backs/${part.id}/run`, { token: TOKEN, body: { command, argsHash } });
    expect(code(await run('rm -rf /'))).toBe('conflict');
    const first = await run('ls -la');
    expect(first.statusCode, first.body).toBe(200);
    expect(first.json<HandBackPart>()).toMatchObject({ status: 'succeeded', result: { exitCode: 0 } });
    expect(code(await run('ls -la'))).toBe('conflict');
    expect(ran).toEqual(['ls -la']);
    setHandBackRunner(t.built.services, null);
  });

  it('needs the launch token', async () => {
    expect((await t.request('GET', '/v1/approvals?limit=50')).statusCode).toBe(401);
  });
});
