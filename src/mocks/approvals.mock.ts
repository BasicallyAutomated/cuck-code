/**
 * Mock data for approvals (src/api/contract/approvals.ts): ALL of it lives here, keyed by endpoint id (the `?mock=`
 * grammar picks a variant). Pending requests are TEMPLATES with times relative to "now" (`minutesAgo`,
 * `expiresInMinutes`): the mock store (src/api/worker/mock/approvals-store.ts) materialises them when it starts, so a
 * countdown always counts. History records are fixed relative to MOCK_EPOCH_MS.
 *
 * Scenarios:
 *  - the center's mix: one pending request per preview kind the library draws (email, command, diff, calendar event,
 *    HTTP request, payment, file operation, form, plan) plus one of an unknown kind (drawn as key-value);
 *  - the untrusted-model DRY RUN (APPROVALS_DRY_RUN): the "Inbox assistant" on a local model drafts three replies
 *    under a `dry_run` policy → they wait in the center, grouped under its run → approve one, edit one, reject one
 *    with a comment → the agent posts what it learned in its conversation (it sees every outcome; nothing was sent).
 */
import { brand } from '#brand';
import type {
  ApprovalActionDef,
  ApprovalCounts,
  ApprovalFieldsSchema,
  ApprovalRequest,
  ApprovalRequester,
  ApprovalRouting,
  ApprovalScope,
  CursorPage,
  TrustPolicy,
  TrustPolicyList,
} from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { getHandBackMock, runHandBackMutation } from './hand-backs.mock.ts';
import { apiError } from './errors.ts';
import type { MockVariants } from './types.ts';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const at = (offsetMs: number): string => new Date(MOCK_EPOCH_MS + offsetMs).toISOString();

/** The signed-in mock user (the chat dataset's "you") and a second person, as routing names them. */
export const APPROVALS_PEOPLE = {
  me: { kind: 'user', id: 'user-1', name: 'You' },
  teammate: { kind: 'user', id: 'user-2', name: 'Alex Morgan' },
  financeRole: { kind: 'role', id: 'role-finance', name: 'Finance approvers' },
} as const;

const REQUESTERS = {
  inbox: {
    kind: 'agent',
    id: 'agent-inbox',
    name: 'Inbox assistant',
    model: 'local/llama-3.1-8b',
    ownerId: 'user-1',
  },
  coder: { kind: 'code', id: 'agent-coder', name: 'Coding agent', model: 'anthropic/claude-sonnet', ownerId: 'user-1' },
  planner: { kind: 'assistant', id: 'asst-planner', name: 'Planner', model: 'openai/gpt-5', ownerId: 'user-1' },
  ops: { kind: 'automation', id: 'auto-ops', name: 'Nightly ops', ownerId: 'user-2' },
  buyer: { kind: 'agent', id: 'agent-buyer', name: 'Procurement agent', model: 'openai/gpt-5', ownerId: 'user-1' },
  plugin: { kind: 'plugin', id: 'plugin-crm', name: 'CRM sync' },
  research: { kind: 'assistant', id: 'asst-research', name: 'Research assistant', model: 'google/gemini-2.5-pro' },
} as const satisfies Readonly<Record<string, ApprovalRequester>>;

const EMAIL_FIELDS: ApprovalFieldsSchema = {
  type: 'object',
  properties: {
    to: { type: 'string', title: 'To', format: 'email', readOnly: true },
    subject: { type: 'string', title: 'Subject', maxLength: 200 },
    body: { type: 'string', title: 'Message', format: 'multiline', maxLength: 5000 },
  },
  required: ['subject', 'body'],
};

const APPROVE_ALWAYS: ApprovalActionDef = {
  id: 'approve',
  effect: 'approve',
  scopes: ['tool', 'session', 'conversation'],
};
const REJECT_WITH_REASON: ApprovalActionDef = { id: 'reject', effect: 'reject', requireComment: true };

/** A pending request before the store materialises it: times relative to "now", no hash yet. */
export interface ApprovalTemplate extends Omit<
  ApprovalRequest,
  'createdAt' | 'expiresAt' | 'argsHash' | 'escalatedAt' | 'decision' | 'execution'
> {
  readonly minutesAgo: number;
  /** Null: never expires. */
  readonly expiresInMinutes: number | null;
}

