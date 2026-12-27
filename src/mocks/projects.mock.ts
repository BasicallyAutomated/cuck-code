/**
 * Stub data for team projects (the Projects tab, src/api/contract/projects.ts): ALL of its mock data lives here —
 * the projects of the default organisation, their tasks, comments and activity, the AI agents tasks can be
 * delegated to, the script an agent plays when it works on a task, and the variants per endpoint. Names, titles
 * and text are data. Timestamps are fixed relative to MOCK_EPOCH_MS, so every run is reproducible.
 */
import {
  TASK_STATUSES,
  type ActivityEvent,
  type ActorRef,
  type AgentRun,
  type AgentRunStep,
  type TaskDelegation,
  type AppNotification,
  type CursorPage,
  type Id,
  type InviteProjectMembersResult,
  type Project,
  type ProjectAccess,
  type ProjectCandidate,
  type ProjectCandidates,
  type ProjectDetails,
  type ProjectMember,
  type ProjectRole,
  type Task,
  type TaskAgent,
  type TaskAgents,
  type TaskComment,
  type TaskDetails,
  type TaskPriority,
  type TaskStatus,
} from '../api/contract/index.ts';
import { MOCK_EPOCH_MS } from './chat.mock.ts';
import { apiError } from './errors.ts';
import { MESSENGER_COLLEAGUES } from './messaging.mock.ts';
import { WORKSPACE_ID } from './workspace.mock.ts';
import { wholePage, type SortKey } from './paginate.ts';
import { MOCK_ME, MOCK_PEOPLE } from './people.mock.ts';
import type { MockMutationVariants, MockVariants } from './types.ts';

const HOUR_MS = 60 * 60_000;
const at = (hoursAgo: number): string => new Date(MOCK_EPOCH_MS - hoursAgo * HOUR_MS).toISOString();
const day = (daysFromEpoch: number): string =>
  new Date(MOCK_EPOCH_MS + daysFromEpoch * 24 * HOUR_MS).toISOString().slice(0, 10);

/** The organisation the seeded projects belong to (other organisations start with none). */
export const PROJECTS_ORG_ID = WORKSPACE_ID;

const person = (who: { readonly id: Id; readonly displayName: string }): ActorRef => ({
  kind: 'person',
  id: who.id,
  name: who.displayName,
  avatarUrl: null,
});

export const ME_REF = person(MOCK_ME);
const SAM = person(MOCK_PEOPLE[0] ?? MOCK_ME);
const ALEX = person(MOCK_PEOPLE[1] ?? MOCK_ME);
const PRIYA = person(MESSENGER_COLLEAGUES[0] ?? MOCK_ME);
const MATEO = person(MESSENGER_COLLEAGUES[1] ?? MOCK_ME);
const SOFIA = person(MESSENGER_COLLEAGUES[2] ?? MOCK_ME);

/** Everyone a task can be assigned to, by person id (the members of the seeded projects). */
export const PROJECT_PEOPLE: readonly ActorRef[] = [ME_REF, SAM, ALEX, PRIYA, MATEO, SOFIA];

export const TASK_AGENTS: readonly TaskAgent[] = [
  { id: 'agent-scribe', name: 'Scribe', description: 'Drafts docs, release notes and replies.', avatarUrl: null },
  { id: 'agent-scout', name: 'Scout', description: 'Researches a question and sums up the sources.', avatarUrl: null },
  { id: 'agent-sorter', name: 'Sorter', description: 'Triages, labels and deduplicates tickets.', avatarUrl: null },
];

export const agentRef = (agent: TaskAgent): ActorRef => ({
  kind: 'agent',
  id: agent.id,
  name: agent.name,
  avatarUrl: agent.avatarUrl,
});

const SCRIBE = agentRef(TASK_AGENTS[0] as TaskAgent);
const SORTER = agentRef(TASK_AGENTS[2] as TaskAgent);

/** The people other than the user who are "looking at" a board whenever the user is (presence demo). */
export const BOARD_VIEWERS = [MOCK_PEOPLE[0] ?? MOCK_ME, MESSENGER_COLLEAGUES[0] ?? MOCK_ME] as const;

/** How an agent paces its work (ms, before the backend's latency scale). */
export const AGENT_TIMING = { startMs: 500, stepMs: 700 } as const;

