/**
 * Team projects' mock fragment (src/api/contract/projects.ts): projects, tasks, comments and activity per
 * organisation (the default one is seeded from src/mocks/projects.mock.ts; it holds no data itself), permission
 * checks against the OrgStore, ranks on the board, and the DELEGATION simulation: delegating a task starts a
 * background agent run (the agents contract's AgentRun with `taskId`, kept in the shared AgentsStore so it lists in
 * the user's runs and `cancelAgentRun` stops it), picked up after a moment (`running`, one step per progress line);
 * the agent posts its result as a comment and in a chat thread of its own, the run succeeds and asks for review
 * (`awaiting_review`, the task moves to In review, a `review` notification); a reviewer approves (done) or requests
 * changes (a new run starts). Every change is announced with
 * `resource.changed` for the project and the task, and a board's viewers answer `viewing` actions.
 */
import {
  ASSIGNEE_ME,
  projectResource,
  taskResource,
  type ActivityEvent,
  type ActorRef,
  type AgentRun,
  type TaskDelegation,
  type ApiError,
  type Conversation,
  type Id,
  type Message,
  type ProjectAccess,
  type ProjectDetails,
  type ProjectInvite,
  type ProjectMember,
  type ProjectMemberRole,
  type projectsApi,
  agentsApi,
  type TaskComment,
  type TaskCommentKind,
  type TaskDetails,
  type TaskPatch,
  type TaskStatus,
} from '../../contract/index.ts';
import { ApiFailure } from '../../errors.ts';
import { INVITE_TTL_MS, workspaceErrors } from '../../../mocks/workspace.mock.ts';
import { MOCK_ME } from '../../../mocks/people.mock.ts';
import {
  AGENT_REVIEW_REQUEST,
  AGENT_STEPS,
  AGENT_TIMING,
  agentRef,
  agentResultBody,
  agentThreadTitle,
  taskRun,
  BOARD_VIEWERS,
  CANDIDATE_LIMIT,
  daysSinceEpoch,
  emptyCounts,
  ME_REF,
  PROJECT_PEOPLE,
  projectAccess,
  PROJECTS_ORG_ID,
  projectErrors,
  projectKeyFrom,
  projectSeeds,
  reviewNotification,
  shiftDay,
  TASK_AGENTS,
  taskKey,
  taskKeyOf,
  toProject,
  toTask,
  createProjectsMocks,
} from '../../../mocks/projects.mock.ts';
import { arraySequence, compareKeys, updatedKey } from '../../../mocks/paginate.ts';
import { sleep } from '../delay.ts';
import type { MockFeature, MockFragment } from './context.ts';
import type { WorkspaceInvite } from './workspace-store.ts';

interface OrgProjects {
  readonly projects: Map<Id, ProjectDetails>;
  readonly tasks: Map<Id, TaskDetails>;
  comments: TaskComment[];
  activity: ActivityEvent[];
  /** The last task number per project. */
  readonly numbers: Map<Id, number>;
}

/** Every project resource starts so (`project:<id>`). */
const RESOURCE_PROJECT = projectResource('');

function seeded(empty: boolean, shift: number): OrgProjects {
  const state: OrgProjects = { projects: new Map(), tasks: new Map(), comments: [], activity: [], numbers: new Map() };
  if (empty) return state;
  for (const seed of projectSeeds()) {
    state.projects.set(seed.project.id, seed.project);
    for (const task of seed.tasks) {
      state.tasks.set(task.id, task.dueDate === null ? task : { ...task, dueDate: shiftDay(task.dueDate, shift) });
    }
    state.comments.push(...seed.comments);
    state.activity.push(...seed.activity);
    state.numbers.set(seed.project.id, seed.tasks.length);
  }
  return state;
}

/** Ascending (createdAt | at, id). */
const byTime =
  <T extends { readonly id: Id }>(time: (item: T) => string) =>
  (a: T, b: T) =>
    compareKeys([time(a), a.id], [time(b), b.id]);

