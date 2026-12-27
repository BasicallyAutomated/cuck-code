# Run `/init` on a project, and read what it proposes

`/init` (cuck alias `/firstdate`) reads a project and proposes its knowledge base. It writes nothing by itself: each
proposed item is accepted, edited or dropped before it goes into the project. The runtime half is
`packages/agent-runtime/src/init/` (`planInit`); the Code tab's Knowledge tab shows the result.

## What it proposes

| Item                                                                | Where it goes                                                   | Depth                 |
| ------------------------------------------------------------------- | --------------------------------------------------------------- | --------------------- |
| Architecture brief                                                  | `<data folder>/knowledge/brief.md`                              | quick, standard, deep |
| Module map, glossary, commands, onboarding page                     | `<data folder>/knowledge/*.md`                                  | standard, deep        |
| Project instructions                                                | AGENTS.md, only when the project has no instruction file at all | standard, deep        |
| Instructions for a large module with none (read by the lazy loader) | `<module>/AGENTS.md`                                            | deep                  |
| Invariants (generated files are not edited by hand)                 | proposals for the invariants registry                           | standard, deep        |

Deep mode also lists one explorer subagent per module for the caller to start.

A module's own instruction file (a nested CLAUDE.md or AGENTS.md, or one `--deep` wrote) is not turned into a tripwire:
the runtime loads the whole file, read live, the first time a session's work enters its folder
(`packages/agent-runtime/src/tools/instructions/lazy.ts`).

## What it never does

- It keeps every existing CLAUDE.md, AGENTS.md and rules file byte-identical. No item targets one.
- It does not overwrite a file in `<data folder>/knowledge/` that it did not write.
- It never lists or reads a path the secret scan rules out (`.env`, keys, credentials) or the project blocks.
- It proves commands by running each once in a sandbox with no network. Only an exit code of 0 is a proven command,
  and the definition of done is drawn from those. A dev server is found but never run.

## `/init --refresh`

A refresh compares what it would write now with what it wrote last time (the manifest of content hashes) and proposes
only the differences:

- unchanged files are not proposed;
- a file you edited since is proposed as a `conflict` to review, never applied by itself;
- a deleted file is proposed again.

## In the terminal

The CLI's `/init` (cuck `/firstdate`) runs the same pipeline on the folder its tools run in
(`packages/cli/src/features/init.ts`):

```text
/init [quick|standard|deep] [--refresh] [--no-run]   propose (nothing is written)
/init show <n…>                                       read an item
/init drop <n…>   /init keep <n…>                     decide (a conflict starts dropped)
/init edit <n>                                        write the item to a draft file; edit and save it there
/init apply                                           write what is kept, your drafts as your edits
/init cancel                                          drop the proposal
```

Each command `/init` finds runs like one of the agent's: it asks first (plan mode runs none, the deny list holds), and
one nobody allowed is listed as not proven. `--no-run` runs none and says so. `/init apply` is the person's consent for
exactly those writes, so it writes in any permission mode; the knowledge store still refuses an instruction file, a
file `/init` did not write and a file edited since.

## Wiring it in a host

`planInit({ source, runner, depth, projectName, now, blocked, previousManifest }, signal)` takes a `RepoSource` (the
tool host's files in the sandbox: `toolHostSource(host)`) and a `CommandRunner` (the tool host's `cmd.run`). The host
applies the accepted items and stores `proposal.manifest` for the next refresh.

## Backend checklist

The reference server does this in server/features/knowledge; a backend of its own keeps the same rules:

- **The person's half of a plan.** `GET /v1/code/sessions/:sessionId/plan` and `POST /v1/code/sessions/:sessionId/plan/actions`
  answer only the session's owner. Approving is refused unless the critic's last word on that version was clean, and
  records who approved. An edit is a new version, critiqued like the model's and never approved by the edit itself. A
  comment names a section the plan has. Plans stay in `<data folder>/plans/`, one Markdown file per plan, every version kept.
- **The rules.** `GET /v1/code/projects/:projectId/knowledge` (anyone who may read the project) lists the invariants
  and tripwires with the modules whose brief is stale; `POST /v1/code/projects/:projectId/knowledge/decision` accepts
  or removes one. Only accepted ones reach a turn. The harness's own files and the files `/init` wrote never make a
  brief stale.
- **`/init`.** `POST /v1/code/projects/:projectId/init` proposes in the project's sandbox and writes nothing; the
  proposal is kept for the person who asked, on that project, for half an hour. `POST /v1/code/projects/:projectId/init/apply`
  writes what was accepted or edited and nothing that was dropped, never an instruction file and never over a person's
  edit, and uses the proposal up.
- **One host for the harness.** Plans, the knowledge and `/init` go through a tool host of their own on the project
  (its permission mode set apart), never the turn's, so saving a plan in plan mode or an approval never waits on the
  session's prompts.

## Tests to add

- A new proposed item: a case in `tests/unit/agent-runtime/init/init.test.ts` that the item is proposed at the depths
  it belongs to, that it never targets an existing instruction file, and that a refresh proposes it only when it changed.
- A new secret path rule: a case that the path is neither listed nor read.

- A new plan or knowledge endpoint rule: a case in server/features/knowledge and a mutant in
  `scripts/verify/plan-mode-server-mutants.ts` that the case catches.

**Done when:** `node scripts/verify/plan-mode.ts --server --mutants` and `pnpm verify` are green.
