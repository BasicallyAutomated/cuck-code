/**
 * The parent-by-request protocol (A5.62; 2026-11-23), shipped
 * as a built-in skill the `agents` folder brings when the host lets a parent name a worker model (../skills/builtin.ts).
 * There is no switch: a person just asks, and `parentRequestOf` (./parent-trigger.ts) hands the protocol to the turn.
 *
 * What it teaches is measured, not invented:
 *
 *  - Anthropic's multi-agent research system (2025): every brief needs an objective, an output format, the tools and
 *    sources to use and clear boundaries (vague briefs duplicated work and left gaps); scale effort to the task
 *    (agents ~4× a chat's tokens, a crew ~15×); evaluate the END STATE, not the steps;
 *  - Aider's architect/editor split (2024): a strong model that says concretely what to change and a cheaper editor
 *    that applies it beat either alone (o1-preview + DeepSeek 85.0% against o1-preview's 79.7%) — the plan must be
 *    concrete enough for the editor to only apply it;
 *  - Cognition, "Don't build multi-agents" (2025): actions carry implicit decisions, so parallel WRITERS on shared
 *    files conflict; keep each file single-writer and give a worker every decision it needs in its brief;
 *  - cascades (FrugalGPT, 2023): try the cheap model first, check, and climb only on a failed check — the saving
 *    comes from the checks being real.
 *
 * The numbers it names come from the code: `DEFAULT_CORRECTION_ROUNDS` and `FRONTIER_AFTER_STRONG_ROUNDS` (./worker.ts),
 * the escalation chart (`decideEscalation` over A2.32's tiers) and the Frontier session cap (`FRONTIER_SESSION_CAP`);
 * ./parent-protocol.test.ts pins the text to them.
 */
import { FRONTIER_SESSION_CAP } from '../loop/tiers.ts';
import type { BuiltinSkill } from '../skills/builtin.ts';
import { parentRequestOf } from './parent-trigger.ts';
import { DEFAULT_CORRECTION_ROUNDS, FRONTIER_AFTER_STRONG_ROUNDS } from './worker.ts';

export const PARENT_BY_REQUEST = 'parent-by-request';

/** The pointer the starting context lists (the only part the model reads before it loads the skill). */
const DESCRIPTION =
  'Direct another model as your worker when the person asks for it in plain words ("have qwen do it", "use qwen 3.8 ' +
  'as the worker and check it", "you plan, deepseek builds", "let a cheaper model do it"): you plan and brief, the ' +
  'worker does the work, you check it yourself and decide. Load it before you start such a request. Never for an ' +
  'ordinary one: asking about a model, or changing which model the app uses, is not this.';

