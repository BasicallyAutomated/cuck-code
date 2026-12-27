/**
 * The approvals API against the MockBackend: the untrusted-model dry run end to end (the drafts in the chat and the
 * center, approve / edit / reject with a comment, the agent's answer), the decision rules (stale arguments, required
 * comments, edits validated against the form, bulk approve for low risk only), the execute-once token, and the pure
 * pieces both backends share (the trust-policy engine, the edit validator, the argument hash).
 */
import { afterEach, describe, expect, it } from 'vitest';
import {
  canonicalArgs,
  evaluateTrust,
  inQuietHours,
  PERMISSION_MODE_LEVELS,
  validateApprovalEdits,
  type ApprovalFieldsSchema,
  type ApprovalRequest,
  type ApprovalRequestPart,
  type MessagePart,
  type TrustPolicy,
} from '../../../../src/api/contract/index.ts';
import { argsHash } from '../../../../src/lib/args-hash.ts';
import {
  APPROVALS_DRY_RUN,
  APPROVALS_PEOPLE,
  RESEARCH_RUN,
  trustPolicies,
} from '../../../../src/mocks/approvals.mock.ts';
import { backend, ctx, disposeMockBackends, failure } from '../../api/mock-harness.ts';

afterEach(() => {
  disposeMockBackends();
});

const [DANA, SAM, PRIYA] = APPROVALS_DRY_RUN.drafts.map((draft) => draft.id) as [string, string, string];

const isApproval = (part: MessagePart): part is ApprovalRequestPart => part.type === 'approval_request';

describe('the untrusted-model dry run', () => {
  it('lists the drafts in the center and writes them into the agent’s reply', async () => {
    const api = backend();
    const page = await api.listApprovals({ limit: 50, state: 'pending', runId: APPROVALS_DRY_RUN.runId }, ctx());
    expect(page.data.map((record) => record.id).sort()).toEqual([DANA, SAM, PRIYA].sort());
    expect(page.data.every((record) => record.mode === 'dry_run' && record.policy?.level === 'dry_run')).toBe(true);

    const messages = await api.listMessages(APPROVALS_DRY_RUN.conversationId, { limit: 50 }, ctx());
    const reply = messages.data.at(-1);
    const parts = (reply?.parts ?? []).filter(isApproval);
    expect(parts.map((part) => part.approval.id)).toEqual([DANA, SAM, PRIYA]);
  });

  it('approves one, edits one, rejects one with a comment, and the agent sees each outcome', async () => {
    const api = backend();
    const dana = await api.getApproval(DANA, ctx());
    const approved = await api.respondToApproval(DANA, { actionId: 'approve', argsHash: dana.argsHash }, ctx());
    expect(approved.status).toBe('approved');
    expect(approved.decision?.approvedArgsHash).toBe(dana.argsHash);

    const sam = await api.getApproval(SAM, ctx());
    const editedArgs = { ...sam.args, body: 'Hi Sam,\n\nThanks, got it: we’ll pay #2291 by Friday.\n\nBest' };
    const edited = await api.respondToApproval(SAM, { actionId: 'approve', argsHash: sam.argsHash, editedArgs }, ctx());
    expect(edited.decision?.editedArgs).toEqual(editedArgs);
    expect(edited.decision?.approvedArgsHash).toBe(await argsHash(editedArgs));

    const priya = await api.getApproval(PRIYA, ctx());
    const comment = 'Ask for 20 minutes, not 45.';
    const rejected = await api.respondToApproval(
      PRIYA,
      { actionId: 'reject', argsHash: priya.argsHash, comment },
      ctx(),
    );
    expect(rejected.status).toBe('rejected');

    const messages = await api.listMessages(APPROVALS_DRY_RUN.conversationId, { limit: 50 }, ctx());
    const drafts = messages.data.flatMap((message) => (message.parts ?? []).filter(isApproval));
    expect(drafts.map((part) => part.approval.status)).toEqual(['approved', 'approved', 'rejected']);
    const answer = messages.data.at(-1);
    expect(answer?.role).toBe('assistant');
    expect(answer?.content).toContain(APPROVALS_DRY_RUN.outcomeIntro);
    expect(answer?.content).toContain(comment);
  });

  it('never executes a dry run, even with the right token', async () => {
    const api = backend();
    const args = { to: 'lee@example.com', subject: 'Hello', body: 'Hi Lee' };
    const { approval, executionToken } = await api.createApproval(
      {
        tool: 'mail.send',
        title: 'Reply to Lee',
        args,
        preview: { kind: 'email', data: { to: [args.to], subject: args.subject, body: args.body } },
        risk: 'medium',
        source: 'agent',
        requester: APPROVALS_DRY_RUN.requester,
        mode: 'dry_run',
        assignee: APPROVALS_PEOPLE.me,
      },
      ctx(),
    );
    expect(approval.mode).toBe('dry_run');
    await api.respondToApproval(approval.id, { actionId: 'approve', argsHash: approval.argsHash }, ctx());
    const error = await failure(
      api.claimApprovalExecution(approval.id, { executionToken, argsHash: approval.argsHash }, ctx()),
    );
    expect(error.code).toBe('conflict');
  });
});

