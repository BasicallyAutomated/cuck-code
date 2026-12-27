/**
 * The `panels` folder (2026-12-11): `show_panel` opens or closes one of the chat's panels on the person's open page. A
 * project's chat has the workspace's (the side bar's files, search, changes and checkpoints; the bottom panel's
 * terminal, tests, problems and output; the chat column's crew and plan); a chat with no project has only those that
 * need no folder (the crew). The call changes nothing on the server: the page showing the chat reads the call and
 * moves its panels (src/features/code/state/panel-requests.ts); a page not open sees nothing.
 */
import type { AgentSession } from '../../types.ts';
import { f, object } from '../shared/schema.ts';
import { defineTool, defineToolSet, type AgentToolResult, type ToolSet } from '../types.ts';

export const PANELS_FOLDER = 'panels';
export const SHOW_PANEL = 'show_panel';

/** Every panel a chat can have (a project's; a chat with no project has a few). */
export const CHAT_PANELS = [
  'files',
  'search',
  'changes',
  'checkpoints',
  'terminal',
  'tests',
  'problems',
  'output',
  'crew',
  'plan',
] as const;
export type ChatPanel = (typeof CHAT_PANELS)[number];

/** The panels of a chat with no project (no folder: no files, terminal, tests or editor). */
export const PROJECTLESS_PANELS: readonly ChatPanel[] = ['crew'];

export interface PanelAccess {
  /** Whether the session's chat has no project (its panels are PROJECTLESS_PANELS). */
  projectless(session: AgentSession): Promise<boolean>;
}

const showInput = object({
  panel: f.enum(
    'Which panel: files, search, changes (the diff and commit), checkpoints, terminal, tests, problems, output, ' +
      'crew (the subagents) or plan.',
    CHAT_PANELS,
  ),
  open: f.boolean('true opens it (the default); false closes it.').optional(),
});

export function createPanelToolSet(access: PanelAccess): ToolSet {
  return defineToolSet(PANELS_FOLDER, () => [
    defineTool({
      name: SHOW_PANEL,
      description:
        'Opens or closes one of this chat’s panels on the person’s screen, when the conversation calls for it: the ' +
        'tests while you fix a failing test, the changes when you ask them to review a diff, the crew while ' +
        'subagents work, the terminal to show a command’s output. Only when it helps them follow; never on every ' +
        'turn, and close what you opened once it is no longer useful. A chat with no project has only the crew ' +
        '(the rest need a project folder). It changes nothing else; a page that is not open sees nothing.',
      input: showInput.schema,
      inputJsonSchema: showInput.json,
      readOnly: true,
      effect: 'control',
      tier: 1,
      target: (input) => `${input.open === false ? 'close' : 'open'} ${input.panel}`,
      async execute(context, input): Promise<AgentToolResult<unknown>> {
        const open = input.open !== false;
        if ((await access.projectless(context.session)) && !PROJECTLESS_PANELS.includes(input.panel))
          return {
            ok: false,
            reason: 'refused',
            message:
              `This chat has no project, so it has no ${input.panel} panel (only: ${PROJECTLESS_PANELS.join(', ')}). ` +
              'The person can use "Move into a project…" to give it one.',
          };
        return { ok: true, value: { panel: input.panel, open } };
      },
    }),
  ]);
}
