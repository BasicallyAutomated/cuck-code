# The context budget (round two, A5.47)

Lane CONTEXT of [the quality program](quality-program.md). A long turn's context grows with every tool result, and
the model's attention drifts away from its plan. Three pieces keep the context small and the plan in view. Each sits
behind a switch, so the benchmark can measure it. Two of them change only what **one model call is sent**: the saved
history always stays as it happened.

| Piece                            | Switch            | Where                                                                                                |
| -------------------------------- | ----------------- | ---------------------------------------------------------------------------------------------------- |
| Masking old tool results         | `masking`         | `packages/agent-runtime/src/compaction/mask.ts`                                                      |
| The recitation trailer           | `recitation`      | `packages/agent-runtime/src/compaction/recite.ts`                                                    |
| The summary's file-state section | `fileStateLedger` | `compaction/index.ts › withFileSection`, asked by `loop/prepare.ts` (`PrepareDeps.fileStateSection`) |
| The port a host plugs in         | both              | `compaction/index.ts › contextShapePort`; the server's `server/features/quality/lanes/context.ts`    |

The runtime's own stub (`quality/stubs/context.ts`) stays a no-op. That way a bundle with nothing of its own is the
code before round two at every arm (`verify-quality-seams.test.ts`).

## Masking

Results older than the last five are sent as a one-line stub:

```
[cleared to save context: read_file src/a.ts 1-120 · 1.0k tokens · call read_file again to see it]
```

- **Errors are never masked.** This covers a failed call, a command with a non-zero `exitCode`, a command killed by a
  signal (`exitCode: null` with a `signal`), one the host stopped (a `termination` other than `exit`: timeout,
  cancelled, output limit), `ok: false` or `passed: false`, failing tests, and a failed `status` or `state` (every
  test-run status but `passed`, and `refused`, `fail`, `killed` and the like). The shell and test-run values are
  typed against tool-host's `Termination` and `TestRunStatus`, so a new value fails the typecheck. The model needs
  the trace to fix what broke.
- **The last five stay whole, and so does the newest round.** They are counted over every result the call is sent,
  this turn's and the history's. The newest round's results (the last assistant message's calls) are never masked,
  however many there are: ten parallel reads all reach the model whole before any is stubbed. Each round adds its own
  results, so the boundary never moves back and a masked result stays masked.
- **The prefix is cache-stable.** Results are masked in fixed blocks of five from the oldest, so the boundary moves
  once every five results and never at every step. A stub depends only on its own call and the size of its answer.
  Between two boundary moves, each call's messages start with the previous call's, byte for byte, so the vendor's
  prompt cache keeps hitting.
- Small results (under 800 characters) are kept, because their stub would save nothing. A picture that came with a
  masked result is dropped with it.
- A read tool's stub says to call it again. Any other tool's stub says to run it again only when that is safe. A
  read that consumes what it reads (`read_process_output`, a ring buffer read from an offset) is treated like the
  latter: calling it again would not give the output back.
- **Nothing is masked while the call is small for its model** (HW §4). The server's lane gives the port each call's
  context window (`contextShapePort({ contextWindow })`, from the model catalogue), and masking starts only once the
  call (messages, system prompt and tools) reaches `maskStartTokens`: 35% of the window, capped at 96k tokens. In the
  Sample site review, Qwen3.8 27B (a 262,144-token window) had its results cleared at 48.7k tokens and then
  miscounted the machines "from memory"; it now keeps them whole up to 91,750. A port without a window source masks
  by count alone, as before.

## Small models and the prompt cache (HW §4)

- **The lean start** (`packages/agent-runtime/src/profiles/lean.ts`). An open-weight model that names at most 72B
  parameters (`qwen3.8-27b`) or calls itself mini/small/nano/tiny, or any model with a window under 64k tokens, starts
  lean. Its instruction budget is a 24k-token window's (`turnInstructionBudget`), so a long AGENTS.md arrives as its
  always sections, its start and a heading index, and `read_instructions` loads any section. Its memory block is cut to
  2,400 characters (pinned notes come first), with `recall_memory` named for the rest. Measured by
  `server/features/sessions/lean-start.test.ts` on a large project: 38,640 tokens before, 9,530 lean; a 1M-token
  hosted model keeps the full start.
