/**
 * plan-check's node half (packaging/self-update/bin/plan-check, a runner pre-gate of the self target): the plan the
 * person accepted on the card must be the plan THIS host derives from the canonical repository for the same two
 * commits, or the deploy stops before anything changes. The card is made inside the container, where an agent runs;
 * this check runs outside it, so a card whose plan was forged in there (a migration left out, a schema step hidden)
 * still cannot pass.
 *
 * The rules are not repeated here: this is the runner's own check (`checkSelfPlan` in deploy-runner/src/self-plan.ts,
 * the same derivation the app's desk calls), over root's MIRROR of the branch, with every git through lib/git-clean.
 * The one thing added is the running container's own word: its image's commit label must be the request's `self.from`.
 *
 *   node plan-check.ts --from <running image's commit> [--version <v>] --plan <file> --repo <mirror> --branch <name>
 *
 * Exit 0: the plans are equal. Exit 1: they differ, or the deploy is refused (not on the branch, an applied migration
 * edited, not newer, a ref shadowing a commit). Exit 2: a bad argument or an unreadable plan file. One line on stderr
 * says which; nothing of the plan's text is printed.
 */
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { parsePlanFile } from '../../../deploy-runner/plan-check.ts';
import { checkSelfPlan, SHA, type GitPort, type PlanFile } from '../../../deploy-runner/src/self-plan.ts';

/** The wrapper every root git on this host goes through (no config but the mirror's own, no attributes, no hooks). */
const GIT_CLEAN = path.join(import.meta.dirname, 'git-clean');

/** The shared check's git port over lib/git-clean (argv only, never a shell), on the mirror it is handed. */
export function cleanGitPort(gitClean = GIT_CLEAN): GitPort {
  return {
    run: (repo, args) =>
      new Promise((resolve) => {
        execFile(
          gitClean,
          [`--git-dir=${repo}`, ...args],
          { maxBuffer: 64 * 1024 * 1024, timeout: 120_000, killSignal: 'SIGKILL' },
          (error, stdout) => {
            resolve({ code: error === null ? 0 : typeof error.code === 'number' ? error.code : 124, stdout });
          },
        );
      }),
  };
}

/** The verdict, as an exit code and one line (nothing of the plan's text). */
export async function judge(
  file: PlanFile,
  options: { readonly from: string; readonly repo: string; readonly branch: string; readonly git?: GitPort },
): Promise<{ readonly code: 0 | 1; readonly line: string }> {
  if (file.self?.from !== options.from) {
    return { code: 1, line: `the request's running build is not the one the running image was built from` };
  }
  const verdict = await checkSelfPlan(options.git ?? cleanGitPort(), {
    repo: options.repo,
    branch: options.branch,
    file,
  });
  if (!verdict.ok) return { code: 1, line: `refused (${verdict.code}): ${verdict.message}` };
  const p = verdict.plan;
  return {
    code: 0,
    line: `the card's plan is this host's plan for ${p.from.build} → ${p.version}: ${String(p.migrations.length)} new migration(s), ${p.classification.reversible ? 'reversible' : 'not reversible'}`,
  };
}

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: {
      from: { type: 'string' },
      version: { type: 'string' },
      plan: { type: 'string' },
      repo: { type: 'string' },
      branch: { type: 'string' },
    },
  });
  const { from, version, plan, repo, branch } = values;
  if (from === undefined || !SHA.test(from) || !plan || !repo || !branch) {
    process.stderr.write('plan-check: --from <40 hex>, --plan, --repo and --branch are required\n');
    return 2;
  }
  let file: PlanFile;
  try {
    file = parsePlanFile(JSON.parse(readFileSync(plan, 'utf8')) as unknown);
  } catch {
    process.stderr.write('plan-check: the plan file cannot be read\n');
    return 2;
  }
  if (version !== undefined && version !== file.version) {
    process.stderr.write(`plan-check: the plan file is for ${file.version}, not ${version}\n`);
    return 1;
  }
  const answer = await judge(file, { from, repo, branch });
  process.stderr.write(`plan-check: ${answer.line}\n`);
  return answer.code;
}

if (import.meta.main) {
  process.exitCode = await main();
}
