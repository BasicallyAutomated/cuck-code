/**
 * The `ask` folder (A2.14): `ask_user` puts a question to the person and PARKS the turn. The question is shown as a
 * `question` part with its options; the turn ends there (the session is `parked`) and the person's answer arrives as
 * the next turn's input, so nothing keeps running or waiting inside a request. The model is told to stop after it.
 */
import { defineTool, defineToolSet } from '../types.ts';
import { f, object } from '../shared/schema.ts';

const input = object({
  question: f.string('The question, one or two sentences.', { min: 1, max: 1000 }),
  options: f.strings('Two to six short answers the person can pick (they may also type their own).', 6).optional(),
});

export const toolset = defineToolSet('ask', () => [
  defineTool({
    name: 'ask_user',
    description:
      'Asks the person a question when you genuinely cannot proceed without their choice (a requirement that is unclear, ' +
      'a risky step they should pick between). The turn ENDS here and their answer comes as the next message: do not ' +
      'continue the task after calling it, and do not ask what you can find out by reading the project. A detail with ' +
      'a sensible default (a port, host, branch, file name) is yours: decide it, say what you chose, and carry on; for a ' +
      'choice to confirm later, use ask_later. Never re-ask what the person already answered in this chat.',
    input: input.schema,
    inputJsonSchema: input.json,
    readOnly: true,
    effect: 'memory',
    tier: 1,
    target: (args) => args.question,
    execute(context, args) {
      // The whole card (2026-11-26: a bare `{ type, id }` made the page refuse the conversation when it reloaded it).
      const card = {
        type: 'question' as const,
        id: `q-${context.session.id}-${String(context.ports.clock.now())}`,
        question: args.question,
        options: (args.options ?? []).map((label, index) => ({
          id: `o${String(index + 1)}`,
          label,
          description: null,
          recommended: false,
        })),
        multiple: false,
        allowText: true,
        askedBy: null,
        status: 'pending',
        answer: null,
      };
      context.emitPart(card);
      return Promise.resolve({
        ok: true,
        value: {
          parked: true,
          question: args.question,
          options: args.options ?? [],
          note: 'The turn is waiting for the person; their answer will be your next message.',
        },
      });
    },
  }),
]);
