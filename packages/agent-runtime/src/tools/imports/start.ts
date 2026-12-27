/**
 * The two import tools that START work (A2d.9; DESIGN.md § Legacy project import, "From chat"): `import_project`
 * brings a folder, a zip, a git URL or a server path in as a new project, and `reimport_project` runs a finished
 * import again as a difference. Neither does anything itself: both hand the request to the HOST (the server's own
 * import job), so the limits, the source refusals and the person's rights are exactly the import screen's. A refusal
 * is passed on with its reason; a job id comes back, and `get_import_job` follows it. Because they change things
 * they are not reads: the runtime's gate asks (or the mode allows) before each one.
 */
import { defineTool, type AgentToolResult } from '../types.ts';
import { f, object } from '../shared/schema.ts';
import type { ImportAccess, ImportSource } from './index.ts';

const KINDS = ['git', 'zip', 'folder', 'serverPath'] as const;

const sourceFields = {
  kind: f.enum(
    'Where it comes from: git (an https clone URL), zip (a finished upload of a .zip), folder (finished uploads, one ' +
      'per file) or serverPath (a folder on the server, server administrators only).',
    KINDS,
  ),
  url: f
    .string('For git: the https clone URL. No credentials in it; private and internal addresses are refused.', {
      max: 2000,
    })
    .optional(),
  uploadId: f.string('For zip: the id of the finished upload of the .zip file.', { min: 1, max: 64 }).optional(),
  files: f
    .record('For folder: an object mapping each file’s path inside the folder to its finished upload id.')
    .optional(),
  path: f
    .string('For serverPath: the folder’s path on the server, inside the roots the server allows.', { max: 1000 })
    .optional(),
} as const;

/** Where a new project lives (import_project, create_project). */
const scopeField = f
  .enum('Where the project lives. Leave out for your current organisation (or personal without one).', [
    'server',
    'org',
    'personal',
  ])
  .optional();

const importInput = object({
  name: f.string('The new project’s name.', { min: 1, max: 120 }),
  scope: scopeField,
  ...sourceFields,
});

const reimportInput = object({
  importId: f.string('The earlier import job (from get_import_job).', { min: 1, max: 64 }),
  itemId: f.string('The project’s item in that job; it must have finished.', { min: 1, max: 64 }),
  ...sourceFields,
});

/** The source named by the flat fields, or why it is not a whole one. */
function sourceOf(input: {
  readonly kind: (typeof KINDS)[number];
  readonly url?: string | undefined;
  readonly uploadId?: string | undefined;
  readonly files?: Readonly<Record<string, string>> | undefined;
  readonly path?: string | undefined;
}): ImportSource | string {
  switch (input.kind) {
    case 'git':
      return input.url === undefined ? 'A git source needs url.' : { kind: 'git', url: input.url };
    case 'zip':
      return input.uploadId === undefined ? 'A zip source needs uploadId.' : { kind: 'zip', uploadId: input.uploadId };
    case 'serverPath':
      return input.path === undefined ? 'A serverPath source needs path.' : { kind: 'serverPath', path: input.path };
    case 'folder': {
      const entries = Object.entries(input.files ?? {});
      return entries.length === 0
        ? 'A folder source needs files (path → upload id).'
        : { kind: 'folder', files: entries.map(([path, uploadId]) => ({ path, uploadId })) };
    }
  }
}

const createInput = object({
  name: f.string('The new project’s name.', { min: 1, max: 120 }),
  scope: scopeField,
});

/**
 * `create_project` (2026-12-11): a new EMPTY project, made by the host as the Code
 * tab's New project makes one (its folder, git, the person's rights and scopes). Offered where the host can make one.
 */
const createTool = (create: NonNullable<ImportAccess['create']>) =>
  defineTool({
    name: 'create_project',
    description:
      'Creates a NEW, EMPTY project (its own folder with git) as the Code tab’s New project does, as YOU: only in a ' +
      'scope you may create projects in. Use it when the person asks for a new project to start from nothing; to bring ' +
      'existing code in, use import_project instead. It shows in their project list at once. In a chat with no project ' +
      '(the Chat tab), call work_in_project with it next to build in it: your next reply then has its folder and tools.',
    input: createInput.schema,
    inputJsonSchema: createInput.json,
    readOnly: false,
    effect: 'edit',
    tier: 1,
    target: (value) => `create project ${value.name}`,
    async execute(_context, value): Promise<AgentToolResult<unknown>> {
      const answer = await create({ name: value.name, ...(value.scope === undefined ? {} : { scope: value.scope }) });
      return answer.ok
        ? {
            ok: true,
            value: { project: answer.project, next: 'To build in it from a chat with no project: work_in_project.' },
          }
        : { ok: false, reason: answer.reason, message: answer.message };
    },
  });

export const IMPORT_START_TOOLS = (access: ImportAccess) => [
  ...(access.create === undefined ? [] : [createTool(access.create.bind(access))]),
  defineTool({
    name: 'import_project',
    description:
      'Imports an existing project (a codebase, or one built with Claude Code or OpenCode) as a NEW project, from a ' +
      'git URL, an uploaded zip, an uploaded folder (one finished upload per file) or a server path. It starts the ' +
      'same import job as the Import screen, with the same limits and refusals, as YOU: it cannot import into a scope ' +
      'you may not create projects in, read an upload that is not yours, or read a server path unless you administer ' +
      'the server. It returns at once with a job id; the copy, the secret scan, the inventory and the analysis run in ' +
      'the background, so follow it with get_import_job. Secrets it finds move into the project’s secret store and ' +
      'are never shown. Hooks and MCP servers it finds are only listed for review. The person reviews and accepts ' +
      'the import report on the Import screen: you cannot accept it for them.',
    input: importInput.schema,
    inputJsonSchema: importInput.json,
    readOnly: false,
    effect: 'network',
    tier: 1,
    target: (value) => `import ${value.name} from ${value.kind}`,
    async execute(_context, value): Promise<AgentToolResult<unknown>> {
      const source = sourceOf(value);
      if (typeof source === 'string') return { ok: false, reason: 'invalid', message: source };
      const answer = await access.start({
        name: value.name,
        ...(value.scope === undefined ? {} : { scope: value.scope }),
        source,
      });
      return answer.ok
        ? { ok: true, value: { job: answer.job, next: 'Follow it with get_import_job.' } }
        : { ok: false, reason: answer.reason, message: answer.message };
    },
  }),
  defineTool({
    name: 'reimport_project',
    description:
      'Runs one of YOUR finished imports again from an updated source (a new zip, a newer clone, a changed folder). ' +
      'It is a difference: only added or changed files are copied, files that are gone are listed and never deleted, ' +
      'the project’s own git history is kept, and the new report proposes only what is new or changed. Same limits and ' +
      'refusals as the Import screen, as you. It returns a new job id; follow it with get_import_job.',
    input: reimportInput.schema,
    inputJsonSchema: reimportInput.json,
    readOnly: false,
    effect: 'network',
    tier: 1,
    target: (value) => `re-import ${value.itemId} from ${value.kind}`,
    async execute(_context, value): Promise<AgentToolResult<unknown>> {
      const source = sourceOf(value);
      if (typeof source === 'string') return { ok: false, reason: 'invalid', message: source };
      const answer = await access.again(value.importId, value.itemId, source);
      return answer.ok
        ? { ok: true, value: { job: answer.job, next: 'Follow it with get_import_job.' } }
        : { ok: false, reason: answer.reason, message: answer.message };
    },
  }),
];