/** The progress lines an agent reports, one per step (round 1, then after changes were requested). */
export const AGENT_STEPS = {
  first: ['Reading the task and its comments', 'Gathering what it needs', 'Drafting', 'Checking the draft'],
  again: ['Reading the review', 'Revising the draft', 'Checking the changes'],
} as const;

/** The comment an agent posts with its result. */
export function agentResultBody(task: Pick<Task, 'title'>, round: number): string {
  return round === 1
    ? `Here is a first pass at **${task.title}**.\n\n- What I did: read the task, gathered the context, drafted it.\n- Open question: should the tone be more formal?`
    : `Revised **${task.title}** as asked.\n\n- Applied the review's points.\n- Nothing else changed.`;
}

export const AGENT_REVIEW_REQUEST = 'Ready for review. Approve it, or tell me what to change.';

/** The chat thread an agent keeps for its work (opened from the task in Chat). */
export const agentThreadTitle = (task: Pick<Task, 'key' | 'title'>): string => `${task.key}: ${task.title}`;

/** The notification the delegating user gets when an agent asks for review. */
export function reviewNotification(
  id: Id,
  task: Pick<Task, 'id' | 'projectId' | 'key' | 'title'>,
  agent: ActorRef,
  createdAt: string,
): AppNotification {
  return {
    id,
    kind: 'review',
    title: `${agent.name} asks you to review ${task.key}`,
    body: task.title,
    createdAt,
    readAt: null,
    actorId: agent.id,
    subject: { kind: 'task', id: task.id, parentId: task.projectId },
  };
}

/** The notification a person gets when a task is assigned to them by someone else (the simulated teammate). */
export function assignmentNotification(
  id: Id,
  task: Pick<Task, 'id' | 'projectId' | 'key' | 'title'>,
  by: ActorRef,
  createdAt: string,
): AppNotification {
  return {
    id,
    kind: 'assignment',
    title: `${by.name} assigned ${task.key} to you`,
    body: task.title,
    createdAt,
    readAt: null,
    actorId: by.id,
    subject: { kind: 'task', id: task.id, parentId: task.projectId },
  };
}

/** A project key from its name ("Website relaunch" → "WR"; one word → its first three letters). */
export function projectKeyFrom(name: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .filter((word) => /\p{L}/u.test(word));
  const key = words.length > 1 ? words.map((word) => word[0] ?? '').join('') : (words[0] ?? 'P').slice(0, 3);
  return key.toLocaleUpperCase('en').slice(0, 6) || 'P';
}

/** Whole days from the mock epoch to `now`: seeded due dates move with the clock, so the demo always looks current. */
export const daysSinceEpoch = (now: number): number => Math.round((now - MOCK_EPOCH_MS) / (24 * HOUR_MS));

/** A day (`YYYY-MM-DD`) moved by `days`. */
export function shiftDay(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  return new Date(date.getTime() + days * 24 * HOUR_MS).toISOString().slice(0, 10);
}

export const taskKeyOf = (projectKey: string, number: number): string => `${projectKey}-${String(number)}`;

/** The order of a project's tasks: status (board order), rank, id. */
export const taskKey = (task: Task): SortKey => [TASK_STATUSES.indexOf(task.status), task.rank, task.id];

export const emptyCounts = (): Record<TaskStatus, number> => ({ todo: 0, in_progress: 0, in_review: 0, done: 0 });

/** One seeded task: [title, status, priority, assignee, due (days from the epoch) | null, hours ago]. */
type TaskSpec = readonly [string, TaskStatus, TaskPriority, ActorRef | null, number | null, number];

interface ProjectSpec {
  readonly id: Id;
  readonly key: string;
  readonly name: string;
  readonly description: string;
  readonly status: Project['status'];
  readonly lead: ActorRef;
  readonly members: readonly (readonly [ActorRef, ProjectMember['role']])[];
  readonly createdHoursAgo: number;
  readonly tasks: readonly TaskSpec[];
}

