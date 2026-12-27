# Remove agent tools for good

Each agent and tools piece is a switch in `config/capabilities.ts`: set it to `false` and its UI, requests and code
leave every build. To delete a piece's code as well, follow its row, then let the compiler point at the leftovers
(`pnpm typecheck`) and run `pnpm contract:openapi` when you removed endpoints. The whole Agents tab goes with
`pnpm feature:remove agents` (its API stays while the chat still calls it).

<!-- feature: agents -->

## The agents feature's modules and sections (`CAPABILITIES.agents`)

To take a module out of the build without deleting it, place it `'off'` instead: `pnpm workbench:place <module> off`
([Move a module](add-a-workbench-module.md#move-a-module)). "The entries" below are its `AGENT_MODULES` entry and its line
in `config/workbench.ts`.

| Switch            | Delete                                                                                                                                                                                                                  |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `runs`            | `src/features/agents/views/RunsView.tsx`, `RunSheet.tsx`, `NewRunDialog.tsx`, `run-actions.ts`, its entry in `AGENT_MODULES` and its line in `config/workbench.ts`, the `agents.newRun` command, the `agents.runs` copy |
| `assistants`      | `AssistantsView.tsx`, `AssistantDialog.tsx`, the entries and the `agents.assistants` copy                                                                                                                               |
| `spaces`          | `SpacesView.tsx`, `SpaceSheet.tsx`, the entries and the `agents.spaces` copy                                                                                                                                            |
| `knowledge`       | `KnowledgeView.tsx`, `KnowledgeSheet.tsx`, the entries and the `agents.knowledge` copy                                                                                                                                  |
| `prompts`         | `PromptsView.tsx`, `PromptDialog.tsx`, the entries and the `agents.prompts` copy                                                                                                                                        |
| `memory`          | `MemoryView.tsx`, `src/features/agents/settings/MemorySection.tsx` and its `settingsSections` entry, the entries, the `agents.memory` command and copy                                                                  |
| `connectors`      | `ConnectorsView.tsx`, `ConnectorSheet.tsx`, `ConnectorDialog.tsx`, `connector-actions.ts`, the entries, the `agents.addConnector` command and the `agents.connectors` copy                                              |
| `tools`           | `ToolsView.tsx`, `tool-permission.ts` (once connectors are gone too), the entries and the `agents.tools` copy                                                                                                           |
| `personalization` | `src/features/agents/settings/PersonalizationSection.tsx`, its `settingsSections` entry in `src/features/agents/feature.ts`, the `agents.personalization` copy                                                          |
| `import`          | `src/features/agents/settings/ImportSection.tsx`, `src/features/agents/import/` (with its worker budget line in `config/budgets.ts`), its `settingsSections` entry, the `agents.import` copy                            |

Then the views' tests in `tests/unit/features/agents/` and their parts of `tests/e2e/shell/agents.spec.ts`, and,
when nothing calls them any more, the endpoints in `src/api/contract/agents.ts` with their schemas, mock handlers and
variants.

<!-- /feature -->

## The chat's agent controls (`CAPABILITIES.chat`)

| Switch            | Delete                                                                                                                                                                                         |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `temporary`       | the toggle and banner in `src/features/chat/agent/` and their hook points in `NewChatView.tsx` and `ConversationView.tsx`; `temporary` in `CreateConversationRequest`                          |
| `assistantPicker` | the picker in `src/features/chat/agent/use-new-chat-agent.tsx`; `assistantId` in `CreateConversationRequest`                                                                                   |
| `promptInsert`    | `src/app/chat-surface/composer/slash-menu.tsx` keeps the commands and drops the prompt rows (it reads the switch)                                                                              |
| `contextTools`    | the tool rows in `src/features/chat/composer/ComposerOptions.tsx` (the composer's options menu), `context-patch.ts`; the conversation context endpoints when nothing else uses them            |
| `usage`           | the context meter in the options menu's header (`ComposerOptions.tsx`); `usage` in `Conversation` and `Message` with their schemas and `src/api/worker/mock/agent-replies.ts`'s usage estimate |

<!-- feature: lab -->

## The Lab's Compare module (`CAPABILITIES.lab`)

`compare`: `src/features/lab/CompareView.tsx`, `use-compare.ts`, its `LAB_MODULES` entry and its line in
`config/workbench.ts`, the `lab.compare` copy and its tests, then the `lab` group's `compare` switch.

<!-- /feature -->

## Tests to add

None: the removed pieces' tests go with them. Keep every off-state test that still applies.

**Done when:** `pnpm verify` is green.
