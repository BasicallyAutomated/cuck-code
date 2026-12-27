# Governance: safety scans, costs, the AI policy, blocks and the data trail

What the app's person limits and reads in the governance settings (DESIGN.md § Further ideas › Filling gaps 3 and
7, § AI spend per feature and person, § Choosing the model for each job; ledger A4b.6, A4b.8, A4b.11, A4b.12).
Overview: [Architecture](README.md). Everything here needs `org.manage`, which the app's one person holds.

## Compute quotas (archived) and the fleet minutes

Compute quotas were limits between tenants, and the app has one person, so they went with server mode (L.11, the
branch `archive/server-mode`). The fleet minutes they counted stay: `server/features/fleet/run-history.ts` makes the
fleet's running jobs durable as `fleet_job_runs` (machine, job, project, session, admission to last sighting), which
the cost reports read for machine time (L.3).

## Safety scans: `server/features/safety-scans`

| File            | What it holds                                                                                                                                                                                             |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `scan.ts`       | The scan over a tree or a commit's changed lockfiles: secrets (the shapes `pnpm check:secrets` and the git service use), advisories from every lockfile outside node_modules, licence classes per package |
| `lockfile.ts`   | `package-lock.json` / `npm-shrinkwrap.json` (v1 to v3, with each package's licence) and `pnpm-lock.yaml` (no licence: the installed `package.json`, else unknown)                                         |
| `advisories.ts` | The offline advisory database: OSV files imported into `safety_advisories` by `import-advisories.ts <dir>`; semver ranges and exact versions                                                              |
| `licences.ts`   | SPDX expression → class; the permissive list is `config/licenses.ts` SHIPPED_ALLOW; `A OR B` takes the freer one; nothing declared is `unknown`, never permissive                                         |
| `policy.ts`     | The default policy, how an organisation's stored one fills over it, and `withProjectLicences` (a project's own licence actions over it)                                                                   |
| `service.ts`    | The two gates and the record: `importSafetyCheck` (imports/runner.ts refuses the project with `safety_blocked`) and `commitSafetyCheck` (the git service's `safety` option, wired in lanes/workspace.ts)  |

A commit with a secret is refused whatever the policy says (the git service's own scan, A2.20); the policy's
`secrets` action is for imports and manual scans, where the file is already the person's own (default warn). Every
scan is recorded with when the advisory database was imported: "no findings" with an empty database is not "checked".
Lane commits do not run it yet (the safety-scans module runs in the app since L.7; switching it on for commits is open).

**Licences are set project by project** (2026-11-30). The organisation's policy (Admin › Governance › Safety)
is every project's default; a project's managers may set any licence class to block, warn or off for that project
alone in its settings (`CodeProjectSettings.licences`, in the project's settings JSON; a class left out follows the
organisation's). All three gates scan under `policyForProject`: the import, the commit gate and a manual scan. An
import refused by licences ALONE (`licenceOnlyBlock`: no secret or advisory blocked it) keeps its empty project and
its uploads and names the classes on the item (`error.licences`); its starter may `importCodeProjectAnyway`
(server/features/imports/anyway.ts), which sets those classes to `warn` in the project's own settings, as the person
(they must be allowed to change the project), and runs the item again. A block for anything else is not offered it.
No AI tool writes the setting or imports anyway: `get_import_job` tells the agent to ask the person.

## Cost per feature and the tier report: `server/features/cost-reports`

Read-only over `ai_ledger` and `fleet_job_runs`, on the system handle with the organisation named (the report spans
every session of the app).

- **Cost per feature** (`costs.ts`): a ledger row belongs to its session (a subagent's and a reviewer check's carry
  their parent's), a session to its task (`agent_sessions.task_id`, else a task named on its rows). A feature's
  figures are aggregated from the raw rows of its sessions, so "a feature equals the sum of its sessions" is checked,
  not assumed. Unpriced calls are counted beside the dollars and never as $0. Machine time is the fleet history's,
  clipped to the month; in dollars only at the organisation's machine-hour rate. Someone who is not a manager sees
  only their own sessions.
- **A reply's calls** (`server/features/ledger/reply-calls.ts`, `GET …/messages/:messageId/calls` on a session's reply
  and an assistant chat's): every call one reply ran through, for the line under it (`src/app/message-calls`). A reply
  starts inside `withLedgerReply` (`ledger/reply-scope.ts`), so the ledger's one context writer (`contextColumns`)
  adds the reply's id and the person's pick for the message to each row's `context` JSON (never a column); rows that
  name the reply are exact, older untagged rows of the session inside the turn's time are approximate, and another
  session's or another reply's rows are never listed.
- **The tier report** (`tiers.ts`): calls, outcomes, success rate and spend per tier (model-routing's `TIERS`) and
  role. A row with no tier is counted and listed on its own, never folded into a tier or shown as zero.

## The spend report: `server/features/ledger/report.ts`

The Spending tab's report (`GET /v1/spend/report`, src/api/contract/spend.ts), read-only over `ai_ledger`. SQL sums
the rows per UTC slot (an hour, or a quarter hour when the viewer's zone has a non-whole-hour offset) and per raw
`role`, `feature`, `reported_by`, `billed` and `outcome`; `src/lib/spend-fold.ts` (the mock's fold too) folds the
slots into local hours or days, so a daylight-saving day has 23 or 25 hours. Systems are `systemOf`
(src/api/contract/spend-systems.ts), the same rule list the ledger list's `system` filter runs as SQL
(`systems-sql.ts`). Billed cost and a subscription's equivalent are summed apart; an unpriced call is counted, never
$0, and a group with no priced call answers null. Only a call that ran (`ok`) counts as unpriced: a parked call sent
nothing and a failed one is counted as failed (the same rule as a limit's "unpriced calls not counted"); the charts
name a group with no priced call "(no price)" instead of drawing $0. The ledger list gains the tab's filters, and
`GET /v1/ai-ledger/export?format=csv` writes the matching calls (refused past 50,000 rather than cut short). Writers
announce each row to `onLedgerInserted` (./repo.ts), which the spend limits' running totals hear.

## Spend limits: `server/features/spend-limits`

A dollar or token amount per app, project, system (`systemOf`) or model, per UTC day, week or month (the account
budget's windows), and what 100% does (`src/api/contract/spend.ts › defaultActionFor`):

| Action    | What happens                                                                                                                                                                                                                                                                                                |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| stop      | nothing is sent: `ParkedError('spend-limit')` with a `SpendLimitPark` (the session's banner, `GET /v1/spend/parked`)                                                                                                                                                                                        |
| downgrade | a check (auto reviewer, other checks) answers "skipped: limit reached" and the person decides; the router's message runs on the ladder's default entry; a model's own limit moves the call to the chain's next model; anything else moves to the cheapest payable Fast model that can serve it (none: stop) |
| warn      | the call runs; the person gets one notice per window                                                                                                                                                                                                                                                        |

- **Where it is checked:** `checkSpend` (./check.ts) in `billedStream` (server/features/accounts/billing.ts) before
  the chain is walked (app, project, system) and per candidate (model); in the knowledge indexer and reranker
  (server/features/knowledge-bases/rerank/spend.ts: embedding pauses until the window resets, its queue kept); and at
  an outside engine's start (server/features/engines/run.ts: its cost is known only after a run, so a reached Stop
  refuses the next run). The strictest reached limit decides; a disabled limit counts nothing; Resume lets work
  through until the window ends.
- **What it counts:** a dollar limit counts billed cost (a subscription's equivalent only with `includeEquivalent`);
  a token limit counts input + output tokens of every call, unpriced ones included; a dollar limit's progress says how
  many unpriced calls it could not count.
- **Running totals** (./totals.ts): per limit and window, the first use reads one SUM, `onLedgerInserted` adds each
  row (both writers), and the total is read again every 30 s. Several processes on one database can overshoot by up
  to 30 s of each other's spend (accepted).
- **Warnings:** crossing a limit's warning share and reaching it each write one `spend_limit_events` row per window
  (its unique key is the claim) and one in-app notice; a stop on a session's call writes the session's park.
- **Folded limits:** an AI account's budget (`account-budget:<id>`, ai_accounts.budget_*, changed through the accounts
  service: at it the pool's next account pays, as before) and the AI policy's monthly ceiling (`app-policy`, changed
  through the governance service; it counts every priced call). A new account limit IS the budget; a new app limit of
  dollars per month that stops IS the ceiling while none is set.
- **Who:** every member reads the list; an organisation manager changes any limit, a project's manager that
  project's, the one person of local mode all of them.
- **Proof:** `server/features/spend-limits/spend-limits.test.ts` (stop with no vendor call and its negative control,
  warn once per window, the reviewer and router downgrades, the model skip, unpriced and equivalent counting, the
  totals against a fresh SUM, cache tokens, the folded rows, permissions); five mutants are caught.

<!-- feature: admin -->

## The panels: `src/features/admin/governance`

`GovernanceSection` (lazy, with the Admin page's Governance tab) holds five tabs: Compute (usage against quotas, the
waiting starts, the quota dialog), Safety (the policy and its dialog, the advisory database's age, recent scans with
their findings), Costs and Tiers (one month picker), and AI policy (A4b.1, A4b.4: `AiPolicyPanel`). Each fetched part
renders through `StateView` in its four states.

AI policy: `PolicyForm` (allowed vendors, allowed models, the strongest tier, the monthly USD ceiling beside this
month's spend) and `OrgBlocksForm` (the organisation's blocks, a list saved whole), each read on its own so one failing
never hides the other. Save sends the WHOLE policy, built by `aiPolicyRequest` (`src/api/contract/data-trail.ts`, the
same builder the server proof sends, so a policy saved through the form is the one the model port enforces); a refused save is said
in the form with the error's sentence and the draft is kept. Read-only for a reader without the right to change it.

<!-- /feature -->

## Proof

`scripts/verify/governance.ts` (verify-governance) runs every suite with its negative control or mutant.

<!-- feature: admin -->

Its `--e2e` adds `tests/e2e/shell/admin.governance.spec.ts` on desktop and phone.

<!-- /feature -->

## The AI policy, blocks and the data trail

Where a project's information goes, who may send it there, and the record of every time it went (ledger A4b.1, A4b.2,
A4b.4, A4b.5 and A2.13's remains; DESIGN § Where information went, and blocking it). Asked by every surface that sends
information out.

The module: `server/features/governance`.

| Piece          | Table               | Set by                                    | What it decides                                                                                             |
| -------------- | ------------------- | ----------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| The AI policy  | `ai_policies`       | an organisation's managers (`org.manage`) | which vendors and models its work may use, the strongest tier, a monthly model-spend ceiling. No row: open. |
| Blocks         | `governance_blocks` | a project's managers; an org's managers   | what a project's (or every project of an org's) information is kept from. A block only ever narrows.        |
| The data trail | `data_trail`        | nobody: the surfaces write it             | one row per time information left, or a block kept it in: a destination (vendor, host), never content.      |

A block's kind and value: `ai-vendor` (`anthropic`, `openai`, `fireworks`, `ollama`, `local`), `web-search`, `domain`
(a domain and every name below it), `git-remote` (a host, or empty for every remote), `package-registry` (a registry
host, or empty for every registry), `mcp-connector`, `claude-code`. One grammar, `isGovernanceBlockValue`
(`src/api/contract/data-trail.ts`), used by the form and the HTTP schema.

| Surface                                                                      | Where it asks                                      | What a block or the policy does                                                                                                                        | Its trail row                                 |
| ---------------------------------------------------------------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------- |
| Every model call (session, subagent, task, reviewer, automation, supervisor) | `engine/model-port.ts` → `model-gate.ts`           | the chain walk SKIPS a blocked vendor's models with a `blocked` hop saying why; every model blocked, or the ceiling reached: the answer is a `refusal` | `ai-vendor`; one `blocked` row per skip       |
| The routing ladder (A2.39)                                                   | `sessions/ladder.ts` → `LadderGate.blocked`        | a blocked entry is not open: a pick of it is skipped with a note; a climb passes it and names it                                                       | (the call it leads to)                        |
| Web search and page reads (A2.13)                                            | `core/net/web-search.ts` `WebBlockPort` → `web.ts` | asked before the search and before EVERY hop of a read: a redirect into a blocked domain stops there                                                   | `web-search` / `web-page`, every request, hop |

The search provider is the organisation's own choice (Settings › Governance › Web search; `web-search-setting.ts`, table
`web_search_settings`): none, SearXNG, Brave Search, or the linked AutoHUB's `search_internet` (a delegated provider: the same
block check and a `web-search` trail row whose host is the hub). With nothing saved the operator's `WEB_SEARCH_*` environment
decides, as before. It is asked on every search, so a change reaches a running session.
| The sandbox's egress proxy (A4b.3) | `sandbox-egress/policy.ts`, at every ensure | domain, remote and registry-host blocks join the proxy's block list (`host`, `*.host`); a block on every registry turns them off; refused AT THE PROXY | each log line: `package-registry` or `sandbox-egress` |
| A push to an outside remote | `gitRemoteGate`, `sessions/task-branch-routes.ts` | refused before git runs | `git-remote`, the remote's host |
| The Claude Code engine | `claudeCodeGate`, `engines/run.ts` | refused before the CLI starts | `claude-code` (Anthropic) |
| The MCP connector | `mcpGate`, `mcp/protocol.ts` `callTool` | refused before the tool runs, on the project the call names | `mcp-connector`, the tool's name |
| A preview's dev server | the sandbox's egress proxy | its project's allow and block lists, like any command (`previews/processes.ts › devServerEnv` names it to the proxy) | surface `preview`, not `sandbox` |
| A multi-machine run's role on another machine | `runs/worker-host.ts` (the role's start) | none of its own: the machine's rules decide the lease | surface `run`, `machine` (its name), the role, bytes |
| Memory extraction | `trailedExtractor` (the server's extractor, server/features/memory/learning/extractor.ts) | the organisation's and the session's project's vendor blocks, and the AI policy | `ai-vendor`, surface `memory` |

A refusal is one sentence (`blockWords`: "anthropic is blocked for this project."), the same in a hop, a tool's
answer, a 403 and the trail. Rules that are silent when broken:

- **A block skips, it never fails a call on its own.** The chain goes on in the SAME tier. Only when every usable model
  is blocked does the call end, and then as a `refusal` answer, not a thrown error, so its trail and ledger rows commit.
- **The trail never fails the work it describes.** `recordTrail` never throws; inside a person's transaction it writes
  under a savepoint, so a failed insert cannot abort the ledger row's commit.
- **A server without the module behaves as before.** Every gate asks `governancePresent` (a `to_regclass` check).
- **Who reads what.** Policies and org blocks: the organisation's members. Project blocks and the trail: whoever can
  see the project. A session's title only its person. Writes are the system handle's after the RBAC check, except a
  model call's own row, which the person's transaction writes for that person only.
- **Project blocks reach a running sandbox at once** (`Workspaces.networkChanged`); org blocks at its next ensure.

### For other features: the blocks API

`server/features/governance/index.ts` is the whole surface another feature uses. Before sending information somewhere:

```ts
import { blockRefusal, loadBlocks, recordTrail, vendorRefusal } from '../governance/index.ts';

const blocks = await loadBlocks(db, { orgId, projectId });
const refused = blockRefusal(blocks, { kind: 'ai-vendor', vendor: 'fireworks' }); // a sentence, or null
const why = await vendorRefusal(db, { orgId, projectId }, 'anthropic'); // the AI policy included (A2d.3's `blocked`)
await recordTrail(db, [
  {
    orgId,
    userId,
    projectId,
    surface: 'session',
    destinationKind: 'ai-vendor',
    destination: 'anthropic',
    outcome: 'sent',
    at: new Date(),
  },
]);
```

`modelRefusalFor(db, scope)` (`model-gate.ts`) gives the same answer as one synchronous predicate over catalogue ids:
what `walkChain`'s and the ladder's `blocked` option take.

<!-- feature: code -->

### The screen: `src/features/code/views/network-trail`

Code tab › Data trail: the project's blocks (managers add and remove; Save replaces the list; the organisation's shown
read-only) beside the newest 200 trail rows, each with its time, surface, person and session. A side-bar tab on wide
layouts, a sheet from the section above the agent on a phone. Local mode has no tab.

<!-- /feature -->

### Proof

`node scripts/verify/egress.ts --legs governance` (verify-egress-blocks and verify-egress-sends, written for server
mode and archived; the engine's own is `server/features/governance/governance-local.test.ts`): a policy saved through the
form's own request enforced at the model port; a blocked vendor skipped and the skip said; a policy-refused model never
called; a sandbox's blocked domain refused by the real proxy with the policy the server sends, logged and on the trail;
web tools refused for a blocked project; one trail row per surface (a preview's own, not its sandbox's; a run's role
started on another machine); the screen's endpoint and its rights; each claim with its mutant. Pure halves: `tests/unit/model-routing/blocks.test.ts`.

<!-- feature: code -->

The screen: `tests/e2e/shell/code.data-trail.spec.ts`.

<!-- /feature -->

A preview's dev server starts with the sandbox's proxy variables carrying the user `cc-preview`
(`runner/src/egress/relay.ts › proxyEnv`), which clients send as `Proxy-Authorization`; the proxy logs the line with
`client: 'preview'` and the trail writes it as the preview's row. The name is self-reported by a process in the
project's own sandbox: it sorts that project's rows between two of its surfaces and grants nothing. A run's worker
role gets no copy of the project's files: what leaves for the machine is its command and environment, one `run` row
per start (`sent` or `failed`).

Not yet: memory categories and Front Pages as block targets; a project with blocks is not yet limited to Sandbox; a
game server's sandbox has no network, so it writes no trail rows; a run's role on a machine has no block of its own.
