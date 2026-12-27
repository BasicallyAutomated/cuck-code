# The check budget

Every extra AI check an agent's work can get is a switch with its measured cost (ledger A2b.16; DESIGN § Harness ideas,
§ The supervisor, § Choosing the model, § Subagents you can see, § Planning mode). "Extra" means the check spends model calls
or machine time on top of the work itself, so a project, a session or a workflow can trade some of them for tokens. Nothing a
push, a deploy, Full access or a line's proof requires is ever skipped.

| Piece                 | Where                                                  | What it does                                                                                                    |
| --------------------- | ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| The kinds             | `packages/agent-runtime/src/checks/kinds.ts`           | the seven checks and the ledger feature key each one's calls are filed under                                    |
| Presets and switches  | `packages/agent-runtime/src/checks/presets.ts`         | Full, Balanced (default), Conservative; `on` / `auto` / `off`; the project < session < workflow resolver        |
| Risk                  | `packages/agent-runtime/src/checks/risk.ts`            | a task's risk from tripwires, sensitive paths, size, files, earlier failures and risky actions                  |
| The planner           | `packages/agent-runtime/src/checks/planner.ts`         | which checks a task gets and why (the crew card's line); required checks always run                             |
| The Fast classifier   | `packages/agent-runtime/src/checks/classifier.ts`      | one Fast-tier call that may RAISE a task's risk, never lower it                                                 |
| Spend and suggestions | `packages/agent-runtime/src/checks/{spend,suggest}.ts` | spend per kind from ledger rows; checks that never caught anything suggested off                                |
| The check ports       | `packages/agent-runtime/src/checks/ports.ts`           | decorators over the reviewer port, the verifier's definition loader and any one-call check                      |
| The server            | `server/features/check-budget/`                        | levels, plans, runs and decisions (four tables), the routes, the host wiring                                    |
| The page's API        | `src/api/contract/check-budget.ts`                     | `GET`, `PUT …/levels`, `POST …/suggestions/:kind`, `GET …/plans` on `/v1/code/projects/:projectId/check-budget` |
| The panel             | `src/features/code/views/check-budget/`                | the Code tab's Checks bottom panel (a lazy chunk) and the crew's per-task line <!-- feature: code -->           |
| The agent tool        | `packages/agent-runtime/src/checks/tool.ts`            | `get_check_budget` (read-only), over the host's `CheckBudgetToolPort`                                           |

## The checks

| Kind            | What it is                                                         | Ledger rows it is measured by                  | `auto` runs at |
| --------------- | ------------------------------------------------------------------ | ---------------------------------------------- | -------------- |
| `reviewer`      | auto mode's reviewer (A2.5)                                        | context `reviewerCheck`, or feature `reviewer` | medium risk    |
| `verifierDepth` | the definition-of-done checks beyond the required ones             | feature `verifier`                             | medium risk    |
| `mutation`      | mutation testing in the verifier (A2b.4)                           | feature `mutation`                             | medium risk    |
| `ladderReview`  | review by the next model on the ladder (A2.39)                     | feature `ladder-review`                        | high risk      |
| `planCritic`    | the plan critic subagent                                           | feature `plan-critic`                          | medium risk    |
| `research`      | a researcher subagent before the work                              | feature `research`                             | high risk      |
| `supervisor`    | the supervisor's model judgment (its mechanical checks always run) | feature `supervisor`                           | medium risk    |

A check's host files its model calls under its feature key; the planner's own Fast classifier files under `check-planner`.
Mutation testing spends machine time, not model calls, until a host files a row for it: it shows "not measured yet", never $0.

## Presets and levels

| Switch          | Full | Balanced | Conservative |
| --------------- | ---- | -------- | ------------ |
| `reviewer`      | on   | on       | auto         |
| `verifierDepth` | on   | auto     | off          |
| `mutation`      | on   | auto     | off          |
| `ladderReview`  | on   | auto     | off          |
| `planCritic`    | on   | on       | auto         |
| `research`      | on   | auto     | off          |
| `supervisor`    | on   | on       | auto         |

A **level** (project, session or workflow) says a preset, single switches, or both. The most specific level that names a
preset picks it (workflow, then session, then project, then Balanced). Each switch then takes the most specific level that
sets it, but a switch set at a level less specific than the chosen preset's never overrides that preset.

## What is never skipped

| Need             | Always runs                 |
| ---------------- | --------------------------- |
| a push           | `reviewer`                  |
| a deploy         | `reviewer`, `verifierDepth` |
| Full access      | `reviewer`, `supervisor`    |
| the line's proof | every kind it names         |

Skipping a check can only ask a person more, never allow more. A skipped reviewer escalates the action to the person (as
`ask` mode would), and the reviewer decorator also recognises a push or a deploy by the action's own shape, whatever the
plan said. With `verifierDepth` skipped, only the definition of done's REQUIRED checks run; what the definition requires,
mutation testing included, is never removed. A plan that cannot be read runs the check.

## Spend and suggestions

- Spend per kind is the sum of the project's ledger rows over the last 30 days. A kind whose calls all lack a price has no
  cost (null) and names the reasons (`no price for <model>`); some unpriced calls make the cost a floor.
- Every check that ran records whether it caught something (the reviewer escalated, the verifier disagreed, a mutant
  survived, the critic objected, the supervisor saw drift). A check that ran 20 times in a project, never because something
  required it, and never caught anything is **suggested off**. Reading the page never changes a switch: only a person's
  accept switches it off (for the project), and a dismissal stops the suggestion.

## The crew card

The planner's plan for each task is kept (`check_budget_plans`) with its reasons. The crew section lists a session's plans
under its panel: the preset, the risk and its top reasons ("touches tripwire …", "12 files"), what runs (a required check
names what needs it) and what is skipped.

## Wiring a host

`checkBudgetHost(services, owner)` gives a session host `plan`, `planFor`, the outcome `sink`, `reviewer(inner)`,
`definition(load, sessionId, taskId)` and `check(call)` for one-call checks. Live sessions use it through
`server/features/sessions/session-checks.ts`:

- each reply is a task planned before its work (its id the reply's) and each subagent's work is one (its session's id),
  both kept under the session, so the crew panel's Checks list shows every task's plan and why;
- `ports.reviewer` is decorated (the session's own actions read the reply's plan, a subagent's its own task's), and
  `CHECK_BUDGET` is attached with `checks` in the code profile's folders (`get_check_budget`);
- the ladder's no-tests review (A2.39) goes through `host.check({ kind: 'ladderReview', ... })`: skipped, it answers
  nothing and the subagent does not climb;
- the supervisor's judgment goes through `host.check({ kind: 'supervisor', ... })`
  (`server/features/check-budget/supervisor-judgment.ts`, installed once per app by the sessions host): skipped, it
  answers "on track, not checked" and never acts on its own;
- a check's calls are billed under its feature key (`ladder-review`, `reviewer` for a `reviewerCheck` context,
  `check-planner` for the classifier), so the panel's spend counts them under their kinds;
- the Checks panel sets a level for the project, the open session or a workflow.

- with a definition of done, each reply's verifier is `projectVerifier` with `definition: host.definition(read, session,
reply)` (`server/features/sessions/session-verifier.ts`): a skipped verifier depth runs only the required checks;
  without one the runtime's own report (the tests the turn ran) stays;
- a session a workflow starts records it (`startSession(…, { workflowId })`, `agent_sessions.workflow_id`), and its
  tasks are planned with that `workflowId`, so the workflow's level is the most specific;
- each subagent's plan is on its crew card (`SubagentNode.checks`, the chat kit's `CrewMemberView.checks`);
- the local person holds `code.mode.auto` (never Bypass), so Auto, and with it the reviewer checks, runs locally.

Not wired yet, because nothing calls them in a live session: the plan critic (the planning critic is mechanical) and
research (no researcher subagent runs before the work), the Fast classifier at a task's start (owner: one Fast call per
turn), and mutation testing's machine time. No workflow step starts an agent session yet (a workflow's `agent` step is
one model call), so `workflowId` is set only for a session started with one.

## Proof

- `tests/unit/check-budget/` covers the pure planner, the panel's four states, the crew line and the tool.
- `node scripts/verify/check-budget.ts` (through the memory gate) runs five checks over the real server and database (presets, planner, spend, suggest, required) and four mutants, each caught by its own failure, and `--only session` the session wiring in the local app (`server/features/sessions/verify-session-checks.test.ts`: Balanced plans and reviews, Conservative skips and asks, the supervisor and ladder review on the budget; mutant `checkBudgetOff` caught).
