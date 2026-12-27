# Skills, hooks and the tool library

A code project's extensions, the Claude Code parity pieces of ledger lines A5.1 (slash commands and skills), A5.2
(hooks) and A5.6 (promoting agent-written tools). Each is a runtime half in `packages/agent-runtime` that knows
nothing of the server, and a server half that stores it, decides who may change it, and hands the runtime its port.

The Code tab shows all three in one lazy side-bar panel, **Extensions** (`src/features/code/views/extensions/`). <!-- feature: code -->

| Part         | Runtime                                            | Server                              | Proof                                                            |
| ------------ | -------------------------------------------------- | ----------------------------------- | ---------------------------------------------------------------- |
| Skills       | `packages/agent-runtime/src/skills/`               | `server/features/skills/`           | `server/features/skills/extensions-local.test.ts` (the engine)   |
| Hooks        | `packages/agent-runtime/src/hooks/`, the loop      | `server/features/hooks/`            | `scripts/verify/hooks.ts` (a real sandbox; 2 mutants, 1 control) |
| Tool library | `packages/agent-runtime/src/tools/written/` (A2.9) | `server/features/tools/library*.ts` | `scripts/verify/tool-promotion.ts` (a real sandbox; 2 mutants)   |

The session wiring is one file, `server/features/tools/extensions.ts`, read by `runtimeFor` in
`server/features/sessions/service.ts`: `ports.hooks`, the runtime's `skills` option, and the library's tools beside the
written ones.

## Skills (A5.1)

A skill is the [Agent Skills](https://agentskills.io) format: a `SKILL.md` with front matter (`name`, `description`,
`argument-hint`, `allowed-tools`, `disable-model-invocation`, `user-invocable`) and Markdown instructions.
`parseSkillMd` reads only the keys the format defines and reports the rest; `formatSkillMd` writes one back.

**Three levels.** `project` (written by whoever manages the project), `org` (`org.manage`, in a project of the CURRENT
organisation) and `personal` (the person's own, in every project they open). The rights are one port,
`server/features/skills/rights.ts`, shared with hooks and the tool library. In the app every level is the one
person's, and the query names the project's (hidden) organisation as well: another organisation's skill is never listed,
loaded or run.

**Two ways to run one, as in Claude Code:**

- `/name args` at the start of a prompt (`expandSlash`): the skill's instructions follow the person's words in the
  opening message, with `$ARGUMENTS` and `$1`…`$9` filled. A `/word` that names no skill is left as typed: the
  client's own commands (`/model`) never reach the runtime.
- By description: the starting context lists each skill the model may choose (`skillListing`, one `instructions`
  section), and `use_skill` loads one. A `disable-model-invocation` skill is a person's command only.

**Precedence.** Like Claude Code (managed > personal > project), the organisation's skill wins a name clash, then the
person's, then the project's. The list endpoint marks the ones replaced (`shadowed`).

`allowed-tools` is shown and kept; it never widens what a session may do. Every tool a skill asks for is still gated.

**Built-in skills** (`skills/builtin.ts`, A5.62). A tool folder may bring the procedure for its own tools
(`ToolSet.builtinSkills`): offered exactly when the set is, listed after the library's at level `built-in` (its
description is its pointer), loaded by `use_skill`, and run by `/name` or by its `trigger`, a plain request read from a
person's prompt (never a subagent's brief; `skills/trigger.ts`). One marked `rootOnly` is neither listed nor loaded
in a subagent's session. A library skill of the same name replaces it everywhere. The first is `parent-by-request` (`subagents/parent-protocol.ts`), which the `agents` folder brings when
the host lets a parent name a worker model; a Claude Code run lent those tools gets its pointer in
`--append-system-prompt` and a line to load it after a matching request or a `/parent-by-request` (reworded, so
Claude Code never takes it for its own command; `server/features/sessions/claude-parent.ts`).

## Hooks (A5.2)

A hook is a command at one of five events: `PreToolUse`, `PostToolUse`, `Stop`, `SessionStart`, `UserPromptSubmit`
(the contract is `packages/agent-runtime/src/contract/hooks.ts`, lane cc27). The protocol is Claude Code's, so its
hooks work unchanged:

