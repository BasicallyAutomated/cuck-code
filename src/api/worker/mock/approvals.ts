/**
 * Approvals' mock fragment: serves the approvals API from an ApprovalsStore (./approvals-store.ts) seeded with
 * src/mocks/approvals.mock.ts. Besides the endpoints it plays the untrusted-model dry run: when it loads it writes the
 * "Inbox assistant" conversation (its drafts as `approval_request` parts, the same records the center lists), keeps
 * that message's parts in step with the records as people decide, and once every draft is decided the agent answers
 * with what it learned. It plays the research run too (RESEARCH_RUN): the plan as a part, and once it is approved the
 * run's progress and its cited answer. Every change pushes `resource.changed` (`approval:<id>` and `approvals`), and a new pending
 * request adds a notification that opens it.
 */
import {
  APPROVAL_SUBJECT_KIND,
  APPROVALS_RESOURCE,
  approvalResource,
  type AppNotification,
  type ApprovalRequest,
  type AuditAction,
  type TrustPolicy,
  type ApprovalRequestPart,
  type HandBackPart,
  type Id,
  type MessagePart,
  type ResearchProgressPart,
  type approvalsApi,
} from '../../contract/index.ts';
import {
  APPROVAL_NOTIFICATION,
  APPROVALS_DRY_RUN,
  APPROVALS_PEOPLE,
  APPROVAL_ROUTING,
  RESEARCH_RUN,
  RESEARCH_SAMPLE,
  approvalHistory,
  approvalTemplates,
  createApprovalsMocks,
  trustPolicies,
} from '../../../mocks/approvals.mock.ts';
import { SAMPLE_HAND_BACK, SAMPLE_HAND_BACK_RESULT } from '../../../mocks/hand-backs.mock.ts';
import { ApiFailure } from '../../errors.ts';
import { ASSISTANT_AUTHOR, USER_AUTHOR, conversationRecord } from '../../../mocks/chat.mock.ts';
import { arraySequence } from '../../../mocks/paginate.ts';
import { argsHash } from '../../../lib/args-hash.ts';
import { appendMessage, replaceMessage } from './append-message.ts';
import { ApprovalsStore, type ApprovalChange } from './approvals-store.ts';
import type { MockContext, MockFeature, MockFragment } from './context.ts';

const fill = (template: string, values: Readonly<Record<string, string>>): string =>
  template.replace(/\{(\w+)\}/g, (match, key: string) => values[key] ?? match);

const approvalKey = (record: ApprovalRequest) => [record.createdAt, record.id] as const;

/** The dry run's conversation: the request, then the agent's drafts as parts. Answers the drafts' message id. */
function writeDryRun(mock: MockContext, store: ApprovalsStore): { readonly messageId: Id | null } {
  const { conversationId } = APPROVALS_DRY_RUN;
  if (mock.chat.conversations.get(conversationId) !== undefined) return { messageId: null };
  mock.chat.ensure(
    conversationRecord(mock.seed, { id: conversationId, title: APPROVALS_DRY_RUN.conversationTitle, messageCount: 0 }),
  );
  appendMessage(mock, conversationId, { role: 'user', author: USER_AUTHOR, content: APPROVALS_DRY_RUN.prompt });
  const drafts = draftParts(store);
  const message = appendMessage(mock, conversationId, {
    role: 'assistant',
    author: ASSISTANT_AUTHOR,
    content: APPROVALS_DRY_RUN.intro,
    parts: [{ type: 'text', text: APPROVALS_DRY_RUN.intro }, ...drafts],
  });
  return { messageId: message?.id ?? null };
}

function draftParts(store: ApprovalsStore): ApprovalRequestPart[] {
  return APPROVALS_DRY_RUN.drafts.map((draft) => ({ type: 'approval_request', approval: store.get(draft.id) }));
}

/** The research run's conversation: the request, then the plan as a part. Answers the plan's message id. */
function writeResearch(mock: MockContext, store: ApprovalsStore): { readonly messageId: Id | null } {
  const { conversationId } = RESEARCH_RUN;
  if (mock.chat.conversations.get(conversationId) !== undefined) return { messageId: null };
  mock.chat.ensure(
    conversationRecord(mock.seed, { id: conversationId, title: RESEARCH_RUN.conversationTitle, messageCount: 0 }),
  );
  appendMessage(mock, conversationId, { role: 'user', author: USER_AUTHOR, content: RESEARCH_RUN.prompt });
  const message = appendMessage(mock, conversationId, {
    role: 'assistant',
    author: ASSISTANT_AUTHOR,
    content: RESEARCH_RUN.intro,
    parts: [
      { type: 'text', text: RESEARCH_RUN.intro },
      { type: 'approval_request', approval: store.get(RESEARCH_RUN.planId) },
    ],
  });
  return { messageId: message?.id ?? null };
}

