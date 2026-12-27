/**
 * verify-working-policy (ledger A4g.14): the working policy is every session's default, and it is MECHANICAL.
 *
 *   node scripts/verify/working-policy.ts            (this file, through its runner there): the checks, then the four
 *                                                    mutants (each edits one line of source, re-runs the checks in a
 *                                                    child, must make them fail, and restores it); it edits source, so
 *                                                    never run it beside another run in the same tree
 *   node server/features/tools/verify-working-policy.ts --checks   the checks only (what each mutant run executes)
 *
 * | Claim | Negative control |
 * | --- | --- |
 * | a server session's opening sections (server/features/tools/session.ts › `instructionSections`) start with the policy, before the project's instruction files, and the starting context lists it WITH its text; the system prompt the model is sent holds it | MUTANT the policy left out of the server's prompt |
 * | a local session's default (packages/cli/src/instructions.ts › `cliDefaultSections`, what local mode's backend uses) starts with the same text | MUTANT the policy left out of the CLI's prompt |
 * | a scripted-model session in a sample repo, on a speed-first project: its change runs only the touched files' tests (the change's unit test and its proof), its merge step the same, its gate step the full suite | — |
 * | the same session on the same repo with the project switched to thorough (its stored settings, read through the server's own `projectView`): the merge step runs the full suite, and the prompt says thorough | MUTANT the setting ignored in `run_tests`; MUTANT the setting ignored where the project's settings are read |
 *
 * The session is the real agent runtime with a scripted model, the real `run_tests` tool, the server's real TESTS port
 * (server/features/lanes/tool-ports.ts › `testsToolPort`) over a real background test-job service (snapshots, the
 * import-graph selection, a hub admission queue) running `node --test` in a real git repository.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { workingPolicyText, type TestPolicy } from '../../../packages/agent-runtime/src/policy/working-policy.ts';
import { cliDefaultSections } from '../../../packages/cli/src/instructions.ts';
import { instructionSections } from './session.ts';
import { APP_FOLDER, policyWorld, type PolicyRun } from './verify-working-policy-world.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

interface Check {
  readonly name: string;
  readonly ok: boolean;
  readonly evidence: string;
}

async function checks(): Promise<readonly Check[]> {
  const results: Check[] = [];
  const world = await policyWorld();
  try {
    // 1. The server's default sections, with and without instruction files.
    const bare = await instructionSections(null, APP_FOLDER)();
    const withFiles = await instructionSections(() => Promise.resolve(world.instructions), APP_FOLDER)();
    const speed = workingPolicyText('speed-first');
    results.push({
      name: 'server: every session’s opening sections start with the working policy (no files, and before AGENTS.md)',
      ok:
        bare[0]?.text === speed &&
        withFiles[0]?.text === speed &&
        withFiles.some((section) => section.label === 'AGENTS.md') &&
        withFiles[0].shown === true,
      evidence: `no files: [${bare.map((s) => s.label).join(', ')}]; with files: [${withFiles.map((s) => s.label).join(', ')}]`,
    });
    // 2. The CLI's local mode.
    const local = await cliDefaultSections()();
    results.push({
      name: 'CLI local mode: a local session’s default sections start with the same policy text',
      ok: local[0]?.text === speed && local[0].label === 'Working policy (speed first)',
      evidence: `[${local.map((s) => `${s.label} (${String(s.text.length)} chars)`).join(', ')}]`,
    });
    // 3–4. The session, speed first then thorough.
    const runs: Record<TestPolicy, PolicyRun> = {
      'speed-first': await world.session('speed-first'),
      thorough: await world.session('thorough'),
    };
    for (const policy of ['speed-first', 'thorough'] as const) {
      const run = runs[policy];
      const text = workingPolicyText(policy);
      results.push({
        name: `[${policy}] the starting context lists the policy with its text, and the model was sent it`,
        ok:
          run.context.some(
            (item) =>
              item.label === `Working policy (${policy === 'thorough' ? 'thorough' : 'speed first'})` &&
              item.text === text,
          ) && run.system.startsWith(text),
        evidence: `context: [${run.context.map((item) => `${item.label}${item.text === undefined ? '' : ' +text'}`).join(', ')}]; system prompt starts with the policy: ${String(run.system.startsWith(text))}`,
      });
    }
    const touched = ['src/clamp.proof.test.mjs', 'src/clamp.test.mjs'];
    const files = (job: PolicyRun['jobs']['change']): string =>
      job.files === null ? 'ALL' : [...job.files].sort().join(',');
    const s = runs['speed-first'].jobs;
    results.push({
      name: '[speed-first] the change runs only the touched files’ tests and its proof; the merge the same; the gate the full suite',
      ok:
        files(s.change) === touched.join(',') &&
        files(s.merge) === touched.join(',') &&
        s.gate.files === null &&
        s.change.summary?.total === 2 &&
        s.gate.summary?.total === 4 &&
        s.gate.status === 'passed',
      evidence: `change: ${files(s.change)} (${String(s.change.summary?.total)} tests, ${s.change.status}); merge: ${files(s.merge)} (${s.merge.selection?.why ?? ''}); gate: ${files(s.gate)} (${String(s.gate.summary?.total)} tests, ${s.gate.status})`,
    });
    const t = runs.thorough.jobs;
    results.push({
      name: '[thorough] the same session’s merge step runs the full suite (the change stays targeted)',
      ok:
        files(t.change) === touched.join(',') &&
        t.merge.files === null &&
        t.merge.summary?.total === 4 &&
        t.merge.selection?.policy === 'thorough',
      evidence: `change: ${files(t.change)}; merge: ${files(t.merge)} (${String(t.merge.summary?.total)} tests; ${t.merge.selection?.why ?? ''}); gate: ${files(t.gate)}`,
    });
  } finally {
    await world.dispose();
  }
  return results;
}

/** One line of source broken; the checks must fail with it. */
const MUTANTS: readonly (readonly [string, string, string, string])[] = [
  [
    'the policy left out of the server’s prompt',
    'server/features/tools/session.ts',
    'const opening: readonly ContextSection[] = [workingPolicySection(mode)];',
    'const opening: readonly ContextSection[] = [];',
  ],
  [
    'the policy left out of the CLI’s prompt',
    'packages/cli/src/instructions.ts',
    '      workingPolicySection(policy),\n',
    '',
  ],
  [
    'the setting ignored by run_tests',
    'packages/agent-runtime/src/tools/tests/index.ts',
    'const selected = testSelection(policy, step);',
    'const selected = testSelection(DEFAULT_TEST_POLICY, step);',
  ],
  [
    'the setting ignored where the project’s settings are read',
    'server/features/code/projects-service.ts',
    "testPolicy: isTestPolicy(stored['testPolicy']) ? stored['testPolicy'] : d.testPolicy,",
    'testPolicy: d.testPolicy,',
  ],
];

