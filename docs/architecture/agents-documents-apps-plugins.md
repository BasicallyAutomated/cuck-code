# Agents, documents, apps and plugins

The Agents and Documents tabs, the app runtime, and the developer platform with its plugin runtime. Overview: [Architecture](README.md).

<!-- feature: agents -->

## Agents feature

`src/features/agents/` (route `/agents`, one page; `?view=` picks a view): the agent and tools workbench over the
agents API ([api-contract › Agents and tools](../api-contract.md#agents-and-tools)). The backend's side of every piece:
[connect-agent-backends](../recipes/connect-agent-backends.md); removing one for good:
[remove-agent-tools](../recipes/remove-agent-tools.md).

- **Modules:** `AGENT_MODULES` (`modules.ts`: title, icon, group, a lazy panel, its params and commands, each entry
  behind its `CAPABILITIES.agents` switch), placed by `config/workbench.ts`: runs and spaces stay on this page,
  the rest live in the Lab by default, and the page links to them. Each view is its own chunk with its own StateView; its
  dialogs and detail sheets are lazy too. Detail sheets are URL overlays (`?run=`, `?space=`, `?knowledge=`,
  `?connector=`), and `?new` opens a view's "new" dialog (the palette's commands link to it).
- **Visuals:** only library parts (`ItemCard`, `RunCard`, `StepList`, `MemoryList`, `FileStatusList`,
  `ToolPermissionList`, `FormDialog`); the feature holds queries (`queries.ts`), mutations (`use-agents.ts`: the answer
  written into the cache, a toast on failure), status mapping (`status.ts`) and wiring. Its CSS is layout only.
- **Live work:** unfinished runs, indexing documents and connectors waiting for sign-in are followed by polling
  their query (`LIVE_POLL_MS`); a finished run arrives as a notification from the server.
- **Settings:** Personalization (custom instructions), Memory (Projects & data: the memory switch, a count of notes
  and a link to the Memory module, where every note is listed and edited;
  `src/features/agents/settings/MemorySection.tsx`) and Import (a
  ChatGPT or Claude export, parsed in `src/features/agents/import/import.worker.ts`, previewed, sent in batches) are
  `settingsSections` of the manifest.
- **Spaces, not projects:** "projects as context" (instructions and files shared by a set of conversations) is called
  a **space** throughout (contract, copy, code), because the coding workspace has projects of its own (code, files,
  terminals) and a team's projects are a different thing again; one word per concept keeps both removable apart.
- **Shared with the chat:** the composer's tools menu, "/" prompts, the assistant picker, temporary chats and the
  context meter are the chat's own switches (`chat.contextTools` …) over the same API, so they work without this tab;
  `pnpm feature:remove agents` keeps the API while the chat calls it.

<!-- /feature -->

## Apps

Small apps people and the assistant make inside the product, like artifacts. The template ships the framework, in
four layers; the rules are [11 Apps](../design-bible/11-apps.md).

- **Contract** (`src/api/contract`, shared, not a tab's): `app-document.ts` (the `AppDocument`, its block types and
  `APP_BLOCK_SPECS`, the one table every other layer derives a block's shape from), `app-expression.ts` (the closed
  arithmetic of calculations, parsed and evaluated over numbers, never `eval`), `app-validate.ts`
  (`validateAppDocument`, `validateAppRecord`: precise paths and messages the model can repair from) and
  `app-tools.ts` (the JSON Schema and the `create_app` / `update_app` tools, `checkAppToolInput` for the repair
  loop). The hosting API is `apps.ts`; the chat's `app` part is in `messages.ts`.
- **UI library** (`packages/ui/src/Apps`): `AppView` renders a document through the block registry (`APP_BLOCKS`: one library
  component per block type, a team may pass its own), owns the variables and gives blocks the runtime
  (`useAppRuntime()`: records, actions, `evaluate`). The builder (`AppBuilder`) is made of parts (`AppOutline`,
  `AppPropertiesPanel` derived from the spec, `AppDataPanel`, `AppJsonEditor`, `AppIssueList`) over `useAppHistory`.
  `AppCodeFrame` runs a code app in its sandbox and validates the bridge. Nothing here fetches.
- **Glue** (`src/app/apps`, shared behaviour, because the Apps tab and the chat both run apps): the app's queries
  (keys under `app-runtime`), `useAppData` (records, record actions, images through the media proxy, for AppView),
  the bridge handlers over the apps API, and `HostedApp`, which puts them together and reads `apps.code` (the code
  sandbox is its own lazy chunk, absent from builds with the switch off).
- **Mock** (`src/api/worker/mock/apps.ts` over `src/api/worker/mock/app-store.ts`): access, versions, quotas,
  sharing and the bridge's permissions, as a server must (the Apps tab's API test proves it); the chat's app
  replies play the tool loop for real (`src/api/worker/mock/app-replies.ts`).

