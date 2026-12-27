/**
 * Project tools: read the projects a connection reaches, rename one, and set its test command (asks the person
 * first). Every call goes through the projects service the app's own routes use, as the person, so the second gate
 * (their permissions: `projects.manage` to change an organisation's project) is the app's, unchanged.
 */
import * as z from 'zod';
import type { CodeProject } from '../../../../src/api/contract/index.ts';
import { notFound } from '../../../core/errors.ts';
import { isUuid } from '../../../core/ids.ts';
import { projectsDb } from '../../code/projects-repo.ts';
import { openableProjects, projectView, updateProject, visibleProjects } from '../../code/projects-service.ts';
import { withinLimits, type ProjectPlaceRow } from '../acting.ts';
import type { McpTool, ToolContext } from '../registry.ts';

type ProjectRow = Parameters<typeof projectView>[0];
const projectNotFound = () => notFound('The project');
const uuid = z.string().refine(isUuid, 'not an id');

/**
 * The project's place, if this connection reaches it. System scope: it only says WHICH organisation to act in; the
 * project service then checks, as the person, that they may see it (a project outside the limits is `not_found`,
 * the same answer as one that does not exist).
 */
export async function placeOf(ctx: ToolContext, projectId: string): Promise<ProjectPlaceRow> {
  if (!isUuid(projectId)) throw projectNotFound();
  const row = await projectsDb(ctx.services.db)
    .selectFrom('code_projects')
    .select(['id', 'scope', 'org_id'])
    .where('id', '=', projectId)
    .executeTakeFirst();
  if (row === undefined || !withinLimits(ctx.connection, ctx.seams, row)) throw projectNotFound();
  return row;
}

async function visibleProject(ctx: ToolContext, projectId: string): Promise<CodeProject & { orgId: string | null }> {
  const place = await placeOf(ctx, projectId);
  return ctx.as(place.org_id, async (db, principal) => {
    const row = await openableProjects(projectsDb(db), principal).where('p.id', '=', place.id).executeTakeFirst();
    if (row === undefined) throw projectNotFound();
    return { ...projectView(row as ProjectRow), orgId: place.org_id };
  });
}

const orgArg = z.object({
  orgId: uuid.optional().describe('Leave it out: this app has one workspace.'),
});

export const listProjectsTool: McpTool<typeof orgArg> = {
  name: 'list_projects',
  title: 'List projects',
  description:
    'The coding projects this connection reaches (every one, or only the projects it names), most recently changed first.',
  input: orgArg,
  kind: 'read',
  async run(ctx, args) {
    const orgIds = args.orgId === undefined ? ctx.connection.orgIds : [args.orgId];
    const seen = new Map<string, CodeProject & { orgId: string | null }>();
    for (const orgId of orgIds) {
      const rows = await ctx.as(orgId, (db, principal) =>
        visibleProjects(projectsDb(db), principal).orderBy('p.updated_at', 'desc').limit(100).execute(),
      );
      for (const row of rows) {
        if (!withinLimits(ctx.connection, ctx.seams, row) || seen.has(row.id)) continue;
        seen.set(row.id, { ...projectView(row as ProjectRow), orgId: row.org_id });
      }
    }
    return { projects: [...seen.values()] };
  },
};

const projectArg = z.object({ projectId: uuid });

export const getProjectTool: McpTool<typeof projectArg> = {
  name: 'get_project',
  title: 'Get a project',
  description:
    'One project this connection reaches: its name, scope, permission mode, branch and settings (among them its ' +
    'default worker model, `settings.defaultWorkerModel`: what a subagent on the app’s own agent runs on when no model is named).',
  input: projectArg,
  kind: 'read',
  run: (ctx, args) => visibleProject(ctx, args.projectId),
};

const renameArg = z.object({ projectId: uuid, name: z.string().trim().min(1).max(120) });

export const renameProjectTool: McpTool<typeof renameArg> = {
  name: 'rename_project',
  title: 'Rename a project',
  description:
    'Renames a project. Needs the connection’s code.projects.write scope, and the person must be allowed to change the project in the app.',
  input: renameArg,
  kind: 'write',
  scope: 'code.projects.write',
  approval: 'none',
  orgOf: async (ctx, args) => (await placeOf(ctx, args.projectId)).org_id,
  async run(ctx, args) {
    const place = await placeOf(ctx, args.projectId);
    return ctx.as(place.org_id, (db, principal) =>
      updateProject(db, ctx.services, principal, place.id, { name: args.name }),
    );
  },
};

const testCommandArg = z.object({
  projectId: uuid,
  testCommand: z.string().trim().min(1).max(500).nullable().describe('Null clears it.'),
  approvalId: uuid.optional().describe('The approval this call was given, to run it once approved.'),
});

export const setTestCommandTool: McpTool<typeof testCommandArg> = {
  name: 'set_project_test_command',
  title: 'Set a project’s test command',
  description:
    'Sets the command a project’s checks run. It changes what runs on the project’s machines, so the person is asked first: inside your client when it supports it, otherwise the call answers an approvalId, and calling again with it runs the change once the person approved it in the app.',
  input: testCommandArg,
  kind: 'write',
  scope: 'code.projects.write',
  approval: 'required',
  approvalCard: (args) => ({
    title: args.testCommand === null ? 'Clear the project’s test command' : 'Set the project’s test command',
    risk: 'medium',
    preview: { kind: 'command', data: { command: args.testCommand ?? '' } },
  }),
  orgOf: async (ctx, args) => (await placeOf(ctx, args.projectId)).org_id,
  async run(ctx, args) {
    const place = await placeOf(ctx, args.projectId);
    return ctx.as(place.org_id, (db, principal) =>
      updateProject(db, ctx.services, principal, place.id, { settings: { testCommand: args.testCommand } }),
    );
  },
};