function print(results: readonly Check[]): number {
  let failed = 0;
  for (const result of results) {
    if (!result.ok) failed += 1;
    process.stdout.write(`${result.ok ? 'PASS' : 'FAIL'}  ${result.name}\n      ${result.evidence}\n`);
  }
  return failed;
}

if (process.argv.includes('--checks')) {
  process.exit(print(await checks()) === 0 ? 0 : 1);
}

const started = Date.now();
const failed = print(await checks());
let caught = 0;
for (const [name, file, from, to] of MUTANTS) {
  const at = path.join(ROOT, file);
  const source = readFileSync(at, 'utf8');
  if (!source.includes(from)) {
    process.stdout.write(`MISSING  MUTANT ${name} (${file} changed: update the mutant)\n`);
    continue;
  }
  writeFileSync(at, source.replace(from, to));
  let run: ReturnType<typeof spawnSync>;
  try {
    run = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--checks'], { cwd: ROOT, encoding: 'utf8' });
  } finally {
    writeFileSync(at, source);
  }
  const fails = String(run.stdout)
    .split('\n')
    .filter((line) => line.startsWith('FAIL'))
    .map((line) => line.slice(6));
  const killed = run.status !== 0 && fails.length > 0;
  if (killed) caught += 1;
  process.stdout.write(
    `${killed ? 'CAUGHT  ' : 'SURVIVED'} MUTANT ${name}: ${fails.join(' | ') || `exit ${String(run.status)}`}\n`,
  );
}
process.stdout.write(
  `\nverify-working-policy: ${failed === 0 ? 'all' : `${String(failed)} FAILED of the`} checks, ${String(caught)}/${String(MUTANTS.length)} mutants caught in ${String(Math.round((Date.now() - started) / 1000))} s\n`,
);
process.exit(failed === 0 && caught === MUTANTS.length ? 0 : 1);
