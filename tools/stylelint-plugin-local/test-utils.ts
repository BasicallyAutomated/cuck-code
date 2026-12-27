/**
 * Test helpers: run Stylelint's programmatic API on inline CSS, either with only the local plugin and the rule
 * under test, or with the real repository config (stylelint.config.js).
 */
import path from 'node:path';
import stylelint from 'stylelint';
import type { Config } from 'stylelint';
import localPlugins from './index.ts';
import { REPO_ROOT } from './utils.ts';

export interface Finding {
  readonly rule: string;
  readonly text: string;
  readonly line: number | undefined;
  readonly column: number | undefined;
}

export interface LintOutcome {
  readonly findings: readonly Finding[];
  /** Option-validation errors: a non-empty list means the rule silently did not run. */
  readonly invalidOptions: readonly string[];
  /** Output after autofix (only when `fix` was requested). */
  readonly output: string | undefined;
}

export interface LintInput {
  readonly code: string;
  /** Repo-relative path the code pretends to live at (drives path-scoped rules and overrides). */
  readonly file?: string;
  readonly fix?: boolean;
}

async function run(options: Parameters<typeof stylelint.lint>[0]): Promise<LintOutcome> {
  const { results, code } = await stylelint.lint({ quietDeprecationWarnings: true, ...options });
  const [result] = results;
  if (result === undefined) throw new Error('stylelint returned no result');
  return {
    findings: result.warnings.map(({ rule, text, line, column }) => ({ rule, text, line, column })),
    invalidOptions: result.invalidOptionWarnings.map(({ text }) => text),
    output: code,
  };
}

const codeFilename = (file: string | undefined): string | undefined =>
  file === undefined ? undefined : path.join(REPO_ROOT, file);

/** Lints with the local plugin and exactly `rules`. */
export function lintWithRules(
  rules: NonNullable<Config['rules']>,
  { code, file, fix = false }: LintInput,
): Promise<LintOutcome> {
  const filename = codeFilename(file);
  return run({
    code,
    ...(filename === undefined ? {} : { codeFilename: filename }),
    config: { plugins: [...localPlugins], rules },
    fix,
  });
}

/** Lints with the repository's stylelint.config.js, exactly as `pnpm lint:css` would for `file`. */
export function lintWithRepoConfig({
  code,
  file = 'packages/ui/src/Example/example.module.css',
}: LintInput): Promise<LintOutcome> {
  return run({
    code,
    codeFilename: path.join(REPO_ROOT, file),
    configFile: path.join(REPO_ROOT, 'stylelint.config.js'),
    cwd: REPO_ROOT,
  });
}

/** `rule: text` lines, for readable assertions. */
export const describeFindings = (outcome: LintOutcome): string[] =>
  outcome.findings.map((finding) => `${finding.rule}: ${finding.text.replace(` (${finding.rule})`, '')}`);

export const rulesOf = (outcome: LintOutcome): string[] =>
  [...new Set(outcome.findings.map((finding) => finding.rule))].sort();
