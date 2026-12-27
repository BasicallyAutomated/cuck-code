# Add a tool (to the coding agent's tool host)

A tool is one operation the coding agent (or the Code tab) asks a tool host to run where the code lives: `fs.glob`,
`git.commit`, `test.run`. Every host speaks the same protocol (v1), enforces the same security model and passes the
same conformance suite, so a new tool is added to the protocol once and then to each host. Background:
[coding architecture](../coding-architecture.md) (protocol reference, security model).

## Steps

1. **Name it and give it a category.** Add the name to `TOOL_NAMES` and its category to `TOOL_CATEGORIES` in
   `packages/tool-host/src/protocol/tools.ts`: `read` tools never ask, `edit` tools follow the edit rules of the
   mode, `execute` and `vcs` tools ask in `ask` mode. The category is what the permission gate decides on, so pick
   the one that describes what the tool can change.
2. **Type it.** Its input and output interfaces next to the others, and its row in `ToolSignatures`. Inputs are
   plain JSON; paths are root-relative strings (the host confines them); anything with a size gets a limit in
   `DEFAULT_LIMITS` (`packages/tool-host/src/protocol/limits.ts`).
3. **Validate it.** Its entry in the validator table of `packages/tool-host/src/protocol/validate.ts`: unknown
   fields refused, strings and arrays bounded (`MAX_FIELD_LENGTH`, `MAX_PATH_LENGTH`). `validateInput` is the only
   way an input reaches a backend.
4. **Bump the minor version.** `TOOL_PROTOCOL_VERSION` in `packages/tool-host/src/protocol/version.ts`: a new tool
   is an addition (minor); hosts announce what they support in `hello.tools`, so a client checks before it calls.
5. **Implement it in every host:** the generic dispatch (`packages/tool-host/src/host/dispatch.ts`, where paths are
   confined and the gate asks), the in-memory host's backend (`packages/tool-host/src/memory`, the mock sandbox),
   the Node host (`packages/tool-host/src/node`) and the Rust host (`src-tauri/tool-host/src`). A host that cannot
   offer it answers `unsupported`.
6. **Prove it.** Cases in the conformance suite (`packages/tool-host/conformance/suite.ts`): its happy path, a path
   outside the root, a protected path, the mode that refuses it, its limit, and its audit entry. `pnpm test` runs the
   suite for the in-memory and Node hosts; `pnpm conformance:rust` for the Rust one.
7. **Use it.** The server's agent loop gets it as a tool of the toolset it belongs to (`CodeToolset`); a client-hosted
   session receives it as a `tool.request` and runs it unchanged. If the Code tab should use it directly, add a
   method to `CodeWorkspaceBackend` (`packages/ui/src/adapters/transport.ts`) with its server implementation (an
   endpoint: [add an endpoint](add-an-endpoint.md)) and its local one (`src/app/code/local/local-workspace.ts`, a
   tool call). If the agent's use of it needs a card of its own, add an agent part kind and its renderer
   ([coding architecture › Rendering parts](../coding-architecture.md#rendering-parts)).
8. **Document it:** its row in the protocol reference's tool table (docs/coding-architecture.md).

## Tests to add

- The conformance cases (step 6); a validator case per refused input in `packages/tool-host/test/parsers.test.ts`.
- A mock-agent scenario that uses it, when the agent does (`src/mocks/code/script.ts`), with a test in
  `tests/unit/code/api.test.ts`.

**Done when:** `pnpm verify` is green, and `pnpm conformance:rust` passes.
