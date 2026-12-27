/**
 * The tool library (A5.6): promoting a tool an agent wrote in a session (A2.9) to the project's or the organisation's
 * library, after a person reviewed it.
 *
 *  - the candidates are the project's sessions' written tools (the process's registry, ./session.ts), each with the
 *    SHA-256 of its script;
 *  - promoting names the scope, the SHA-256 of the script the reviewer read (refused when the tool has changed
 *    since: the review covers exactly what is stored) and what they checked; a built-in tool's name is refused;
 *  - the project's library needs the right to manage the project, the organisation's `org.manage`
 *    (server/features/skills/rights.ts);
 *  - every promotion adds a VERSION; sessions are offered the newest of each name (./library-tools.ts), the
 *    organisation's winning a clash with the project's, and it runs only in the project's sandbox.
 */
import { createHash, randomUUID } from 'node:crypto';
import type { ColumnType, Generated, Kysely, Selectable } from 'kysely';
import type {
  LibraryTool,
  PromoteWrittenToolRequest,
  ToolLibrary,
  ToolLibraryScope,
  WrittenToolCandidate,
  WrittenToolLanguage,
} from '../../../src/api/contract/index.ts';
import type { WrittenToolEntry } from '@cuckcode/agent-runtime/tools';
import type { Principal } from '../../core/auth/principal.ts';
import type { CoreTables } from '../../core/db/database.ts';
import { conflict, forbidden, notFound, validation } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { EXTENSION_RIGHTS, type ExtensionRights, type RightsPort } from '../skills/rights.ts';

// eslint-disable-next-line @typescript-eslint/consistent-type-definitions -- a type: $extendTables<T> needs a Record
export type ToolLibraryTables = {
  code_tool_library: {
    id: Generated<string>;
    scope: ToolLibraryScope;
    project_id: string | null;
    org_id: string | null;
    name: string;
    version: number;
    description: string;
    language: WrittenToolLanguage;
    /** jsonb: written as JSON text. */
    input_schema: ColumnType<Readonly<Record<string, unknown>>, string, string>;
    script: string;
    script_sha256: string;
    reviewed_by: string | null;
    reviewer_name: string;
    review_note: string;
    promoted_from_session: string | null;
    created_at: Date;
  };
};
export type LibraryDb = Kysely<CoreTables & ToolLibraryTables>;
export const libraryDb = (db: Kysely<CoreTables>): LibraryDb => db.$extendTables<ToolLibraryTables>();
export type LibraryRow = Selectable<ToolLibraryTables['code_tool_library']>;

export const scriptSha256 = (script: string): string => createHash('sha256').update(script).digest('hex');

export interface LibraryRules {
  readonly rights: RightsPort;
  mayPromote(rights: ExtensionRights, scope: ToolLibraryScope): boolean;
  /** Null when the review covers the candidate as it is now; otherwise why not. */
  reviewProblem(candidate: WrittenToolEntry, request: PromoteWrittenToolRequest): string | null;
}

export const LIBRARY_RULES: LibraryRules = {
  rights: EXTENSION_RIGHTS,
  mayPromote: (rights, scope) => (scope === 'project' ? rights.manageProject : rights.manageOrg),
  reviewProblem: (candidate, request) =>
    scriptSha256(candidate.script) === request.scriptSha256
      ? null
      : 'The tool changed since you reviewed it: read its script again.',
};

export const libraryView = (row: LibraryRow): LibraryTool => ({
  id: row.id,
  scope: row.scope,
  name: row.name,
  version: row.version,
  description: row.description,
  language: row.language,
  inputSchema: row.input_schema,
  script: row.script,
  scriptSha256: row.script_sha256,
  reviewedBy: row.reviewer_name,
  reviewNote: row.review_note,
  promotedFromSession: row.promoted_from_session,
  createdAt: row.created_at.toISOString(),
});

/** Every version this project sees, newest first per name. */
export function libraryRows(db: LibraryDb, rights: ExtensionRights): Promise<readonly LibraryRow[]> {
  return db
    .selectFrom('code_tool_library')
    .selectAll()
    .where((eb) =>
      eb.or([
        eb.and([eb('scope', '=', 'project'), eb('project_id', '=', rights.project.id)]),
        ...(rights.orgId === null ? [] : [eb.and([eb('scope', '=', 'org'), eb('org_id', '=', rights.orgId)])]),
      ]),
    )
    .orderBy('name')
    .orderBy('version', 'desc')
    .execute();
}

