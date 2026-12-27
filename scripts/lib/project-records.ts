/**
 * The project's own records: its licence and notice, which name the project and its copyright holder by law, its
 * security policy and contribution guide, which speak for the project itself, and its private build record (the ledger and the plans in docs/design/ and docs/w0/), which names the project and the
 * machines it is built on and which a public release snapshot leaves out. Template tooling that audits or rewrites
 * the tree (brand-audit, strip-server) leaves them alone.
 */
export const PROJECT_RECORDS: ReadonlySet<string> = new Set([
  'LICENSE',
  'NOTICE',
  'SECURITY.md',
  'CONTRIBUTING.md',
  'LEDGER.md',
  // The owner's machine names and hosts for check:private-infra; never ships (scripts/private-infra.ts NEVER_SHIP).
  'scripts/private-infra.local.json',
]);
export const PROJECT_RECORD_DIRS: readonly string[] = ['docs/design/', 'docs/w0/'];
/**
 * The licence each publishable first-party package ships beside its code (packages/<name>/LICENSE): the root licence's
 * text, naming the copyright holder by law like it. A vendored package's own licence names its authors, not ours.
 */
const FIRST_PARTY_PACKAGE_LICENCES: ReadonlySet<string> = new Set([
  'packages/agent-runtime/LICENSE',
  'packages/model-routing/LICENSE',
  'packages/sdk/LICENSE',
  'packages/tool-host/LICENSE',
]);

/** True for a repo-relative posix path that is one of the project's records. */
export const isProjectRecord = (posix: string): boolean =>
  PROJECT_RECORDS.has(posix) ||
  FIRST_PARTY_PACKAGE_LICENCES.has(posix) ||
  PROJECT_RECORD_DIRS.some((dir) => posix.startsWith(dir));
