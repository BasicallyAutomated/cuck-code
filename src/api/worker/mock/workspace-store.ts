/**
 * The mock's one workspace (L.11: the app is one local person, with no organisations, roles or members to manage).
 * What the template mocks that still speak of an organisation need: its hidden id (the projects' seed belongs to it),
 * the people a project can add, project invitations by email, and the audit log every mock action writes to (read by
 * the audit fragment, ./audit.ts). The local person may do everything, so there is no permission to check. Seeded from
 * src/mocks/workspace.mock.ts; lives in MockContext as long as the backend.
 */
import type { AuditAction, AuditEvent, AuditTargetKind, Id, IsoTimestamp } from '../../contract/index.ts';
import { ApiFailure } from '../../errors.ts';
import { MOCK_ME } from '../../../mocks/people.mock.ts';
import {
  auditSeed,
  WORKSPACE_ID,
  workspaceErrors,
  workspacePeople,
  type WorkspacePerson,
} from '../../../mocks/workspace.mock.ts';

/** A project invitation by email, as the projects mock shows it (`ProjectInvite`). */
export interface WorkspaceInvite {
  readonly id: Id;
  readonly email: string;
  readonly invitedByName: string;
  readonly createdAt: IsoTimestamp;
  readonly expiresAt: IsoTimestamp;
  readonly status: 'pending' | 'expired';
  /** The project the invitation adds the person to. */
  readonly project: { readonly id: Id; readonly name: string };
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export class WorkspaceStore {
  readonly #clock: { readonly iso: () => string; readonly newId: () => string };
  readonly #people: readonly WorkspacePerson[];
  #invites: WorkspaceInvite[] = [];
  #audit: AuditEvent[];

  constructor(clock: { readonly iso: () => string; readonly newId: () => string }, empty = false) {
    this.#clock = clock;
    this.#people = workspacePeople();
    this.#audit = empty ? [] : auditSeed();
  }

  /** The hidden workspace's id (the projects' seed belongs to it). */
  get currentId(): Id {
    return WORKSPACE_ID;
  }

  /** The people a project can add (the local person first). */
  members(): readonly WorkspacePerson[] {
    return this.#people;
  }

  /** Open invitations, newest first. */
  invites(): readonly WorkspaceInvite[] {
    return [...this.#invites].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  }

  /** Invites `emails` to `project`; an address already a person or already invited is skipped. */
  invite(
    emails: readonly string[],
    expiresAt: (createdAt: string) => string,
    project: { readonly id: Id; readonly name: string },
  ): { readonly invites: WorkspaceInvite[]; readonly skipped: string[] } {
    const cleaned = emails.map((email) => email.trim().toLowerCase()).filter((email) => email !== '');
    if (cleaned.length === 0 || cleaned.some((email) => !EMAIL.test(email))) {
      throw new ApiFailure(workspaceErrors.badEmail.error);
    }
    const taken = new Set([
      ...this.#people.map((person) => person.email.toLowerCase()),
      ...this.#invites.filter((invite) => invite.status === 'pending').map((invite) => invite.email.toLowerCase()),
    ]);
    const invites: WorkspaceInvite[] = [];
    const skipped: string[] = [];
    for (const email of new Set(cleaned)) {
      if (taken.has(email)) {
        skipped.push(email);
        continue;
      }
      const createdAt = this.#clock.iso();
      const invite: WorkspaceInvite = {
        id: this.#clock.newId(),
        email,
        invitedByName: MOCK_ME.displayName,
        createdAt,
        expiresAt: expiresAt(createdAt),
        status: 'pending',
        project,
      };
      invites.push(invite);
      this.record('member.invited', 'invite', invite.id, email);
    }
    this.#invites = [...invites, ...this.#invites];
    return { invites, skipped };
  }

  revoke(inviteId: Id): void {
    const invite = this.#invites.find((candidate) => candidate.id === inviteId);
    if (invite === undefined) return;
    this.#invites = this.#invites.filter((candidate) => candidate.id !== inviteId);
    this.record('invite.revoked', 'invite', inviteId, invite.email);
  }

  /** The audit log, ascending by (at, id). */
  audit(): readonly AuditEvent[] {
    return [...this.#audit].sort((a, b) => (a.at === b.at ? (a.id < b.id ? -1 : 1) : a.at < b.at ? -1 : 1));
  }

  /** Appends an audit event, by the local person. */
  record(action: AuditAction, targetKind: AuditTargetKind, targetId: Id, targetLabel: string): void {
    this.#audit = [
      ...this.#audit,
      {
        id: this.#clock.newId(),
        at: this.#clock.iso(),
        action,
        actorId: MOCK_ME.id,
        actorName: MOCK_ME.displayName,
        targetKind,
        targetId,
        targetLabel,
        ipAddress: null,
      },
    ];
  }
}
