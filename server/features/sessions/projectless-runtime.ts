/**
 * Projectless chats, the runtime half (2026-11-24).
 *
 * The design, and why it is this one: `AgentSession.projectId` stays a non-null string through the runtime (making it
 * nullable broke 583 call sites in the ports, the ledger contexts and the hosting). A projectless chat is instead an
 * ordinary agent session whose project is the person's hidden CHATS CONTAINER: one `code_projects` row of kind `chats`
 * per person (../code/projects-migrations/0003), personal, made on first use, with no folder on disk. The scope
 * predicate (../code/projects-repo.ts › visibleTo) never answers it, so it is never listed among projects and nothing
 * can open it for code (no folder, tree, git, terminal or sandbox: `openForCode` answers `not_found`). What makes the
 * session projectless is what its turns are built with here:
 *
 *   tools     PROJECTLESS_PROFILE's folders (chat, web, memory, the person's machines and fleet, ask, todo, the
 *             person's other chats: list_agents, send_message and get_session, and subagents) and, of the server's
 *             own sets, only those in PROJECTLESS_EXTRA_FOLDERS (web search, knowledge bases, AutoHUB hub tools,
 *             credentials by name, capability gaps, SSH machines, the person's other projects read-only, imports,
 *             routing stats); never files, shell, git, tests, lanes, previews, a browser or written tools, and no
 *             tool host at all. 2026-11-30: every tool of a project chat that needs no project folder is here;
 *   talk      the session joins the agents directory like any chat (../lanes/session-tools.ts, `projectless`): it
 *             lists and messages the person's chats in every project, they reach it (./reachable-sessions.ts), and
 *             what waits for it is handed over at each step boundary, on this app's agent and on Claude Code;
 *   context   no instruction files, plans or knowledge folder; one section saying the chat has no folder;
 *   engine    this app's agent, or Claude Code when the person switched it on (in the chat's own empty folder,
 *             ./engine-files.ts); never a peer or an SSH placement (each needs a project folder).
 *
 * A file tool the model names anyway gets a plain answer (PROJECTLESS_NO_TOOL) instead of "no tool named …".
 * ./projectless.ts has the endpoints (start, list).
 */
import { randomUUID } from 'node:crypto';
import type { ContextSection } from '@cuckcode/agent-runtime';
import { CHAT_PROFILE, CODE_PROFILE, type SurfaceProfile } from '@cuckcode/agent-runtime/profiles';
import type { ToolSet } from '@cuckcode/agent-runtime/tools';
import type { Principal } from '../../core/auth/principal.ts';
import { isUuid } from '../../core/ids.ts';
import type { AppServices } from '../../core/module.ts';
import { projectsDb } from '../code/projects-repo.ts';

/** The container's name (never shown: the UI says "Chats"). */
export const CHATS_CONTAINER_NAME = 'Chats';

/** What a projectless chat's model is told when it names a tool it is not offered (a file, a command, git). */
export const PROJECTLESS_NO_TOOL =
  'This reply has no folder, so that tool is not here now. To work in one of the person’s projects (files, ' +
  'commands, git, tests, the browser), call work_in_project: your next reply starts there with all its tools; or ' +
  'the person can use "Move into a project…" to move this chat into one. You can still ' +
  "search the web, use their machines, AutoHUB and memory, read their other projects' files, and read and message " +
  'their other chats (list_agents, get_session, send_message).';

/**
 * A projectless chat's turn: the conversation layout, the read-and-ask folders, the person's machines and fleet, the
 * crew (subagents are the `agents` folder), the step limit and history of a code session.
 */
export const PROJECTLESS_PROFILE: SurfaceProfile = {
  ...CHAT_PROFILE,
  toolFolders: ['web', 'memory', 'ask', 'todo', 'machines', 'fleet', 'agents', 'sessions'],
  maxStepsPerTurn: CODE_PROFILE.maxStepsPerTurn,
  historyTurns: CODE_PROFILE.historyTurns,
  unofferedTool: PROJECTLESS_NO_TOOL,
};

