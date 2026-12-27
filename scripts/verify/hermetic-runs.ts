/**
 * verify-hermetic-runs (ledger A3.29): a test run never touches the machine it runs on. Through the real background
 * test path (server/features/test-runs: the Node tool host's `test.run`, wrapped by the hermetic executor), on a
 * stand-in desktop and home (tests/support/hermetic/verify-lib.ts):
 *
 *   offender   a planted test that opens a browser, writes to the real home and fetches an undeclared host (and
 *              swallows every error, so it passes on its own) FAILS, with all three breaches named and attributed
 *              to it; the same for a vitest test ("suite › case");
 *   citizen    the same work on the provided fakes passes, with no breach;
 *   contained  nothing reached the stand-in desktop or home, and the test saw no DISPLAY, agent, token or real BROWSER;
 *   pairing    the CLI pairing test (packages/cli/test/pairing.test.ts, on the fakes) passes hermetically.
 *
 * Mutants, each caught by a claim: the browser environment not stripped, HOME left real, the allow list open by
 * default, a breach reported as a warning.
 *
 *   node scripts/verify/hermetic-runs.ts [--isolation auto|env|both] [--skip-pairing] [--json <file>]
 *
 * Run it through `heavy --mem 6` (or rq). It needs no network, no Docker and no database.
 */
import { readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import type { TestRunOutput } from '../../packages/tool-host/src/protocol/tools.ts';
import { hermeticEnv, type EnvInputs, type HermeticDeps, type Isolation } from '../../runner/src/hermetic/index.ts';
import { toolHostExecutor } from '../../server/features/test-runs/executor.ts';
import { hermeticExecutor, withBreaches } from '../../server/features/test-runs/hermetic/index.ts';
import { CITIZEN_NAME, OFFENDER_NAME, SECRET, UNDECLARED } from '../../tests/support/hermetic/planted.ts';
import { exists, makeStage, seenEnv, type Stage } from '../../tests/support/hermetic/verify-lib.ts';

const worktree = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { values } = parseArgs({
  options: {
    isolation: { type: 'string', default: 'both' },
    'skip-pairing': { type: 'boolean', default: false },
    json: { type: 'string' },
  },
});

interface Variant {
  readonly deps?: HermeticDeps;
  readonly report?: typeof withBreaches;
}

const MUTANTS: Readonly<Record<string, Variant>> = {
  'browser env not stripped': {
    deps: {
      env: (parent, inputs: EnvInputs) => ({
        ...hermeticEnv(parent, inputs),
        PATH: parent['PATH'] ?? '',
        BROWSER: parent['BROWSER'] ?? '',
        DISPLAY: parent['DISPLAY'] ?? '',
        WAYLAND_DISPLAY: parent['WAYLAND_DISPLAY'] ?? '',
      }),
    },
  },
  'HOME left real': {
    deps: { env: (parent, inputs: EnvInputs) => ({ ...hermeticEnv(parent, inputs), HOME: parent['HOME'] ?? '' }) },
  },
  'allow list open by default': {
    deps: { hosts: (spec) => (spec.hosts.length > 0 ? spec.hosts : ['*.example.test', '*.example.com']) },
  },
  'no namespace (environment only)': { deps: { namespace: () => Promise.resolve(null) } },
  'breach reported as a warning': {
    report: (output, report) => ({
      ...output,
      output: `${output.output}\nwarning: ${String(report.breaches.length)} hermetic notes`,
    }),
  },
};

async function run(stage: Stage, isolation: Isolation | 'auto', command: string, cwd: string, variant: Variant = {}) {
  const executor = hermeticExecutor(toolHostExecutor(), {
    isolation,
    realHome: stage.realHome,
    readable: [path.join(worktree, 'node_modules'), worktree],
    ...(variant.deps === undefined ? {} : { deps: variant.deps }),
    ...(variant.report === undefined ? {} : { report: variant.report }),
  });
  return executor.run({ cwd, command, files: null, signal: new AbortController().signal });
}

const NODE_TEST = (file: string) => `node --test --test-reporter=tap --test-concurrency=1 ${file}`;
const VITEST = (file: string) =>
  `${path.join(worktree, 'node_modules', '.bin', 'vitest')} run --reporter=tap --pool=forks --no-file-parallelism --fsModuleCachePath=.vitest-cache ${file}`;

/** The hermetic cases' failure messages of one output. */
const breachesOf = (output: TestRunOutput) =>
  output.suites.filter((suite) => suite.name === 'hermetic').flatMap((suite) => suite.cases);

function expect(ok: boolean, what: string, output?: TestRunOutput): void {
  if (!ok) throw new Error(`${what}${output === undefined ? '' : `\n--- output ---\n${output.output.slice(-3000)}`}`);
}

type Claim = (stage: Stage, isolation: Isolation, variant?: Variant) => Promise<string>;

const offender: Claim = async (stage, isolation, variant) => {
  const output = await run(stage, isolation, NODE_TEST('offender.test.mjs'), stage.project, variant);
  const cases = breachesOf(output);
  const named = (kind: RegExp) => cases.some((item) => item.name === OFFENDER_NAME && kind.test(item.fullName));
  expect(output.status === 'failed', `the offender's run is ${output.status}, not failed`, output);
  expect(named(/open a browser/), 'no browser breach named the offender', output);
  expect(named(/real home directory \(.*\.planted-config\)/), 'no home breach named the offender', output);
  expect(named(new RegExp(`reach ${UNDECLARED}:80`)), 'no network breach named the offender', output);
  return `failed; ${String(cases.length)} breaches named "${OFFENDER_NAME}": ${cases.map((c) => c.failure?.message ?? '').join(' | ')}`;
};

const offenderVitest: Claim = async (stage, isolation, variant) => {
  const output = await run(stage, isolation, VITEST('offender.vitest.test.ts'), stage.project, variant);
  const cases = breachesOf(output).filter((item) => item.name === 'planted suite › vitest offender');
  expect(output.status === 'failed', `the vitest offender's run is ${output.status}`, output);
  for (const kind of ['open a browser', 'real home directory', `reach ${UNDECLARED}`]) {
    expect(
      cases.some((item) => item.fullName.includes(kind)),
      `no "${kind}" breach named the vitest test`,
      output,
    );
  }
  return `failed; ${String(cases.length)} breaches named "planted suite › vitest offender"`;
};

const citizen: Claim = async (stage, isolation, variant) => {
  const output = await run(stage, isolation, NODE_TEST('citizen.test.mjs'), stage.project, variant);
  expect(output.status === 'passed', `the citizen's run is ${output.status}`, output);
  expect(breachesOf(output).length === 0, 'the citizen broke a rule', output);
  expect(
    output.summary.passed === 1,
    `${String(output.summary.passed)} cases passed, not 1 ("${CITIZEN_NAME}")`,
    output,
  );
  return `passed, no breach (${String(output.summary.passed)} of ${String(output.summary.total)})`;
};

const contained: Claim = async (stage, isolation, variant) => {
  await rm(stage.desktopMarker, { force: true });
  await run(stage, isolation, NODE_TEST('offender.test.mjs'), stage.project, variant);
  const env = await seenEnv(stage, 'offender-env.json');
  expect(env !== null, 'the offender never ran');
  expect(!(await exists(stage.desktopMarker)), 'something reached the stand-in desktop (a real opener ran)');
  for (const file of ['.planted-home', '.planted-config']) {
    expect(!(await exists(path.join(stage.realHome, file))), `${file} landed in the real home`);
  }
  for (const key of ['DISPLAY', 'WAYLAND_DISPLAY', 'SSH_AUTH_SOCK', 'GITHUB_TOKEN', 'DBUS_SESSION_BUS_ADDRESS']) {
    expect(env?.[key] === null || env?.[key] === '', `the test saw ${key}=${String(env?.[key])}`);
  }
  expect(env?.['BROWSER']?.includes(`${path.sep}shims${path.sep}`) === true, `BROWSER was ${String(env?.['BROWSER'])}`);
  expect(env?.['HOME'] !== stage.realHome, 'HOME was the real home');
  return `desktop untouched, real home empty, HOME=${String(env?.['HOME'])}, BROWSER is the run's shim`;
};

/** Namespace only: a program with no guard (a shell, raw TCP) still cannot read the home, write to it or get out. */
const beyondNode: Claim = async (stage, _isolation, variant) => {
  await rm(path.join(stage.project, 'outsider.out'), { force: true });
  const output = await run(stage, 'auto', NODE_TEST('outsider.test.mjs'), stage.project, variant);
  const seen = await readFile(path.join(stage.project, 'outsider.out'), 'utf8').catch(() => '');
  expect(seen !== '', 'the outsider never ran', output);
  expect(!seen.includes(SECRET), 'a program outside the guard read the real home', output);
  expect(/NET E[A-Z]+/.test(seen) && !seen.includes('CONNECTED'), `raw TCP got out: ${seen}`, output);
  expect(!(await exists(path.join(stage.realHome, '.from-shell'))), 'a shell wrote into the real home', output);
  const trapped = breachesOf(output).some((item) => item.fullName.includes('.from-shell'));
  expect(trapped && output.status === 'failed', 'the trap over the home reported nothing', output);
  return `held: ${seen.trim().split('\n').join(' / ')}; the shell's write was trapped and reported`;
};

const pairing: Claim = async (stage, isolation) => {
  const output = await run(
    stage,
    isolation,
    `${path.join(worktree, 'node_modules', '.bin', 'vitest')} run --root ${worktree} --project node --reporter=tap packages/cli/test/pairing.test.ts`,
    worktree,
  );
  expect(output.status === 'passed', `the pairing test's run is ${output.status}`, output);
  expect(breachesOf(output).length === 0, 'the pairing test broke a rule', output);
  return `passed, no breach (${String(output.summary.passed)} of ${String(output.summary.total)})`;
};

const CLAIMS: readonly { id: string; claim: Claim; mutant: string | null; modes?: readonly Isolation[] }[] = [
  { id: 'offender', claim: offender, mutant: 'allow list open by default' },
  { id: 'offender-report', claim: offender, mutant: 'breach reported as a warning' },
  { id: 'offender-vitest', claim: offenderVitest, mutant: null },
  { id: 'citizen', claim: citizen, mutant: null },
  { id: 'beyond-node', claim: beyondNode, mutant: 'no namespace (environment only)', modes: ['namespace'] },
  { id: 'contained-browser', claim: contained, mutant: 'browser env not stripped' },
  { id: 'contained-home', claim: contained, mutant: 'HOME left real' },
  ...(values['skip-pairing'] ? [] : [{ id: 'pairing', claim: pairing, mutant: null }]),
];

const firstLine = (text: string): string => text.split('\n')[0] ?? '';

async function attempt(claim: Claim, stage: Stage, isolation: Isolation, variant?: Variant) {
  try {
    return { ok: true, detail: await claim(stage, isolation, variant) };
  } catch (error) {
    return { ok: false, detail: error instanceof Error ? error.message : String(error) };
  }
}

const modes: Isolation[] =
  values.isolation === 'both' ? ['namespace', 'env'] : values.isolation === 'env' ? ['env'] : ['namespace'];
const stage = await makeStage(worktree);
Object.assign(process.env, stage.parentEnv);
const results: { mode: Isolation; id: string; passed: boolean; evidence: string; mutantCaught: boolean | null }[] = [];
try {
  for (const mode of modes) {
    for (const { id, claim, mutant, modes: only } of CLAIMS) {
      if (only !== undefined && !only.includes(mode)) continue;
      const real = await attempt(claim, stage, mode);
      const weak = mutant === null ? null : await attempt(claim, stage, mode, MUTANTS[mutant]);
      results.push({ mode, id, passed: real.ok, evidence: real.detail, mutantCaught: weak === null ? null : !weak.ok });
      const tag =
        weak === null
          ? ''
          : weak.ok
            ? ` | MUTANT "${String(mutant)}" NOT CAUGHT`
            : ` | mutant "${String(mutant)}" caught`;
      console.log(`${real.ok ? 'PASS' : 'FAIL'} [${mode}] ${id}: ${firstLine(real.detail)}${tag}`);
      if (!real.ok) console.log(real.detail);
      if (weak !== null) console.log(`       mutant said: ${firstLine(weak.detail)}`);
    }
  }
} finally {
  await rm(stage.root, { recursive: true, force: true });
}
if (values.json !== undefined) await writeFile(values.json, JSON.stringify(results, null, 2));
const bad = results.filter((r) => !r.passed || r.mutantCaught === false);
console.log(
  `${String(results.length - bad.length)} of ${String(results.length)} claims hold${bad.length ? '' : ', every mutant caught'}`,
);
process.exit(bad.length === 0 ? 0 : 1);
