/**
 * The `todo` folder (A2.14): `todo_write` keeps the agent's own task list for the session. The list is the LAST
 * `todo_write` of the session's turns, which the session store already persists, so it survives the turn, a reload and
 * a resume with no second store; `todo_read` answers from there. At most one item is `in_progress`.
 */
import type { Step } from '../../types.ts';
import { defineTool, defineToolSet } from '../types.ts';
import { f, object } from '../shared/schema.ts';

export const TODO_STATUSES = ['pending', 'in_progress', 'completed'] as const;
export type TodoStatus = (typeof TODO_STATUSES)[number];

export interface TodoItem {
  readonly id: string;
  readonly content: string;
  readonly status: TodoStatus;
}

const writeInput = object({
  todos: f.any(
    'The complete list, replacing the old one: objects { id (short, stable), content (what to do, imperative), status (pending, in_progress or completed) }. Keep at most one in_progress.',
  ),
});
const readInput = object({});

/** Reads and checks the list a model sent (a list of {id, content, status}). */
export function parseTodos(value: unknown): { readonly items: readonly TodoItem[] } | { readonly error: string } {
  if (!Array.isArray(value)) return { error: 'todos must be a list' };
  if (value.length > 100) return { error: 'at most 100 items' };
  const items: TodoItem[] = [];
  const ids = new Set<string>();
  for (const [index, raw] of value.entries()) {
    if (typeof raw !== 'object' || raw === null) return { error: `item ${String(index + 1)} is not an object` };
    const { id, content, status } = raw as Record<string, unknown>;
    if (typeof id !== 'string' || id === '' || id.length > 64)
      return { error: `item ${String(index + 1)}: id is 1 to 64 characters` };
    if (typeof content !== 'string' || content.trim() === '' || content.length > 500)
      return { error: `item ${String(index + 1)}: content is 1 to 500 characters` };
    if (typeof status !== 'string' || !(TODO_STATUSES as readonly string[]).includes(status))
      return { error: `item ${String(index + 1)}: status is pending, in_progress or completed` };
    if (ids.has(id)) return { error: `two items share the id ${id}` };
    ids.add(id);
    items.push({ id, content, status: status as TodoStatus });
  }
  if (items.filter((item) => item.status === 'in_progress').length > 1)
    return { error: 'only one item may be in_progress at a time' };
  return { items };
}

/** The list a session's steps left, newest write wins. */
export function latestTodos(steps: readonly Step[]): readonly TodoItem[] | null {
  for (let index = steps.length - 1; index >= 0; index -= 1) {
    const step = steps[index];
    if (step?.kind !== 'tool' || step.call.name !== 'todo_write' || !step.outcome.ok) continue;
    const value = step.outcome.value as { readonly todos?: readonly TodoItem[] } | null;
    if (value?.todos !== undefined) return value.todos;
  }
  return null;
}

export const toolset = defineToolSet('todo', () => [
  defineTool({
    name: 'todo_write',
    description:
      'Writes your task list for this session (the whole list each time, replacing the old one). Use it for work with ' +
      'three or more steps: list them, mark exactly one in_progress, mark each completed as soon as it is done. The ' +
      'person sees the list. It does not do any of the work.',
    input: writeInput.schema,
    inputJsonSchema: {
      ...writeInput.json,
      properties: {
        todos: {
          type: 'array',
          description: 'The complete list, replacing the old one. At most one item in_progress.',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string', description: 'A short, stable id.' },
              content: { type: 'string', description: 'What to do, imperative.' },
              status: { type: 'string', enum: TODO_STATUSES },
            },
            required: ['id', 'content', 'status'],
            additionalProperties: false,
          },
        },
      },
    },
    readOnly: true,
    effect: 'memory',
    tier: 1,
    target: () => 'todo list',
    execute(_context, input) {
      const parsed = parseTodos(input.todos);
      if ('error' in parsed) return Promise.resolve({ ok: false, reason: 'invalid', message: parsed.error });
      const open = parsed.items.filter((item) => item.status !== 'completed').length;
      return Promise.resolve({ ok: true, value: { todos: parsed.items, open, done: parsed.items.length - open } });
    },
  }),
  defineTool({
    name: 'todo_read',
    description: 'Reads your task list as the last todo_write left it (it survives across turns of this session).',
    input: readInput.schema,
    inputJsonSchema: readInput.json,
    readOnly: true,
    effect: 'memory',
    tier: 1,
    target: () => 'todo list',
    async execute(context) {
      const turns = await context.ports.sessions.listTurns(context.session.id, { limit: 200 });
      for (let index = turns.length - 1; index >= 0; index -= 1) {
        const found = latestTodos(turns[index]?.steps ?? []);
        if (found !== null) return { ok: true, value: { todos: found } };
      }
      return { ok: true, value: { todos: [] } };
    },
  }),
]);