- **In the chat** (`apps.inChat`): the one chat's reply flow draws `ReplyApps` (an `AppCard` per `app` part) through
  the Chat tab's canvas (`SessionChatHost.canvas`, `src/features/chat/canvas/session-canvas-views.tsx`) and the canvas opens
  the app beside the chat ([Chat canvas](chat-composer-and-modes.md#chat-canvas)).
- **Removing the tab** (`pnpm feature:remove apps`) keeps the apps API and the `apps` capability group while the chat
  uses them: `scripts/gen/remove-feature.ts` keeps any API other code calls and any capability group other code
  reads, and says who. To remove apps for good: the tab, then `ReplyApps.tsx` and `AppPanel.tsx` with their lines in
  the chat canvas and `session-canvas-views.tsx`, `src/api/worker/mock/app-replies.ts` and its line in
  `mock-backend.ts`, `src/mocks/app-replies.mock.ts`, `src/app/apps/`, the `apps` reads in `config/csp.ts`, the
  `app` part, the apps API's four fragments and `src/api/contract/app-*.ts`, `packages/ui/src/Apps` and `AppCard`
  (`pnpm component:remove` each), `CANVAS_APP_PARAM`, the `chat.apps` and `ui.apps` copy, the tests named above,
  then the `apps` group (`pnpm contract:openapi`).

## Developer platform and plugins

What lets the outside world build on the app (Wave 6C). The backend owns serving the public API, issuing and
checking keys and tokens, tenancy, rate limits and webhook delivery (each tab's backend checklist: below); the
template owns the contract, the screens and the plugin runtime.

- **Shared vocabulary** (`src/api/contract`, not a tab's): the API scopes (`scopes.ts`), the versioned event catalog
  (`events.ts`: `EVENT_CATALOG`, one typed payload and example per type, shared by webhooks and plugins), and the
  plugin manifest with its validator (`plugin-manifest.ts`, `plugin-validate.ts`). Their words are the `platform` copy
  module, turned into the library's shapes by `src/app/platform/vocabulary.ts` (ScopeList groups, CheckboxGroup
  options), so a scope or an event reads the same on every screen.
- **The plugin runtime** (`src/app/plugins`, capability `plugins.runtime`): the **extension-point registry**
  (`extensions.ts`: `deriveExtensions` turns loaded manifests into commands, panels, message actions, settings sections
  and tools — the public twin of the feature manifests), the installed plugins' queries, a small store (dev plugins,
  the open panel, running plugins' connections, the composer and conversation the chat registers), and the
  **plugin host** (`PluginHost.tsx`, mounted by the shell's essentials as its own lazy chunk): a hidden `PluginFrame`
  per plugin something asked to run, the open side panel (a non-modal Sheet), and catalog events forwarded to the
  plugins that listen. The palette (`src/app/shell/command-palette/plugin-commands.ts`), the settings dialog
  (`PluginSettingsSections.tsx`) and the chat (`src/features/chat/plugins.ts`: More-menu actions, the composer target)
  read the registry; each picks its hook at module scope from the switch, so with plugins off none of it ships.
- **The sandbox** (`packages/ui/src/Sandbox/SandboxFrame`): the apps sandbox's frame, lifecycle and source checks, shared by
  `AppCodeFrame` (the code-app bridge) and `PluginFrame` (`packages/ui/src/Plugins/PluginFrame`: the plugin runtime script,
  the plugin bridge in `protocol.ts` — every request checked against the manifest's permissions before a handler runs,
  every invocation checked against its contributions and stripped of what the plugin may not read). Plugins run where
  code apps run: `srcdoc` on the dev server and in tests, the user-content origin (`APPS_ORIGIN`) in production builds;
  without one, plugins are listed but contribute nothing (`PLUGINS_RUN`).
- **Security proofs:** `packages/ui/src/Plugins/PluginFrame/PluginFrame.browser.test.tsx` (permissions, no reach into the page
  or its tokens, forged messages, declared invocations) and `protocol.test.ts`.

<!-- feature: developers -->

- **The Developers tab** (`src/features/developers/`, route `developers`, one view per switch: `?view=keys`, `oauth`,
  `webhooks`, `reference`, `events`): API keys and OAuth apps (secrets shown once in a `SecretDialog`), webhooks with
  their delivery log (`?webhook=`: `HttpExchange`, redeliver), the API reference read from `docs/openapi.json`
  (`reference/openapi-docs.ts`, loaded in the view's own chunk; `?endpoint=`) and the event catalog.

<!-- /feature -->

<!-- feature: integrations -->

- **Backend checklist:** [publish-an-integration](../recipes/publish-an-integration.md).
- **The Integrations tab** (`src/features/integrations/`, route `integrations`, `?view=directory` and `plugins`): the
  directory (`FilterBar`, `ItemCard`s, install through `ConsentDialog` with `ConfigFields`, details in a Sheet,
  `?integration=`) and the installed plugins (on/off, permissions, uninstall; the dev-mode loader in dev builds).
  Removing the tab keeps the plugin endpoints while `CAPABILITIES.plugins.runtime` reads them.

<!-- /feature -->
