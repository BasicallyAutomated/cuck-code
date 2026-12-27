# The quality program (round two, A5.42)

Round two raises the quality of the code an agent writes, and its odds of finishing long multi-session work. Each item
of the program is a **switch**, so each can be measured against its own off arm by the end-task benchmark (A5.43) and
switched off, or deleted, when it does not help. This page is the foundation every lane builds on: the switches, the
seams the turn loop asks, the starting context's composer, and which file each lane owns.

**Every switch off is the code as it was before round two, exactly.** That arm is `baseline`, the benchmark's
"before" number (B0). `tests/unit/quality/verify-quality-seams.test.ts` proves it on a recorded turn.

## The switches

`packages/agent-runtime/src/quality/switches.ts` holds `QUALITY_ITEMS`: one row per switch, with its rank in the
program, its tier, its default and the lane that builds it.

**Every switch is on by default** (2026-11-27). Tier B waited off for the
end-task benchmark to prove it, and the benchmark's first tasks were too easy to separate anything (5/5 with and
without); quality comes first and a local model's tokens are free, so it runs. The tier now records only where the
evidence came from. Any switch can still be turned off by a project's setting or a benchmark arm, and is, where the
benchmark shows it losing.

| Tier  | Default | Where the evidence came from                                                             |
| ----- | ------- | ---------------------------------------------------------------------------------------- |
| **A** | on      | Strong outside evidence and low cost.                                                    |
| **B** | on      | The program's own reasoning; not yet separated by the benchmark (it may switch one off). |
| **C** | on      | Costly (machine time, extra attempts); the cost accepted for the quality.                |

A run's switches resolve **switch by switch**:

1. the server's benchmark arm, `CUCK_QUALITY_ARM`. It is never stored and wins over every project. Its value is a
   standard arm's name (`baseline`, `defaults`, `allOn`) or JSON `{name, switches, knowledgeMode}`. An unreadable
   value refuses to boot: a run on the wrong arm would give a wrong number, not a failed run;
2. the project's own value (`quality_settings`, `GET`/`PATCH /v1/code/projects/:projectId/quality`, work access);
3. the default (every switch on).

Screening arms come from `leaveOneOut(key)` (all on, minus one) and `addOne(key)` (baseline, plus one). A project row
holds only the switches it set, so a default the benchmark changes reaches every project that never chose.

## The seams

`packages/agent-runtime/src/quality/ports.ts` defines the ports. The turn loop (`loop.ts`) asks them only through
`quality/loop-seams.ts`, and only while their switches are on. With every switch off the loop asks none of them.

| Seam                                         | When the loop asks it                                      | What it can do                                                               | Owner   |
| -------------------------------------------- | ---------------------------------------------------------- | ---------------------------------------------------------------------------- | ------- |
| `SyntaxGatePort` (`syntaxGate`)              | before each tool call runs                                 | refuse an edit whose result does not parse (`quality.syntax`)                | GATE    |
| `TestProtectPort` (`testProtect`)            | before each tool call, after the syntax gate               | refuse an edit to an existing test or spec (`quality.tests`); flag weakening | TESTS   |
| `StopGatePort` `done` (`stopGate`)           | when the model ends its turn (after the project's hooks)   | send the model back with what failed                                         | GATE    |
| `reviewStopGate` (`diffReviewer`)            | the same, next                                             | send back the reviewer's surviving findings                                  | REVIEW  |
| `checkStopGate` diff-size, duplication       | the same, next (`diffCap`, `duplication`)                  | send back a failed quality check's findings                                  | HYGIENE |
| `StopGatePort` `session-end`                 | the same, last (`sessionEnd`)                              | send back what the session's end still needs                                 | HORIZON |
| `FileStatePort` (`fileStateLedger`)          | after each tool step, with the round's words as its intent | record created, modified, examined or deleted files                          | HORIZON |
| `ContextShapePort` (`masking`, `recitation`) | before each model call                                     | mask old tool results; add the recitation trailer                            | CONTEXT |

CONTEXT's masking, trailer and summary file list: [the context budget](context-budget.md).

The rules a seam keeps, whatever its body:

- **Stop gates are bounded.** They send a turn back at most `MAX_QUALITY_RETURNS` (3) times. Past that, or when a gate
  throws, the turn ends `interrupted` with `not done: <check>`. It is never reported done.
- **A pre-tool seam that throws lets the call through.** It checks an edit; it is never the edit's only way to run.
- **The reviewer never sees the transcript.** `ReviewInput` has no steps, by type.
- **Context shaping is never saved.** It changes only what one call is sent. The saved history stays as it happened.
- **The ledger never fails a step.** A failing `record` is ignored.

The quality check kinds `review`, `repro`, `duplication` and `diff-size` (`checks/kinds.ts › QUALITY_CHECK_KINDS`)
are a list of their own, not the check budget's `CHECK_KINDS`. Each is a stub in `checks/kind-<kind>.ts` that answers
`skipped` ("not built yet"), never `passed`. The verifier's registry is `verifier/checks.ts › QUALITY_CHECKS`.

## The starting context

`server/features/sessions/start-context.ts` composes one ordered list of slots, `rules`, `smoke`, `plan`, `acceptance`,
`handoff`, `fileLedger` and `map`, after the session's own sections (the working policy, the instruction files and the
documents). A slot runs only while its switch is on, and a slot with nothing to say, or one that fails, is left out.

