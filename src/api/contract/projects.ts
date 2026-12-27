/**
 * Team projects (the Projects tab, feature `projects`): projects with members, their tasks (a list and a kanban
 * board), each task's comments, attachments and activity, and DELEGATION — a task is assigned to a teammate or
 * to an AI agent; an agent picks it up, reports progress, posts its result and asks for review; a person approves
 * or asks for changes. "Projects" here are team projects; the coding workspace's are "code projects"
 * (docs/recipes/collaboration.md › Naming). Every endpoint is scoped to the current organisation (orgs.ts) and
 * checks the permission on it (`projects.*`, `tasks.*`). Text fields are data, rendered as-is.
 *
 * Agents (capability `projects.agents`): delegating a task starts a background agent run — the agents contract's
 * `AgentRun` (./agents.ts), with `taskId` set — so a delegated task's work is also one of the user's runs, followed
 * and stopped (`cancelAgentRun`) like any other. The task adds what runs do not have: which agent holds it and a
 * person's review of the result (`TaskDelegation`; docs/recipes/collaboration.md › Agents).
 */
import type { CursorPage, Id, IsoTimestamp, PageQuery } from './common.ts';
import { defineApi, endpoint, type RequestOptions } from './define.ts';
import type { AgentRun } from './agents.ts';
import type { Attachment } from './uploads.ts';

/** `active` projects are listed first; `archived` ones are read-only. */
export type ProjectStatus = 'active' | 'archived';

