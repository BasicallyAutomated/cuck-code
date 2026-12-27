/** Projects over HTTP: the zod schemas HttpBackend validates the answers with (each infers its contract type). */
import * as z from 'zod';
import {
  TASK_PRIORITIES,
  TASK_STATUSES,
  type ActivityKind,
  type ActorKind,
  type TaskReview,
  type ProjectInviteStatus,
  type ProjectMemberRole,
  type ProjectRole,
  type ProjectStatus,
  type projectsApi,
  type ReviewDecision,
  type TaskCommentKind,
} from '../../contract/index.ts';
import { count, cursorPageSchema, exactPartial, id, nullSchema, timestamp } from '../schemas.ts';
import type { HttpRoutesFor } from './types.ts';
import { agentRunSchema } from './agents.ts';
import { attachmentSchema } from './uploads.ts';

const ACTOR_KINDS = ['person', 'agent'] as const satisfies readonly ActorKind[];
const PROJECT_STATUSES = ['active', 'archived'] as const satisfies readonly ProjectStatus[];
const PROJECT_ROLES = ['lead', 'member', 'viewer'] as const satisfies readonly ProjectRole[];
const MEMBER_ROLES = ['member', 'viewer'] as const satisfies readonly ProjectMemberRole[];
const INVITE_STATUSES = ['pending', 'expired'] as const satisfies readonly ProjectInviteStatus[];
const REVIEWS = ['awaiting_review', 'changes_requested', 'approved'] as const satisfies readonly TaskReview[];
const COMMENT_KINDS = [
  'comment',
  'agent_result',
  'review_requested',
  'approved',
  'changes_requested',
] as const satisfies readonly TaskCommentKind[];
const ACTIVITY_KINDS = [
  'task.created',
  'task.status',
  'task.assigned',
  'task.commented',
  'task.delegated',
  'agent.progress',
  'agent.review_requested',
  'review.approved',
  'review.changes_requested',
  'project.members',
] as const satisfies readonly ActivityKind[];
const DECISIONS = ['approve', 'request_changes'] as const satisfies readonly ReviewDecision[];

const avatarUrl = z.string().min(1).nullable();
const isoDate = z.iso.date();

export const actorRefSchema = z.object({ kind: z.enum(ACTOR_KINDS), id, name: z.string(), avatarUrl }).readonly();

export const projectMemberSchema = z
  .object({ personId: id, name: z.string(), avatarUrl, role: z.enum(PROJECT_ROLES) })
  .readonly();

export const taskCountsSchema = z.object({ todo: count, in_progress: count, in_review: count, done: count }).readonly();

const projectShape = {
  id,
  key: z.string().min(1),
  name: z.string(),
  description: z.string(),
  status: z.enum(PROJECT_STATUSES),
  lead: actorRefSchema,
  memberCount: count,
  taskCounts: taskCountsSchema,
  updatedAt: timestamp,
};

export const projectSchema = z.object(projectShape).readonly();
export const projectPageSchema = cursorPageSchema(projectSchema);
export const projectAccessSchema = z
  .object({
    role: z.enum(PROJECT_ROLES).nullable(),
    manageMembers: z.boolean(),
    transferOwnership: z.boolean(),
    leave: z.boolean(),
  })
  .readonly();

export const projectInviteSchema = z
  .object({
    id,
    email: z.string(),
    role: z.enum(MEMBER_ROLES),
    invitedByName: z.string(),
    createdAt: timestamp,
    expiresAt: timestamp,
    status: z.enum(INVITE_STATUSES),
  })
  .readonly();

export const projectDetailsSchema = z
  .object({
    ...projectShape,
    members: z.array(projectMemberSchema).readonly(),
    createdAt: timestamp,
    access: projectAccessSchema,
    invites: z.array(projectInviteSchema).readonly(),
  })
  .readonly();

export const createProjectRequestSchema = z
  .object({
    name: z.string(),
    ...exactPartial({ key: z.string(), description: z.string(), memberIds: z.array(id).readonly() }),
  })
  .readonly();

export const projectPatchSchema = z
  .object(
    exactPartial({
      name: z.string(),
      description: z.string(),
      status: z.enum(PROJECT_STATUSES),
      memberIds: z.array(id).readonly(),
    }),
  )
  .readonly();

export const taskAgentSchema = z.object({ id, name: z.string(), description: z.string(), avatarUrl }).readonly();
export const taskAgentsSchema = z.object({ agents: z.array(taskAgentSchema).readonly() }).readonly();

/** A delegated task: its agent, its run (a background agent run: the agents schema), the review. */
export const taskDelegationSchema = z
  .object({
    agent: actorRefSchema,
    run: agentRunSchema,
    review: z.enum(REVIEWS).nullable(),
    resultCommentId: id.nullable(),
    updatedAt: timestamp,
  })
  .readonly();

