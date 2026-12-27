# progress (A2b.18)

The live progress board over a project's ledger-style plan file. Rules and format: `docs/architecture/progress-board.md`.

- Pure first: `ledger.ts`, `blockers.ts`, `board.ts`, `writeback.ts` take text and facts, never a clock or a store. `service.ts` runs over a
  `ProgressSource`; `source.ts` is the one real source (tenant transaction, harness host for the plan files).
- A rule a mutant breaks is an entry of `PROGRESS_RULES` (`quiet`, `blocked`, `unblocks`); the proof injects each broken one.
- It reads lanes, attention, machines, work-queue and sessions and edits none of them. An answer goes through
  `attention/questions.ts › answerBatchQuestion`; the plan write is one appended bullet, version-checked.
- The plan path must be one `planFiles()` lists (`LEDGER.md`, `<project data folder>/plans/*.ledger.md`): never a path from the request.
- The agent tool hook (cc55's sessions wiring): `attachHostExtension(ports, PROGRESS, progressToolPort(services, principal))` and the
  `progress` folder in the session's tool folders.