const PROJECT_SPECS: readonly ProjectSpec[] = [
  {
    id: 'project-web',
    key: 'WEB',
    name: 'Website relaunch',
    description: 'New marketing site: copy, design system pages and the launch.',
    status: 'active',
    lead: ME_REF,
    members: [
      [ME_REF, 'lead'],
      [SAM, 'member'],
      [PRIYA, 'member'],
      [SOFIA, 'member'],
      [ALEX, 'viewer'],
    ],
    createdHoursAgo: 24 * 40,
    tasks: [
      ['Write the homepage hero copy', 'in_progress', 'high', SAM, 2, 5],
      ['Pick the photography for the about page', 'todo', 'medium', PRIYA, 6, 30],
      ['Draft the release notes', 'in_review', 'medium', SCRIBE, 1, 3],
      ['Set up redirects from the old URLs', 'todo', 'high', null, 4, 48],
      ['Accessibility pass on the pricing page', 'todo', 'urgent', ME_REF, 0, 20],
      ['Cookie banner copy', 'done', 'low', SOFIA, -3, 90],
      ['Launch checklist', 'todo', 'medium', ME_REF, 9, 60],
      ['Compress the hero video', 'in_progress', 'low', SOFIA, 3, 10],
      ['Legal review of the terms page', 'done', 'high', SAM, -5, 120],
    ],
  },
  {
    id: 'project-support',
    key: 'SUP',
    name: 'Support automation',
    description: 'Let agents triage the inbox and draft first replies.',
    status: 'active',
    lead: SAM,
    members: [
      [SAM, 'lead'],
      [ME_REF, 'member'],
      [MATEO, 'member'],
    ],
    createdHoursAgo: 24 * 6,
    tasks: [
      ['Triage the backlog', 'done', 'medium', SORTER, -1, 50],
      ['Reply templates for refunds', 'todo', 'medium', MATEO, 5, 26],
      ['Escalation rules', 'in_progress', 'high', SAM, 2, 8],
    ],
  },
  {
    id: 'project-mobile',
    key: 'MOB',
    name: 'Mobile app beta',
    description: 'The first beta of the phone app (paused until the relaunch ships).',
    status: 'archived',
    lead: ALEX,
    members: [
      [ALEX, 'lead'],
      [ME_REF, 'member'],
    ],
    createdHoursAgo: 24 * 200,
    tasks: [['Beta sign-up form', 'done', 'medium', ALEX, -60, 24 * 100]],
  },
];

/** A task run's plan: one step per progress line, all pending (a run's `steps`, agents.ts › AgentRunStep). */
export function taskRunSteps(runId: string, lines: readonly string[]): AgentRunStep[] {
  return lines.map((title, index) => ({
    id: `${runId}-s${String(index + 1)}`,
    title,
    status: 'pending',
    startedAt: null,
    finishedAt: null,
  }));
}

/** The background run a delegated task starts (agents.ts › AgentRun with `taskId`), queued. */
export function taskRun(
  id: string,
  task: Pick<Task, 'id' | 'key' | 'title'>,
  agent: ActorRef,
  lines: readonly string[],
  createdAt: string,
): AgentRun {
  return {
    id,
    title: agentThreadTitle(task),
    prompt: `Work on ${task.key}: ${task.title}`,
    status: 'queued',
    progress: 0,
    steps: taskRunSteps(id, lines),
    assistantId: agent.id,
    createdAt,
    startedAt: null,
    finishedAt: null,
    result: null,
    error: null,
    taskId: task.id,
  };
}

/** A seeded delegation: the agent's run succeeded and posted its result; reviewed when the task is done. */
function seededDelegation(task: Task, agent: ActorRef, hoursAgo: number): TaskDelegation | null {
  if (agent.kind !== 'agent') return null;
  const done = task.status === 'done';
  const queued = taskRun(`run-${task.id}`, task, agent, AGENT_STEPS.first, at(hoursAgo + 1));
  const run: AgentRun = {
    ...queued,
    status: 'succeeded',
    progress: 1,
    steps: queued.steps.map((step) => ({
      ...step,
      status: 'done',
      startedAt: at(hoursAgo + 1),
      finishedAt: at(hoursAgo + 0.5),
    })),
    startedAt: at(hoursAgo + 1),
    finishedAt: at(hoursAgo + 0.5),
    result: { summary: AGENT_REVIEW_REQUEST, conversationId: `conv-${task.id}` },
  };
  return {
    agent,
    run,
    review: done ? 'approved' : 'awaiting_review',
    resultCommentId: `comment-${task.id}-result`,
    updatedAt: at(hoursAgo),
  };
}

