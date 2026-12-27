# Add a chat harness

A chat harness is another agent program a chat can run on (OpenCode, Codex), beside this app's own agent and Claude
Code. The contract is `src/api/contract/chat-harnesses.ts` (read its header first); the server half is
`server/features/chat-harnesses/registry.ts`. Nothing in the menus, the Convert harness dialog, the model menu,
Settings › Harnesses or the import form names a harness: they read the server's one list. The architecture is
[the outside engines](../backend/outside-engines.md#chat-harnesses-one-list-convert-harness-opencode-codex).

## Steps

1. Its id: in `CHAT_HARNESS_IDS` and `REGISTERED_CHAT_HARNESS_IDS` (`codex` is there already), and in the sessions
   migration's check on `agent_sessions.harness` and `engine_harness_sessions.harness`.
2. Its sign-in, declared as `ChatHarnessSignInMethod`s: `api-key` with the vendors whose key accounts it runs on, or
   `terminal` with an account kind of its own (one entry in `AI_ACCOUNT_KINDS`, its own folder per account) and the
   vendor whose sign-in page it opens (its name in `aiAccounts.harnesses.providers`, and one line in the providers list of `src/app/ai-accounts/claude/sign-in-api.ts`).
3. Its runtime: one `ChatHarnessRuntime` (`describe`, `accountFor`, `startTurn`, and `signInTerminal` for a terminal
   sign-in: run its CLI's own sign-in in the account's folder and read its link and stage, as
   `server/features/accounts/claude-terminal.ts` does), registered with `registerChatHarness` from
   `server/features/chat-harnesses/module.ts`. Its turn runs through `startEngineRun` with an adapter of its own
   (`ExternalEnginePort`), keeps its conversation per account in `engine_harness_sessions`, and reads the handoff
   with its own seen mark (OpenCode's: `server/features/chat-harnesses/opencode/`).
4. Its import source, when it keeps projects on this machine: one `HarnessImportProvider` registered with
   `registerHarnessImport` (its projects, each project's folder, its chats, instruction files and config as a
   transfer bundle of format v1) and its id in `HARNESS_IMPORT_SOURCE_IDS`. Import › Import from other harness lists
   it from the server's list: no dialog change.
5. Its name before the list loads: `code.agent.harness.names.<id>` in en (`src/copy/en/code.manifest.ts`: the menus
   are shared with the Chat tab, so their words load at start-up), es and pt.

## Tests to add

- Its runtime and its turn through the real server with a stand-in binary
  (`server/features/chat-harnesses/verify-opencode-harness.test.ts` is the pattern: listed available, a converted
  chat's turn as its account, refused without one), each check with a mutant it catches.
- Its import provider on a storage fixture of its own, the bundle accepted by `parseBundleFiles` and a changed byte
  refused (`server/features/chat-harnesses/opencode/import.test.ts`).
- Its mock entry in `src/mocks/chat-harnesses.mock.ts`, so the menus' tests
  (`src/app/code/harness/HarnessMenu.test.tsx`) and the walk (`tests/e2e/shell/code.harness.spec.ts`) see
  it.

**Done when:** `pnpm server:test server/features/chat-harnesses` and the harness menu tests pass, the walk shows it in
the Harness menu and Convert harness, and `pnpm verify` is green.
