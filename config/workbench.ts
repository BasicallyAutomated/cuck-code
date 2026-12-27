/**
 * Where each WORKBENCH MODULE shows — THE switch for the app's AI-management surfaces (assistants, prompts, memory,
 * evals, traces…). A module is contributed by the feature that owns it (its manifest's `workbench` list,
 * src/app/workbench); this file only says where it lives. Moving one is a one-line edit here, or
 * `pnpm workbench:place <module> <placement>` (docs/recipes/add-a-workbench-module.md › Move a module):
 *
 *  - `'lab'`: a section of the Lab (the power-user "work on your AI" tab), under its group in the Lab's navigation
 *    (`/lab/<module>`). The default.
 *  - `'owner'`: on its owning feature's own page, as one of that page's views (`/agents?view=<module>`): where the
 *    module lived before the Lab took it. A lab module's owner page is the Lab.
 *  - `'tab'`: its own tab — its own URL (`/<module>`), a rail / bottom-tab entry with its icon, its "Go to" command.
 *  - `'settings'`: a section of the settings dialog (`?settings=workbench-<module>`).
 *  - `'admin'`: a section of the admin console (`/admin?section=<module>`), for organisation-wide AI management.
 *  - `'off'`: not built. Each owner reads `WORKBENCH.<module> !== 'off'` where it lists the module, so builds fold it
 *    (tools/vite-plugin-capabilities) and the module's code, chunks and requests drop out.
 *
 * A module whose host does not ship (Lab or Admin not in config/features.ts) shows on its owner's page instead
 * (`'owner'`); `pnpm feature:remove lab` rewrites those lines to `'owner'` so this file stays true. Old addresses
 * follow a move: `/<module>`, the owner's `?view=<module>` and the Lab's `/lab/<module>` all redirect to wherever
 * the module lives now (src/app/workbench/addresses.ts).
 *
 * Each entry's JSDoc says what the module is and which feature owns it (`@feature <id>`): `pnpm feature:remove
 * <id>` deletes that feature's lines, and `pnpm check:docs` fails on an entry without them. Order here is the order
 * inside a Lab group. Dev and e2e builds take `?workbench=<module>:<placement>` for one page load (the e2e suite's
 * placement tests).
 *
 * Dependency-free on purpose: the app, Node tooling and the e2e suite all import it.
 */

/** Where a workbench module shows (see above). */
export type WorkbenchPlacement = 'lab' | 'owner' | 'tab' | 'settings' | 'admin' | 'off';

export const WORKBENCH = {
  /** Background agent runs: start a long task, follow its steps, read its result. @feature agents */
  runs: 'owner' as WorkbenchPlacement,
  /** Custom assistants (presets): instructions, tools, knowledge and a default model. @feature agents */
  assistants: 'lab' as WorkbenchPlacement,
  /** The prompt library: save, edit, share and delete prompts. @feature agents */
  prompts: 'lab' as WorkbenchPlacement,
  /** One prompt answered by two or three models side by side (capability `lab.compare`). @feature lab */
  compare: 'lab' as WorkbenchPlacement,
  /** The tool registry: every built-in and connector tool with its permission (allow / ask / never). @feature agents */
  tools: 'lab' as WorkbenchPlacement,
  /** Connectors (MCP servers): add one, authorize it, its tools and their permissions. @feature agents */
  connectors: 'lab' as WorkbenchPlacement,
  /**
   * Spaces: instructions and files shared by the conversations created in them. Stays on the Agents page: people
   * organise their everyday chats there, and Projects take it over as their AI context later. @feature agents
   */
  spaces: 'owner' as WorkbenchPlacement,
  /** Knowledge bases: upload documents, follow their indexing. @feature agents */
  knowledge: 'lab' as WorkbenchPlacement,
  /**
   * What the assistant remembers: every note, filtered by what it applies to; add, edit, forget, review. Settings ›
   * Projects & data › Memory keeps the memory switch, a count and a link here, wherever this lives. @feature agents
   */
  memory: 'lab' as WorkbenchPlacement,
  /** Eval suites: run one, read every case's result (was the Lab's Test view). @feature lab */
  evals: 'off' as WorkbenchPlacement,
  /** Experiments: status, rollout, owner, and the switch that serves them (was the Lab's Manage view). @feature lab */
  experiments: 'off' as WorkbenchPlacement,
  /** Traces: latency over the day, recent requests with search and filters (was the Lab's Investigate view). @feature lab */
  traces: 'off' as WorkbenchPlacement,
  /** Dev and e2e builds only: remote flags with overrides, analytics events, tour reset. @feature lab */
  platform: 'lab' as WorkbenchPlacement,
  /** Models: the catalogue with capabilities, prices and tiers, and the ordered chain each job walks. @feature lab */
  models: 'lab' as WorkbenchPlacement,
  /** AI accounts: the organisation's keys, the pools that say who pays for which work, usage and the per-account report. @feature lab */
  accounts: 'lab' as WorkbenchPlacement,
  /** My AI accounts: a person's own keys and the pool that decides which work they pay for. @feature lab */
  myAccounts: 'settings' as WorkbenchPlacement,
  /** Claude Code accounts: a person's own Claude subscriptions and which one each project's Claude Code runs as. @feature lab */
  myClaudeAccounts: 'settings' as WorkbenchPlacement,
  /**
   * Harnesses: every agent a chat can run on (this app's, Claude Code, OpenCode, Codex), its status on this machine,
   * its accounts and their sign-in. @feature lab
   */
  myHarnesses: 'settings' as WorkbenchPlacement,
  /**
   * Spending: what the AI costs by project, system (the coding agent, the router, the auto reviewer…), model and
   * account, as charts and tables, with limits on any of them. @feature lab
   */
  spend: 'tab' as WorkbenchPlacement,
  // @gen:workbench-modules (new modules go above this line)
} as const;

/**
 * A module's id. With every module removed (`pnpm feature:remove` of each owner) it is two placeholders no module
 * can have, so the workbench code still typechecks and lints with none: a `never` id would make its records `{}`,
 * and a single placeholder would make every comparison of two ids always true.
 */
export type WorkbenchModuleId = [keyof typeof WORKBENCH] extends [never]
  ? '(no module a)' | '(no module b)'
  : keyof typeof WORKBENCH;