/** The run's progress once it is done: every planned source read (those it skipped stay skipped). */
function researchDone(): ResearchProgressPart {
  return {
    type: 'research_progress',
    id: RESEARCH_RUN.progressId,
    runId: RESEARCH_SAMPLE.runId,
    title: RESEARCH_SAMPLE.title,
    step: RESEARCH_RUN.step,
    status: 'done',
    sources: RESEARCH_SAMPLE.sources.map((source) => ({
      ...source,
      status: source.status === 'skipped' ? 'skipped' : 'read',
    })),
    sourcesPlanned: RESEARCH_SAMPLE.sources.length,
  };
}

/** The answer's parts: the progress, the text, and a `citation` per source it cites. */
function researchAnswer(): MessagePart[] {
  const sources = new Map<string, { readonly title: string; readonly url: string }>(
    RESEARCH_SAMPLE.sources.map((source) => [source.id, source]),
  );
  const citations: MessagePart[] = RESEARCH_RUN.citations.flatMap((citation) => {
    const source = sources.get(citation.sourceId);
    return source === undefined
      ? []
      : [{ type: 'citation', id: citation.id, title: source.title, url: source.url, snippet: citation.snippet }];
  });
  return [researchDone(), { type: 'text', text: RESEARCH_RUN.answer }, ...citations];
}

/** What the agent learned, one line per draft (it sees each decision, its edits and the comment). */
function outcomeText(records: readonly ApprovalRequest[]): string {
  const lines = records.map((record) => {
    const decision = record.decision;
    const values = { title: record.title, comment: decision?.comment ?? '' };
    const { outcome } = APPROVALS_DRY_RUN;
    if (record.status === 'expired') return `- ${fill(outcome.expired, values)}`;
    if (decision?.effect === 'approve') {
      return `- ${fill(decision.editedArgs === null ? outcome.approved : outcome.edited, values)}`;
    }
    return `- ${fill(decision?.comment === null ? outcome.rejectedSilently : outcome.rejected, values)}`;
  });
  return [APPROVALS_DRY_RUN.outcomeIntro, '', ...lines].join('\n');
}

