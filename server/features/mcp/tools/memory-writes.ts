/**
 * `remember`, `correct` and `forget` through MCP (2026-11-20: Claude Code and this app): the memory package's own three write tools, run as the person over what this call reaches
 * (./reach.ts), so a note Claude Code writes is a note of this app's under the same rules as the agent's own (the
 * package's review, learning and profile rewrite). Each is a write under the `code.memory` scope: a connection the
 * person made in Settings gets them only when they grant it; the launch token (`<command> mcp`) holds every scope.
 */
import * as z from 'zod';
import { createMemoryTools, type MemoryToolName } from '@cuckcode/memory';
import { notFound, validation } from '../../../core/errors.ts';
import { moduleRuns } from '../../../core/running-modules.ts';
import { engineFor } from '../../memory/engine-for.ts';
import { refreshProfilesAfterWrite } from '../../memory/session.ts';
import type { McpTool, ToolContext } from '../registry.ts';
import { confirmedAreasOf, scopingAreaFor } from '../../code/areas/repo.ts';
import { memoryCallerOf } from './reach.ts';

const KINDS = ['fact', 'preference', 'procedure', 'tool'] as const;

const rememberArgs = z.object({
  text: z.string().trim().min(1).max(500).describe('The note, in one or two plain sentences.'),
  kind: z.enum(KINDS).optional().describe('fact (default), preference, procedure, or tool (how to use one).'),
  scope: z
    .enum(['person', 'project', 'organization', 'machine'])
    .optional()
    .describe('Whose note it is: the person (default), a project, the workspace, or a machine.'),
  projectId: z.string().max(80).optional().describe('With scope project: which one (absent: this run’s project).'),
  machineId: z.string().max(80).optional().describe('With scope machine: which one.'),
  toolName: z.string().max(80).optional().describe('With kind tool: the tool the note is about.'),
  area: z
    .string()
    .max(400)
    .nullable()
    .optional()
    .describe(
      'With scope project: the root-relative folder of the part it is about (e.g. plugins/tabletop); null for the whole project; absent for the area this run works in.',
    ),
  pin: z.boolean().optional().describe('Keep it in every session’s opening context (within the person’s budget).'),
});
const correctArgs = z.object({
  id: z.string().min(1).max(200).describe('The note to correct (from recall_memory).'),
  text: z.string().trim().min(1).max(500).describe('What it should say now.'),
});
const forgetArgs = z.object({ id: z.string().min(1).max(200).describe('The note to forget (from recall_memory).') });

/** Runs one of the package's write tools as the person, over the call's reach. */
async function runWrite(ctx: ToolContext, name: MemoryToolName, input: Record<string, unknown>): Promise<unknown> {
  if (!moduleRuns(ctx.services, 'memory')) throw notFound('Shared memory');
  return ctx.as(null, async (db, principal) => {
    const orgId = principal.org?.id;
    if (orgId === undefined) throw notFound('The workspace');
    const { caller } = await memoryCallerOf(ctx, db, principal);
    const deps = await engineFor(db, orgId, ctx.services, {});
    const tool = createMemoryTools(deps).find((candidate) => candidate.name === name);
    if (tool === undefined) throw notFound(`The ${name} tool`);
    const checked = await tool.input['~standard'].validate(input);
    if (checked.issues !== undefined) throw validation(checked.issues.map((issue) => issue.message).join('; '));
    // The run's project and the confirmed area holding its focus folder (`cuck mcp --project`, x-code-focus): a
    // project note saved without an `area` takes that area, as an in-app session's does. A promoted area is no
    // longer this project's.
    const focus = ctx.focusPath ?? null;
    const holding =
      ctx.projectId === undefined || focus === null
        ? null
        : scopingAreaFor(await confirmedAreasOf(db, ctx.projectId), focus);
    const area = holding === null || holding.promoted ? null : holding.path;
    const answer = await tool.execute(
      {
        caller,
        sourceId: ctx.sessionId ?? null,
        signal: AbortSignal.timeout(30_000),
        ...(ctx.projectId === undefined ? {} : { projectId: ctx.projectId, area }),
      },
      checked.value,
    );
    if (!answer.ok) throw validation(`${answer.reason}: ${answer.message}`);
    await refreshProfilesAfterWrite(deps, caller, answer.value);
    return answer.value;
  });
}

const orgOf = (): Promise<string | null> => Promise.resolve(null);

export const rememberTool: McpTool<typeof rememberArgs> = {
  name: 'remember',
  title: 'Remember',
  description:
    'Saves a note to the shared memory this app and Claude Code both read: a fact, preference, procedure or how to use a tool, for the person (default), a project, the workspace or a machine. Write what a later session needs, never a secret.',
  input: rememberArgs,
  kind: 'write',
  scope: 'code.memory',
  approval: 'none',
  orgOf,
  run: (ctx, args) =>
    runWrite(ctx, 'remember', {
      ...args,
      ...(args.scope === 'project' && args.projectId === undefined && ctx.projectId !== undefined
        ? { projectId: ctx.projectId }
        : {}),
    }),
};

export const correctTool: McpTool<typeof correctArgs> = {
  name: 'correct',
  title: 'Correct a note',
  description: 'Replaces what a shared-memory note says (one the person may change), keeping its history.',
  input: correctArgs,
  kind: 'write',
  scope: 'code.memory',
  approval: 'none',
  orgOf,
  run: (ctx, args) => runWrite(ctx, 'correct', args),
};

export const forgetTool: McpTool<typeof forgetArgs> = {
  name: 'forget',
  title: 'Forget a note',
  description: 'Forgets a shared-memory note (one the person may change): it stops reaching any session.',
  input: forgetArgs,
  kind: 'write',
  scope: 'code.memory',
  approval: 'none',
  orgOf,
  run: (ctx, args) => runWrite(ctx, 'forget', args),
};