export interface ProjectSeed {
  readonly project: ProjectDetails;
  readonly tasks: readonly TaskDetails[];
  readonly comments: readonly TaskComment[];
  readonly activity: readonly ActivityEvent[];
}

const DESCRIPTION = 'What done looks like:\n\n- It matches the brief.\n- Someone reviewed it.';

/** The seeded projects with their tasks, comments and activity. */
export function projectSeeds(): readonly ProjectSeed[] {
  return PROJECT_SPECS.map((spec) => {
    const tasks: TaskDetails[] = [];
    const comments: TaskComment[] = [];
    const activity: ActivityEvent[] = [];
    const ranks = new Map<TaskStatus, number>();
    spec.tasks.forEach(([title, status, priority, assignee, due, hoursAgo], index) => {
      const id = `task-${spec.key.toLowerCase()}-${String(index + 1)}`;
      const rank = (ranks.get(status) ?? 0) + 1;
      ranks.set(status, rank);
      const base: Task = {
        id,
        projectId: spec.id,
        key: taskKeyOf(spec.key, index + 1),
        title,
        status,
        priority,
        assignee,
        dueDate: due === null ? null : day(due),
        rank,
        commentCount: 0,
        attachmentCount: 0,
        delegation: null,
        updatedAt: at(hoursAgo),
      };
      const run = assignee === null ? null : seededDelegation(base, assignee, hoursAgo);
      const own: TaskComment[] = [];
      if (run !== null && assignee !== null) {
        own.push(
          {
            id: `comment-${id}-result`,
            taskId: id,
            kind: 'agent_result',
            author: assignee,
            body: agentResultBody(base, 1),
            attachments: [],
            createdAt: at(hoursAgo + 0.5),
          },
          {
            id: `comment-${id}-review`,
            taskId: id,
            kind: 'review_requested',
            author: assignee,
            body: AGENT_REVIEW_REQUEST,
            attachments: [],
            createdAt: at(hoursAgo + 0.4),
          },
        );
        if (status === 'done') {
          own.push({
            id: `comment-${id}-approved`,
            taskId: id,
            kind: 'approved',
            author: ME_REF,
            body: '',
            attachments: [],
            createdAt: at(hoursAgo),
          });
        }
      } else if (index % 3 === 0) {
        own.push({
          id: `comment-${id}-1`,
          taskId: id,
          kind: 'comment',
          author: spec.lead,
          body: 'Let’s keep this one small. Ping me when there is a draft.',
          attachments: [],
          createdAt: at(hoursAgo + 2),
        });
      }
      comments.push(...own);
      tasks.push({
        ...base,
        commentCount: own.length,
        delegation: run,
        description: DESCRIPTION,
        attachments: [],
        createdBy: spec.lead,
        createdAt: at(hoursAgo + 24),
      });
      activity.push({
        id: `activity-${id}-created`,
        projectId: spec.id,
        kind: 'task.created',
        actor: spec.lead,
        at: at(hoursAgo + 24),
        taskId: id,
        taskKey: base.key,
        taskTitle: title,
      });
      if (assignee !== null) {
        activity.push({
          id: `activity-${id}-assigned`,
          projectId: spec.id,
          kind: assignee.kind === 'agent' ? 'task.delegated' : 'task.assigned',
          actor: spec.lead,
          at: at(hoursAgo + 12),
          taskId: id,
          taskKey: base.key,
          taskTitle: title,
          assignee,
        });
      }
      if (status !== 'todo') {
        activity.push({
          id: `activity-${id}-status`,
          projectId: spec.id,
          kind: 'task.status',
          actor: assignee ?? spec.lead,
          at: at(hoursAgo),
          taskId: id,
          taskKey: base.key,
          taskTitle: title,
          fromStatus: 'todo',
          toStatus: status,
        });
      }
    });
    const counts = emptyCounts();
    for (const task of tasks) counts[task.status] += 1;
    const project: ProjectDetails = {
      id: spec.id,
      key: spec.key,
      name: spec.name,
      description: spec.description,
      status: spec.status,
      lead: spec.lead,
      memberCount: spec.members.length,
      taskCounts: counts,
      updatedAt:
        tasks
          .map((task) => task.updatedAt)
          .sort()
          .at(-1) ?? at(spec.createdHoursAgo),
      members: spec.members.map(([who, role]) => ({ personId: who.id, name: who.name, avatarUrl: null, role })),
      createdAt: at(spec.createdHoursAgo),
      access: ownerAccess(spec.members.find(([who]) => who.id === ME_REF.id)?.[1] ?? null),
      invites: [],
    };
    return { project, tasks, comments, activity };
  });
}

