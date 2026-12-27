# Dependency watch (A5.12)

One automation per project (`server/features/dependency-watch/`). It reads the lockfile (`package-lock.json` or
`pnpm-lock.yaml`), asks the advisory feed (OSV's shape) about what it resolved and the release feed about newer versions,
and plans the changes: each advisory's fix (the highest fixed version per package) first, then a newer release within the
same major. It opens ONE upgrade branch for the set through `UpgradeBranchPort` and runs the project's definition of done on
it with `closeTask` (the verifier's gate). A passing branch is offered (`offer`); a failing one is held with the reason and
never offered. The same set of changes is not opened twice.

The feeds are ports. The real ones go out only through `allowlistedFetch` (the egress allowlist: the advisory host and the
registry); tests use a local fake, so the real advisory host is never called.

**Wired (both modes)**: `dependencyWatchModule` (`server/features/dependency-watch/module.ts`).

- Switching it on makes the project's `dependency_watch` schedule (A5.5); its runs call `runWatchFor` (`run.ts`).
- The `UpgradeBranchPort` is a LANE of the project (`branches.ts`, `deps/upgrade-<plan>`, from HEAD). The lockfile and
  `package.json`'s exact, `^` and `~` ranges are rewritten in the lane's tree and committed there.
- The definition of done runs on that tree as background TEST JOBS (`verifier.ts`, `requireDefinition`: a project with
  no definition is never offered). The verdict is recorded for the Done panel.
- The result is a row of `code_dependency_offers`: `offered` with a notification to the person, or `held` with the
  reason. Its unique key keeps a set from being opened twice.

Endpoints (`src/api/contract/dependency-watch.ts`): `getCodeDependencyWatch`, `setCodeDependencyWatch` (on or off, the
cron) and `runCodeDependencyWatch` (check now).
The Dependencies tab and its offer card are `src/features/code/views/dependency-watch`. <!-- feature: code -->

Proof: `server/features/dependency-watch/verify-dependency-watch.test.ts` (the registered modules on SQLite). The
schedule fires and runs the watch: a real branch in the project's git repository, a real test job passing on it, the
offer; a breaking upgrade's test job fails and the branch is held; mutant `offered-early` caught. Also
`node scripts/verify/dependency-watch.ts` (the feeds through the allowlist only) and `tests/node/dependency-watch/`.