export const createProjectsMock: MockFeature<typeof projectsApi> = (mock) => {
  const variants = mock.data.endpoints;
  const byOrg = new Map<Id, OrgProjects>();
  const emptySeed = mock.scenario.seedsEmpty('listProjects');
  const state = (): OrgProjects => {
    const orgId = mock.workspace.currentId;
    let found = byOrg.get(orgId);
    if (!found) {
      found = seeded(emptySeed || orgId !== PROJECTS_ORG_ID, daysSinceEpoch(mock.now()));
      byOrg.set(orgId, found);
      registerSeededRuns(found);
    }
    return found;
  };
  const fail = (error: ApiError): never => {
    throw new ApiFailure(error.error);
  };
  const project = (id: Id): ProjectDetails => state().projects.get(id) ?? fail(projectErrors.projectNotFound);
  const task = (id: Id): TaskDetails => {
    const found = state().tasks.get(id) ?? fail(projectErrors.taskNotFound);
    return synced(found);
  };
  const writable = (projectId: Id): ProjectDetails => {
    const found = project(projectId);
    if (found.status === 'archived') fail(projectErrors.archived);
    return found;
  };

  // ── membership: what the user may do (the server folds it), invitations, saving the member list ──────

  /** The project role each project invitation gives on acceptance (invite id → role). */
  const inviteRoles = new Map<Id, ProjectMemberRole>();
  const accessOf = (details: ProjectDetails): ProjectAccess =>
    projectAccess(details.members.find((member) => member.personId === MOCK_ME.id)?.role ?? null, true);
  const toProjectInvite = (invite: WorkspaceInvite): ProjectInvite => ({
    id: invite.id,
    email: invite.email,
    role: inviteRoles.get(invite.id) ?? 'member',
    invitedByName: invite.invitedByName,
    createdAt: invite.createdAt,
    expiresAt: invite.expiresAt,
    status: invite.status,
  });
  /** The project as the user sees it: their access, and its invitations when they manage its members. */
  const present = (details: ProjectDetails): ProjectDetails => {
    const access = accessOf(details);
    const invites = access.manageMembers
      ? mock.workspace
          .invites()
          .filter((invite) => invite.project.id === details.id)
          .map(toProjectInvite)
      : [];
    return { ...details, access, invites };
  };
  /** A writable project whose members the user may manage (else `forbidden`). */
  const managed = (projectId: Id, write = false): ProjectDetails => {
    const found = write ? writable(projectId) : project(projectId);
    if (!accessOf(found).manageMembers) fail(workspaceErrors.forbidden);
    return found;
  };
  const memberOf = (details: ProjectDetails, personId: Id): ProjectMember =>
    details.members.find((member) => member.personId === personId) ?? fail(projectErrors.personNotFound);
  const saveMembers = (details: ProjectDetails, members: readonly ProjectMember[]): ProjectDetails => {
    const updated: ProjectDetails = { ...details, members, memberCount: members.length, updatedAt: mock.iso() };
    state().projects.set(updated.id, updated);
    log({ projectId: updated.id, kind: 'project.members', actor: ME_REF });
    announce(updated.id);
    return present(updated);
  };

  const announce = (projectId: Id, taskId?: Id): void => {
    mock.realtime.push({ type: 'resource.changed', resource: projectResource(projectId) });
    if (taskId !== undefined) mock.realtime.push({ type: 'resource.changed', resource: taskResource(taskId) });
  };

  const refreshProject = (projectId: Id): void => {
    const current = state().projects.get(projectId);
    if (!current) return;
    const counts = emptyCounts();
    for (const each of state().tasks.values()) if (each.projectId === projectId) counts[each.status] += 1;
    state().projects.set(projectId, { ...current, taskCounts: counts, updatedAt: mock.iso() });
  };

  const log = (event: Omit<ActivityEvent, 'id' | 'at'>): void => {
    state().activity.push({ ...event, id: mock.newId(), at: mock.iso() });
  };

  const taskFields = (item: TaskDetails) => ({ taskId: item.id, taskKey: item.key, taskTitle: item.title });

  const comment = (
    taskId: Id,
    kind: TaskCommentKind,
    author: ActorRef,
    body: string,
    attachmentIds: readonly Id[] = [],
  ): TaskComment => {
    const attachments = attachmentIds.flatMap((id) => {
      const found = mock.attachments.get(id);
      return found ? [found] : [];
    });
    const created: TaskComment = { id: mock.newId(), taskId, kind, author, body, attachments, createdAt: mock.iso() };
    state().comments.push(created);
    const current = state().tasks.get(taskId);
    if (current) {
      state().tasks.set(taskId, {
        ...current,
        commentCount: current.commentCount + 1,
        attachmentCount: current.attachmentCount + attachments.length,
        attachments: [...current.attachments, ...attachments],
      });
    }
    return created;
  };

  const save = (next: TaskDetails): TaskDetails => {
    const saved = { ...next, updatedAt: mock.iso() };
    state().tasks.set(saved.id, saved);
    refreshProject(saved.projectId);
    return saved;
  };

  const column = (projectId: Id, status: TaskStatus, except: Id): TaskDetails[] =>
    [...state().tasks.values()]
      .filter((each) => each.projectId === projectId && each.status === status && each.id !== except)
      .sort((a, b) => a.rank - b.rank);

  /** A rank between the new neighbours (fractional, like a real server's lexorank would be). */
  const rankFor = (current: TaskDetails, status: TaskStatus, patch: TaskPatch): number => {
    const others = column(current.projectId, status, current.id);
    // `afterId`: the task it now follows (above it); `beforeId`: the task it now precedes (below it).
    const above = patch.afterId == null ? undefined : others.find((each) => each.id === patch.afterId);
    const below = patch.beforeId == null ? undefined : others.find((each) => each.id === patch.beforeId);
    if (above && below) return (above.rank + below.rank) / 2;
    if (below) return below.rank - 1;
    if (above) return above.rank + 1;
    if (status === current.status && patch.beforeId === undefined && patch.afterId === undefined) return current.rank;
    return (others.at(-1)?.rank ?? 0) + 1;
  };

  const actorFor = (assignee: { readonly kind: ActorRef['kind']; readonly id: Id }, projectId: Id): ActorRef => {
    if (assignee.kind === 'agent') {
      const agent = TASK_AGENTS.find((candidate) => candidate.id === assignee.id) ?? fail(projectErrors.agentNotFound);
      return agentRef(agent);
    }
    const member = project(projectId).members.find((each) => each.personId === assignee.id);
    if (!member) return fail(projectErrors.personNotFound);
    return { kind: 'person', id: member.personId, name: member.name, avatarUrl: member.avatarUrl };
  };

  // ── delegation: runs are the agents contract's background runs, in the shared AgentsStore ──────────────

  /** The chat thread each task's agent writes in (task id → conversation id). */
  const threads = new Map<Id, Id>();
  const storedRun = (runId: Id): AgentRun | undefined => mock.agents.runs.find((run) => run.id === runId);
  const putRun = (run: AgentRun): AgentRun => {
    mock.agents.runs = storedRun(run.id)
      ? mock.agents.runs.map((each) => (each.id === run.id ? run : each))
      : [run, ...mock.agents.runs];
    return run;
  };

  /** The task with its run as the store has it now (`cancelAgentRun` changes runs behind the task's back). */
  const synced = (item: TaskDetails): TaskDetails => {
    const delegation = item.delegation;
    if (!delegation) return item;
    const run = storedRun(delegation.run.id);
    return run === undefined || run === delegation.run ? item : { ...item, delegation: { ...delegation, run } };
  };

  /** Changes the task's delegation (and its run, through the store); optionally its status. */
  const setDelegation = (
    taskId: Id,
    change: Partial<Omit<TaskDelegation, 'run'>> & { readonly run?: AgentRun },
    status?: TaskStatus,
  ): TaskDetails | undefined => {
    const current = state().tasks.get(taskId);
    if (!current?.delegation) return undefined;
    const run =
      change.run === undefined ? (storedRun(current.delegation.run.id) ?? current.delegation.run) : putRun(change.run);
    return save({
      ...current,
      ...(status === undefined ? {} : { status }),
      delegation: { ...current.delegation, ...change, run, updatedAt: mock.iso() },
    });
  };

  /** A chat thread where the agent writes up its result (opened from the task). */
  const agentThread = (item: TaskDetails, agent: ActorRef, body: string): Id => {
    const now = mock.iso();
    const id = mock.newId();
    const template = mock.data.endpoints.createConversation.success;
    const record: Conversation = { ...template, id, title: agentThreadTitle(item), createdAt: now, updatedAt: now };
    mock.chat.ensure(record);
    const thread = mock.chat.conversations.thread(id);
    if (thread) {
      const message: Message = {
        id: mock.newId(),
        conversationId: id,
        role: 'assistant',
        content: body,
        status: 'complete',
        position: thread.total + 1,
        createdAt: now,
        author: { kind: 'assistant', id: agent.id },
      };
      thread.append(message);
      mock.chat.touch(id, message);
    }
    return id;
  };

  /** Seeded delegations: their runs join the user's runs, each result with its thread. */
  function registerSeededRuns(seed: OrgProjects): void {
    for (const item of seed.tasks.values()) {
      const delegation = item.delegation;
      if (!delegation || storedRun(delegation.run.id)) continue;
      const result = delegation.run.result;
      const run: AgentRun =
        result === null
          ? delegation.run
          : {
              ...delegation.run,
              result: { ...result, conversationId: agentThread(item, delegation.agent, agentResultBody(item, 1)) },
            };
      if (run.result) threads.set(item.id, run.result.conversationId);
      mock.agents.runs = [...mock.agents.runs, run];
      seed.tasks.set(item.id, { ...item, delegation: { ...delegation, run } });
    }
  }

  /** Plays one run of an agent's work on a task; stops quietly when the run changed or was cancelled. */
  async function play(taskId: Id, runId: Id, round: number): Promise<void> {
    const orgId = mock.workspace.currentId;
    const live = (): { readonly item: TaskDetails; readonly run: AgentRun } | undefined => {
      const item = byOrg.get(orgId)?.tasks.get(taskId);
      const run = storedRun(runId);
      if (item?.delegation?.run.id !== runId || run === undefined) return undefined;
      return run.status === 'queued' || run.status === 'running' ? { item, run } : undefined;
    };
    await sleep(mock.latency(AGENT_TIMING.startMs), mock.realtime.lifetime);
    const started = live();
    if (!started || mock.workspace.currentId !== orgId) return;
    setDelegation(taskId, { run: { ...started.run, status: 'running', startedAt: mock.iso() } }, 'in_progress');
    const steps = started.run.steps.length;
    for (let index = 0; index < steps; index += 1) {
      const current = live();
      if (!current || mock.workspace.currentId !== orgId) return;
      const { run } = current;
      const now = mock.iso();
      setDelegation(taskId, {
        run: {
          ...run,
          progress: index / steps,
          steps: run.steps.map((step, at) =>
            at < index
              ? { ...step, status: 'done', finishedAt: step.finishedAt ?? now }
              : at === index
                ? { ...step, status: 'running', startedAt: now }
                : step,
          ),
        },
      });
      log({
        projectId: current.item.projectId,
        kind: 'agent.progress',
        actor: current.item.delegation?.agent ?? ME_REF,
        ...taskFields(current.item),
        step: run.steps[index]?.title ?? '',
      });
      announce(current.item.projectId, taskId);
      await sleep(mock.latency(AGENT_TIMING.stepMs), mock.realtime.lifetime);
    }
    const current = live();
    const delegation = current?.item.delegation;
    if (!current || !delegation || mock.workspace.currentId !== orgId) return;
    const { item, run } = current;
    const agent = delegation.agent;
    const body = agentResultBody(item, round);
    const result = comment(taskId, 'agent_result', agent, body);
    comment(taskId, 'review_requested', agent, AGENT_REVIEW_REQUEST);
    // The agent keeps one thread per task: a later round writes into it.
    const thread = threads.get(taskId) ?? agentThread(item, agent, body);
    threads.set(taskId, thread);
    const now = mock.iso();
    const finished = setDelegation(
      taskId,
      {
        run: {
          ...run,
          status: 'succeeded',
          progress: 1,
          finishedAt: now,
          steps: run.steps.map((step) => ({ ...step, status: 'done', finishedAt: step.finishedAt ?? now })),
          result: { summary: AGENT_REVIEW_REQUEST, conversationId: thread },
        },
        review: 'awaiting_review',
        resultCommentId: result.id,
      },
      'in_review',
    );
    log({ projectId: item.projectId, kind: 'agent.review_requested', actor: agent, ...taskFields(item) });
    const notification = reviewNotification(mock.newId(), finished ?? item, agent, mock.iso());
    mock.inbox.push(notification);
    mock.realtime.push({ type: 'notification.created', notification });
    announce(item.projectId, taskId);
  }

  const startRun = (item: TaskDetails, agent: ActorRef, round: number): TaskDetails => {
    const run = putRun(
      taskRun(mock.newId(), item, agent, round === 1 ? AGENT_STEPS.first : AGENT_STEPS.again, mock.iso()),
    );
    const saved = save({
      ...item,
      assignee: agent,
      delegation: { agent, run, review: null, resultCommentId: null, updatedAt: mock.iso() },
    });
    void play(item.id, run.id, round).catch(() => undefined);
    return saved;
  };

  const delegate = (item: TaskDetails, agentId: Id): TaskDetails => {
    const agent = actorFor({ kind: 'agent', id: agentId }, item.projectId);
    const saved = startRun(item, agent, 1);
    log({ projectId: item.projectId, kind: 'task.delegated', actor: ME_REF, ...taskFields(item), assignee: agent });
    mock.workspace.record('task.delegated', 'task', item.id, `${item.key} ${item.title}`);
    announce(item.projectId, item.id);
    return saved;
  };

  // ── viewers (presence on boards) ────────────────────────────────────────────────────────────────────

  mock.realtime.onAction((action) => {
    if (action.type !== 'viewing' || !action.resource.startsWith(RESOURCE_PROJECT)) return;
    const others = BOARD_VIEWERS.map(({ id, kind, displayName, avatarUrl, presence }) => ({
      id,
      kind,
      displayName,
      avatarUrl,
      presence,
    }));
    const { role: _role, ...me } = MOCK_ME;
    mock.realtime.push({
      type: 'viewers',
      resource: action.resource,
      viewers: action.viewing ? [me, ...others] : others,
    });
  });

  return {
    listProjects: ({ query }, ctx) =>
      mock.query(
        'listProjects',
        undefined,
        { query: { ...query, q: query.q === undefined ? undefined : '…' } },
        ctx,
        variants.listProjects,
        (mode) => {
          if (mode === 'empty') return variants.listProjects.empty;
          const needle = query.q?.trim().toLowerCase() ?? '';
          const shown = [...state().projects.values()]
            .filter((each) => query.status === undefined || each.status === query.status)
            .filter((each) => needle === '' || each.name.toLowerCase().includes(needle))
            .map(toProject)
            .sort((a, b) => compareKeys(updatedKey(a), updatedKey(b)));
          return mock.page(arraySequence(shown, updatedKey), query);
        },
      ),
    getProject: ({ path }, ctx) =>
      mock.query('getProject', undefined, { projectId: path.projectId }, ctx, variants.getProject, () => {
        return present(project(path.projectId));
      }),
    createProject: ({ body }, ctx) =>
      mock.mutation('createProject', null, ctx, variants.createProject, () => {
        const name = body.name.trim();
        if (name === '') fail(projectErrors.blankName);
        const now = mock.iso();
        const memberIds = (body.memberIds ?? []).filter((id) => id !== MOCK_ME.id);
        const others = memberIds.flatMap((id) => PROJECT_PEOPLE.filter((each) => each.id === id));
        const askedKey = body.key?.trim().toUpperCase() ?? '';
        const created: ProjectDetails = {
          id: mock.newId(),
          key: askedKey === '' ? projectKeyFrom(name) : askedKey,
          name,
          description: body.description?.trim() ?? '',
          status: 'active',
          lead: ME_REF,
          memberCount: 1 + others.length,
          taskCounts: emptyCounts(),
          updatedAt: now,
          members: [
            { personId: ME_REF.id, name: ME_REF.name, avatarUrl: null, role: 'lead' },
            ...others.map((each) => ({ personId: each.id, name: each.name, avatarUrl: null, role: 'member' as const })),
          ],
          createdAt: now,
          access: projectAccess('lead', true),
          invites: [],
        };
        state().projects.set(created.id, created);
        state().numbers.set(created.id, 0);
        mock.workspace.record('project.created', 'project', created.id, created.name);
        return present(created);
      }),
    updateProject: ({ path, body }, ctx) =>
      mock.mutation('updateProject', { projectId: path.projectId }, ctx, variants.updateProject, () => {
        const current = project(path.projectId);
        const members =
          body.memberIds === undefined
            ? current.members
            : [
                ...current.members.filter((member) => member.role === 'lead'),
                ...body.memberIds.flatMap((id) => {
                  if (current.members.some((member) => member.personId === id && member.role === 'lead')) return [];
                  const existing = current.members.find((member) => member.personId === id);
                  if (existing) return [existing];
                  const who = PROJECT_PEOPLE.find((each) => each.id === id);
                  return who ? [{ personId: who.id, name: who.name, avatarUrl: null, role: 'member' as const }] : [];
                }),
              ];
        const updated: ProjectDetails = {
          ...current,
          ...(body.name === undefined ? {} : { name: body.name.trim() || current.name }),
          ...(body.description === undefined ? {} : { description: body.description }),
          ...(body.status === undefined ? {} : { status: body.status }),
          members,
          memberCount: members.length,
          updatedAt: mock.iso(),
        };
        state().projects.set(updated.id, updated);
        if (body.memberIds !== undefined) log({ projectId: updated.id, kind: 'project.members', actor: ME_REF });
        mock.workspace.record('project.updated', 'project', updated.id, updated.name);
        announce(updated.id);
        return present(updated);
      }),
    listTasks: ({ path, query }, ctx) =>
      mock.query('listTasks', path.projectId, { projectId: path.projectId }, ctx, variants.listTasks, (mode) => {
        project(path.projectId);
        if (mode === 'empty') return variants.listTasks.empty;
        const needle = query.q?.trim().toLowerCase() ?? '';
        const assignee = query.assigneeId === ASSIGNEE_ME ? MOCK_ME.id : query.assigneeId;
        const shown = [...state().tasks.values()]
          .filter((each) => each.projectId === path.projectId)
          .filter((each) => query.status === undefined || each.status === query.status)
          .filter((each) => assignee === undefined || each.assignee?.id === assignee)
          .filter((each) => needle === '' || `${each.key} ${each.title}`.toLowerCase().includes(needle))
          .map((each) => toTask(synced(each)))
          .sort((a, b) => compareKeys(taskKey(a), taskKey(b)));
        return mock.page(arraySequence(shown, taskKey), query);
      }),
    createTask: ({ path, body }, ctx) =>
      mock.mutation('createTask', { projectId: path.projectId }, ctx, variants.createTask, () => {
        const owner = writable(path.projectId);
        const title = body.title.trim();
        if (title === '') fail(projectErrors.blankTitle);
        const number = (state().numbers.get(owner.id) ?? 0) + 1;
        state().numbers.set(owner.id, number);
        const status = body.status ?? 'todo';
        const now = mock.iso();
        const assignee = body.assignee == null ? null : actorFor(body.assignee, owner.id);
        const created: TaskDetails = {
          id: mock.newId(),
          projectId: owner.id,
          key: taskKeyOf(owner.key, number),
          title,
          status,
          priority: body.priority ?? 'none',
          assignee: assignee?.kind === 'agent' ? null : assignee,
          dueDate: body.dueDate ?? null,
          rank: (column(owner.id, status, '').at(-1)?.rank ?? 0) + 1,
          commentCount: 0,
          attachmentCount: 0,
          delegation: null,
          updatedAt: now,
          description: body.description ?? '',
          attachments: [],
          createdBy: ME_REF,
          createdAt: now,
        };
        save(created);
        log({ projectId: owner.id, kind: 'task.created', actor: ME_REF, ...taskFields(created) });
        const final = assignee?.kind === 'agent' ? delegate(created, assignee.id) : created;
        announce(owner.id, created.id);
        return toTask(final);
      }),
    getTask: ({ path }, ctx) =>
      mock.query('getTask', undefined, { taskId: path.taskId }, ctx, variants.getTask, () => {
        return task(path.taskId);
      }),
    updateTask: ({ path, body }, ctx) =>
      mock.mutation('updateTask', { taskId: path.taskId }, ctx, variants.updateTask, () => {
        const current = task(path.taskId);
        writable(current.projectId);
        if (body.title?.trim() === '') fail(projectErrors.blankTitle);
        const status = body.status ?? current.status;
        let next: TaskDetails = {
          ...current,
          ...(body.title === undefined ? {} : { title: body.title.trim() }),
          ...(body.description === undefined ? {} : { description: body.description }),
          ...(body.priority === undefined ? {} : { priority: body.priority }),
          ...(body.dueDate === undefined ? {} : { dueDate: body.dueDate }),
          status,
          rank: rankFor(current, status, body),
        };
        if (status !== current.status) {
          log({
            projectId: current.projectId,
            kind: 'task.status',
            actor: ME_REF,
            ...taskFields(current),
            fromStatus: current.status,
            toStatus: status,
          });
        }
        if (body.assignee !== undefined) {
          if (body.assignee?.kind === 'agent') {
            save(next);
            return delegate(task(current.id), body.assignee.id);
          }
          const assignee = body.assignee === null ? null : actorFor(body.assignee, current.projectId);
          // A person takes over: an agent's unfinished run stops.
          const delegation = current.delegation;
          const unfinished = delegation && (delegation.run.status === 'queued' || delegation.run.status === 'running');
          const stopped =
            delegation && unfinished
              ? { ...delegation, run: putRun({ ...delegation.run, status: 'cancelled', finishedAt: mock.iso() }) }
              : delegation;
          next = { ...next, assignee, delegation: assignee === null ? stopped : null };
          if (assignee)
            log({
              projectId: current.projectId,
              kind: 'task.assigned',
              actor: ME_REF,
              ...taskFields(current),
              assignee,
            });
        }
        const saved = save(next);
        announce(current.projectId, current.id);
        return saved;
      }),
    deleteTask: ({ path }, ctx) =>
      mock.mutation('deleteTask', { taskId: path.taskId }, ctx, variants.deleteTask, () => {
        const current = task(path.taskId);
        state().tasks.delete(current.id);
        state().comments = state().comments.filter((each) => each.taskId !== current.id);
        refreshProject(current.projectId);
        announce(current.projectId, current.id);
        return null;
      }),
    listTaskComments: ({ path, query }, ctx) =>
      mock.query('listTaskComments', path.taskId, { taskId: path.taskId }, ctx, variants.listTaskComments, (mode) => {
        task(path.taskId);
        if (mode === 'empty') return variants.listTaskComments.empty;
        const shown = state()
          .comments.filter((each) => each.taskId === path.taskId)
          .sort(byTime((each) => each.createdAt));
        return mock.page(
          arraySequence(shown, (each) => [each.createdAt, each.id]),
          query,
        );
      }),
    createTaskComment: ({ path, body }, ctx) =>
      mock.mutation('createTaskComment', { taskId: path.taskId }, ctx, variants.createTaskComment, () => {
        const current = task(path.taskId);
        if (body.body.trim() === '' && (body.attachmentIds ?? []).length === 0) fail(projectErrors.blankComment);
        const created = comment(current.id, 'comment', ME_REF, body.body.trim(), body.attachmentIds ?? []);
        log({ projectId: current.projectId, kind: 'task.commented', actor: ME_REF, ...taskFields(current) });
        announce(current.projectId, current.id);
        return created;
      }),
    listProjectActivity: ({ path, query }, ctx) =>
      mock.query(
        'listProjectActivity',
        path.projectId,
        { projectId: path.projectId },
        ctx,
        variants.listProjectActivity,
        (mode) => {
          project(path.projectId);
          if (mode === 'empty') return variants.listProjectActivity.empty;
          const shown = state()
            .activity.filter((each) => each.projectId === path.projectId)
            .filter((each) => query.taskId === undefined || each.taskId === query.taskId)
            .sort(byTime((each) => each.at));
          return mock.page(
            arraySequence(shown, (each) => [each.at, each.id]),
            query,
          );
        },
      ),
    listTaskAgents: (_params, ctx) =>
      mock.query('listTaskAgents', undefined, null, ctx, variants.listTaskAgents, (mode) =>
        mode === 'empty' ? variants.listTaskAgents.empty : { agents: TASK_AGENTS },
      ),
    delegateTask: ({ path, body }, ctx) =>
      mock.mutation('delegateTask', { taskId: path.taskId }, ctx, variants.delegateTask, () => {
        const current = task(path.taskId);
        writable(current.projectId);
        const delegated = delegate(current, body.agentId);
        const instructions = body.instructions?.trim() ?? '';
        if (instructions !== '') comment(current.id, 'comment', ME_REF, instructions);
        return task(delegated.id);
      }),
    reviewTask: ({ path, body }, ctx) =>
      mock.mutation('reviewTask', { taskId: path.taskId }, ctx, variants.reviewTask, () => {
        const current = task(path.taskId);
        const delegation = current.delegation;
        if (delegation?.review !== 'awaiting_review') fail(projectErrors.notAwaitingReview);
        const note = body.comment?.trim() ?? '';
        if (body.decision === 'approve') {
          comment(current.id, 'approved', ME_REF, note);
          const saved = setDelegation(current.id, { review: 'approved' }, 'done') ?? current;
          log({ projectId: current.projectId, kind: 'review.approved', actor: ME_REF, ...taskFields(current) });
          log({
            projectId: current.projectId,
            kind: 'task.status',
            actor: ME_REF,
            ...taskFields(current),
            fromStatus: current.status,
            toStatus: 'done',
          });
          mock.workspace.record('task.reviewed', 'task', current.id, `${current.key} ${current.title}`);
          announce(current.projectId, current.id);
          return saved;
        }
        if (note === '') fail(projectErrors.blankComment);
        comment(current.id, 'changes_requested', ME_REF, note);
        log({ projectId: current.projectId, kind: 'review.changes_requested', actor: ME_REF, ...taskFields(current) });
        mock.workspace.record('task.reviewed', 'task', current.id, `${current.key} ${current.title}`);
        setDelegation(current.id, { review: 'changes_requested' }, 'in_progress');
        const again = startRun(task(current.id), delegation?.agent ?? ME_REF, 2);
        announce(current.projectId, current.id);
        return again;
      }),
    listProjectCandidates: ({ path, query }, ctx) =>
      mock.query(
        'listProjectCandidates',
        undefined,
        { projectId: path.projectId },
        ctx,
        variants.listProjectCandidates,
        (mode) => {
          const current = managed(path.projectId);
          if (mode === 'empty') return variants.listProjectCandidates.empty;
          const inProject = new Set(current.members.map((member) => member.personId));
          const needle = query.q?.trim().toLowerCase() ?? '';
          const people = mock.workspace
            .members()
            .filter((member) => !inProject.has(member.personId))
            .filter((member) => [member.displayName, member.email].some((text) => text.toLowerCase().includes(needle)))
            .sort((a, b) => a.displayName.localeCompare(b.displayName))
            .slice(0, query.limit ?? CANDIDATE_LIMIT)
            .map((member) => ({
              personId: member.personId,
              name: member.displayName,
              email: member.email,
              avatarUrl: member.avatarUrl,
            }));
          return { people };
        },
      ),
    addProjectMembers: ({ path, body }, ctx) =>
      mock.mutation('addProjectMembers', { projectId: path.projectId }, ctx, variants.addProjectMembers, () => {
        const current = managed(path.projectId, true);
        if (body.personIds.length === 0) fail(projectErrors.noPeople);
        const orgMembers = mock.workspace.members();
        const added: ProjectMember[] = body.personIds
          .filter((id) => !current.members.some((member) => member.personId === id))
          .map((id) => {
            const who = orgMembers.find((member) => member.personId === id) ?? fail(projectErrors.notInOrg);
            return { personId: who.personId, name: who.displayName, avatarUrl: who.avatarUrl, role: body.role };
          });
        for (const member of added) mock.workspace.record('project.memberAdded', 'project', current.id, member.name);
        return saveMembers(current, [...current.members, ...added]);
      }),
    updateProjectMember: ({ path, body }, ctx) =>
      mock.mutation(
        'updateProjectMember',
        { projectId: path.projectId, personId: path.personId },
        ctx,
        variants.updateProjectMember,
        () => {
          const current = managed(path.projectId, true);
          const member = memberOf(current, path.personId);
          if (member.role === 'lead') fail(projectErrors.leadLocked);
          mock.workspace.record('project.updated', 'project', current.id, current.name);
          return saveMembers(
            current,
            current.members.map((each) => (each.personId === member.personId ? { ...each, role: body.role } : each)),
          );
        },
      ),
    removeProjectMember: ({ path }, ctx) =>
      mock.mutation(
        'removeProjectMember',
        { projectId: path.projectId, personId: path.personId },
        ctx,
        variants.removeProjectMember,
        () => {
          const current = writable(path.projectId);
          const member = memberOf(current, path.personId);
          const access = accessOf(current);
          const leaving = member.personId === MOCK_ME.id;
          if (member.role === 'lead') fail(projectErrors.leadLocked);
          if (leaving ? !access.leave : !access.manageMembers) fail(workspaceErrors.forbidden);
          mock.workspace.record('project.memberRemoved', 'project', current.id, member.name);
          return saveMembers(
            current,
            current.members.filter((each) => each.personId !== member.personId),
          );
        },
      ),
    transferProjectOwnership: ({ path, body }, ctx) =>
      mock.mutation(
        'transferProjectOwnership',
        { projectId: path.projectId },
        ctx,
        variants.transferProjectOwnership,
        () => {
          const current = writable(path.projectId);
          if (!accessOf(current).transferOwnership) fail(workspaceErrors.forbidden);
          const next = memberOf(current, body.personId);
          if (next.role === 'lead') return present(current);
          const members = current.members.map((each): ProjectMember => {
            if (each.personId === next.personId) return { ...each, role: 'lead' };
            return each.role === 'lead' ? { ...each, role: 'member' } : each;
          });
          mock.workspace.record('project.ownerChanged', 'project', current.id, next.name);
          const lead: ActorRef = { kind: 'person', id: next.personId, name: next.name, avatarUrl: next.avatarUrl };
          return saveMembers({ ...current, lead }, members);
        },
      ),
    inviteProjectMembers: ({ path, body }, ctx) =>
      mock.mutation('inviteProjectMembers', { projectId: path.projectId }, ctx, variants.inviteProjectMembers, () => {
        const current = managed(path.projectId, true);
        const answer = mock.workspace.invite(
          body.emails,
          (createdAt) => new Date(Date.parse(createdAt) + INVITE_TTL_MS).toISOString(),
          { id: current.id, name: current.name },
        );
        for (const invite of answer.invites) inviteRoles.set(invite.id, body.role);
        announce(current.id);
        return { invites: answer.invites.map(toProjectInvite), skipped: answer.skipped };
      }),
    revokeProjectInvite: ({ path }, ctx) =>
      mock.mutation(
        'revokeProjectInvite',
        { projectId: path.projectId, inviteId: path.inviteId },
        ctx,
        variants.revokeProjectInvite,
        () => {
          const current = managed(path.projectId, true);
          const invite = mock.workspace
            .invites()
            .find((each) => each.id === path.inviteId && each.project.id === current.id);
          if (!invite) fail(projectErrors.inviteNotFound);
          mock.workspace.revoke(path.inviteId);
          announce(current.id);
          return null;
        },
      ),
    // @gen:handlers
  };
};

/** Projects's fragment for the mock backend's table (./fragments.ts): loaded on the first projects request. */
export const projectsMockFragment: MockFragment<typeof projectsApi> = {
  data: createProjectsMocks,
  // A task's agent runs are the agents API's runs (`mock.agents`).
  needs: [agentsApi],
  handlers: createProjectsMock,
};
