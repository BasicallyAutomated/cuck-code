/**
 * The `sessions` folder (A2.3's AI tool, lane CC9): `get_session`, a read-only summary of one of the person's agent
 * sessions — its title, mode and status, and its latest turns (what was asked, how each ended, the reply's text
 * capped, how many tools ran). It reads through the session store the runtime was given, which only ever holds the
 * caller's own sessions, so another person's session is answered as `withheld`, never as "there is none".
 */
import { f, object } from '../shared/schema.ts';
import { defineTool, defineToolSet } from '../types.ts';

const input = object({
  session_id: f.string('The session to read (default: this session).', { min: 1, max: 100 }).optional(),
  turns: f
    .integer('How many of its latest turns to summarise (default 5, at most 20).', { min: 1, max: 20 })
    .optional(),
});

const cap = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max)}…` : text);

export const toolset = defineToolSet('sessions', () => [
  defineTool({
    name: 'get_session',
    description:
      'Summarises one of your agent sessions (this one by default): its title, mode (plan, ask, acceptEdits, auto, ' +
      'bypass), status and its latest turns — the request, how the turn ended, the reply text (capped at 1,000 ' +
      'characters) and how many tool calls it made. It does not show file contents or tool output, and it cannot read ' +
      "another person's sessions (answered as withheld).",
    input: input.schema,
    inputJsonSchema: input.json,
    readOnly: true,
    effect: 'execute',
    tier: 1,
    target: (value) => value.session_id ?? 'this session',
    async execute(context, value) {
      const id = value.session_id ?? context.session.id;
      const session = await context.ports.sessions.getSession(id);
      if (session === null)
        return { ok: false, reason: 'withheld', message: 'no session with that id is yours to read' };
      const turns = await context.ports.sessions.listTurns(id, { limit: value.turns ?? 5 });
      return {
        ok: true,
        value: {
          id: session.id,
          title: session.title,
          profile: session.profile,
          mode: session.mode,
          status: session.status,
          parentId: session.parentId,
          turns: turns.map((turn) => ({
            id: turn.id,
            status: turn.status,
            request: cap(turn.input, 500),
            reply: cap(
              turn.steps.flatMap((step) => (step.kind === 'model' && step.text !== '' ? [step.text] : [])).join('\n\n'),
              1000,
            ),
            toolCalls: turn.steps.filter((step) => step.kind === 'tool').length,
            error: turn.error,
          })),
        },
      };
    },
  }),
]);