const base = {
  v: 1,
  reason: null,
  run: null,
  conversationId: null,
  messageId: null,
  fields: null,
  meta: {},
  mode: 'live',
  status: 'pending',
  expiryAction: 'reject',
  actions: [
    { id: 'approve', effect: 'approve' },
    { id: 'reject', effect: 'reject' },
  ],
  assignee: APPROVALS_PEOPLE.me,
  policy: { level: 'ask_risky', policyId: 'policy-org-default', reason: 'risky' },
} as const satisfies Partial<ApprovalTemplate>;

/** The untrusted-model dry run: an email agent's drafts, its conversation, and what it says once it sees the outcomes. */
export const APPROVALS_DRY_RUN = {
  conversationId: 'conv-approvals-dry-run',
  conversationTitle: 'Inbox assistant · dry run',
  runId: 'run-inbox-dry',
  runTitle: 'Draft replies to unanswered email',
  requester: REQUESTERS.inbox,
  prompt: 'Draft replies to the emails I haven’t answered since Friday. Don’t send anything.',
  intro:
    'I drafted three replies. I run on a model you haven’t trusted yet, so they are a dry run: nothing is sent, but your decisions teach me how you write.',
  drafts: [
    {
      id: 'appr-dry-1',
      to: 'dana.reyes@example.com',
      toName: 'Dana Reyes',
      subject: 'Re: Thursday’s design review',
      body: 'Hi Dana,\n\nThursday at 2 pm works for me. I’ll bring the updated flows.\n\nBest,\nSam',
      reason: 'Dana asked twice whether the time works.',
    },
    {
      id: 'appr-dry-2',
      to: 'sam.okafor@example.com',
      toName: 'Sam Okafor',
      subject: 'Re: Invoice #2291',
      body: 'Dear Mr Okafor,\n\nWe acknowledge receipt of invoice #2291. It will be processed in due course.\n\nKind regards',
      reason: 'The invoice is due on Friday.',
    },
    {
      id: 'appr-dry-3',
      to: 'priya.shah@example.com',
      toName: 'Priya Shah',
      subject: 'Re: Can you speak at the meetup?',
      body: 'Hi Priya,\n\nYes, I’d love to speak! Sign me up for a 45-minute talk.\n\nCheers',
      reason: 'Priya needs an answer by Monday.',
    },
  ],
  outcomeIntro: 'Thanks for reviewing my drafts. Here is what I learned (nothing was sent: this was a dry run):',
  outcome: {
    approved: '{title}: approved as drafted.',
    edited: '{title}: approved with your edits. I’ll write closer to your version next time.',
    rejected: '{title}: rejected. Your note: “{comment}”.',
    rejectedSilently: '{title}: rejected.',
    expired: '{title}: expired before anyone decided.',
  },
} as const;

function dryRunTemplates(): ApprovalTemplate[] {
  return APPROVALS_DRY_RUN.drafts.map((draft, index) => ({
    ...base,
    id: draft.id,
    tool: 'mail.send',
    title: `Reply to ${draft.toName}`,
    reason: draft.reason,
    args: { to: draft.to, subject: draft.subject, body: draft.body },
    preview: { kind: 'email', data: { to: [draft.to], subject: draft.subject, body: draft.body } },
    risk: 'medium',
    source: 'agent',
    requester: APPROVALS_DRY_RUN.requester,
    run: { id: APPROVALS_DRY_RUN.runId, title: APPROVALS_DRY_RUN.runTitle },
    conversationId: APPROVALS_DRY_RUN.conversationId,
    mode: 'dry_run',
    fields: EMAIL_FIELDS,
    actions: [APPROVE_ALWAYS, { id: 'reject', effect: 'reject' }],
    policy: { level: 'dry_run', policyId: 'policy-model-local', reason: 'dry_run' },
    minutesAgo: 12 - index,
    expiresInMinutes: 24 * 60,
  }));
}