describe('the research run', () => {
  it('posts its plan, and once approved its progress and a cited answer', async () => {
    const api = backend();
    await api.getApprovalCounts(ctx());
    const before = await api.listMessages(RESEARCH_RUN.conversationId, { limit: 50 }, ctx());
    expect(before.data.at(-1)?.parts?.some((part) => part.type === 'approval_request')).toBe(true);
    const plan = await api.getApproval(RESEARCH_RUN.planId, ctx());
    await api.respondToApproval(plan.id, { actionId: 'approve', argsHash: plan.argsHash }, ctx());
    const after = await api.listMessages(RESEARCH_RUN.conversationId, { limit: 50 }, ctx());
    const answer = after.data.at(-1);
    expect(answer?.content).toBe(RESEARCH_RUN.answer);
    const kinds = answer?.parts?.map((part) => part.type) ?? [];
    expect(kinds[0]).toBe('research_progress');
    expect(kinds.filter((kind) => kind === 'citation')).toHaveLength(RESEARCH_RUN.citations.length);
  });
});

describe('deciding', () => {
  it('refuses stale arguments, a missing required comment and an invalid edit', async () => {
    const api = backend();
    const command = await api.getApproval('appr-cmd-1', ctx());
    // No re-authentication first (L.11: one local person, no sign-in to repeat).
    expect(
      (await failure(api.respondToApproval(command.id, { actionId: 'approve', argsHash: '0'.repeat(64) }, ctx()))).code,
    ).toBe('conflict');
    expect(
      (await failure(api.respondToApproval(command.id, { actionId: 'reject', argsHash: command.argsHash }, ctx())))
        .code,
    ).toBe('validation');

    const draft = await api.getApproval(SAM, ctx());
    const readOnlyEdit = { ...draft.args, to: 'someone.else@example.com' };
    const error = await failure(
      api.respondToApproval(SAM, { actionId: 'approve', argsHash: draft.argsHash, editedArgs: readOnlyEdit }, ctx()),
    );
    expect(error.code).toBe('validation');
  });

  it('approves in bulk only low-risk requests', async () => {
    const api = backend();
    const pending = await api.listApprovals({ limit: 100, state: 'pending' }, ctx());
    const low = pending.data.filter((record) => record.risk === 'low');
    const high = pending.data.find((record) => record.risk === 'high');
    expect(low.length).toBeGreaterThan(0);
    expect(high).toBeDefined();
    const items = [...low, high as ApprovalRequest].map((record) => ({ id: record.id, argsHash: record.argsHash }));
    const result = await api.respondToApprovals({ items, effect: 'approve' }, ctx());
    for (const entry of result.results) {
      const lowRisk = low.some((record) => record.id === entry.id);
      expect(entry.error === null).toBe(lowRisk);
    }
  });

  it('runs a created request exactly once, with the approved arguments', async () => {
    const api = backend();
    const args = { path: 'reports/q3.csv' };
    const created = await api.createApproval(
      {
        tool: 'files.delete',
        title: 'Delete the Q3 report',
        args,
        preview: { kind: 'file_operation', data: { operation: 'delete', paths: [args.path] } },
        risk: 'medium',
        source: 'automation',
        requester: { kind: 'automation', id: 'auto-cleanup', name: 'Cleanup' },
        assignee: APPROVALS_PEOPLE.me,
      },
      ctx(),
    );
    expect(created.approval.status).toBe('pending');
    const { executionToken, approval } = created;
    await api.respondToApproval(approval.id, { actionId: 'approve', argsHash: approval.argsHash }, ctx());
    const claim = await api.claimApprovalExecution(approval.id, { executionToken, argsHash: approval.argsHash }, ctx());
    expect(claim.args).toEqual(args);
    expect(claim.approval.status).toBe('running');
    const again = await failure(
      api.claimApprovalExecution(approval.id, { executionToken, argsHash: approval.argsHash }, ctx()),
    );
    expect(again.code).toBe('conflict');
    const done = await api.completeApprovalExecution(approval.id, { executionToken, status: 'done' }, ctx());
    expect(done.status).toBe('done');

    // Each step is in the audit log (and so in its export).
    const log = await api.listAuditEvents({ limit: 100 }, ctx());
    expect(log.data.filter((entry) => entry.targetId === approval.id).map((entry) => entry.action)).toEqual([
      'approval.requested',
      'approval.decided',
      'approval.executed',
      'approval.completed',
    ]);
  });
});

