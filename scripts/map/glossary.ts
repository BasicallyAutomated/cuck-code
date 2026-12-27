/**
 * The words this codebase uses in a specific sense. `pnpm docs:gen` renders docs/map/glossary.md from it and
 * `pnpm where <term>` finds a term by its name or an alias. Backticked paths and names in a definition are checked by
 * `pnpm check:docs` like any doc's.
 *
 * Add a term when a word means something here that a newcomer would not guess. Keep the definition to two sentences.
 */

export interface GlossaryTerm {
  readonly term: string;
  readonly aliases?: readonly string[];
  readonly definition: string;
  /** The file or folder to open first. */
  readonly where: string;
  /** The tab the term belongs to: the term leaves the glossary when the tab is removed. */
  readonly feature?: string;
}

export const GLOSSARY: readonly GlossaryTerm[] = [
  {
    term: 'Feature',
    aliases: ['tab', 'route'],
    definition:
      'One tab of the app (Chat, Mail, Files…): a folder `src/features/<id>/` with a manifest, plus its API, copy, mock, tests and docs. Removable as a unit with `pnpm feature:remove <id>`.',
    where: 'src/features',
  },
  {
    term: 'Manifest',
    aliases: ['feature manifest', 'defineFeature'],
    definition:
      'A feature’s `feature.ts`: what it plugs into the shell (route, nav entry, settings sections, commands, notification kinds, links, prefetch). Built with `defineFeature()`; collected in `FEATURE_REGISTRY`.',
    where: 'src/app/features/manifest.ts',
  },
  {
    term: 'Shipped features',
    aliases: ['FEATURES', 'nav order'],
    definition:
      'The tabs this build ships, in nav order (`FEATURES`). A feature not listed is not routed, not bundled and not in the map.',
    where: 'config/features.ts',
  },
  {
    term: 'Capability',
    aliases: ['switch', 'capability switch', 'CAPABILITIES'],
    definition:
      'A build-time on/off (or mode) for a piece of the product, read as `CAPABILITIES.<group>.<switch>`. Off removes the UI, its requests and (folded at build time) its code; an off-state test pins that.',
    where: 'config/capabilities.ts',
  },
  {
    term: 'Off-state test',
    aliases: ['withSwitches'],
    definition:
      'A unit test that flips a switch with `withSwitches` and proves nothing of the piece is left (no control, no request). `pnpm check:capabilities` flips every switch and runs its owner’s tests.',
    where: 'tests/setup/capabilities.ts',
  },
  {
    term: 'Contract',
    aliases: ['API contract', 'defineApi'],
    definition:
      'The typed description of the backend: one `defineApi()` per feature with its endpoints and client methods. The mock, the HTTP backend, the OpenAPI file and the probes all derive from it.',
    where: 'src/api/contract',
  },
  {
    term: 'Endpoint',
    definition:
      'One entry of a contract API: method, path, parameters, result. Added with `pnpm new:endpoint`; listed in the API doc’s endpoint table.',
    where: 'src/api/contract/define.ts',
  },
  {
    term: 'api.worker',
    aliases: ['worker', 'backend'],
    definition:
      'The web worker that owns every request: the page calls the API through it, and it serves each call from the mock or the HTTP backend. Nothing in the page talks to the network directly.',
    where: 'src/api/worker/api.worker.ts',
  },
  {
    term: 'Fragment',
    aliases: ['mock fragment', 'core fragment', 'lazy fragment', 'onDemand', 'wakesOn'],
    definition:
      'The code serving one contract API in one backend. Core fragments load with the worker (the boot path); lazy ones on their first call, or on a realtime action listed in `wakesOn`.',
    where: 'src/api/worker/fragments.ts',
  },
  {
    term: 'needs / provides',
    aliases: ['needs', 'provides', 'mock.need'],
    definition:
      'How mock fragments share state: a fragment `provides` services, another `needs` that API (or calls `mock.need()`), which loads it first.',
    where: 'src/api/worker/mock/context.ts',
  },
  {
    term: 'Mock variant',
    aliases: ['?mock=', 'scenario'],
    definition:
      'A named state of the mock data (`?mock=empty`, `?mock=<endpoint>:error`) for demos and tests, chosen in the URL in dev and e2e builds.',
    where: 'src/mocks/index.ts',
  },
  {
    term: 'Shell',
    aliases: ['app shell', 'AppShell'],
    definition:
      'Everything around the tabs: the nav rail, header, settings dialog, command palette, notifications, auth and boot. Features plug into it through their manifest only.',
    where: 'src/app/shell',
  },
  {
    term: 'Essentials',
    aliases: ['shell essentials'],
    definition:
      'The shell’s optional pieces (palette, notification live updates, update prompts, plugin host, tours, help), each behind its own switch, so a switched-off one is dead code.',
    where: 'src/app/shell/essentials.tsx',
  },
  {
    term: 'Copy',
    aliases: ['catalog', 'strings', 't()'],
    definition:
      'Every user-facing string, in catalogs per owner under `src/copy/en/`, read with `t()`. No literal text in components (lint enforces it).',
    where: 'src/copy/en/index.ts',
  },
  {
    term: 'UI library',
    aliases: ['kit', 'packages/ui/src', 'component'],
    definition:
      'Every visual: configurable components in `packages/ui/src/`, exported from its index with props in `packages/ui/src/types.ts`. Features are glue over it; they do not style their own widgets.',
    where: 'packages/ui/src/index.ts',
  },
  {
    term: 'Gallery',
    aliases: ['specimen', '/__gallery'],
    definition:
      'The dev page that shows every UI component in its states (`/__gallery`); each example is a `Specimen`. Its screenshots are the visual baselines.',
    where: 'src/features/dev-gallery',
  },
  {
    term: 'Brand',
    aliases: ['brand file', 'rebrand'],
    definition:
      'The one file that names and styles the product (name, colours, type, icons, mascot). Everything else reads it; `pnpm brand:check` proves it is applied.',
    where: 'brand/brand.config.ts',
  },
  {
    term: 'Variant',
    aliases: ['brand variant', 'theme'],
    definition: 'A complete alternative brand file in `brand/variants/`; some are offered to people as themes.',
    where: 'brand/variants',
  },
  {
    term: 'Design bible',
    aliases: ['bible'],
    definition: 'The design rules (principles, voice, colour, type, components, patterns), with generated tables.',
    where: 'docs/design-bible/00-README.md',
  },
  {
    term: 'Recipe',
    definition:
      'A step-by-step for one change (`docs/recipes/<task>.md`), ending with the tests to add and a "Done when" line.',
    where: 'docs/recipes/README.md',
  },
  {
    term: 'System map',
    aliases: ['map', 'feature card', 'card'],
    definition:
      'The generated description of the system (`docs/map/`): a card per feature, the interaction graph, the registries, capabilities, packages, scripts and this glossary.',
    where: 'docs/map/README.md',
  },
  {
    term: 'Registry',
    aliases: ['extension point'],
    definition:
      'A list the template is extended through by adding one entry (a tab, a widget kind, an icon, a settings section…). Every registry has an "add a …" recipe.',
    where: 'docs/map/registries.md',
  },
  {
    term: 'Generator',
    aliases: ['scaffold', 'new:feature', 'feature:remove'],
    definition:
      'A `new:*` or `*:remove` script (`pnpm new:feature`, `pnpm feature:remove`, …) that writes or removes a whole piece consistently. `pnpm check:generators` proves their output passes the gates.',
    where: 'scripts/gen',
  },
  {
    term: 'Anchor',
    aliases: ['@gen', '@gen anchor'],
    definition:
      'A `// @gen:<name>` comment in a shared file where generators (and people) insert lines, so parallel changes never reorder a shared list.',
    where: 'src/app/features/manifests.ts',
  },
  {
    term: 'Feature tag',
    aliases: ['feature-file', '<!-- feature -->'],
    definition:
      'An HTML comment that marks a doc passage (or a whole doc) as one feature’s, so `pnpm feature:remove` deletes it with the feature and the docs gate skips it when the feature does not ship.',
    where: 'scripts/lib/doc-features.ts',
  },
  {
    term: 'Gate',
    aliases: ['verify', 'check'],
    definition: 'A check a change must pass. `pnpm verify` runs them all; "done" means it is green.',
    where: 'scripts/verify.ts',
  },
  {
    term: 'Deep link',
    aliases: ['link kind', 'defineLink', 'featureLinkPath'],
    definition:
      'A stable link to one thing (`/l/<kind>/<id>`), declared by the owning feature with `defineLink()`; other tabs build one with `featureLinkPath()` without importing the owner.',
    where: 'src/app/deep-links',
  },
  {
    term: 'Feature links',
    aliases: ['featureShips', 'featurePath', 'featureItemPath'],
    definition:
      'How one tab points at another without importing it: `featureShips()` asks whether a tab ships, `featurePath()` and `featureItemPath()` build its paths.',
    where: 'src/app/feature-links.ts',
  },
  {
    term: 'Nav badge',
    aliases: ['badge', 'defineNavBadge'],
    definition: 'A count on a tab in the nav (unread mail), over the page’s own query, declared in the manifest.',
    where: 'src/app/shell/nav-badge.ts',
  },
  {
    term: 'Prefetch',
    definition:
      'What a tab loads before it is opened (on link intent, or when the app is idle), declared in its manifest over the options in its `queries.ts`.',
    where: 'src/app/prefetch',
  },
  {
    term: 'Realtime',
    aliases: ['resource', 'realtime action', 'refetchOn'],
    definition:
      'The server’s change notices (a resource changed: refetch) and the client’s actions (typing, viewing), over one socket owned by the worker.',
    where: 'src/api/worker/realtime-socket.ts',
  },
  {
    term: 'Lab',
    definition: 'The workbench tab for looking into how the assistant behaves (traces, experiments, test suites).',
    where: 'src/features/lab',
    feature: 'lab',
  },
  {
    term: 'Plugin',
    aliases: ['extension'],
    definition:
      'Third-party code installed at run time in a sandbox, adding commands, panels, message actions and settings through a manifest.',
    where: 'src/app/plugins',
  },
  {
    term: 'Tool host',
    aliases: ['tool-host'],
    definition:
      'The process that runs the coding agent’s tools (files, shell) with a protocol and a conformance suite; a Node and a Rust implementation.',
    where: 'packages/tool-host',
  },
  {
    term: 'Hand-off',
    aliases: ['task bank', 'scorecard', 'proof round'],
    definition:
      'Proving the docs are enough: a weaker agent gets a task from the task bank with only the docs, and the scorecard records how it did.',
    where: 'docs/handoff/task-bank.md',
  },
  {
    term: 'Popout',
    aliases: ['popover', 'overlay preset', 'non-intrusive overlay'],
    definition:
      'An overlay that leaves the page usable (help, a quick form, a preview, a menu, AI output), configured by a named preset in `POPOUT_PRESETS`. Popover, Tooltip, HoverCard and Menu are built on it.',
    where: 'packages/ui/src/Popout/presets.ts',
  },
  {
    term: 'Modal',
    aliases: ['blocking modal', 'useModal', 'useAgentModal'],
    definition:
      'An overlay that blocks the page until it is answered, opened with `useModal().open(…)` and queued so only one shows at a time. An agent opens one only through `useAgentModal()`, gated by `CAPABILITIES.overlays.agentRequiredModals`.',
    where: 'packages/ui/src/Modal/presets.ts',
  },
  {
    term: 'SSH machine',
    aliases: ['ssh machine', 'plain SSH', 'machine over SSH'],
    definition:
      'A machine the app reaches over plain SSH from the engine, with nothing of ours installed on it: its host key pinned, its files over SFTP and its commands over exec channels under the one tool host. Not an SSH target, which is a per-project device reached through a paired worker.',
    where: 'server/features/machines/ssh/service.ts',
  },
];