/** One pending request per preview kind the library draws, and one of a kind it does not know. */
function mixTemplates(): ApprovalTemplate[] {
  return [
    {
      ...base,
      id: 'appr-cmd-1',
      tool: 'cmd.run',
      title: 'Run the database migration',
      reason: 'The schema changed in the last commit.',
      args: { command: 'pnpm db:migrate --env staging', cwd: 'server' },
      preview: { kind: 'command', data: { command: 'pnpm db:migrate --env staging', cwd: 'server' } },
      risk: 'high',
      source: 'code',
      requester: REQUESTERS.coder,
      run: { id: 'run-coder-7', title: 'Ship the billing fix' },
      actions: [{ id: 'approve', effect: 'approve', scopes: ['session'] }, REJECT_WITH_REASON],
      minutesAgo: 3,
      expiresInMinutes: 30,
    },
    {
      ...base,
      id: 'appr-diff-1',
      tool: 'fs.write',
      title: 'Edit src/billing/invoice.ts',
      args: { path: 'src/billing/invoice.ts' },
      preview: {
        kind: 'diff',
        data: {
          path: 'src/billing/invoice.ts',
          hunks: [
            {
              oldStart: 12,
              oldLines: 3,
              newStart: 12,
              newLines: 3,
              lines: [
                ' export function total(lines: Line[]) {',
                '-  return lines.reduce((a, l) => a + l.amount, 0);',
                '+  return lines.reduce((sum, line) => sum + line.amount * line.quantity, 0);',
                ' }',
              ],
            },
          ],
        },
      },
      risk: 'low',
      source: 'code',
      requester: REQUESTERS.coder,
      run: { id: 'run-coder-7', title: 'Ship the billing fix' },
      actions: [
        { id: 'approve', effect: 'approve', scopes: ['session'] },
        { id: 'reject', effect: 'reject' },
      ],
      policy: { level: 'ask_all', policyId: 'policy-tool-fs', reason: 'tool_override' },
      minutesAgo: 4,
      expiresInMinutes: 30,
    },
    {
      ...base,
      id: 'appr-cal-1',
      tool: 'calendar.create_event',
      title: 'Book the quarterly planning offsite',
      args: {
        title: 'Q1 planning offsite',
        start: at(4 * 24 * HOUR_MS),
        end: at(4 * 24 * HOUR_MS + 6 * HOUR_MS),
        attendees: 8,
      },
      preview: {
        kind: 'calendar_event',
        data: {
          title: 'Q1 planning offsite',
          start: at(4 * 24 * HOUR_MS),
          end: at(4 * 24 * HOUR_MS + 6 * HOUR_MS),
          location: 'Harbour room, 3rd floor',
          attendees: ['Alex Morgan', 'Dana Reyes', 'Sam Okafor', 'Priya Shah', '4 more'],
        },
      },
      risk: 'low',
      source: 'agent',
      requester: REQUESTERS.planner,
      actions: [APPROVE_ALWAYS, { id: 'reject', effect: 'reject' }],
      minutesAgo: 20,
      expiresInMinutes: 6 * 60,
    },
    {
      ...base,
      id: 'appr-http-1',
      tool: 'http.request',
      title: 'Post the release note to the status page',
      args: {
        method: 'POST',
        url: 'https://status.example.com/api/incidents',
        body: '{"title":"Billing fix shipped"}',
      },
      preview: {
        kind: 'http_request',
        data: {
          method: 'POST',
          url: 'https://status.example.com/api/incidents',
          headers: { 'content-type': 'application/json' },
          body: '{"title":"Billing fix shipped","status":"resolved"}',
        },
      },
      risk: 'medium',
      source: 'automation',
      requester: REQUESTERS.ops,
      assignee: APPROVALS_PEOPLE.me,
      minutesAgo: 45,
      expiresInMinutes: 2 * 60,
    },
    {
      ...base,
      id: 'appr-pay-1',
      tool: 'payments.purchase',
      title: 'Buy 20 more seats of the design tool',
      args: { vendor: 'Figment', seats: 20, amountMicros: 1_440_000_000, currency: 'USD' },
      preview: {
        kind: 'payment',
        data: {
          payee: 'Figment Inc.',
          amountMicros: 1_440_000_000,
          currency: 'USD',
          lines: [{ label: '20 seats × 12 months', amountMicros: 1_440_000_000 }],
          method: 'Company card ending 4242',
        },
      },
      risk: 'critical',
      source: 'agent',
      requester: REQUESTERS.buyer,
      assignee: APPROVALS_PEOPLE.financeRole,
      actions: [{ id: 'approve', effect: 'approve', confirm: 'hold' }, REJECT_WITH_REASON],
      policy: { level: 'autonomous', policyId: 'policy-agent-buyer', reason: 'spend_cap' },
      minutesAgo: 90,
      expiresInMinutes: 24 * 60,
    },
    {
      ...base,
      id: 'appr-file-1',
      tool: 'files.delete',
      title: 'Delete 14 old exports',
      args: { folder: 'Exports/2024', count: 14 },
      preview: {
        kind: 'file_operation',
        data: {
          operation: 'delete',
          paths: ['Exports/2024/january.csv', 'Exports/2024/february.csv', '12 more'],
          bytes: 48_300_000,
        },
      },
      risk: 'high',
      source: 'automation',
      requester: REQUESTERS.ops,
      actions: [
        { id: 'approve', effect: 'approve', confirm: 'typed', confirmPhrase: 'Exports/2024' },
        { id: 'reject', effect: 'reject' },
      ],
      minutesAgo: 130,
      expiresInMinutes: 8 * 60,
    },
    {
      ...base,
      id: 'appr-form-1',
      tool: 'crm.update_contact',
      title: 'Update the contact for Northwind',
      args: { company: 'Northwind', owner: 'Alex Morgan', stage: 'negotiation', value: 42000 },
      preview: {
        kind: 'form',
        data: { company: 'Northwind', owner: 'Alex Morgan', stage: 'negotiation', value: 42000 },
      },
      fields: {
        type: 'object',
        properties: {
          company: { type: 'string', title: 'Company', readOnly: true },
          owner: { type: 'string', title: 'Owner' },
          stage: { type: 'string', title: 'Stage', enum: ['lead', 'negotiation', 'won', 'lost'] },
          value: { type: 'number', title: 'Deal value', minimum: 0 },
        },
      },
      risk: 'low',
      source: 'plugin',
      requester: REQUESTERS.plugin,
      actions: [
        { id: 'approve', effect: 'approve' },
        { id: 'send_to_owner', effect: 'reject', label: 'Ask the owner instead' },
        { id: 'reject', effect: 'reject' },
      ],
      minutesAgo: 200,
      expiresInMinutes: null,
    },
    {
      ...base,
      id: 'appr-plan-1',
      conversationId: RESEARCH_RUN.conversationId,
      tool: 'research.run',
      title: 'Research plan: EU cloud pricing',
      reason: 'A long run (about 20 minutes, up to 30 sources). Check the plan first.',
      args: {
        steps: [
          'List the EU regions of the five largest providers',
          'Read each provider’s current pricing page',
          'Compare compute, storage and egress for a typical workload',
          'Write a summary with a table and citations',
        ],
        answers: [],
        depth: 'standard',
      },
      fields: {
        type: 'object',
        properties: {
          steps: { type: 'array', title: 'Steps', items: { type: 'string' } },
          answers: { type: 'array', title: 'Answers', items: { type: 'string' } },
          depth: { type: 'string', title: 'Depth', enum: ['quick', 'standard', 'deep'] },
        },
        required: ['steps'],
      },
      preview: {
        kind: 'plan',
        data: {
          steps: [
            'List the EU regions of the five largest providers',
            'Read each provider’s current pricing page',
            'Compare compute, storage and egress for a typical workload',
            'Write a summary with a table and citations',
          ],
          questions: ['Which workload size should I price (small, medium, large)?'],
          estimate: 'About 20 minutes, up to 30 sources',
        },
      },
      risk: 'low',
      source: 'agent',
      requester: REQUESTERS.research,
      actions: [
        { id: 'approve', effect: 'approve', label: 'Start research' },
        { id: 'reject', effect: 'reject' },
      ],
      minutesAgo: 1,
      expiresInMinutes: 60,
    },
    {
      ...base,
      id: 'appr-custom-1',
      tool: 'vault.read_secret',
      title: 'Read the staging database password',
      args: { secret: 'staging/db-password', purpose: 'run migrations' },
      preview: {
        kind: 'vault_secret',
        data: { secret: 'staging/db-password', purpose: 'run migrations', ttl: '15 minutes' },
      },
      risk: 'high',
      source: 'vault',
      requester: REQUESTERS.coder,
      run: { id: 'run-coder-7', title: 'Ship the billing fix' },
      minutesAgo: 2,
      expiresInMinutes: 15,
    },
  ];
}