/** A ProjectDetails without its members (what the list shows). */
export function toProject(details: ProjectDetails): Project {
  const { members: _members, createdAt: _createdAt, access: _access, invites: _invites, ...project } = details;
  return project;
}

/**
 * What the user may do with a project's membership, as the server folds it: `projects.manage` (`manages`) or the
 * lead manage members and hand the lead over; a member who is not the lead may leave.
 */
export function projectAccess(role: ProjectRole | null, manages: boolean): ProjectAccess {
  return {
    role,
    manageMembers: manages || role === 'lead',
    transferOwnership: manages || role === 'lead',
    leave: role !== null && role !== 'lead',
  };
}

/** The seeded projects' access for the seeded user (the owner of their organisation). */
const ownerAccess = (role: ProjectRole | null): ProjectAccess => projectAccess(role, true);

/** A project an accepted invitation link added the user to, in an organisation that had none seeded. */
export function joinedProject(id: Id, name: string, createdAt: string): ProjectDetails {
  return {
    id,
    key: projectKeyFrom(name),
    name,
    description: '',
    status: 'active',
    lead: ME_REF,
    memberCount: 1,
    taskCounts: emptyCounts(),
    updatedAt: createdAt,
    members: [{ personId: ME_REF.id, name: ME_REF.name, avatarUrl: null, role: 'member' }],
    createdAt,
    access: projectAccess('member', false),
    invites: [],
  };
}

/** A TaskDetails as lists show it. */
export function toTask(details: TaskDetails): Task {
  const { description: _d, attachments: _a, createdBy: _c, createdAt: _t, ...task } = details;
  return task;
}

/** The people-picker sample (the variant for `?mock=`; the worker serves the organisation's members). */
const PROJECT_CANDIDATES: readonly ProjectCandidate[] = [MATEO, ALEX].map((each) => ({
  personId: each.id,
  name: each.name,
  email: `${each.name.toLowerCase().split(' ')[0] ?? 'someone'}@acme.example`,
  avatarUrl: null,
}));

/** How many people the picker offers at once (the request's `limit` default). */
export const CANDIDATE_LIMIT = 20;

export const projectErrors = {
  projectNotFound: apiError('not_found', 'Project not found.', 'mock-req-project-not-found', false),
  taskNotFound: apiError('not_found', 'Task not found.', 'mock-req-task-not-found', false),
  agentNotFound: apiError('validation', 'Unknown agent.', 'mock-req-agent-not-found', false),
  personNotFound: apiError('validation', 'That person is not in this project.', 'mock-req-assignee', false),
  blankTitle: apiError('validation', 'Title must not be blank.', 'mock-req-task-blank', false),
  blankName: apiError('validation', 'Name must not be blank.', 'mock-req-project-blank', false),
  blankComment: apiError('validation', 'Write something first.', 'mock-req-comment-blank', false),
  notAwaitingReview: apiError('conflict', 'Nothing is waiting for review.', 'mock-req-not-in-review', false),
  archived: apiError('conflict', 'This project is archived.', 'mock-req-project-archived', false),
  notInOrg: apiError('validation', 'That person is not a member of this project.', 'mock-req-not-in-org', false),
  leadLocked: apiError(
    'conflict',
    'The lead cannot leave or be removed: hand the lead to someone else first.',
    'mock-req-lead-locked',
    false,
  ),
  noPeople: apiError('validation', 'Choose at least one person.', 'mock-req-no-people', false),
  inviteNotFound: apiError('not_found', 'Invitation not found.', 'mock-req-project-invite', false),
} as const;

