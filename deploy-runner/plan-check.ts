/**
 * cc-deploy plan-check: the runner's pre-gate for the app deploying ITSELF (docs/deploy-runner.md § Updating the app
 * itself). It re-derives the deploy's plan from the canonical repository and exits non-zero when the request's plan
 * (the runner's `{planFile}`) is not exactly that one, or when the version is not a build on the branch. A pre-gate
 * that fails stops the deploy before anything changes.
 *
 *   node deploy-runner/plan-check.ts --repo <path> [--branch main] <planFile>
 *
 * Exit 0: the plan matches (one line says what it holds). 1: refused (one line says why). 2: usage or unreadable file.
 */
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { exactObject, RequestError, str } from '../runner/src/strict.ts';
import { TARGET_ID, VERSION } from './src/config.ts';
import { parsePlan } from './src/request.ts';
import { checkSelfPlan, SHA, type PlanFile } from './src/self-plan.ts';
import { gitPort } from './src/self-plan-git.ts';

export function parsePlanFile(value: unknown): PlanFile {
  const r = exactObject(value, 'planFile', ['targetId', 'jobId', 'version', 'servedVersion', 'self', 'plan']);
  const served = r['servedVersion'];
  const self = r['self'] === null ? null : exactObject(r['self'], 'planFile.self', ['from', 'to']);
  return {
    targetId: str(r['targetId'], 'planFile.targetId', TARGET_ID),
    jobId: str(r['jobId'], 'planFile.jobId', /^[0-9a-f-]{36}$/, 36),
    version: str(r['version'], 'planFile.version', VERSION, 64),
    servedVersion: served === null ? null : str(served, 'planFile.servedVersion', VERSION, 64),
    self:
      self === null
        ? null
        : {
            from: str(self['from'], 'planFile.self.from', SHA, 40),
            to: str(self['to'], 'planFile.self.to', SHA, 40),
          },
    plan: parsePlan(r['plan'], 'planFile.plan'),
  };
}

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { repo: { type: 'string' }, branch: { type: 'string', default: 'main' } },
  });
  const file = positionals[0];
  if (values.repo === undefined || file === undefined || positionals.length !== 1) {
    process.stderr.write('usage: plan-check.ts --repo <path> [--branch main] <planFile>\n');
    return 2;
  }
  let planFile: PlanFile;
  try {
    planFile = parsePlanFile(JSON.parse(readFileSync(file, 'utf8')) as unknown);
  } catch (error) {
    process.stderr.write(
      `plan-check: cannot read ${file}: ${error instanceof RequestError || error instanceof Error ? error.message : String(error)}\n`,
    );
    return 2;
  }
  const verdict = await checkSelfPlan(gitPort(), { repo: values.repo, branch: values.branch, file: planFile });
  if (!verdict.ok) {
    process.stdout.write(`plan-check refused (${verdict.code}): ${verdict.message}\n`);
    return 1;
  }
  const p = verdict.plan;
  process.stdout.write(
    `plan-check: ${p.from.build} → ${p.version}, ${String(p.commits.total)} commit(s), ${String(p.migrations.length)} new migration(s); ${p.classification.reversible ? 'reversible' : `not reversible: ${p.classification.reasons.map((r) => r.what).join('; ')}`}\n`,
  );
  return 0;
}

if (import.meta.main) {
  main().then(
    (code) => process.exit(code),
    (error: unknown) => {
      process.stderr.write(`${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
      process.exit(2);
    },
  );
}