/** The deploy desk's update of the app itself (D.7): samples for the gallery only, never in the store's center. */
function selfDeployTemplates(): readonly ApprovalTemplate[] {
  const sample = (id: string, reversible: boolean): ApprovalTemplate => ({
    ...base,
    id,
    tool: 'request_deploy',
    title: `Update This ${brand.app.name}: cc-3f2a9c1d4e5b → cc-8b17e0c2a9d4`,
    reason: 'Ships the notes tab',
    args: {
      targetId: brand.app.name.toLowerCase().replace(/[^a-z0-9]+/g, ''),
      version: 'cc-8b17e0c2a9d4',
      ...(reversible ? {} : { code: '' }),
    },
    fields: reversible
      ? null
      : {
          type: 'object',
          properties: { code: { type: 'string', title: 'Authenticator code (deploy runner)', maxLength: 6 } },
          required: ['code'],
        },
    preview: {
      kind: 'self_deploy',
      data: {
        target: `This ${brand.app.name}`,
        from: 'cc-3f2a9c1d4e5b',
        to: 'cc-8b17e0c2a9d4',
        commits: [
          { sha: '8b17e0c2', subject: 'feat(notes): the notes tab' },
          { sha: '51c0d9aa', subject: 'fix(notes): keep the draft on reload' },
        ],
        commitCount: 14,
        migrations: reversible
          ? [{ name: 'notes/0001_notes.sql', reversible: true, reasons: [] }]
          : [
              {
                name: 'notes/0002_rebuild.sql',
                reversible: false,
                reasons: ['drop table notes_old', 'alter table notes_new rename to notes'],
              },
            ],
        reversible,
        snapshot: reversible ? null : `${brand.app.name.toLowerCase().replace(/[^a-z0-9]+/g, '')}-deploy-7f3e.snapshot`,
        buildHost: 'the build host',
        buildCaps: '2 CPUs, 8 GiB',
        gateMinutes: 5,
        codeRequired: !reversible,
      },
    },
    risk: reversible ? 'high' : 'critical',
    source: 'agent',
    requester: REQUESTERS.coder,
    actions: [
      { id: 'approve', effect: 'approve', label: 'Update' },
      { id: 'reject', effect: 'reject', label: 'Decline' },
    ],
    minutesAgo: 1,
    expiresInMinutes: 60,
  });
  return [sample('appr-self-deploy-1', true), sample('appr-self-deploy-2', false)];
}

