/**
 * The agents feature's URL params and its module ids, light on purpose (dependency-free), so the manifest (entry
 * chunk), its modules (./modules.ts) and the e2e spec can read them. A param only this feature reads lives here;
 * `pnpm feature:remove agents` deletes it with the folder. Which module shows where — and so its `?view=` or
 * `/lab/<module>` address — is config/workbench.ts (src/app/workbench/addresses.ts builds the addresses).
 */

/** Detail overlays (a Sheet each, through useUrlOverlay): a link or reload reopens them, Back closes them. */
export const AGENTS_DETAIL_PARAMS = {
  run: 'run',
  space: 'space',
  knowledge: 'knowledge',
  connector: 'connector',
} as const;

/** Opens a module's "new" dialog on arrival (`/lab/connectors?new`): the palette's commands link here. */
export const AGENTS_NEW_PARAM = 'new';

/** The agents feature's workbench modules (./modules.ts), by id. */
export type AgentViewId =
  'runs' | 'assistants' | 'spaces' | 'knowledge' | 'prompts' | 'memory' | 'connectors' | 'tools';