- **In-hub sessions:** the composed sections come after the session's own (`service.ts › buildRuntime`).
- **Claude Code:** a run gets the same text through `claude-context.ts`, on every SessionStart (startup, resume, and
  after its own compaction: `reason`).
- **`rules`** is the composer's own slot. It shows the quality rules (`policy/working-policy.ts ›
QUALITY_POLICY_RULES`) whose items are on. With the defaults, that is the two test-protection rules. They are not
  `WORKING_POLICY_RULES`: those are the owner's policy for every project and reader, and these leave with the item
  they describe.

The recitation trailer is not a slot. The runtime adds it to each model call, through `ContextShapePort`.

## Who owns which file

Q0 owns the shared files, and no other lane edits them: `loop.ts`, `sessions/service.ts`, `sessions/claude-context.ts`,
`checks/kinds.ts`, `verifier/checks.ts`, `policy/working-policy.ts`, `src/api/contract/quality.ts`, and everything in
`quality/` except the stubs. Each lane replaces only the body of its own files:

| Lane    | Its stub files                                                                                               |
| ------- | ------------------------------------------------------------------------------------------------------------ |
| GATE    | `quality/stubs/syntax-gate.ts`, `quality/stubs/done-gate.ts`, `server/features/quality/lanes/gate.ts`        |
| TESTS   | `quality/stubs/test-protect.ts`, `checks/kind-repro.ts`, `server/features/quality/lanes/tests.ts`            |
| HORIZON | `quality/stubs/file-state.ts`, `server/features/quality/lanes/horizon.ts` (the start slots and the end gate) |
| CONTEXT | `quality/stubs/context.ts`, `server/features/quality/lanes/context.ts`                                       |
| REVIEW  | `quality/stubs/review.ts`, `checks/kind-review.ts`, `server/features/quality/lanes/review.ts`                |
| HYGIENE | `checks/kind-duplication.ts`, `checks/kind-diff-size.ts`, `server/features/quality/lanes/hygiene.ts`         |
| K3      | `server/features/quality/lanes/k3.ts` (the map's start slot)                                                 |

`server/features/quality/wiring.ts` merges the lanes' wiring. The first lane to give a port owns it; stop gates and
start slots add up. A lane needing server state (an approval store, the definition of done) builds it in its own
`lanes/<lane>.ts`, never in a shared file.

## Adding or retiring an item

- **Adding one:** a row in `QUALITY_ITEMS`, the same key in `CODE_QUALITY_SWITCH_KEYS` (the proof pins the two lists
  together), and its seam behind its switch.
- **Retiring one** (the benchmark's rule, § 3.6 of the program): delete the row, its key, its code and its rules. A
  stored project value for a removed key is ignored on read.

Proof: `tests/unit/quality/verify-quality-seams.test.ts`. A recorded turn is byte-identical with no bundle and with the
stubs at every standard arm, every add-one arm and every leave-one-out arm. Each seam's mutant (a refusing gate, a
returning stop gate, a throwing one, a reviewer with findings, a trailer, a mask, a ledger) changes the turn only
while its switch is on. `server/features/quality/quality.test.ts` covers the routes and the composer.