/** Every pending template the store materialises (the dry run's first, so it heads the center). */
export function approvalTemplates(): readonly ApprovalTemplate[] {
  return [...dryRunTemplates(), ...mixTemplates()];
}

/** Decided requests (the history), fixed in the mock universe. `argsHash` is filled by the store. */
export function approvalHistory(): readonly Omit<ApprovalRequest, 'argsHash'>[] {
  const decided = (minutesBefore: number) => at(-minutesBefore * MINUTE_MS);
  return [
    {
      ...base,
      id: 'appr-hist-1',
      tool: 'mail.send',
      title: 'Send the weekly update to the team',
      args: { to: 'team@example.com', subject: 'Weekly update' },
      preview: {
        kind: 'email',
        data: { to: ['team@example.com'], subject: 'Weekly update', body: 'Highlights of the week…' },
      },
      risk: 'medium',
      source: 'agent',
      requester: REQUESTERS.planner,
      status: 'done',
      createdAt: decided(26 * 60),
      expiresAt: decided(2 * 60),
      escalatedAt: null,
      decision: {
        actionId: 'approve',
        effect: 'approve',
        scope: 'once',
        editedArgs: null,
        comment: null,
        payload: null,
        decidedBy: { kind: 'user', id: 'user-1', name: 'You' },
        decidedAt: decided(25 * 60),
        approvedArgsHash: null,
      },
      execution: {
        status: 'done',
        startedAt: decided(25 * 60),
        finishedAt: decided(25 * 60 - 1),
        result: 'Sent to 12 people.',
        error: null,
      },
    },
    {
      ...base,
      id: 'appr-hist-2',
      tool: 'cmd.run',
      title: 'Run rm -rf build/',
      args: { command: 'rm -rf build/' },
      preview: { kind: 'command', data: { command: 'rm -rf build/', cwd: '.' } },
      risk: 'high',
      source: 'code',
      requester: REQUESTERS.coder,
      status: 'rejected',
      createdAt: decided(30 * 60),
      expiresAt: null,
      escalatedAt: null,
      decision: {
        actionId: 'reject',
        effect: 'reject',
        scope: 'once',
        editedArgs: null,
        comment: 'Use pnpm clean instead.',
        payload: null,
        decidedBy: { kind: 'user', id: 'user-2', name: 'Alex Morgan' },
        decidedAt: decided(29 * 60),
        approvedArgsHash: null,
      },
      execution: null,
    },
    {
      ...base,
      id: 'appr-hist-3',
      tool: 'payments.refund',
      title: 'Refund order #1043',
      args: { order: '1043', amountMicros: 39_000_000, currency: 'USD' },
      preview: { kind: 'payment', data: { payee: 'Order #1043', amountMicros: 39_000_000, currency: 'USD' } },
      risk: 'medium',
      source: 'automation',
      requester: REQUESTERS.ops,
      status: 'expired',
      createdAt: decided(50 * 60),
      expiresAt: decided(26 * 60),
      escalatedAt: decided(49 * 60),
      decision: {
        actionId: 'reject',
        effect: 'reject',
        scope: 'once',
        editedArgs: null,
        comment: null,
        payload: null,
        decidedBy: { kind: 'expiry', id: null, name: null },
        decidedAt: decided(26 * 60),
        approvedArgsHash: null,
      },
      execution: null,
    },
    {
      ...base,
      id: 'appr-hist-4',
      tool: 'http.request',
      title: 'Rotate the webhook signing key',
      args: { method: 'POST', url: 'https://api.example.com/webhooks/rotate' },
      preview: { kind: 'http_request', data: { method: 'POST', url: 'https://api.example.com/webhooks/rotate' } },
      risk: 'high',
      source: 'automation',
      requester: REQUESTERS.ops,
      status: 'failed',
      createdAt: decided(70 * 60),
      expiresAt: null,
      escalatedAt: null,
      decision: {
        actionId: 'approve',
        effect: 'approve',
        scope: 'once',
        editedArgs: null,
        comment: null,
        payload: null,
        decidedBy: { kind: 'user', id: 'user-1', name: 'You' },
        decidedAt: decided(69 * 60),
        approvedArgsHash: null,
      },
      execution: {
        status: 'failed',
        startedAt: decided(69 * 60),
        finishedAt: decided(69 * 60 - 1),
        result: null,
        error: 'The API answered 503.',
      },
    },
  ];
}

