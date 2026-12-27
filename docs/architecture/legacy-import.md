# Legacy project import

Bringing in projects that already exist (DESIGN.md § Legacy project import; ledger A2d). The server half is
`server/features/imports`; the contract is `src/api/contract/imports.ts` and `imports-report.ts`. The module runs in the
local app (it is in the engine's module list, L.7): one person, one machine, SQLite, no organisations. Sources: a zip,
an uploaded folder, a git URL, a folder under `IMPORT_SERVER_ROOTS` on this machine, a paired machine's folder
(`worker-source.ts`, through a Direct lease on that machine) and a Network Drive folder staged by the linked AutoHUB
(below). Code that still names a tenant or an organisation is the server-era shape: with one person the organisation
is absent.

## The job

One durable job, `imports.run`, imports one project or several (bulk). Each project is an item that records its phase,
so a restarted server resumes the item at the phase it was in. A run claims an item through its heartbeat, so a second
run never imports beside the first.

| Phase       | What happens                                                                                                            | Where                   |
| ----------- | ----------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| `fetching`  | The source's files reach a work folder: uploads, a safe unzip, a pinned git clone, a path on this machine read in place | `sources.ts`, `zip.ts`  |
| `staging`   | `.gitignore` and the default list, the budget, the storage limit, the copy (links never followed)                       | `stage.ts`, `runner.ts` |
| `secrets`   | The secret scan; what it finds moves into the project's secret store                                                    | `secrets.ts`            |
| `history`   | A project with no `.git` gets one "Imported" commit through the git service                                             | `history.ts`            |
| `inventory` | What the project is, read from its files with no AI                                                                     | `inventory.ts`          |
| `analysis`  | `/init`'s plan, then the analysis subagents, then the report                                                            | `analysis/`, `report/`  |

`pipeline.ts` runs the four phases after the copy. Each one records its phase before it starts and is safe to run again.

## Blocks first

The importer chooses what the projects are kept from **before any AI runs** (DESIGN.md § Legacy project import, step 2):
AI vendors, web search, domains and package registries. The Import screen asks for them in its blocks step, under the
projects; one choice goes with every project of the import, as `blocks` on each project of the request (the project
blocks' own grammar, `isGovernanceBlockValue`, checked on the form and again by the HTTP schema).

- The request keeps the choice on the project's item (`blocks.ts` `chosenBlocks`).
- The job saves it as the project's own blocks before it fetches a single file (`saveChosenBlocks`, through the
  governance API's `saveBlocks`): added to whatever the project has, by the importer, and only once
  (`blocks_saved_at`), so a resumed job never adds back a block someone has removed on the Data trail since.
- From then on every surface asks the project's blocks as for any other project: the analysis' model port, the
  sandbox's egress proxy, the web tools, a live session. A re-import keeps the project's blocks as they are.
- A server without the governance tables cannot keep a block: the chosen blocks stay pending and the analysis is off
  rather than read the project without them.

The item carries `blocks` back, and the import card names them.

## The secret scan comes first

Nothing after the copy may hold a value: not the commit, the inventory or any model. So the scan runs before all of
them, with the one set of secret shapes that `pnpm check:secrets` and the git service's commit scan use
(`packages/tool-host/src/policy/secrets.ts`).

- A file that only holds secrets (an `.env`, a key store) has each value moved, then leaves the tree.
- In any other file, each value is replaced by its marker, `[secret:NAME]`.
- A project that came with its history (a clone, or a zip with its git bundle) is left as committed: a file whose text
  is exactly what HEAD commits keeps that text (`kept`), and its values still move into the store. The commit already
  holds them, so a rewrite would only leave the canonical repository dirty against its own history
  (`history.ts` `committedUnchanged`). A file that differs from HEAD is redacted as above. The analysis still reads
  markers only.
- Values reach the store once, through `importFound` (server/features/project-secrets), with rights narrowed to the one
  project the import created.
- The item and the report keep names and places only. Dropping the report's secrets section deletes them from the store.

## The "Imported" commit

`main` moves only through the merge queue. A repository with no commit has no `main` yet, so the first commit is made by
a `CuckGitService` that protects nothing, and only after a check that HEAD is unborn. The commit goes through the
service's own rules: the Conventional Commit header, the staged secret scan and the provenance trailers
(`Cuck-Import: <item>`). If the commit scan still finds a secret, nothing is committed and the item stays `pending`
with its reason.

## The analysis

`/init` and the import share one implementation:

1. `planInit` (`@cuckcode/agent-runtime`) builds the repo map, the brief and the module map. It runs the commands in
   the project's sandbox and proposes the guards.
2. Six subagents of a real crew (`@cuckcode/agent-runtime/subagents`) do the rest: architect, instructions reader,
   memory miner, build prover, task finder and converter (`analysis/roles.ts`).

Each subagent:

- runs in `plan` mode;
- reads through two read-only tools over the redacted source (`analysis/source.ts`), which applies `/init`'s secret-path
  and block rules and the secret shapes again;
- answers with one JSON object in its role's shape (`analysis/types.ts`).

**Budget.** Each role gets a share of the analysis budget, and no share is more than the shares before it left. The
crew stops a subagent at its next model call once its share is spent, so together they never spend more than the
budget.

**Resuming.** A resumed analysis keeps what finished subagents produced and runs only the rest.

**The model.** The subagents call the server's billed model port for the importer (`analysis/model.ts`): each call
runs in the importer's own transaction, is paid from the person's accounts and lands on the ledger under the feature
`import` with the subagent's context. `DEFAULT_ANALYSIS_DEPS.blocked` is the governance API's `modelGovernance`, given
to every call: the chain skips a blocked vendor's models (a `blocked` hop and data-trail row say so) and a call no model
may serve is answered with a refusal, never sent.

**When no AI may read it.** Before the subagents start, `analysis/gate.ts` decides whether any model could: the
analysis is `off`, with `off.cause` and the card's sentence, when every tools-capable model the AI policy
allows is blocked for the project (`blocked`, `detail` the blocks' own words), when the chosen blocks are not in force
(`blocked`), when there is no ledger to bill (`no-organisation`, the cause's old name) or no model (`no-model`). The report then holds
only what needs no model.

## The report

`report/build.ts` makes one section each:

| Section      | What accepting does                                        |
| ------------ | ---------------------------------------------------------- |
| brief        | Writes `<data folder>/knowledge/…`                         |
| instructions | Writes new instructions; the project's own files are kept  |
| memories     | Saves each memory through `createMemory`                   |
| done         | Records the definition of done                             |
| tasks        | Records proposed tasks; none is created                    |
| secrets      | Keeps them (dropping deletes them from the store)          |
| skills       | Records the converted skills and roles                     |
| hooks        | Recorded only: no hook is switched on, no server connected |

Rules for decisions:

- Before accepting, entries can be left out or edited.
- Memories go through the normal pipeline: below the confidence threshold a memory waits in the review queue.
- `code_import_memories` claims each memory once per project and proposal, in the transaction that creates it, so a
  replayed decision never saves a memory twice.
- Files with several entries merge by entry id (`report/files.ts`).
- When every section is decided, the project is live.

## Re-import

A re-import is a new job whose item points at the item before it (`reimport_of`) and fills the same project.

- `reimport.ts` compares the new source with the project. Secrets and markers are set aside, so a file whose secret
  was moved does not count as changed.
- It copies only what is added or changed. Missing files are listed, never deleted. The project's `.git` stays its
  own.
- The report proposes only entries that are new or changed since the earlier report. A memory the project already
  took is left out.

## Refused for its licences alone: import anyway

The safety scan runs before the copy, under the organisation's policy with the project's own licence actions over it
(`settings.licences`; [governance](governance.md)). A project refused by licences ALONE (no secret, no advisory) keeps
its empty project and its uploads (`failItem`, and the job's end drops every other item's upload references), and the
item names the classes (`blocked_licences`, migration 0006; `error.licences`). Its starter may then
`importCodeProjectAnyway` (`anyway.ts`): the classes become `warn` in the project's own settings (through
`updateProject`, as the person) and the item is queued again with a fresh time budget, once the job has finished.
Deleting the project instead lets go of the kept uploads (the module's `releaseProject`). Proof:
`server/features/imports/licence-anyway-local.test.ts`.

## From a session

A person can ask in a session to import something ("import this zip as a project"). The `imports` tool folder
(`packages/agent-runtime/src/tools/imports`) has three tools:

| Tool               | Kind  | What it does                                                                            |
| ------------------ | ----- | --------------------------------------------------------------------------------------- |
| `import_project`   | write | Starts the import of a git URL, an uploaded zip, an uploaded folder or a folder path    |
| `reimport_project` | write | Runs one of the person's finished imports again from an updated source, as a difference |
| `get_import_job`   | read  | Reads the person's own jobs (phase, refusal, inventory)                                 |

The two writes do nothing themselves. The host (`server/features/imports/tool-access.ts`) calls `createImport` and
`reimport`, the functions behind the Import screen's endpoints, as the one person. So a session gets the same
source checks, scope rules, storage limit and job budget, and the same refusal messages:

- a path on this machine must be under `IMPORT_SERVER_ROOTS` (`refused` otherwise);
- an upload that is not the person's is "missing, unfinished, or not yours" (`refused`);
- a git URL to a private or non-https address is refused;
- a hostile archive is accepted as a job and fails its item (`unsafe_archive`), as on the screen;
- another person's job reads as none, and a re-import of it as not found.
- a project refused for its licences alone is named so on the job (`error.licences`), but only the person imports it
  anyway, in the app: no tool does it, and `get_import_job` says to ask them.

The runtime's gate asks before each write (a read never asks). The report is still accepted on the Import screen: no
tool decides a section. A live session gets the tools from the server's tool sets (`server/features/tools/index.ts` ›
`serverToolSets`: `createImportToolSet(importAccessFor(services, principal))`). A file the person attached to a chat
message is an upload like any other, so the session imports it by its id (`uploadId`, kind `zip`). Proof:
`node scripts/verify/sessions.ts --only wiring` (checks 4a and 4b, with the tools dropped as the mutant).

## Live progress

While a job runs, each change of an item (a phase, its counts, a failure) and the job's end send
`code.import.updated` (the job's id, nothing else) to the person who started it (`server/features/imports/progress.ts`: at most one per job
every 500 ms, the last change always sent, the end at once; heartbeats send nothing). Proof: the same run, check 4a
with the events off as the mutant.

<!-- feature: code -->

The Import screen reads the job again on it (`src/features/code/views/import/import-progress.ts`); its poll stays the
fallback.

<!-- /feature -->

## From the hub (Network Drive folders, P.14)

A person can pick a Network Drive folder at the linked AutoHUB; the hub stages its files and asks this app
(`imports.fromHub`, [App link](app-link.md#the-two-big-moves-p9-publish-p14-hub-import)). The `hub` source
(`server/features/imports/hub-source.ts`) fetches the manifest (waiting up to ten minutes for the hub to finish staging),
then each file in pieces of at most 8 MiB, resumable, each piece retried a few times and a refusal that cannot change
ending the import. The files land in the job's work folder and from there it is the ordinary import (walk, budget,
limit, secret scan).

- **Checksums.** The manifest gives each file's SHA-256. The app accepts **either** spelling: lowercase hex (what
  Node's `digest('hex')` and `sha256sum` print) or base64url without padding (the link's own transfer checksums,
  `sendLinkTransfer`). A file whose bytes match neither is refused and deleted, the import fails
  (`source_unavailable`, "checksum") and the hub is told; no half project is left. The plugin should state which it
  sends; until it does, both are valid.
- **Outcomes are rows.** `app_link_hub_imports` keeps, per hub import id, the local import it became and how it ended
  (`fetching`, `imported` with the project, `failed` with the reason) and whether the hub was told
  (`POST /app/imports/:id/done`). The same import id asked again answers the same local import and starts no second
  one; after a relaunch an import still `fetching` is watched again and one whose outcome the hub never heard is
  reported.

## Not yet

- **The hub half against the real plugin.** Both halves of the Network Drive import exist, each proven against a
  stand-in of the other; one run of `imports.fromHub` against the real plugin is still to do. The plugin should state
  whether its staged SHA-256 is hex or base64url (the app accepts both), and the ten-minute staging wait is a seam.
- **An importer with no account.** A call that finds no account fails its subagent (the run's note says why); the gate
  does not yet tell "nothing to pay with" from "every vendor blocked".

## Proof

`scripts/verify/project-import.ts`: the `check:` tests in `server/features/imports/*.test.ts` and the import screen's
states, each with a mutant that must fail it. `blocks.test.ts` runs the production analysis deps over the real billed
port with only the vendor stood in: `check: analysis-port` (six subagents billed under `import`; every vendor blocked:
off with the reason, the no-AI half kept) and `check: vendor-blocked` (a project blocked from Anthropic on the form
never reaches it, the chain answers on Fireworks, the skip is on the trail), with the governance and the save step
removed as their mutants.

<!-- feature: code -->

The blocks step's walk: `tests/e2e/shell/code.imports.spec.ts` (desktop and phone, with axe).

<!-- /feature -->