const taskShape = {
  id,
  projectId: id,
  key: z.string().min(1),
  title: z.string(),
  status: z.enum(TASK_STATUSES),
  priority: z.enum(TASK_PRIORITIES),
  assignee: actorRefSchema.nullable(),
  dueDate: isoDate.nullable(),
  rank: z.number(),
  commentCount: count,
  attachmentCount: count,
  delegation: taskDelegationSchema.nullable(),
  updatedAt: timestamp,
};

export const taskSchema = z.object(taskShape).readonly();
export const taskPageSchema = cursorPageSchema(taskSchema);
export const taskDetailsSchema = z
  .object({
    ...taskShape,
    description: z.string(),
    attachments: z.array(attachmentSchema).readonly(),
    createdBy: actorRefSchema,
    createdAt: timestamp,
  })
  .readonly();

const assigneeInput = z
  .object({ kind: z.enum(ACTOR_KINDS), id })
  .readonly()
  .nullable();

export const createTaskRequestSchema = z
  .object({
    title: z.string(),
    ...exactPartial({
      description: z.string(),
      status: z.enum(TASK_STATUSES),
      priority: z.enum(TASK_PRIORITIES),
      assignee: assigneeInput,
      dueDate: isoDate.nullable(),
    }),
  })
  .readonly();

export const taskPatchSchema = z
  .object(
    exactPartial({
      title: z.string(),
      description: z.string(),
      status: z.enum(TASK_STATUSES),
      priority: z.enum(TASK_PRIORITIES),
      assignee: assigneeInput,
      dueDate: isoDate.nullable(),
      beforeId: id.nullable(),
      afterId: id.nullable(),
    }),
  )
  .readonly();

export const taskCommentSchema = z
  .object({
    id,
    taskId: id,
    kind: z.enum(COMMENT_KINDS),
    author: actorRefSchema,
    body: z.string(),
    attachments: z.array(attachmentSchema).readonly(),
    createdAt: timestamp,
  })
  .readonly();

export const taskCommentPageSchema = cursorPageSchema(taskCommentSchema);

export const createTaskCommentRequestSchema = z
  .object({ body: z.string(), ...exactPartial({ attachmentIds: z.array(id).readonly() }) })
  .readonly();

export const reviewTaskRequestSchema = z
  .object({ decision: z.enum(DECISIONS), ...exactPartial({ comment: z.string() }) })
  .readonly();

export const delegateTaskRequestSchema = z
  .object({ agentId: id, ...exactPartial({ instructions: z.string() }) })
  .readonly();

export const activityEventSchema = z
  .object({
    id,
    projectId: id,
    kind: z.enum(ACTIVITY_KINDS),
    actor: actorRefSchema,
    at: timestamp,
    ...exactPartial({
      taskId: id,
      taskKey: z.string(),
      taskTitle: z.string(),
      fromStatus: z.enum(TASK_STATUSES),
      toStatus: z.enum(TASK_STATUSES),
      assignee: actorRefSchema,
      step: z.string(),
    }),
  })
  .readonly();

export const activityPageSchema = cursorPageSchema(activityEventSchema);

export const projectCandidateSchema = z
  .object({ personId: id, name: z.string(), email: z.string(), avatarUrl })
  .readonly();

export const projectCandidatesSchema = z.object({ people: z.array(projectCandidateSchema).readonly() }).readonly();

export const addProjectMembersRequestSchema = z
  .object({ personIds: z.array(id).readonly(), role: z.enum(MEMBER_ROLES) })
  .readonly();

export const projectMemberPatchSchema = z.object({ role: z.enum(MEMBER_ROLES) }).readonly();

export const transferProjectOwnershipRequestSchema = z.object({ personId: id }).readonly();

export const inviteProjectMembersRequestSchema = z
  .object({ emails: z.array(z.string()).readonly(), role: z.enum(MEMBER_ROLES) })
  .readonly();

export const inviteProjectMembersResultSchema = z
  .object({ invites: z.array(projectInviteSchema).readonly(), skipped: z.array(z.string()).readonly() })
  .readonly();

// @gen:schemas

export const projectsHttp = {
  listProjects: projectPageSchema,
  getProject: projectDetailsSchema,
  createProject: projectDetailsSchema,
  updateProject: projectDetailsSchema,
  listTasks: taskPageSchema,
  createTask: taskSchema,
  getTask: taskDetailsSchema,
  updateTask: taskDetailsSchema,
  deleteTask: nullSchema,
  listTaskComments: taskCommentPageSchema,
  createTaskComment: taskCommentSchema,
  listProjectActivity: activityPageSchema,
  listTaskAgents: taskAgentsSchema,
  delegateTask: taskDetailsSchema,
  reviewTask: taskDetailsSchema,
  listProjectCandidates: projectCandidatesSchema,
  addProjectMembers: projectDetailsSchema,
  updateProjectMember: projectDetailsSchema,
  removeProjectMember: projectDetailsSchema,
  transferProjectOwnership: projectDetailsSchema,
  inviteProjectMembers: inviteProjectMembersResultSchema,
  revokeProjectInvite: nullSchema,
  // @gen:http
} satisfies HttpRoutesFor<typeof projectsApi>;