const policy = (patch: Partial<TrustPolicy> & Pick<TrustPolicy, 'id' | 'subject' | 'level'>): TrustPolicy => ({
  scope: 'org',
  toolOverrides: [],
  spendCap: null,
  rateCap: null,
  quietHours: null,
  updatedAt: at(-10 * 24 * HOUR_MS),
  ...patch,
});

/** The app's defaults and the user's overrides. */
export function trustPolicies(): readonly TrustPolicy[] {
  return [
    policy({
      id: 'policy-org-default',
      subject: { kind: 'default', id: null, name: null },
      level: 'ask_risky',
      quietHours: { start: '22:00', end: '07:00', timeZone: 'Europe/London' },
    }),
    policy({
      id: 'policy-model-local',
      subject: { kind: 'model', id: 'local/llama-3.1-8b', name: 'Llama 3.1 8B (local)' },
      level: 'dry_run',
    }),
    policy({
      id: 'policy-agent-buyer',
      subject: { kind: 'agent', id: 'agent-buyer', name: 'Procurement agent' },
      level: 'autonomous',
      spendCap: { amountMicros: 200_000_000, currency: 'USD' },
      rateCap: { count: 10, perMinutes: 60 },
    }),
    policy({
      id: 'policy-tool-fs',
      scope: 'user',
      subject: { kind: 'assistant', id: 'asst-planner', name: 'Planner' },
      level: 'ask_risky',
      toolOverrides: [
        { tool: 'mail.send', level: 'ask_all' },
        { tool: 'calendar.create_event', level: 'autonomous' },
      ],
    }),
  ];
}

export const APPROVAL_ROUTING: ApprovalRouting = {
  escalateAfterMinutes: 60,
  escalateTo: APPROVALS_PEOPLE.teammate,
  delegate: null,
  defaultExpiryMinutes: 24 * 60,
  lowRiskOneTap: true,
};

/** The notification a new pending request raises (the center opens it). */
export const APPROVAL_NOTIFICATION = { title: '{requester} asks for your approval' } as const;

/** Refusals the mock store raises (the reference server raises the same codes). */
export const approvalErrors = {
  notFound: apiError('not_found', 'Approval request not found.', 'mock-req-approval-not-found', false),
  policyNotFound: apiError('not_found', 'Trust policy not found.', 'mock-req-policy-not-found', false),
  decided: apiError('conflict', 'This request was already decided.', 'mock-req-approval-decided', false),
  staleArgs: apiError(
    'conflict',
    'The arguments changed since you looked: reload them.',
    'mock-req-approval-stale',
    false,
  ),
  unknownAction: apiError(
    'validation',
    'The request offers no such action or scope.',
    'mock-req-approval-action',
    false,
  ),
  commentRequired: apiError('validation', 'This action needs a comment.', 'mock-req-approval-comment', false),
  invalidEdit: apiError('validation', 'The edited arguments do not match the form.', 'mock-req-approval-edit', false),
  bulkNotLow: apiError(
    'validation',
    'Only low-risk requests can be approved in bulk.',
    'mock-req-approval-bulk',
    false,
  ),
  selfApproval: apiError('forbidden', 'The session that asked cannot decide.', 'mock-req-approval-self', false),
  notRequester: apiError('forbidden', 'Only the requester can do this.', 'mock-req-approval-requester', false),
  dryRun: apiError('conflict', 'A dry run is never executed.', 'mock-req-approval-dry-run', false),
  notApproved: apiError('conflict', 'Only an approved request can execute.', 'mock-req-approval-not-approved', false),
  alreadyExecuted: apiError('conflict', 'This approval was already executed.', 'mock-req-approval-executed', false),
  badToken: apiError('forbidden', 'Wrong execution token.', 'mock-req-approval-token', false),
  expiryApprove: apiError(
    'validation',
    'Only a low-risk request may approve on expiry.',
    'mock-req-approval-expiry',
    false,
  ),
  orgPolicy: apiError('forbidden', 'Those policies can’t be changed from here.', 'mock-req-policy-org', false),
} as const;