describe('the trust-policy engine', () => {
  const at = new Date('2026-10-14T12:00:00Z');
  const requester = { kind: 'agent' as const, id: 'agent-x', name: 'X', model: 'openai/gpt-5' };
  const policy = (patch: Partial<TrustPolicy>): TrustPolicy => ({
    id: 'p',
    scope: 'org',
    subject: { kind: 'default', id: null, name: null },
    level: 'ask_risky',
    toolOverrides: [],
    spendCap: null,
    rateCap: null,
    quietHours: null,
    updatedAt: at.toISOString(),
    ...patch,
  });

  it('asks for risky actions by default and runs low-risk ones', () => {
    expect(evaluateTrust([], { requester, tool: 't', risk: 'high', at }).outcome).toBe('ask');
    expect(evaluateTrust([], { requester, tool: 't', risk: 'low', at }).outcome).toBe('execute');
  });

  it('lets the most specific policy win, a user’s over the organisation’s, a tool override over the level', () => {
    const policies = [
      policy({ id: 'org', level: 'autonomous' }),
      policy({ id: 'model', subject: { kind: 'model', id: 'openai/gpt-5', name: null }, level: 'dry_run' }),
      policy({
        id: 'mine',
        scope: 'user',
        subject: { kind: 'model', id: 'openai/gpt-5', name: null },
        level: 'ask_all',
      }),
    ];
    expect(evaluateTrust(policies, { requester, tool: 't', risk: 'low', at })).toMatchObject({
      outcome: 'ask',
      policyId: 'mine',
    });
    const overridden = [policy({ level: 'ask_all', toolOverrides: [{ tool: 'calendar.read', level: 'autonomous' }] })];
    expect(evaluateTrust(overridden, { requester, tool: 'calendar.read', risk: 'high', at })).toMatchObject({
      outcome: 'execute',
      reason: 'tool_override',
    });
  });

  it('tightens with spend and rate caps and quiet hours, never loosens a dry run', () => {
    const capped = [
      policy({
        level: 'autonomous',
        spendCap: { amountMicros: 50_000_000, currency: 'USD' },
        rateCap: { count: 3, perMinutes: 60 },
      }),
    ];
    const spend = { amountMicros: 80_000_000, currency: 'USD' };
    expect(evaluateTrust(capped, { requester, tool: 't', risk: 'low', spend, at }).reason).toBe('spend_cap');
    expect(evaluateTrust(capped, { requester, tool: 't', risk: 'low', recentCount: 3, at }).reason).toBe('rate_cap');
    const quiet = { start: '22:00', end: '07:00', timeZone: 'UTC' };
    expect(inQuietHours(quiet, new Date('2026-10-14T23:30:00Z'))).toBe(true);
    expect(inQuietHours(quiet, new Date('2026-10-14T12:00:00Z'))).toBe(false);
    expect(evaluateTrust([policy({ level: 'dry_run' })], { requester, tool: 't', risk: 'low', at }).outcome).toBe(
      'dry_run',
    );
  });

  it('maps the coding permission modes onto the levels', () => {
    expect(PERMISSION_MODE_LEVELS).toEqual({
      plan: 'dry_run',
      ask: 'ask_all',
      acceptEdits: 'ask_risky',
      auto: 'ask_risky',
      bypass: 'autonomous',
    });
  });

  it('serves the mock’s seeded policies', async () => {
    const api = backend();
    const list = await api.listTrustPolicies(ctx());
    expect(list.policies.map((entry) => entry.id)).toEqual(trustPolicies().map((entry) => entry.id));
  });
});

describe('edit validation and the argument hash', () => {
  const fields: ApprovalFieldsSchema = {
    type: 'object',
    properties: {
      to: { type: 'string', readOnly: true },
      count: { type: 'integer', minimum: 1, maximum: 5 },
      tone: { type: 'string', enum: ['warm', 'formal'] },
    },
    required: ['count'],
  };
  const asked = { to: 'a@example.com', count: 2, tone: 'warm', secret: 'x' };

  it('accepts edits inside the form and reports each problem otherwise', () => {
    expect(validateApprovalEdits(fields, asked, { ...asked, count: 4, tone: 'formal' })).toEqual([]);
    const codes = validateApprovalEdits(fields, asked, {
      to: 'b@example.com',
      count: 9,
      tone: 'loud',
      secret: 'y',
    }).map((problem) => `${problem.field}:${problem.code}`);
    expect(codes.sort()).toEqual(['count:maximum', 'secret:not_editable', 'to:read_only', 'tone:enum']);
  });

  it('hashes canonical arguments (key order does not matter)', async () => {
    expect(canonicalArgs({ b: 1, a: [2, { d: 3, c: 4 }] })).toBe('{"a":[2,{"c":4,"d":3}],"b":1}');
    expect(await argsHash({ b: 1, a: 2 })).toBe(await argsHash({ a: 2, b: 1 }));
    expect(await argsHash({ a: 1 })).toMatch(/^[0-9a-f]{64}$/u);
  });
});
