# Run a hand-off proof round

A proof round checks that the docs are enough for a weaker agent. It does not check the code. Each task in the
[task bank](../handoff/task-bank.md) goes to a fresh agent with only the repository, and the result is scored
against the task's "Done when". Every gap the agent hits becomes a docs fix. Run a round after a wave that changed
how things are added, and before a hand-off.

## Steps

1. **Pick the round's id and agent.** The id is the date and the agent, such as `2026-10-20-haiku`. Use a model
   weaker than the one that wrote the docs: that is the point of the test.
2. **Start every task from a clean tree.** Use a fresh clone or worktree of the commit under test, with no notes,
   no earlier transcript and no memory files. The agent's only instructions are the task's **Prompt**, copied word
   for word, plus this sentence: "Read AGENTS.md first. When you are done, list the docs you opened, in order."
3. **Let it finish without help.** Do not answer its questions. If it asks one, write the question down as a gap
   and tell it to decide for itself. Note the wall-clock minutes.
4. **Grade it** against the task's entry in the bank:
   - **pass**: everything in "Done when" holds, and `pnpm verify` is green. Run verify in steps, as AGENTS.md says.
   - **partial**: the feature works, but a gate fails or one part of "Done when" is missing.
   - **fail**: anything else, including an agent that gave up or went off course.
   - Compare `git diff --stat` with the task's "Expected files". Files it touched beyond those are
     `unexpectedFiles`.
5. **Record each run** as one file, docs/handoff/results/(round)-(task).json, for example
   docs/handoff/results/2026-10-20-haiku-T01.json:

   ```json
   {
     "round": "2026-10-20-haiku",
     "date": "2026-10-20",
     "agent": "claude-haiku-4-5",
     "task": "T01",
     "outcome": "partial",
     "minutes": 22,
     "docsRead": ["AGENTS.md", "docs/recipes/add-a-tab.md", "docs/map/features/files.md"],
     "unexpectedFiles": ["src/app/shell/AppShell.tsx"],
     "gaps": ["add-a-tab does not say that the card's hand-written block must be filled in"],
     "notes": "Left TODO(card) in the card; check:docs caught it."
   }
   ```

   `docsRead`, `unexpectedFiles`, `gaps`, `minutes` and `notes` are optional. `round`, `date`, `agent`, `task` and
   `outcome` are required.

6. **Write the scorecard:** run `pnpm handoff:scorecard`. It rewrites `docs/handoff-scorecard.md` and rejects a
   result with a missing field, an unknown task or a bad outcome. `pnpm docs:gen` runs it too.
7. **Fix the docs.** For each gap, fix the recipe, the card or AGENTS.md that should have answered it. Keep the
   result files as they are: they record what that round's docs were like. The next round shows whether the fix
   worked.
8. **Commit** the results, the scorecard and the docs fixes together.

## Tests to add

- None for a round itself: the results are data. `scripts/handoff-scorecard.test.ts` covers the scorecard
  generator, and `pnpm check:docs` fails when `docs/handoff-scorecard.md` is stale or a result file is invalid.
- When you add a task to the bank, give it a new id (never reuse one), a Prompt, "Should read", "Expected files"
  and "Done when", then run `pnpm handoff:scorecard`.

**Done when:** every task in the round has a result file, `pnpm handoff:scorecard` has rewritten the scorecard,
each gap has a docs fix (or a backlog entry), and `pnpm check:docs` is green.