/** A research-shaped run (the plan is `appr-plan-1`): its progress part as the chat shows it, mid-run. */
export const RESEARCH_SAMPLE = {
  runId: 'run-research-eu-pricing',
  title: 'EU cloud pricing',
  step: 'Comparing compute, storage and egress',
  sourcesPlanned: 12,
  sources: [
    { id: 'src-1', title: 'AWS: Amazon EC2 pricing', url: 'https://aws.amazon.com/ec2/pricing/', status: 'read' },
    {
      id: 'src-2',
      title: 'Microsoft Azure: Linux virtual machines pricing',
      url: 'https://azure.microsoft.com/pricing/details/virtual-machines/linux/',
      status: 'read',
    },
    {
      id: 'src-3',
      title: 'Google Cloud: VM instance pricing',
      url: 'https://cloud.google.com/compute/vm-instance-pricing',
      status: 'reading',
    },
    {
      id: 'src-4',
      title: 'OVHcloud: Public Cloud prices',
      url: 'https://www.ovhcloud.com/en/public-cloud/prices/',
      status: 'queued',
    },
    { id: 'src-5', title: 'Hetzner: Cloud pricing', url: 'https://www.hetzner.com/cloud/', status: 'skipped' },
  ],
} as const;

/**
 * The research-shaped run in the chat (the mock plays it): the research assistant posts its plan (`appr-plan-1`, a
 * PlanApprovalCard); once someone approves it, the run's progress (a SourcesProgressCard, done) and the answer with
 * its `citation` parts follow (Copy, or Documents, carry them as footnotes); rejected, the assistant says it stopped.
 */
export const RESEARCH_RUN = {
  conversationId: 'conv-approvals-research',
  conversationTitle: 'Research · EU cloud pricing',
  planId: 'appr-plan-1',
  progressId: 'progress-eu-pricing',
  prompt: 'Compare EU cloud pricing for a typical web workload across the big providers.',
  intro: 'This is a long run, so here is my plan first. Edit the steps or answer the question, then start it.',
  step: 'Done: 4 of 5 sources read',
  answer:
    'For a small web workload (2 vCPU, 8 GB, 100 GB storage, 1 TB egress) in EU regions, compute is within about 15% across the three largest providers [1][2][3]; egress is where they differ most, and the smaller European providers include far more of it [4].',
  citations: [
    { id: 'cite-eu-1', sourceId: 'src-1', snippet: 'On-demand Linux instances, billed per second.' },
    { id: 'cite-eu-2', sourceId: 'src-2', snippet: 'Pay as you go, per hour, by region.' },
    { id: 'cite-eu-3', sourceId: 'src-3', snippet: 'Predefined machine types, per region.' },
    { id: 'cite-eu-4', sourceId: 'src-4', snippet: 'Outgoing traffic included in most regions.' },
  ],
  rejected: 'Understood, I won’t run it.',
  rejectedWithComment: 'Understood, I won’t run it. Your note: “{comment}”.',
} as const;

/** The fixed "now" of approval samples (gallery specimens, unit tests): MOCK_EPOCH_MS, so screenshots never drift. */
export const APPROVAL_SAMPLE_NOW = MOCK_EPOCH_MS;

/**
 * One request as the library draws it, synchronously and at APPROVAL_SAMPLE_NOW (gallery specimens, unit tests): a
 * pending template or a history record by id, with `patch` over it. `argsHash` is a placeholder (nothing verifies it
 * outside the store). Throws for an unknown id.
 */
