/**
 * The Code tab's URL params, light on purpose (the manifest is in the entry chunk, and the e2e spec reads them). A
 * param only this feature reads lives here; `pnpm feature:remove code` deletes it with the folder.
 */

/** The open project (`/code?project=<id>`); absent: the project picker. */
export const CODE_PROJECT_PARAM = 'project';

/**
 * A folder of projects open on the home (`/code?folder=<project group id>`): ./views/project-groups. A "folder" in the
 * UI, a project group in code, never a project's folder on disk.
 */
export const CODE_GROUP_PARAM = 'folder';

/**
 * Whose projects the picker lists (`/code?projects=everyone`): an admin's "Everyone's projects" (accounts phase 3c,
 * ./views/project-groups/EveryonesProjects.tsx); absent, or anyone else: the person's own view.
 */
export const CODE_PROJECTS_VIEW_PARAM = 'projects';
export const CODE_PROJECTS_EVERYONE = 'everyone';

/** A projectless chat (`/code?chat=<session id>`): ./views/chats. No project, no folder. */
export const CODE_CHAT_PARAM = 'chat';

/**
 * A session to open in the open project (`/code?project=<id>&session=<session id>`: the chat strip,
 * ./views/chat-strip): the workspace switches to it once it has started, then the page clears it.
 */
export const CODE_SESSION_PARAM = 'session';

/** Legacy project import (`/code?import=new` the form, `/code?import=<job id>` the job): ./views/import. */
export const CODE_IMPORT_PARAM = 'import';
export const CODE_IMPORT_NEW = 'new';
/** `/code?import=claude`: Transfer from Claude Code (./views/claude-transfer). */
export const CODE_IMPORT_CLAUDE = 'claude';

/** A palette command to run once the project is open (`?do=goto`); the page clears it after running it. */
export const CODE_ACTION_PARAM = 'do';

export const CODE_ACTIONS = ['goto', 'tests', 'terminal'] as const;
export type CodeAction = (typeof CODE_ACTIONS)[number];

export function readCodeAction(value: string | null): CodeAction | null {
  return CODE_ACTIONS.find((action) => action === value) ?? null;
}

/** Where a palette command lands: the Code tab with `?do=<action>` (the open project stays: the page keeps it). */
export const codeActionSearch = (action: CodeAction): string => `?${CODE_ACTION_PARAM}=${action}`;

/** A shared preview or page to land on (`/code?open=p:<pageId>` or `?open=pv:<projectId>`): the hub's private notice links here. */
export const CODE_OPEN_PARAM = 'open';

export interface OpenTarget {
  readonly kind: 'page' | 'live';
  readonly id: string;
}

export function readOpenTarget(value: string | null): OpenTarget | null {
  const match = /^(p|pv):([0-9a-f-]{36})$/.exec(value ?? '');
  const prefix = match?.[1];
  const id = match?.[2];
  return prefix === undefined || id === undefined ? null : { kind: prefix === 'p' ? 'page' : 'live', id };
}

/** A choice a session put to its person (`/code?choices=<id>`): ./views/choices. */
export const CODE_CHOICES_PARAM = 'choices';
