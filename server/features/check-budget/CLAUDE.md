# check-budget (A2b.16)

Every extra AI check is a switch with its measured cost. Rules and tables: `docs/architecture/check-budget.md`.

- Pure first: the planner, presets, spend and suggestions live in `packages/agent-runtime/src/checks`; this module stores
  levels, plans, runs and decisions and serves the page.
- Never switch a check off on a suggestion's word: only `decideSuggestion` with a person's `accept` writes it.
- Never let a skipped check allow more: the decorated reviewer escalates, a skipped verifier depth keeps the required checks.
- Spend comes from `ai_ledger` (the project's rows only, through the pure `spendByKind`); an unpriced kind is null, never 0.
- The proof injects each mutant through `checkBudgetHost`'s `planner` option or `ViewDeps`.
- Live sessions reach it through `server/features/sessions/session-checks.ts`; the supervisor's judgment through `./supervisor-judgment.ts`. Proof: `server/features/sessions/verify-session-checks.test.ts`.
