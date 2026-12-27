# Add a language (highlighting) and a language server (diagnostics, hover, go to definition)

Two halves. The editor's **language** is client-side: a grammar for highlighting, loaded in its own chunk the first
time a file needs it. The **language server** runs on the backend, next to the project's files, behind a proxy the
app talks to over the realtime connection (`CAPABILITIES.code.languageServer`). The contract is final; the mock
(`src/api/worker/mock/code-workspace.ts`) is its reference implementation.

## Steps: a language for the editor

1. **Register it at startup:** `registerCodeLanguage({ id, label, extensions, filenames, aliases, load })`
   (`packages/ui/src/Code/languages.ts`). `load` is a dynamic import of its CodeMirror support, so the grammar is its own lazy
   chunk; `label` is catalog copy. `languageForPath()` then finds it by file name, then extension.
2. **Budget its chunk** in `config/budgets.ts` (a grammar's load counts the CodeMirror core it imports: read the
   comment above the grammar rows), and add a sample to the gallery's editor section so its colours are checked.

## Steps: the backend's language-server proxy (backend checklist)

1. **Run the servers in the sandbox,** one per language the project uses (TypeScript's tsserver or
   typescript-language-server, pyright, rust-analyzer, gopls…), rooted at the project folder, with the sandbox's
   limits (memory, CPU, no network). Start them on the first `code.lsp.open` of a project and stop them when its
   last document closes or after an idle timeout.
2. **Keep documents in sync** from the client's realtime actions (`CodeRealtimeAction` in
   `src/api/contract/realtime.ts`): `code.lsp.open` (path, version 1, the whole text), `code.lsp.change` (an
   increasing `version`, the whole text; the client debounces typing), `code.lsp.close`. Map them to
   the LSP's `textDocument/didOpen`, `didChange` (full sync) and `didClose`. Ignore a change older than the version
   you hold.
3. **Answer requests:** `code.lsp.request` (`requestId`, `method`: `hover` | `completion` | `definition`, `path`,
   a 0-based `position`) with exactly one `code.lsp.response` event carrying the same `requestId` and either a
   `CodeLspResult` (`kind` matching the method) or an `error`. Answer within a few seconds: the Code tab waits 5 s,
   then shows nothing.
4. **Push diagnostics** as `code.diagnostics` (`projectId`, `path`, the file's whole new list; empty when none are
   left) whenever a server publishes them, and serve `getCodeDiagnostics` (every file with diagnostics, or one
   `path`) for a client that opens the project. Positions are 0-based lines and UTF-16 characters, as in the LSP.
5. **Scope every message to the user's project:** check the session may read `projectId` before forwarding anything,
   and never forward a server's request back to the client (workspace edits, commands): the proxy answers those
   itself or refuses them.
6. **Turn it off** for a build without it: `CAPABILITIES.code.languageServer = false` — no diagnostics request and no
   `code.lsp.*` action is ever sent, and the Code tab shows no Problems panel.

## Tests to add

- A grammar: its `registerCodeLanguage` call in `packages/ui/src/Code/languages.test.ts` (found by extension and name).
- The proxy: the server's answers against the shapes the mock's tests use (`tests/unit/code/api.test.ts`), and
  `pnpm check:backend` against staging.

**Done when:** `pnpm verify` is green.