export const createApprovalsMock: MockFeature<typeof approvalsApi> = (mock) => {
  const variants = mock.data.endpoints;
  /** Hand-back cards (A2.42), seeded with the one sample; a Run marks its card used for good. */
  const handBacks = new Map<Id, HandBackPart>([[SAMPLE_HAND_BACK.id, SAMPLE_HAND_BACK]]);
  const store = new ApprovalsStore({
    templates: mock.scenario.seedsEmpty('listApprovals') ? [] : approvalTemplates(),
    history: mock.scenario.seedsEmpty('listApprovals') ? [] : approvalHistory(),
    policies: trustPolicies(),
    routing: APPROVAL_ROUTING,
    me: APPROVALS_PEOPLE.me,
    now: () => mock.now(),
    newId: () => mock.newId(),
  });

  // The audit log (Settings › Organisation › Audit, its export): who asked, decided, ran, withdrew, changed policy.
  const audit = (action: AuditAction, record: ApprovalRequest) => {
    mock.workspace.record(action, 'approval', record.id, record.title);
  };
  const auditPolicy = (action: AuditAction, policy: TrustPolicy) => {
    mock.workspace.record(action, 'trustPolicy', policy.id, policy.subject.name ?? policy.subject.kind);
  };

  let dryRunMessageId: Id | null = null;
  let dryRunReported = false;
  let researchMessageId: Id | null = null;
  let researchAnswered = false;
  const ready = store.ready.then(() => {
    if (mock.scenario.seedsEmpty('listApprovals')) return;
    dryRunMessageId = writeDryRun(mock, store).messageId;
    researchMessageId = writeResearch(mock, store).messageId;
  });

  const onChange = (change: ApprovalChange) => {
    const { approval } = change;
    mock.realtime.push({ type: 'resource.changed', resource: approvalResource(approval.id) });
    mock.realtime.push({ type: 'resource.changed', resource: APPROVALS_RESOURCE });
    if (change.kind === 'created' && approval.status === 'pending') {
      const notification: AppNotification = {
        id: mock.newId(),
        kind: 'review',
        title: fill(APPROVAL_NOTIFICATION.title, { requester: approval.requester.name }),
        body: approval.title,
        createdAt: mock.iso(),
        readAt: null,
        subject: { kind: APPROVAL_SUBJECT_KIND, id: approval.id },
      };
      mock.inbox.push(notification);
      mock.realtime.push({ type: 'notification.created', notification });
    }
    if (approval.id === RESEARCH_RUN.planId && researchMessageId !== null) updateResearch();
    if (approval.conversationId !== APPROVALS_DRY_RUN.conversationId || dryRunMessageId === null) return;
    updateDryRun();
  };
  store.onChange(onChange);

  /** Keeps the drafts' message in step, and answers once every draft is decided. */
  const updateDryRun = () => {
    const thread = mock.chat.conversations.thread(APPROVALS_DRY_RUN.conversationId);
    const message = dryRunMessageId === null ? undefined : thread?.find(dryRunMessageId);
    if (message === undefined) return;
    const parts: MessagePart[] = [{ type: 'text', text: APPROVALS_DRY_RUN.intro }, ...draftParts(store)];
    replaceMessage(mock, { ...message, parts });
    const records = APPROVALS_DRY_RUN.drafts.map((draft) => store.get(draft.id));
    if (dryRunReported || records.some((record) => record.status === 'pending')) return;
    dryRunReported = true;
    const text = outcomeText(records);
    appendMessage(mock, APPROVALS_DRY_RUN.conversationId, {
      role: 'assistant',
      author: ASSISTANT_AUTHOR,
      content: text,
      parts: [{ type: 'text', text }],
    });
  };

  /** Keeps the plan's part in step; once it is decided, the run's answer (approved) or the assistant stops. */
  const updateResearch = () => {
    const thread = mock.chat.conversations.thread(RESEARCH_RUN.conversationId);
    const message = researchMessageId === null ? undefined : thread?.find(researchMessageId);
    if (message === undefined) return;
    const plan = store.get(RESEARCH_RUN.planId);
    replaceMessage(mock, {
      ...message,
      parts: [
        { type: 'text', text: RESEARCH_RUN.intro },
        { type: 'approval_request', approval: plan },
      ],
    });
    if (researchAnswered || plan.status === 'pending') return;
    researchAnswered = true;
    if (plan.status === 'approved' || plan.status === 'running' || plan.status === 'done') {
      appendMessage(mock, RESEARCH_RUN.conversationId, {
        role: 'assistant',
        author: ASSISTANT_AUTHOR,
        content: RESEARCH_RUN.answer,
        parts: researchAnswer(),
      });
      return;
    }
    const comment = plan.decision?.comment ?? null;
    const text = comment === null ? RESEARCH_RUN.rejected : fill(RESEARCH_RUN.rejectedWithComment, { comment });
    appendMessage(mock, RESEARCH_RUN.conversationId, {
      role: 'assistant',
      author: ASSISTANT_AUTHOR,
      content: text,
      parts: [{ type: 'text', text }],
    });
  };

  return {
    listApprovals: async (params, ctx) => {
      await ready;
      return mock.query('listApprovals', undefined, params.query, ctx, variants.listApprovals, (mode) =>
        mode === 'empty'
          ? variants.listApprovals.empty
          : mock.page(arraySequence(store.list(params.query), approvalKey), params.query),
      );
    },
    getApprovalCounts: async (_params, ctx) => {
      await ready;
      return mock.query('getApprovalCounts', undefined, null, ctx, variants.getApprovalCounts, (mode) =>
        mode === 'empty' ? variants.getApprovalCounts.empty : store.counts(),
      );
    },
    createApproval: async (params, ctx) => {
      await ready;
      const hash = await argsHash(params.body.args);
      return mock.mutation('createApproval', params.body.tool, ctx, variants.createApproval, () => {
        const created = store.create(params.body, hash);
        audit('approval.requested', created.approval);
        return created;
      });
    },
    getApproval: async (params, ctx) => {
      await ready;
      return mock.query('getApproval', params.path.approvalId, null, ctx, variants.getApproval, () =>
        store.get(params.path.approvalId),
      );
    },
    respondToApproval: async (params, ctx) => {
      await ready;
      const edited = params.body.editedArgs === undefined ? null : await argsHash(params.body.editedArgs);
      return mock.mutation('respondToApproval', params.path.approvalId, ctx, variants.respondToApproval, () => {
        // No re-authentication (L.11: one local person, no sign-in to repeat).
        const decided = store.respond(params.path.approvalId, params.body, edited);
        audit('approval.decided', decided);
        return decided;
      });
    },
    respondToApprovals: async (params, ctx) => {
      await ready;
      return mock.mutation('respondToApprovals', params.body.effect, ctx, variants.respondToApprovals, () => {
        const result = store.respondMany(params.body.items, params.body.effect, params.body.comment);
        for (const entry of result.results) if (entry.approval !== null) audit('approval.decided', entry.approval);
        return result;
      });
    },
    reassignApproval: async (params, ctx) => {
      await ready;
      return mock.mutation('reassignApproval', params.path.approvalId, ctx, variants.reassignApproval, () => {
        const record = store.reassign(params.path.approvalId, params.body.assignee);
        audit('approval.reassigned', record);
        return record;
      });
    },
    cancelApproval: async (params, ctx) => {
      await ready;
      return mock.mutation('cancelApproval', params.path.approvalId, ctx, variants.cancelApproval, () => {
        const record = store.cancel(params.path.approvalId);
        audit('approval.cancelled', record);
        return record;
      });
    },
    claimApprovalExecution: async (params, ctx) => {
      await ready;
      return mock.mutation(
        'claimApprovalExecution',
        params.path.approvalId,
        ctx,
        variants.claimApprovalExecution,
        () => {
          const claim = store.claim(params.path.approvalId, params.body.executionToken, params.body.argsHash);
          audit('approval.executed', claim.approval);
          return claim;
        },
      );
    },
    completeApprovalExecution: async (params, ctx) => {
      await ready;
      return mock.mutation(
        'completeApprovalExecution',
        params.path.approvalId,
        ctx,
        variants.completeApprovalExecution,
        () => {
          const record = store.complete(params.path.approvalId, params.body);
          audit('approval.completed', record);
          return record;
        },
      );
    },
    listTrustPolicies: (_params, ctx) =>
      mock.query('listTrustPolicies', undefined, null, ctx, variants.listTrustPolicies, (mode) =>
        mode === 'empty' ? variants.listTrustPolicies.empty : { policies: store.policies(), canEditOrg: true },
      ),
    createTrustPolicy: (params, ctx) =>
      mock.mutation('createTrustPolicy', params.body.subject.kind, ctx, variants.createTrustPolicy, () => {
        const policy = store.createPolicy(params.body);
        auditPolicy('trustPolicy.created', policy);
        return policy;
      }),
    updateTrustPolicy: (params, ctx) =>
      mock.mutation('updateTrustPolicy', params.path.policyId, ctx, variants.updateTrustPolicy, () => {
        const policy = store.updatePolicy(params.path.policyId, params.body);
        auditPolicy('trustPolicy.updated', policy);
        return policy;
      }),
    deleteTrustPolicy: (params, ctx) =>
      mock.mutation('deleteTrustPolicy', params.path.policyId, ctx, variants.deleteTrustPolicy, () => {
        const policy = store.policies().find((candidate) => candidate.id === params.path.policyId);
        const deleted = store.deletePolicy(params.path.policyId);
        if (policy !== undefined) auditPolicy('trustPolicy.deleted', policy);
        return deleted;
      }),
    evaluateTrustPolicy: (params, ctx) =>
      mock.mutation('evaluateTrustPolicy', params.body.tool, ctx, variants.evaluateTrustPolicy, () =>
        store.evaluate(params.body),
      ),
    getApprovalRouting: (_params, ctx) =>
      mock.query('getApprovalRouting', undefined, null, ctx, variants.getApprovalRouting, (mode) =>
        mode === 'empty' ? variants.getApprovalRouting.empty : store.routing(),
      ),
    updateApprovalRouting: (params, ctx) =>
      mock.mutation('updateApprovalRouting', null, ctx, variants.updateApprovalRouting, () => {
        const routing = store.updateRouting(params.body);
        mock.workspace.record('approval.routingUpdated', 'approval', APPROVALS_PEOPLE.me.id, APPROVALS_PEOPLE.me.name);
        return routing;
      }),
    getHandBack: (params, ctx) =>
      mock.query('getHandBack', params.path.handBackId, null, ctx, variants.getHandBack, () => {
        const card = handBacks.get(params.path.handBackId);
        if (card === undefined) throw new ApiFailure(variants.getHandBack.error.error);
        return card;
      }),
    runHandBack: (params, ctx) =>
      mock.mutation('runHandBack', params.path.handBackId, ctx, variants.runHandBack, () => {
        const card = handBacks.get(params.path.handBackId);
        // The server's rules in miniature: once, and only exactly what was offered.
        if (
          card?.status !== 'offered' ||
          card.command !== params.body.command ||
          card.argsHash !== params.body.argsHash
        ) {
          throw new ApiFailure(variants.runHandBack.error.error);
        }
        const ran: HandBackPart = { ...card, status: 'succeeded', result: SAMPLE_HAND_BACK_RESULT, ranAt: mock.iso() };
        handBacks.set(ran.id, ran);
        return ran;
      }),
    // @gen:handlers
  };
};

/** Approvals' fragment for the mock backend's table (./fragments.ts): loaded on its first request. */
export const approvalsMockFragment: MockFragment<typeof approvalsApi> = {
  data: createApprovalsMocks,
  handlers: createApprovalsMock,
};