- **The machine facts and the operating rules are pinned.** They are the `environment` slot of the starting context
  (`server/features/sessions/environment-facts.ts`): at the head of the turn's own message in every call of the turn,
  never a tool result that masking clears. The operating rules (`packages/agent-runtime/src/policy/operating-rules.ts`,
  HW.13) ride with them.
- **A byte-stable prefix.** A prompt cache reuses a prompt up to its first changed byte, and the system prompt comes
  before the whole conversation. So the system prompt holds only what a session keeps (the instructions and the model
  family's preamble), and everything that may change between turns (the memory block, the briefs: environment,
  smoke, plan, acceptance, the file ledger, the map; the handoff; what was recalled) leads the turn's own message
  (`buildStartingContext` → `turnContext`). A later turn sees the earlier ones as they were asked, so a new turn reads
  again only the previous turn's tail. Measured 2026-11-26 on the buildbox Qwen (a 120k-token chat): with the briefs in
  the system prompt, every new message re-read the whole conversation (40–64 s before the first word). A server of
  the person's own (llama.cpp, the buildbox gateway) is sent `cache_prompt: true` (`server/core/llm/providers/openai.ts`),
  so the stable prefix is prefilled once.

## The recitation trailer

A few lines go after the last message of each call, never saved:

```
[Where the work stands (a reminder, not a new request)]
- Plan step: s2: patch the lexer (in_progress)
- Working on: fix the parser
- Task list: 1 of 3 done; next: run the tests
- Acceptance not passing yet: tabs survive a round trip
- This turn: 12 min, model call 17 of 200, 16 tool calls, 1 failed
```

The facts come from the turn's own steps: the last `todo_write`, and the plan tools' answers (`get_plan`, then every
`update_plan_step`). A plan that ended is not recited: a `get_plan` that found none or a closed one, a `close_plan`, or
the loop's `planState` (the session's plan store, asked only when there is a step to recite) saying the person closed
it while the turn ran. A host can add three things. The server adds the code profile's step budget and, when this turn
has written no task list, what the session's PREVIOUS turn left open on its list (read from the session store as the
session's person, once per turn). That list is recited as the earlier turn's, never as the current work:

```
- Left open last turn (not necessarily this request): patch the lexer
```

Only the turn right before counts (an older list is old work), a list with nothing open is left out, and an earlier
list alone never makes a trailer on a turn's first call. Nor does a list from before the person closed the session's
plan (its `endedAt` after that turn started), unless that turn closed the plan itself and wrote the list after. An `openAcceptance` source exists for the acceptance list
and is not wired yet. The first call of a turn with no plan of its own gets no trailer, because the request is right
above it. The trailer sits after the cache-stable prefix, so it never
costs a cache hit.

## The summary's file-state section

With `PrepareDeps.fileStateSection` set, a compaction summary ends with the files the summarised turns touched, never
taken from what the summariser remembers. In Factory's study every compaction method scored worst on file tracking.
The span's files come from the file-state ledger (HORIZON's `FileStatePort.snapshot`, passed as
`{ ledger }`) when it holds entries for those turns, since it also sees files moved by shell commands; with none, or
when the read fails, they come from the tool calls (created, modified, deleted, examined, each with the agent's words
from that round). The header says a file changed only by a shell command may be missing. Paths are JSON-quoted, so a
path with a space or a dash reads back whole. A later compaction merges its list into the earlier one, and the
strongest op wins: a file created and then edited stays created. The summariser is given only the earlier prose, so
it never rewrites the list. One list, whichever source: a summary never carries two.

The section is under `fileStateLedger` (rank 5, the ledger "in every compaction"), not `masking`, so a masking arm
measures masking alone. `loop.ts`, which Q0 owns, passes it in one line at merge:

```ts
fileStateSection: quality !== null && switches.fileStateLedger ? { ledger: (id) => quality.fileState.snapshot(id) } : false,
```

Until that line is added, no summary carries the section.

Proof: `packages/agent-runtime/src/compaction/mask.test.ts`, `tests/unit/quality/verify-recite.test.ts` (the real
turn loop) and `server/features/quality/lanes/context.test.ts`. For HW §4: `compaction/mask-window.test.ts`,
`loop/context-prefix.test.ts`, `server/features/sessions/lean-start.test.ts` and `server/core/llm/local-cold-start.test.ts`.