export function approvalSample(id: string, patch: Partial<ApprovalRequest> = {}): ApprovalRequest {
  const template = [...approvalTemplates(), ...selfDeployTemplates()].find((candidate) => candidate.id === id);
  if (template !== undefined) {
    const { minutesAgo, expiresInMinutes, ...rest } = template;
    return {
      ...rest,
      argsHash: `sample-${id}`,
      createdAt: new Date(APPROVAL_SAMPLE_NOW - minutesAgo * MINUTE_MS).toISOString(),
      expiresAt:
        expiresInMinutes === null ? null : new Date(APPROVAL_SAMPLE_NOW + expiresInMinutes * MINUTE_MS).toISOString(),
      escalatedAt: null,
      decision: null,
      execution: null,
      ...patch,
    };
  }
  const record = approvalHistory().find((candidate) => candidate.id === id);
  if (record === undefined) throw new Error(`No approval sample ${id}`);
  return { ...record, argsHash: `sample-${id}`, ...patch };
}

/** A sample decided as the signed-in user decides it (what the store answers), for the gallery's playground. */
export function approvalSampleDecided(
  request: ApprovalRequest,
  decision: {
    readonly actionId: string;
    readonly effect: 'approve' | 'reject';
    readonly scope: ApprovalScope;
    readonly editedArgs?: ApprovalRequest['args'];
    readonly comment?: string;
  },
): ApprovalRequest {
  const approved = decision.effect === 'approve';
  return {
    ...request,
    status: approved ? 'approved' : 'rejected',
    decision: {
      actionId: decision.actionId,
      effect: decision.effect,
      scope: decision.scope,
      editedArgs: decision.editedArgs ?? null,
      comment: decision.comment ?? null,
      payload: null,
      decidedBy: { kind: 'user', id: APPROVALS_PEOPLE.me.id, name: APPROVALS_PEOPLE.me.name },
      decidedAt: new Date(APPROVAL_SAMPLE_NOW).toISOString(),
      approvedArgsHash: approved ? request.argsHash : null,
    },
  };
}

/** A write endpoint's variants: every approvals write fails the same way under `<endpoint>:error`. */
const write = (requestId: string) => ({
  error: apiError('unavailable', 'Approvals are temporarily unavailable.', requestId, true),
});

const emptyPage: CursorPage<ApprovalRequest> = { data: [], prevCursor: null, nextCursor: null };

export function createApprovalsMocks() {
  return {
    listApprovals: {
      // Served from the store (materialised at "now"); `populated` is the store's own answer.
      populated: emptyPage,
      empty: emptyPage,
      error: apiError('unavailable', 'Approvals are temporarily unavailable.', 'mock-req-list-approvals', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<CursorPage<ApprovalRequest>>,
    getApprovalCounts: {
      populated: { pending: 0, assignedToMe: 0, highRisk: 0 },
      empty: { pending: 0, assignedToMe: 0, highRisk: 0 },
      error: apiError('unavailable', 'Approval counts are temporarily unavailable.', 'mock-req-approval-counts', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<ApprovalCounts>,
    listTrustPolicies: {
      populated: { policies: trustPolicies(), canEditOrg: true },
      empty: { policies: [], canEditOrg: true },
      error: apiError('unavailable', 'Trust policies are temporarily unavailable.', 'mock-req-trust-policies', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<TrustPolicyList>,
    getApprovalRouting: {
      populated: APPROVAL_ROUTING,
      empty: { ...APPROVAL_ROUTING, escalateAfterMinutes: null, escalateTo: null },
      error: apiError('unavailable', 'Routing is temporarily unavailable.', 'mock-req-approval-routing', true),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<ApprovalRouting>,
    getApproval: {
      // Served from the store; these matter only for `getApproval:error` and `getApproval:loading`.
      error: apiError('unavailable', 'This approval is temporarily unavailable.', 'mock-req-get-approval', true),
      loading: { delayMs: 1_600 },
    },
    createApproval: write('mock-req-createApproval'),
    respondToApproval: write('mock-req-respondToApproval'),
    respondToApprovals: write('mock-req-respondToApprovals'),
    reassignApproval: write('mock-req-reassignApproval'),
    cancelApproval: write('mock-req-cancelApproval'),
    claimApprovalExecution: write('mock-req-claimApprovalExecution'),
    completeApprovalExecution: write('mock-req-completeApprovalExecution'),
    createTrustPolicy: write('mock-req-createTrustPolicy'),
    updateTrustPolicy: write('mock-req-updateTrustPolicy'),
    deleteTrustPolicy: write('mock-req-deleteTrustPolicy'),
    evaluateTrustPolicy: write('mock-req-evaluateTrustPolicy'),
    updateApprovalRouting: write('mock-req-updateApprovalRouting'),
    getHandBack: getHandBackMock,
    runHandBack: runHandBackMutation,
    // @gen:mock-variants
  };
}
