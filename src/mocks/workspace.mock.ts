/**
 * Stub data for the mock's one workspace: what the template mocks that still speak of an organisation (projects,
 * sharing, approvals, moderation) need now that the app is one local person (L.11 removed the organisations): the
 * hidden workspace id, the people a project can add, the invitation lifetime, the audit log's seed and a refusal. The
 * worker's WorkspaceStore (src/api/worker/mock/workspace-store.ts) seeds itself from here. Timestamps are fixed
 * relative to MOCK_EPOCH_MS; names and addresses are data.
 */
import type { AuditAction, AuditEvent, AuditTargetKind, Id } from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { apiError } from './errors.ts';
import { MESSENGER_COLLEAGUES } from './messaging.mock.ts';
import type { SortKey } from './paginate.ts';
import { MOCK_ME, MOCK_PEOPLE } from './people.mock.ts';
import { MOCK_PERSON } from './person.mock.ts';

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
const at = (hoursAgo: number): string => new Date(MOCK_EPOCH_MS - hoursAgo * HOUR_MS).toISOString();

/** The hidden workspace every mock record belongs to (the local engine's LOCAL_ORG_ID plays this part). */
export const WORKSPACE_ID = 'org-acme';

/** How long an invitation to a project stays open. */
export const INVITE_TTL_MS = 7 * DAY_MS;

/** Someone a project can add: the people the sample data knows. */
export interface WorkspacePerson {
  readonly personId: Id;
  readonly displayName: string;
  readonly email: string;
  readonly avatarUrl: string | null;
}

const emailOf = (name: string): string => `${name.toLowerCase().split(' ')[0] ?? 'someone'}@acme.example`;

export function workspacePeople(): readonly WorkspacePerson[] {
  const others = [...MOCK_PEOPLE.slice(0, 3), ...MESSENGER_COLLEAGUES.slice(0, 5)];
  return [
    { personId: MOCK_ME.id, displayName: MOCK_ME.displayName, email: MOCK_PERSON.email, avatarUrl: null },
    ...others.map((person) => ({
      personId: person.id,
      displayName: person.displayName,
      email: emailOf(person.displayName),
      avatarUrl: null,
    })),
  ];
}

/** One seeded audit event: [action, target kind, target label, hours ago]; the local person did each. */
type AuditSpec = readonly [AuditAction, AuditTargetKind, string, number];

const AUDIT_SPECS: readonly AuditSpec[] = [
  ['project.created', 'project', 'Website relaunch', 24 * 40],
  ['project.created', 'project', 'Support automation', 24 * 6],
  ['conversation.shared', 'conversation', 'Launch plan review', 24 * 5],
  ['task.delegated', 'task', 'WEB-3 Draft the release notes', 72],
  ['task.reviewed', 'task', 'SUP-2 Triage the backlog', 50],
  ['conversation.unshared', 'conversation', 'Q3 numbers', 12],
];

export function auditSeed(): AuditEvent[] {
  return AUDIT_SPECS.map(([action, targetKind, targetLabel, hoursAgo], index) => ({
    id: `audit-${String(index + 1).padStart(3, '0')}`,
    at: at(hoursAgo),
    action,
    actorId: MOCK_ME.id,
    actorName: MOCK_ME.displayName,
    targetKind,
    targetId: `${targetKind}-${String(index + 1)}`,
    targetLabel,
    ipAddress: null,
  }));
}

/** The audit log's order key: ascending (at, id). */
export const auditKey = (event: AuditEvent): SortKey => [event.at, event.id];

export const workspaceErrors = {
  forbidden: apiError('forbidden', 'This is not allowed.', 'mock-req-workspace-forbidden', false),
  badEmail: apiError('validation', 'Invalid email address.', 'mock-req-invite-email', false),
};