const unavailable = (endpoint: string) =>
  apiError('unavailable', 'Projects are temporarily unavailable.', `mock-req-${endpoint}`, true);

const EMPTY_PAGE = { data: [], prevCursor: null, nextCursor: null } as const;

export function createProjectsMocks() {
  const seeds = projectSeeds();
  const first = seeds[0];
  const firstTask = first?.tasks[0];
  if (first === undefined || firstTask === undefined) throw new Error('projects.mock: the seed is empty');
  const projects = seeds.map((seed) => toProject(seed.project));
  return {
    listProjects: {
      populated: wholePage(projects),
      empty: EMPTY_PAGE,
      error: unavailable('list-projects'),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<CursorPage<Project>>,
    getProject: {
      populated: first.project,
      empty: first.project,
      error: unavailable('get-project'),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<ProjectDetails>,
    createProject: {
      success: first.project,
      error: unavailable('create-project'),
    } satisfies MockMutationVariants<ProjectDetails>,
    updateProject: {
      success: first.project,
      error: unavailable('update-project'),
    } satisfies MockMutationVariants<ProjectDetails>,
    listTasks: {
      populated: wholePage(first.tasks.map(toTask)),
      empty: EMPTY_PAGE,
      error: unavailable('list-tasks'),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<CursorPage<Task>>,
    createTask: { success: toTask(firstTask), error: unavailable('create-task') } satisfies MockMutationVariants<Task>,
    getTask: {
      populated: firstTask,
      empty: firstTask,
      error: unavailable('get-task'),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<TaskDetails>,
    updateTask: { success: firstTask, error: unavailable('update-task') } satisfies MockMutationVariants<TaskDetails>,
    deleteTask: { success: null, error: unavailable('delete-task') } satisfies MockMutationVariants<null>,
    listTaskComments: {
      populated: wholePage(first.comments),
      empty: EMPTY_PAGE,
      error: unavailable('list-task-comments'),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<CursorPage<TaskComment>>,
    createTaskComment: {
      success: first.comments[0] ?? {
        id: 'comment-example',
        taskId: firstTask.id,
        kind: 'comment',
        author: ME_REF,
        body: 'Looks good.',
        attachments: [],
        createdAt: at(1),
      },
      error: unavailable('create-task-comment'),
    } satisfies MockMutationVariants<TaskComment>,
    listProjectActivity: {
      populated: wholePage(first.activity),
      empty: EMPTY_PAGE,
      error: unavailable('list-project-activity'),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<CursorPage<ActivityEvent>>,
    listTaskAgents: {
      populated: { agents: TASK_AGENTS },
      empty: { agents: [] },
      error: unavailable('list-task-agents'),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<TaskAgents>,
    delegateTask: {
      success: firstTask,
      error: unavailable('delegate-task'),
    } satisfies MockMutationVariants<TaskDetails>,
    reviewTask: { success: firstTask, error: unavailable('review-task') } satisfies MockMutationVariants<TaskDetails>,
    listProjectCandidates: {
      populated: { people: PROJECT_CANDIDATES },
      empty: { people: [] },
      error: unavailable('list-project-candidates'),
      loading: { delayMs: 1_600 },
    } satisfies MockVariants<ProjectCandidates>,
    addProjectMembers: {
      success: first.project,
      error: unavailable('add-project-members'),
    } satisfies MockMutationVariants<ProjectDetails>,
    updateProjectMember: {
      success: first.project,
      error: unavailable('update-project-member'),
    } satisfies MockMutationVariants<ProjectDetails>,
    removeProjectMember: {
      success: first.project,
      error: unavailable('remove-project-member'),
    } satisfies MockMutationVariants<ProjectDetails>,
    transferProjectOwnership: {
      success: first.project,
      error: unavailable('transfer-project-ownership'),
    } satisfies MockMutationVariants<ProjectDetails>,
    inviteProjectMembers: {
      success: { invites: [], skipped: [] },
      error: unavailable('invite-project-members'),
    } satisfies MockMutationVariants<InviteProjectMembersResult>,
    revokeProjectInvite: {
      success: null,
      error: unavailable('revoke-project-invite'),
    } satisfies MockMutationVariants<null>,
    // @gen:mock-variants
  };
}
