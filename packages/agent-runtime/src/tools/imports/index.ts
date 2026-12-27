/**
 * The `imports` folder (A2d.1, A2d.5, A2d.9): `import_project` and `reimport_project` (./start.ts) start the person's
 * import from a session; `get_import_job`, a read of the person's own legacy-import jobs — where each
 * project is (queued, fetching, staging, inventory, done, failed), its progress, why it was refused, and once it has
 * landed its inventory (languages, frameworks, commands, entry points, size, git activity, CI and Docker files,
 * environment variable NAMES, the licence, other agents' files). The HOST supplies the access
 * (server/features/imports/tool-access.ts); the registered `toolset` is the folder's empty default, so a host without
 * imports offers no such tool.
 */
import { defineTool, defineToolSet, type AgentToolResult, type ToolSet } from '../types.ts';
import { f, object } from '../shared/schema.ts';
import { IMPORT_START_TOOLS } from './start.ts';

/** The fields of a job this tool relies on (the host answers the whole job; the rest passes through). */
export interface ImportJobView {
  readonly id: string;
  readonly status: string;
  readonly items: readonly {
    readonly name: string;
    readonly phase: string;
    readonly projectId: string | null;
    readonly error: {
      readonly code: string;
      readonly message: string;
      /** Licences alone refused it: the person may import it anyway in the app (never a tool). */
      readonly licences?: readonly string[];
    } | null;
  }[];
}

/** A source as the tools name it (the same four the Import screen offers). */
export type ImportSource =
  | { readonly kind: 'git'; readonly url: string }
  | { readonly kind: 'zip'; readonly uploadId: string }
  | { readonly kind: 'folder'; readonly files: readonly { readonly path: string; readonly uploadId: string }[] }
  | { readonly kind: 'serverPath'; readonly path: string };

export interface ImportStartRequest {
  readonly name: string;
  readonly scope?: 'server' | 'org' | 'personal';
  readonly source: ImportSource;
}

/** The host's answer to a start: the job, or why the person may not (their rights, a limit, a refused source). */
export type ImportStartAnswer =
  | { readonly ok: true; readonly job: ImportJobView }
  | { readonly ok: false; readonly reason: 'withheld' | 'refused' | 'invalid' | 'failed'; readonly message: string };

/** A new empty project the host made (`create_project`). */
export interface CreatedProjectView {
  readonly id: string;
  readonly name: string;
  readonly scope: 'server' | 'org' | 'personal';
}

export type CreateProjectAnswer =
  | { readonly ok: true; readonly project: CreatedProjectView }
  | { readonly ok: false; readonly reason: 'withheld' | 'refused' | 'invalid' | 'failed'; readonly message: string };

export interface ImportAccess {
  /**
   * Makes a new empty project (a folder with git), as the Code tab's New project does, with the person's rights.
   * Absent: the host offers no `create_project`.
   */
  create?(request: {
    readonly name: string;
    readonly scope?: 'server' | 'org' | 'personal';
  }): Promise<CreateProjectAnswer>;
  /** Starts the person's import: the server's own job, with its own limits, source checks and rights. */
  start(request: ImportStartRequest): Promise<ImportStartAnswer>;
  /** Runs one of the person's finished imports again, from `source`, as a difference. */
  again(importId: string, itemId: string, source: ImportSource): Promise<ImportStartAnswer>;
  /** The person's own job, or null when there is none with that id (another person's is "none" too). */
  get(importId: string): Promise<ImportJobView | null>;
  /** The person's most recently changed jobs. */
  recent(limit: number): Promise<readonly ImportJobView[]>;
}

const input = object({
  importId: f
    .string('The import job id. Leave it out to list your most recent import jobs instead.', { min: 1, max: 64 })
    .optional(),
});

export function createImportToolSet(access: ImportAccess): ToolSet {
  return defineToolSet('imports', () => [
    ...IMPORT_START_TOOLS(access),
    defineTool({
      name: 'get_import_job',
      description:
        'Reads one of YOUR legacy project import jobs (projects brought in from a folder, a zip, a git URL or a server ' +
        'path): each project with its phase (queued, fetching, staging, inventory, done, failed), files and bytes ' +
        'copied so far, why a refused one was refused, and — once done — its inventory, read from the files with no AI ' +
        '(languages, frameworks, build/test/run commands, entry points, size, git commits and contributors, CI and ' +
        'Docker files, environment variable NAMES from .env.example only, the licence, and other agents’ files such as ' +
        'CLAUDE.md or AGENTS.md). Without importId it lists your recent jobs. A project the safety scan refused for ' +
        'its licences alone names them in its error’s `licences`: only the person can import it anyway, from the ' +
        'import’s page in the app (it changes the project’s own licence setting), so tell them; no tool does it. It ' +
        'only reads: it cannot start, retry or cancel an import, and it never shows anyone else’s jobs.',
      input: input.schema,
      inputJsonSchema: input.json,
      readOnly: true,
      effect: 'network',
      tier: 1,
      target: (value) => (value.importId === undefined ? 'recent imports' : `import ${value.importId}`),
      async execute(_context, value): Promise<AgentToolResult<unknown>> {
        if (value.importId === undefined) {
          const jobs = await access.recent(5);
          return jobs.length === 0
            ? { ok: false, reason: 'gap', message: 'You have no import jobs.' }
            : { ok: true, value: { jobs } };
        }
        const job = await access.get(value.importId);
        return job === null
          ? { ok: false, reason: 'gap', message: `There is no import job ${value.importId} of yours.` }
          : { ok: true, value: { job } };
      },
    }),
  ]);
}

export const toolset: ToolSet = defineToolSet('imports', () => []);