/** The newest version of each name (the organisation's wins a clash with the project's). */
export function newestPerName(rows: readonly LibraryRow[]): readonly LibraryRow[] {
  const best = new Map<string, LibraryRow>();
  for (const row of rows) {
    const held = best.get(row.name);
    const better =
      held === undefined ||
      (row.scope === 'org' && held.scope === 'project') ||
      (row.scope === held.scope && row.version > held.version);
    if (better) best.set(row.name, row);
  }
  return [...best.values()];
}

const candidateView = (entry: WrittenToolEntry): WrittenToolCandidate => ({
  sessionId: entry.sessionId,
  name: entry.name,
  description: entry.description,
  language: entry.language,
  inputSchema: entry.inputSchema,
  script: entry.script,
  scriptSha256: scriptSha256(entry.script),
});

export interface LibraryCtx {
  readonly base: Kysely<CoreTables>;
  readonly services: AppServices;
  readonly principal: Principal;
  readonly projectId: string;
  /** The process's written tools (./session.ts › writtenToolsOf(services).written). */
  readonly written: () => readonly WrittenToolEntry[];
  /** Names no promoted tool may take (the built-ins). */
  readonly reserved: () => ReadonlySet<string>;
  readonly rules?: LibraryRules;
}

export async function getToolLibrary(ctx: LibraryCtx): Promise<ToolLibrary> {
  const rules = ctx.rules ?? LIBRARY_RULES;
  const rights = await rules.rights.of(ctx.base, ctx.services, ctx.principal, ctx.projectId);
  const rows = await libraryRows(libraryDb(ctx.base), rights);
  return {
    tools: rows.map(libraryView),
    candidates: ctx
      .written()
      .filter((entry) => entry.projectId === rights.project.id)
      .map(candidateView),
    canPromote: { project: rules.mayPromote(rights, 'project'), org: rules.mayPromote(rights, 'org') },
  };
}

export async function promoteTool(ctx: LibraryCtx, request: PromoteWrittenToolRequest): Promise<LibraryTool> {
  const rules = ctx.rules ?? LIBRARY_RULES;
  const rights = await rules.rights.of(ctx.base, ctx.services, ctx.principal, ctx.projectId);
  if (!rules.mayPromote(rights, request.scope))
    throw forbidden(
      request.scope === 'org'
        ? "Missing the 'org.manage' permission."
        : 'Only someone who manages the project adds to its tool library.',
    );
  if (request.scope === 'org' && rights.orgId === null)
    throw validation("The organisation's library needs a project of your current organisation.");
  const candidate = ctx
    .written()
    .find(
      (entry) =>
        entry.sessionId === request.sessionId && entry.name === request.name && entry.projectId === rights.project.id,
    );
  if (candidate === undefined) throw notFound('The written tool');
  const problem = rules.reviewProblem(candidate, request);
  if (problem !== null) throw conflict(problem);
  if (ctx.reserved().has(candidate.name)) throw validation(`${candidate.name} is a built-in tool's name.`);
  const db = libraryDb(ctx.base);
  const owner =
    request.scope === 'project'
      ? { project_id: rights.project.id, org_id: null }
      : { project_id: null, org_id: rights.orgId };
  const latest = await db
    .selectFrom('code_tool_library')
    .select((eb) => eb.fn.max('version').as('version'))
    .where('scope', '=', request.scope)
    .where('name', '=', candidate.name)
    .where((eb) =>
      owner.project_id !== null ? eb('project_id', '=', owner.project_id) : eb('org_id', '=', owner.org_id ?? ''),
    )
    .executeTakeFirst();
  const row = await db
    .insertInto('code_tool_library')
    .values({
      id: randomUUID(),
      scope: request.scope,
      ...owner,
      name: candidate.name,
      version: (latest?.version ?? 0) + 1,
      description: candidate.description,
      language: candidate.language,
      input_schema: JSON.stringify(candidate.inputSchema),
      script: candidate.script,
      script_sha256: scriptSha256(candidate.script),
      reviewed_by: ctx.principal.userId,
      reviewer_name: ctx.principal.displayName || ctx.principal.email,
      review_note: request.reviewNote.trim(),
      promoted_from_session: candidate.sessionId,
      created_at: ctx.services.now(),
    })
    .returningAll()
    .executeTakeFirstOrThrow();
  return libraryView(row);
}