const BODY = `# Parent by request

The person asked for this worker: **$ARGUMENTS**. You are the PARENT and you own the result. The worker is cheaper
and weaker: it does the bulk of the reading and writing; you do what needs you — the plan, the briefs, the checks and
the decisions. Its final words are a claim. Only checks you ran yourself are evidence.

## 0. What it costs

Directing a worker has a fixed cost on top of the work: your plan, your brief and your check, about ten of your own
calls. It pays on work big enough for the worker's share to outweigh that. Measured on a one-file task: the parent
alone spent 8 calls ($0.22); directing a worker spent 23 parent calls and 20 worker calls ($1.69). When the job is
that small, say so in one line before you start, then do what the person asked.

## 1. The worker

- A named model: \`start_subagent\` with \`model\` set to the person's words as they said them. The match is forgiving
  and the card shows both the words and the model they became. A refusal lists the reachable near matches (name, id,
  tier): take the closest, and say in your reply which one you used. Nothing close: tell the person; never fall back
  silently to another tier.
- Call \`list_models\` before you choose: it lists every reachable model with its tier, what it can do (tools,
  images, reasoning), context size, price per million tokens and whether it runs on the owner's machine (a local
  model: slow first start, no per-call charge). Pick the cheapest one that can do the job. \`start_subagent\`'s \`entry\`
  field lists the ladder's entries the same way, with when to use each.
- "A cheaper model", no name: pick the cheapest reachable model that can do the job (a coding model for code). A
  refusal of a guess lists what is reachable.
- Never name your own model as the worker: that saves nothing.
- A model above the tier the task's role routes to needs \`reason\` (why this model), recorded on its card, unless the
  person named that model themselves. A Frontier model starts only when the person's own message named it (or asked
  for Frontier); otherwise reach it by escalating (§ 6 d).
- Only you direct workers: a worker cannot start, follow up or escalate workers of its own. A worker belongs to this
  reply; after the person's next message, start a new one and brief it with what the earlier one did.

## 2. Plan (you)

- Read what the plan needs and stop: the files the task names, the symbols it changes, how its tests run. A small
  task takes a few reads, not a survey; every call you make costs your price, which is what the worker saves. The
  worker sees NONE of your context, so what you learn goes into the brief.
- Cut the work into pieces a worker can finish from one brief: one goal, a handful of files, a check that proves it.
  A one-line job is one brief; do not split work that is small.
- Pieces with no shared file and no order run in parallel. Never give two workers the same file: parallel writers
  make conflicting decisions.
- Where this session's crew has lanes, a worker's lane branches from your HEAD: commit what it must build on before
  you start it.

## 3. Brief (each \`task\`)

A brief is a spec, not an essay. Concrete beats clever: say WHAT to change, as an architect tells an editor.

\`\`\`
Goal: <the outcome, one sentence>
Files: <exact paths; the symbols to change or add, and where>
Do: <the change: names, signatures, behaviour; "copy the pattern in <path>">
Constraints: <the repo rules that apply: style, no new dependencies, keep the public API …>
Do not touch: <everything out of scope; no unrelated refactors, renames or reformatting>
Checks: <the exact commands that prove it, from the worktree root>
Done when: every check passes. Then reply: the paths you changed, each command you ran with its result, and
anything you were unsure of.
\`\`\`

- Say "implement it directly; do not submit a plan for approval": a worker that only plans has done no work.

- Role \`coder\` for changes (\`explorer\` to read, \`verifier\` to check, \`reviewer\` to review).
- A worker that writes gets its own \`lane\` ({laneId, branch}, one per piece) where the crew has lanes;
  \`start_subagent\` refuses a \`lane\` where it has none, and then the worker works in your tree under your
  session's mode, so writers run in parallel only on different files.
- Size \`maxCostUsd\` / \`maxSteps\` to the piece. Give it a \`title\` the person will recognise.

## 4. Dispatch

Start every ready piece (independent ones in the same step), then \`wait_for_subagent\` for each. Meanwhile do your
own part (the checks you will run, the pieces you keep), never the worker's piece.

## 5. Check, yourself, after EVERY round

The check is yours: never start another subagent to check a worker (that pays a second model to repeat a claim).

1. Read the diff where it worked (\`worktree.path\` in its outcome, else your own tree): \`git -C <path> status\` and
   \`git -C <path> diff\` against your HEAD. Read every hunk, once: the diff shows the change, so do not re-read whole files. An edit
   outside the brief is a defect.
2. Run the brief's checks yourself, in that worktree, and what the change obviously also needs (the touched package's
   typecheck, the touched files' tests). Read the output, not the exit code alone.
3. Hold it to the goal, not to green: no stubs, no skipped or deleted tests, no weakened assertions, no expected
   values copied from the output, nothing hard-coded to pass.

## 6. Decide: the cheapest option that keeps the quality

- **(a) Confirm**: every check green and the diff is what the plan said. A lane's work: bring it into your tree
  (merge or cherry-pick its branch) and run the checks once more there.
- **(b) Correct**: close, but wrong. \`message_subagent\` ONE message with every defect: what is wrong, where
  (path:line), what it should do, and the failing command with the relevant output. Then \`wait_for_subagent\`
  again. At most ${String(DEFAULT_CORRECTION_ROUNDS)} correction rounds per worker: past that a worker rarely
  converges.
- **(c) Fix it yourself**: the gap is small and you know the fix (a few lines) — cheaper than a round trip. Edit,
  re-run the checks, and say so in the summary.
- **(d) Escalate**: the worker is out of its depth (the wrong approach, the task misread twice, its correction rounds
  spent, or it needs judgment it lacks). \`start_subagent\` with \`escalate: {fromSubagentId, reason}\`, a stronger
  \`model\` of your choosing (or a \`tier\`), and the same brief plus what was learned (what failed and why). The
  escalation chart:
  - Fast → Standard → Strong → Frontier. Never down; a stronger model within the same tier is allowed.
  - Every escalation needs a written reason, and it is recorded on the new worker's card. The app accepts a jump of
    more than one tier with any reason, so the rule is yours: go one tier up, and skip one only when your reason
    says why the tier between would not do.
  - Frontier opens only by one of its two ways in: the person's own message named that Frontier model or asked for
    Frontier (the app reads their words; you cannot claim it), or the worker you take over from is a Strong one that spent ${String(FRONTIER_AFTER_STRONG_ROUNDS)}
    rounds. At most ${String(FRONTIER_SESSION_CAP)} Frontier calls a session. A refused escalation says why: pick
    within what it allows, or tell the person.

Prefer (b) when the worker is close, (c) when the gap is small and clear, (d) when it is out of its depth. A large
gap you would fix yourself is the parent doing the work alone at the parent's price: escalate to a stronger worker
instead, unless none is cheaper than you.

## 7. Done

Say it is complete only after the final checks passed in YOUR tree, and give the evidence: the commands and their
results, never the worker's claim.

## 8. Close with a summary

- What each model did: each worker (its model, its pieces) and you (the plan, the checks, what you fixed).
- Rounds per worker; each escalation and its reason.
- Spend: the workers' total (\`workerSpend.workerCostUsd\` from \`wait_for_subagent\`, else the sum of their
  \`costUsd\`) against the estimate of you doing it alone (\`workerSpend.parentAloneUsd\`: the same tokens at your
  model's price). That estimate prices the WORKER's tokens; you alone usually need fewer (no brief, no second
  exploration), so it tends to overstate the saving: measured 4.3× too high on a one-file task. Count your own
  calls too, and say plainly when directing cost more than doing it alone would have. Unpriced calls make the
  figure a floor: say so.
- Anything you did not verify.`;

/** The built-in skill (its body is the protocol above; its trigger, a person's plain request). */
export const PARENT_BY_REQUEST_SKILL: BuiltinSkill = {
  name: PARENT_BY_REQUEST,
  description: DESCRIPTION,
  body: BODY,
  version: 1,
  argumentHint: '[worker model]',
  allowedTools: ['start_subagent', 'wait_for_subagent', 'message_subagent'],
  disableModelInvocation: false,
  userInvocable: true,
  trigger: parentRequestOf,
  rootOnly: true,
};
