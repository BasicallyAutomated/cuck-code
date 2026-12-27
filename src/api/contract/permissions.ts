/**
 * The permission strings and the built-in roles' sets (were the organisations contract's, ./orgs.ts, until L.11). The
 * app is one local person who holds every permission (server/features/auth/local.ts); the server's principal and its
 * permission checks still speak these words (server/core/auth/permissions.ts), so they stay here.
 */
/**
 * Every permission string the template knows, grouped by what it guards. A backend may add its own (the client
 * ignores unknown ones); removing one here means removing the UI it gates.
 */
export const PERMISSIONS = [
  /** Rename the organisation, change its settings (Admin › Settings). */
  'org.manage',
  /** See the member list (Admin › Members). */
  'members.view',
  /** Invite people by email, resend and revoke invitations (Admin › Invitations). */
  'members.invite',
  /** Change a member's role, remove a member. */
  'members.manage',
  /** See the roles and what each may do (Admin › Roles). */
  'roles.view',
  /** Create, rename, change and delete custom roles (Admin › Roles; capability `admin.customRoles`). */
  'roles.manage',
  /** Read and export the audit log (Admin › Audit log). */
  'audit.view',
  /** See projects and their tasks. */
  'projects.view',
  /** Create a project. */
  'projects.create',
  /** Rename a project, change its members, archive it. */
  'projects.manage',
  /** Create tasks. */
  'tasks.create',
  /** Change a task's title, description, status, priority and due date; move it on the board. */
  'tasks.edit',
  /** Assign a task to a person. */
  'tasks.assign',
  /** Delegate a task to an AI agent (capability `projects.agents`). */
  'tasks.delegate',
  /** Approve an agent's (or a person's) work, or ask for changes. */
  'tasks.review',
  /** Comment on tasks. */
  'tasks.comment',
  /** Share a conversation by link inside the organisation (capability `sharing.conversations`). */
  'conversations.share',
  /** Share a conversation with anyone who has the link (outside the organisation too). */
  'conversations.sharePublic',
  /** Review the moderation queue and act on its cases (Admin › Moderation; capability `moderation.queue`). */
  'moderation.review',
  /**
   * Open the Lab, the AI workbench (capability `workbench.access`; off, the Lab is open to everyone). Every built-in role has
   * it (the Lab is where each user manages their own AI too); a custom role can leave it out.
   */
  'lab.access',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

/** The roles every organisation has. Organisations may define more (`OrgRole.builtIn: false`). */
export type BuiltInRoleId = 'owner' | 'admin' | 'member' | 'guest';

/**
 * What each built-in role may do by default: the reference a backend starts from (the mock serves exactly this).
 * The client never reads it to decide anything; it reads `OrgMembership.permissions`.
 */
export const BUILT_IN_ROLE_PERMISSIONS = {
  owner: PERMISSIONS,
  admin: PERMISSIONS,
  member: [
    'members.view',
    'roles.view',
    'projects.view',
    'projects.create',
    'tasks.create',
    'tasks.edit',
    'tasks.assign',
    'tasks.delegate',
    'tasks.review',
    'tasks.comment',
    'conversations.share',
    'lab.access',
  ],
  guest: ['projects.view', 'tasks.comment', 'lab.access'],
} as const satisfies Readonly<Record<BuiltInRoleId, readonly Permission[]>>;
