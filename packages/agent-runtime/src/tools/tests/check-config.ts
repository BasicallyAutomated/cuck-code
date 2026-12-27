/**
 * The checks' own configuration: what the done gate's harness check (server/features/done-definitions/
 * harness-change.ts) calls a harness change, and so what `propose_test_change` (./propose-change.ts) must take a card
 * for (backlog approval-card-pending-stall: the gate named vite.config and tsconfig changes and pointed at the tool,
 * which refused them as "not a test"). One classifier for both. Pure.
 *
 *  - a test runner's own config (vitest, vite, jest, ava, mocha; pytest.ini, mypy.ini), any change counts;
 *  - tsconfig*.json and jsconfig*.json (their `include`, `exclude` and strictness options count);
 *  - package.json (its test scripts and runner sections), pyproject.toml, setup.cfg, tox.ini (their pytest and mypy
 *    sections).
 */
export const RUNNER_CONFIG =
  /(?:^|\/)(?:vitest\.(?:config|workspace)|vite\.config|jest\.config|ava\.config)\.[cm]?[jt]s$|(?:^|\/)\.mocharc(?:\.[a-z]+)?$|(?:^|\/)(?:pytest|mypy)\.ini$|(?:^|\/)jest\.config\.json$/;
export const TS_CONFIG = /(?:^|\/)[jt]sconfig[^/]*\.json$/;
export const PY_CONFIG = /(?:^|\/)(?:pyproject\.toml|setup\.cfg|tox\.ini)$/;
const PACKAGE = /(?:^|\/)package\.json$/;

/** Whether `path` (root-relative, forward slashes) configures the checks the done gate runs. */
export const isCheckConfigFile = (path: string): boolean =>
  PACKAGE.test(path) || TS_CONFIG.test(path) || RUNNER_CONFIG.test(path) || PY_CONFIG.test(path);
