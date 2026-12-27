/**
 * The `working-project` folder (2026-12-11): `work_in_project` points a chat with no project at any project the person can work in
 * (or back at none). The chat stays where it is (the Chat tab); from its next reply it has that project's folder and
 * every tool a project's chat has there (files, shell, git, tests, previews, the browser, lanes), and it can move on
 * to another project at any time, which a project's own chat cannot. A reply's tools are fixed when it starts, so the
 * next reply starts by itself once this one has ended. The host checks who may work where.
 */
import type { AgentSession } from '../../types.ts';
import { f, object } from '../shared/schema.ts';
import { defineTool, defineToolSet, type AgentToolResult, type ToolSet } from '../types.ts';

export const WORKING_PROJECT_FOLDER = 'working-project';
export const WORK_IN_PROJECT = 'work_in_project';

export interface WorkingProjectAnswer {
  /** The project it works in from the next reply; null: none. */
  readonly project: { readonly id: string; readonly name: string } | null;
  /** What the agent does now (end this reply: the next one starts by itself). */
  readonly next: string;
}

type Answer =
  { readonly ok: true; readonly value: WorkingProjectAnswer } | { readonly ok: false; readonly reason: string };

export interface WorkingProjectAccess {
  /** Points the chat at `project` (its id or name), or at none when null; queues the next reply. */
  set(session: AgentSession, project: string | null, reason: string, signal: AbortSignal): Promise<Answer>;
}

const input = object({
  project: f
    .string(
      'The project to work in: its id or exact name (list_my_projects lists them). Leave out to stop working in a ' +
        'project (back to no folder).',
      { min: 1, max: 200 },
    )
    .optional(),
  reason: f.string('Why, in a sentence (the next reply reads it).', { min: 1, max: 500 }),
});

export function createWorkingProjectToolSet(access: WorkingProjectAccess): ToolSet {
  return defineToolSet(WORKING_PROJECT_FOLDER, () => [
    defineTool({
      name: WORK_IN_PROJECT,
      description:
        'For a chat with no project (the Chat tab): work in one of the person’s projects without moving the chat. ' +
        'Use it when they ask you to change, build, test or run something in a project. From your NEXT reply (it ' +
        'starts by itself once this one ends) you have that project’s folder and every tool of its chats: files, ' +
        'shell, git, tests, previews, the browser. Call it again to move to another project, or with no project to ' +
        'stop. End this reply with a short note after calling it: make no changes in it. Refused in a project’s own ' +
        'chat (it works in its project).',
      input: input.schema,
      inputJsonSchema: input.json,
      // Moving where the chat works asks no one (as own-lane's moves): each edit and command after it goes through the gate.
      readOnly: true,
      effect: 'control',
      tier: 1,
      target: (given) => (given.project === undefined ? 'work in no project' : `work in ${given.project}`),
      async execute(context, given): Promise<AgentToolResult<WorkingProjectAnswer>> {
        const answer = await access.set(context.session, given.project ?? null, given.reason, context.signal);
        return answer.ok ? answer : { ok: false, reason: 'refused', message: answer.reason };
      },
    }),
  ]);
}