/** The server's own tool sets a projectless chat keeps (by folder); every other set needs a project. */
export const PROJECTLESS_EXTRA_FOLDERS: ReadonlySet<string> = new Set([
  'web',
  'knowledge-bases',
  'autohub',
  'credentials',
  'capability-gaps',
  'ssh',
  'agents',
  // The person's other projects, read-only (list_my_projects, search/read/grep_other_project): no folder of its own needed.
  'projects',
  // import_project and its jobs (it makes a new project) and the routing stats: neither needs this chat's project.
  'imports',
  'evaluations',
  // show_panel: a chat with no project opens its crew (the rest need a folder, and the tool says so).
  'panels',
  // work_in_project: the chat works in one of the person's projects, with all its tools (./working-project.ts).
  'working-project',
  // write_document: the document beside the chat, the canvas (../documents/tools.ts).
  'canvas',
]);

/** Tools of a kept folder that still need a project (its documents), left out by name. */
const PROJECT_ONLY_TOOLS: ReadonlySet<string> = new Set(['read_project_document', 'update_project_document']);

/** The sets a projectless chat's turn is offered, of the ones a code session's would be. */
export function projectlessToolSets(sets: readonly ToolSet[]): readonly ToolSet[] {
  return sets
    .filter((set) => PROJECTLESS_EXTRA_FOLDERS.has(set.folder))
    .map((set) => ({
      folder: set.folder,
      create: (context) => set.create(context).filter((tool) => !PROJECT_ONLY_TOOLS.has(tool.name)),
    }));
}

/** The opening section of every projectless chat's turn. */
export const PROJECTLESS_SECTION: ContextSection = {
  kind: 'instructions',
  label: 'This chat',
  text:
    'You are answering in a chat with no project, so this reply has no folder: no file, git, shell or sandbox tools. ' +
    'When the person asks you to change, build, run or test something in one of their projects, call ' +
    'work_in_project with it: your next reply starts there by itself with every tool of that project. Meanwhile use the ' +
    "tools you have (web search, the person's machines through list_machines and run_on_machine, AutoHUB, memory, " +
    "knowledge bases, subagents, their other projects' files read-only, and their other chats: list_agents finds " +
    'them in every project, get_session reads one, send_message messages one).',
};

/** Whether `projectId` is a person's chats container (any person's: the session's owner is checked by its store). */
export async function isChatsContainer(services: AppServices, projectId: string): Promise<boolean> {
  if (!isUuid(projectId)) return false;
  const row = await projectsDb(services.db)
    .selectFrom('code_projects')
    .select('kind')
    .where('id', '=', projectId)
    .executeTakeFirst();
  return row?.kind === 'chats';
}

/** The id of `principal`'s chats container, or null when they never had a projectless chat. */
export async function findChatsContainer(services: AppServices, principal: Principal): Promise<string | null> {
  const row = await projectsDb(services.db)
    .selectFrom('code_projects')
    .select('id')
    .where('kind', '=', 'chats')
    .where('scope', '=', 'personal')
    .where('owner_id', '=', principal.userId)
    .executeTakeFirst();
  return row?.id ?? null;
}

/**
 * `principal`'s chats container, made on first use: personal, no folder (nothing is written on disk), no settings.
 * Two first chats at once meet the one-per-person index: the loser finds the winner's row.
 */
export async function chatsContainerOf(services: AppServices, principal: Principal): Promise<string> {
  const found = await findChatsContainer(services, principal);
  if (found !== null) return found;
  const now = services.now();
  await projectsDb(services.db)
    .insertInto('code_projects')
    .values({
      id: randomUUID(),
      scope: 'personal',
      kind: 'chats',
      org_id: null,
      owner_id: principal.userId,
      created_by: principal.userId,
      name: CHATS_CONTAINER_NAME,
      permission_mode: 'ask',
      settings: {},
      branch: null,
      created_at: now,
      updated_at: now,
      last_opened_at: null,
    })
    .onConflict((conflict) => conflict.doNothing())
    .execute();
  const made = await findChatsContainer(services, principal);
  if (made === null) throw new Error('the chats container could not be made');
  return made;
}