/** A task's place in the workflow: the board's columns, in this order. */
export const TASK_STATUSES = ['todo', 'in_progress', 'in_review', 'done'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const TASK_PRIORITIES = ['none', 'low', 'medium', 'high', 'urgent'] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

/** Who did something or holds a task: a person, or an AI agent (`TaskAgent`). */
export type ActorKind = 'person' | 'agent';

/** A person or an agent, with what lists need to show them. */
export interface ActorRef {
  readonly kind: ActorKind;
  readonly id: Id;
  readonly name: string;
  /** Remote image URL, loaded through the media proxy; null = initials (a person) or the agent glyph. */
  readonly avatarUrl: string | null;
}

/** A project's member and their part in it. */
export type ProjectRole = 'lead' | 'member' | 'viewer';

export interface ProjectMember {
  readonly personId: Id;
  readonly name: string;
  readonly avatarUrl: string | null;
  readonly role: ProjectRole;
}

/** How many tasks a project has in each status. */
export type TaskCounts = Readonly<Record<TaskStatus, number>>;

/** A project in the list. */
export interface Project {
  readonly id: Id;
  /** Short uppercase prefix of its task keys ("WEB" → "WEB-12"). */
  readonly key: string;
  readonly name: string;
  readonly description: string;
  readonly status: ProjectStatus;
  readonly lead: ActorRef;
  readonly memberCount: number;
  readonly taskCounts: TaskCounts;
  readonly updatedAt: IsoTimestamp;
}

/** A role a member can be given (the lead is handed over with `transferProjectOwnership`, never set). */
export type ProjectMemberRole = Exclude<ProjectRole, 'lead'>;

/**
 * What the signed-in user may do with one project's membership: the server's answer (it folds in the
 * organisation's permissions and the user's part in the project), the only input of the members editor's gating.
 */
export interface ProjectAccess {
  /** The user's part in the project; null when they see it without being a member (`projects.view`). */
  readonly role: ProjectRole | null;
  /** Add, remove and change members and their roles, invite by email (`projects.manage`, or the lead). */
  readonly manageMembers: boolean;
  /** Hand the lead to another member (the lead, or `projects.manage`). */
  readonly transferOwnership: boolean;
  /** Leave the project (a member who is not the lead). */
  readonly leave: boolean;
}

/** `pending` until accepted (then it leaves the list) or past `expiresAt` (`expired`). */
export type ProjectInviteStatus = 'pending' | 'expired';

/** An invitation to join the organisation and this project, sent by email (`inviteProjectMembers`). */
export interface ProjectInvite {
  readonly id: Id;
  readonly email: string;
  readonly role: ProjectMemberRole;
  readonly invitedByName: string;
  readonly createdAt: IsoTimestamp;
  readonly expiresAt: IsoTimestamp;
  readonly status: ProjectInviteStatus;
}

/** One project with its members (GET /v1/projects/:projectId). */
export interface ProjectDetails extends Project {
  readonly members: readonly ProjectMember[];
  readonly createdAt: IsoTimestamp;
  /** What the user may do with its membership. */
  readonly access: ProjectAccess;
  /** Open invitations of this project, newest first (empty unless `access.manageMembers`). */
  readonly invites: readonly ProjectInvite[];
}

/** A page of projects: ascending by (updatedAt, id) like every collection, so no cursor = the latest. */
export interface ListProjectsQuery extends PageQuery {
  readonly q?: string;
  readonly status?: ProjectStatus;
}

export interface CreateProjectRequest {
  readonly name: string;
  /** 2–6 letters; the server derives one from the name when absent. */
  readonly key?: string;
  readonly description?: string;
  /** People to add besides the creator (who becomes the lead). */
  readonly memberIds?: readonly Id[];
}

export interface ProjectPatch {
  readonly name?: string;
  readonly description?: string;
  readonly status?: ProjectStatus;
  /** The full new member list (the lead is always kept). */
  readonly memberIds?: readonly Id[];
}

/** An AI agent tasks can be delegated to: an assistant (agents.ts › Assistant), its id the run's `assistantId`. */
export interface TaskAgent {
  readonly id: Id;
  readonly name: string;
  /** One line on what it is good at. */
  readonly description: string;
  readonly avatarUrl: string | null;
}

export interface TaskAgents {
  readonly agents: readonly TaskAgent[];
}

/**
 * A person's review of an agent's result, once its run succeeded: `awaiting_review` (the agent posted its result and
 * asks), `changes_requested` (the reviewer asked for more; a new run starts at once), `approved` (the task is done).
 */
export type TaskReview = 'awaiting_review' | 'changes_requested' | 'approved';

/**
 * A task delegated to an agent: the agent (an `ActorRef` of kind `agent`; its id is the assistant the run runs as,
 * `AgentRun.assistantId`), the current run (a background agent run with `taskId` = this task: queued, running, then
 * succeeded, failed or cancelled; a review that asks for changes starts the next one), the review of its result and
 * the comment holding that result.
 */
export interface TaskDelegation {
  readonly agent: ActorRef;
  readonly run: AgentRun;
  /** Null until the run succeeds (and when it stopped without a result). */
  readonly review: TaskReview | null;
  /** The comment holding the result, once posted. */
  readonly resultCommentId: Id | null;
  readonly updatedAt: IsoTimestamp;
}

/** A task as lists and the board show it. */
export interface Task {
  readonly id: Id;
  readonly projectId: Id;
  /** "WEB-12": the project's key and a number. */
  readonly key: string;
  readonly title: string;
  readonly status: TaskStatus;
  readonly priority: TaskPriority;
  /** A person or an agent; null = unassigned. */
  readonly assignee: ActorRef | null;
  /** A local day (`YYYY-MM-DD`), or null. */
  readonly dueDate: string | null;
  /** Order within its status column (ascending); the server keeps them distinct. */
  readonly rank: number;
  readonly commentCount: number;
  readonly attachmentCount: number;
  /** The agent and its current run, when the task is delegated to one. */
  readonly delegation: TaskDelegation | null;
  readonly updatedAt: IsoTimestamp;
}

/** One task with everything its detail panel shows. */
export interface TaskDetails extends Task {
  /** Markdown source. */
  readonly description: string;
  readonly attachments: readonly Attachment[];
  readonly createdBy: ActorRef;
  readonly createdAt: IsoTimestamp;
}

/** `ListTasksQuery.assigneeId` for the signed-in user's own tasks. */
export const ASSIGNEE_ME = 'me';

/**
 * A page of a project's tasks, ascending by (status order, rank, id): the board groups them into columns, the list
 * sorts them its own way. Large projects page with `after` (`nextCursor`).
 */
export interface ListTasksQuery extends PageQuery {
  readonly q?: string;
  readonly status?: TaskStatus;
  /** `me` for the signed-in user's tasks, or an actor id. */
  readonly assigneeId?: Id;
}

export interface CreateTaskRequest {
  readonly title: string;
  readonly description?: string;
  readonly status?: TaskStatus;
  readonly priority?: TaskPriority;
  readonly assignee?: { readonly kind: ActorKind; readonly id: Id } | null;
  readonly dueDate?: string | null;
}

/**
 * Change a task. `assignee` with `kind: 'agent'` delegates it (permission `tasks.delegate`; the server starts an
 * `TaskRun`), with `kind: 'person'` assigns it (`tasks.assign`; the person is notified). Moving on the board sends
 * `status` and its new neighbours in that column: `afterId` the task it now follows (above it), `beforeId` the task
 * it now precedes (below it); both null = an empty column. The server derives the new `rank` from them.
 */
export interface TaskPatch {
  readonly title?: string;
  readonly description?: string;
  readonly status?: TaskStatus;
  readonly priority?: TaskPriority;
  readonly assignee?: { readonly kind: ActorKind; readonly id: Id } | null;
  readonly dueDate?: string | null;
  readonly beforeId?: Id | null;
  readonly afterId?: Id | null;
}

/** What a comment is: a person's comment, or a step of the delegation shown in the thread. */
export type TaskCommentKind = 'comment' | 'agent_result' | 'review_requested' | 'approved' | 'changes_requested';

export interface TaskComment {
  readonly id: Id;
  readonly taskId: Id;
  readonly kind: TaskCommentKind;
  readonly author: ActorRef;
  /** Markdown source (may be empty for `approved`). */
  readonly body: string;
  readonly attachments: readonly Attachment[];
  readonly createdAt: IsoTimestamp;
}

export interface CreateTaskCommentRequest {
  readonly body: string;
  /** Files uploaded first (`ApiClient.upload`). */
  readonly attachmentIds?: readonly Id[];
}

/** A reviewer's answer to an agent's (or a person's) "please review". */
export type ReviewDecision = 'approve' | 'request_changes';

export interface ReviewTaskRequest {
  readonly decision: ReviewDecision;
  /** What to change (required for `request_changes`). */
  readonly comment?: string;
}

export interface DelegateTaskRequest {
  readonly agentId: Id;
  /** Extra instructions for the agent (the task's description is always included). */
  readonly instructions?: string;
}

/** What happened in a project. Each kind fills the fields it names. */
export type ActivityKind =
  | 'task.created'
  | 'task.status'
  | 'task.assigned'
  | 'task.commented'
  | 'task.delegated'
  | 'agent.progress'
  | 'agent.review_requested'
  | 'review.approved'
  | 'review.changes_requested'
  | 'project.members';

export interface ActivityEvent {
  readonly id: Id;
  readonly projectId: Id;
  readonly kind: ActivityKind;
  readonly actor: ActorRef;
  readonly at: IsoTimestamp;
  /** The task it is about (absent for project-level events). */
  readonly taskId?: Id;
  readonly taskKey?: string;
  readonly taskTitle?: string;
  /** `task.status`: the old and new status. */
  readonly fromStatus?: TaskStatus;
  readonly toStatus?: TaskStatus;
  /** `task.assigned`, `task.delegated`: who now holds it. */
  readonly assignee?: ActorRef;
  /** `agent.progress`: the progress line. */
  readonly step?: string;
}

/** A page of activity: ascending by (at, id), no cursor = the latest. */
export interface ListActivityQuery extends PageQuery {
  /** Only this task's activity. */
  readonly taskId?: Id;
}

/**
 * The realtime resources of this API (realtime.ts `resource.changed`, `viewing`, `viewers`): a project (its
 * board, list, members and activity) and one task (its details and comments).
 */
export const projectResource = (projectId: Id): string => `project:${projectId}`;
export const taskResource = (taskId: Id): string => `task:${taskId}`;

/** Someone in the organisation who could join a project (the members editor's people picker). Text is data. */
export interface ProjectCandidate {
  readonly personId: Id;
  readonly name: string;
  readonly email: string;
  readonly avatarUrl: string | null;
}

/** People to search for the members editor (`q` matches name and email; at most `limit`, default 20). */
export interface ListProjectCandidatesQuery {
  readonly q?: string;
  readonly limit?: number;
}

/**
 * Members of the organisation who are NOT in the project yet, best match first (the server knows both lists; the
 * client never filters a directory itself). Requires `access.manageMembers` (else `forbidden`).
 */
export interface ProjectCandidates {
  readonly people: readonly ProjectCandidate[];
}

/** Add people of the organisation to the project, all with one role. Members already in it are left as they are. */
export interface AddProjectMembersRequest {
  /** 1–50 people. */
  readonly personIds: readonly Id[];
  readonly role: ProjectMemberRole;
}

/** Change one member's role (not the lead's: `conflict`). */
export interface ProjectMemberPatch {
  readonly role: ProjectMemberRole;
}

/**
 * Hand the lead to another member: they become the lead, the old lead a `member`. Allowed with
 * `access.transferOwnership` (the lead, or `projects.manage`); the new lead must be a member (`validation`).
 */
export interface TransferProjectOwnershipRequest {
  readonly personId: Id;
}

/**
 * Invite people who are not in the organisation yet, by email: each gets an organisation invitation (the
 * organisation's default role) that also adds them to this project with `role` when they accept. An address that
 * is already a member or invited is skipped (`skipped`); a malformed one fails the request (`validation`).
 */
export interface InviteProjectMembersRequest {
  /** 1–50 addresses. */
  readonly emails: readonly string[];
  readonly role: ProjectMemberRole;
}

export interface InviteProjectMembersResult {
  readonly invites: readonly ProjectInvite[];
  readonly skipped: readonly string[];
}

// @gen:types

export const projectsApi = defineApi({
  endpoints: {
    listProjects: endpoint.get('/v1/projects').query<ListProjectsQuery>().returns<CursorPage<Project>>(),
    getProject: endpoint.get('/v1/projects/:projectId').returns<ProjectDetails>(),
    createProject: endpoint.post('/v1/projects').body<CreateProjectRequest>().returns<ProjectDetails>(),
    updateProject: endpoint.patch('/v1/projects/:projectId').body<ProjectPatch>().returns<ProjectDetails>(),
    listTasks: endpoint.get('/v1/projects/:projectId/tasks').query<ListTasksQuery>().returns<CursorPage<Task>>(),
    createTask: endpoint.post('/v1/projects/:projectId/tasks').body<CreateTaskRequest>().returns<Task>(),
    getTask: endpoint.get('/v1/tasks/:taskId').returns<TaskDetails>(),
    updateTask: endpoint.patch('/v1/tasks/:taskId').body<TaskPatch>().returns<TaskDetails>(),
    deleteTask: endpoint.delete('/v1/tasks/:taskId').returns<null>(),
    listTaskComments: endpoint.get('/v1/tasks/:taskId/comments').query<PageQuery>().returns<CursorPage<TaskComment>>(),
    createTaskComment: endpoint
      .post('/v1/tasks/:taskId/comments')
      .body<CreateTaskCommentRequest>()
      .returns<TaskComment>(),
    listProjectActivity: endpoint
      .get('/v1/projects/:projectId/activity')
      .query<ListActivityQuery>()
      .returns<CursorPage<ActivityEvent>>(),
    listTaskAgents: endpoint.get('/v1/task-agents').returns<TaskAgents>(),
    /**
     * Delegates the task to an agent (or re-delegates it): the assignee becomes the agent and a background agent run
     * starts (`AgentRun` with `taskId`: it lists in the user's runs; `cancelAgentRun` stops it).
     */
    delegateTask: endpoint.post('/v1/tasks/:taskId/delegate').body<DelegateTaskRequest>().returns<TaskDetails>(),
    /** Answers a review request (`tasks.review`): approve (the task is done) or request changes (back to work). */
    reviewTask: endpoint.post('/v1/tasks/:taskId/review').body<ReviewTaskRequest>().returns<TaskDetails>(),
    listProjectCandidates: endpoint
      .get('/v1/projects/:projectId/candidates')
      .query<ListProjectCandidatesQuery>()
      .returns<ProjectCandidates>(),
    /** Adds organisation members (`access.manageMembers`); a `project.members` activity and an audit event. */
    addProjectMembers: endpoint
      .post('/v1/projects/:projectId/members')
      .body<AddProjectMembersRequest>()
      .returns<ProjectDetails>(),
    updateProjectMember: endpoint
      .patch('/v1/projects/:projectId/members/:personId')
      .body<ProjectMemberPatch>()
      .returns<ProjectDetails>(),
    /**
     * Removes a member (`access.manageMembers`), or the user themselves (leaving: `access.leave`). The lead cannot
     * be removed or leave (`conflict`: transfer the lead first). Their tasks stay assigned to them.
     */
    removeProjectMember: endpoint.delete('/v1/projects/:projectId/members/:personId').returns<ProjectDetails>(),
    transferProjectOwnership: endpoint
      .post('/v1/projects/:projectId/transfer')
      .body<TransferProjectOwnershipRequest>()
      .returns<ProjectDetails>(),
    /** Invites by email (`access.manageMembers` and the organisation's `members.invite`; capability `orgs.invites`). */
    inviteProjectMembers: endpoint
      .post('/v1/projects/:projectId/invites')
      .body<InviteProjectMembersRequest>()
      .returns<InviteProjectMembersResult>(),
    /** Withdraws a pending invitation of this project (its link stops working: `revoked`). */
    revokeProjectInvite: endpoint.delete('/v1/projects/:projectId/invites/:inviteId').returns<null>(),
    // @gen:endpoints
  },
  client: ({ request }) => ({
    listProjects: (query: ListProjectsQuery, options?: RequestOptions) => request('listProjects', { query }, options),
    getProject: (projectId: Id, options?: RequestOptions) => request('getProject', { path: { projectId } }, options),
    createProject: (body: CreateProjectRequest, options?: RequestOptions) =>
      request('createProject', { body }, options),
    updateProject: (projectId: Id, body: ProjectPatch, options?: RequestOptions) =>
      request('updateProject', { path: { projectId }, body }, options),
    listTasks: (projectId: Id, query: ListTasksQuery, options?: RequestOptions) =>
      request('listTasks', { path: { projectId }, query }, options),
    createTask: (projectId: Id, body: CreateTaskRequest, options?: RequestOptions) =>
      request('createTask', { path: { projectId }, body }, options),
    getTask: (taskId: Id, options?: RequestOptions) => request('getTask', { path: { taskId } }, options),
    updateTask: (taskId: Id, body: TaskPatch, options?: RequestOptions) =>
      request('updateTask', { path: { taskId }, body }, options),
    deleteTask: (taskId: Id, options?: RequestOptions) => request('deleteTask', { path: { taskId } }, options),
    listTaskComments: (taskId: Id, query: PageQuery, options?: RequestOptions) =>
      request('listTaskComments', { path: { taskId }, query }, options),
    createTaskComment: (taskId: Id, body: CreateTaskCommentRequest, options?: RequestOptions) =>
      request('createTaskComment', { path: { taskId }, body }, options),
    listProjectActivity: (projectId: Id, query: ListActivityQuery, options?: RequestOptions) =>
      request('listProjectActivity', { path: { projectId }, query }, options),
    listTaskAgents: (options?: RequestOptions) => request('listTaskAgents', {}, options),
    delegateTask: (taskId: Id, body: DelegateTaskRequest, options?: RequestOptions) =>
      request('delegateTask', { path: { taskId }, body }, options),
    reviewTask: (taskId: Id, body: ReviewTaskRequest, options?: RequestOptions) =>
      request('reviewTask', { path: { taskId }, body }, options),
    listProjectCandidates: (projectId: Id, query: ListProjectCandidatesQuery, options?: RequestOptions) =>
      request('listProjectCandidates', { path: { projectId }, query }, options),
    addProjectMembers: (projectId: Id, body: AddProjectMembersRequest, options?: RequestOptions) =>
      request('addProjectMembers', { path: { projectId }, body }, options),
    updateProjectMember: (projectId: Id, personId: Id, body: ProjectMemberPatch, options?: RequestOptions) =>
      request('updateProjectMember', { path: { projectId, personId }, body }, options),
    removeProjectMember: (projectId: Id, personId: Id, options?: RequestOptions) =>
      request('removeProjectMember', { path: { projectId, personId } }, options),
    transferProjectOwnership: (projectId: Id, body: TransferProjectOwnershipRequest, options?: RequestOptions) =>
      request('transferProjectOwnership', { path: { projectId }, body }, options),
    inviteProjectMembers: (projectId: Id, body: InviteProjectMembersRequest, options?: RequestOptions) =>
      request('inviteProjectMembers', { path: { projectId }, body }, options),
    revokeProjectInvite: (projectId: Id, inviteId: Id, options?: RequestOptions) =>
      request('revokeProjectInvite', { path: { projectId, inviteId } }, options),
    // @gen:client
  }),
});