- stdin is one JSON object (`hook_event_name`, `session_id`, `tool_name`, `tool_input`, `tool_response`, `prompt`,
  `source`, `last_assistant_message`);
- exit 2 blocks with stderr as the reason; exit 0 is no opinion unless stdout is a JSON verdict (ours, or Claude
  Code's `decision`, `hookSpecificOutput.permissionDecision`, `additionalContext`, `updatedInput`, `continue: false`);
- any other exit, a crash or a timeout is no opinion and is recorded; a `required` PreToolUse hook then refuses the
  call (it fails closed).

**Where the loop runs them** (`packages/agent-runtime/src/hooks/stage.ts`): `hookedRunTool` around every tool call (deny refuses with the
hook's reason, ask puts the call before the person, allow skips the gate's own question but never the mode's ceiling
or a deny rule, `updatedInput` replaces the input the gate then checks; PostToolUse may block or add context),
`promptStage` before a prompt reaches the model (SessionStart on a session's first turn, UserPromptSubmit may block the
turn), and `stopStage` when the model ends a turn (a block sends it back, at most three times a turn). A hook's words
reach a model only inside the untrusted envelope.

**Never on the server.** The runner (`packages/agent-runtime/src/hooks/runner.ts`) is handed a `HookSandbox` that says where it is; it
refuses anything but `sandbox` or `leased` before a command starts. The server's port
(`server/features/hooks/port.ts`) answers `sandbox` for a project on the Docker runner, whose execution is the project's
sandbox; otherwise the app runs hooks where the agent's commands run: the local sandbox by default (`sandbox`), or directly
with `LOCAL_SANDBOX=off` (`leased`: the person's own machine). Outside MCP servers start the same way in local mode
(`server/features/mcp-servers/access.ts`), with their credentials and OAuth sign-in given only to them
([devices and credentials](devices-and-credentials.md#mcp-credentials-and-sign-in-d9-d10)).

**An imported hook stays off until reviewed.** `importCodeHooks` reads a Claude Code `hooks` block into hooks that are
off and have no review. The table itself refuses `enabled` without a review of the CURRENT command
(`reviewed_command_sha256 = command_sha256`), so no write path can switch one on. `reviewCodeHook` names the SHA-256 of
the command the reviewer read and is refused if it changed. A hook made here is reviewed by its maker; editing the
command makes the editor its reviewer. Sessions run only enabled hooks; every run lands in `code_hook_runs`.

## The tool library (A5.6)

A tool an agent wrote for itself (`write_tool`, A2.9) lives in the process's registry for its session only. The
library keeps one after a person reviewed it:

- `getToolLibrary` lists the project's sessions' written tools as candidates, each with its script's SHA-256, and every
  kept version (the project's and its organisation's);
- `promoteWrittenTool` names the scope, the SHA-256 of the script the reviewer read (409 when the tool changed since)
  and what they checked. A built-in tool's name is refused. The project's library needs the right to manage the
  project; the organisation's, `org.manage`;
- every promotion is a new VERSION row, the script stored exactly as reviewed.

Sessions are offered the newest version of each name (the organisation's wins a clash), loaded before the first
model call (`libraryToolsFor(...).prime`, awaited in the starting context's step). A library tool keeps the written
tools' boundary: its script goes to the session's tool host as one host-gated `cmd.run` that writes it to the sandbox's
own `/tmp` and runs it there, and before that the host must announce itself as the code sandbox. An in-process host
refuses and nothing starts.

## Limits and gaps

- The written-tool registry is in memory: a session's candidates are gone after a server restart (kept versions are
  not).
- `allowed-tools` is not a grant; Claude Code's pre-approval is deliberately not copied.
- Claude Code's matchers are regular expressions; ours are tool names, folders and `*` joined by `|`. An imported
  matcher that is neither cannot be switched on until it is edited.
- Hooks of other Claude Code events (`PreCompact`, `SubagentStop`, …) are skipped on import and named.
