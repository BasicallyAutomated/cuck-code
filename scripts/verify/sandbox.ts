/**
 * verify-sandbox (ledger A1.8, A1.9): the runner's containment claims against a REAL engine, each with a
 * mutant of the runner that weakens exactly that claim and must be caught (./lib/sandbox-mutants.ts).
 *
 *   node scripts/verify/sandbox.ts [--socket /var/run/docker.sock] [--scratch <dir>] [--only <check,…>] [--json <file>]
 *
 * Needs: the engine socket, the local images alpine:3 and python:3.12-alpine (no pull). Every container it makes
 * carries its run's labels and is removed at the end; it never acts on anything else. `heavy` cannot see inside a
 * container (A0.1), so the sandboxes cap themselves (256 MiB and 128 MiB profiles); run the script itself through
 * `heavy --mem 2`.
 */
import { copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import type { RunnerEvent } from '../../runner/src/runner.ts';
import { parseRequest, type RunnerRequest } from '../../runner/src/vocabulary.ts';
import { CHECKS, type Check } from './lib/sandbox-checks.ts';
import {
  cleanup,
  createFixture,
  makeRunner,
  removeContainers,
  runnerConfig,
  type Fixture,
  type RunnerClass,
} from './lib/sandbox-fixture.ts';

interface Outcome {
  readonly id: string;
  readonly lines: readonly string[];
  readonly claim: string;
  readonly passed: boolean;
  readonly evidence: string;
  readonly mutant: string;
  readonly mutantCaught: boolean;
  readonly mutantFailure: string;
  readonly seconds: number;
}

const CHECK_LIMIT_SECONDS = 150;

async function runOnce(
  check: Check,
  fixture: Fixture,
  socketPath: string,
  variant: {
    readonly RunnerType?: RunnerClass;
    readonly overrides?: Parameters<typeof runnerConfig>[2];
    readonly parse?: (value: unknown) => RunnerRequest;
  },
  mutant: boolean,
): Promise<{ readonly ok: boolean; readonly detail: string }> {
  const config = runnerConfig(fixture, socketPath, variant.overrides);
  const events: RunnerEvent[] = [];
  const runner = makeRunner(fixture, config, events, variant.RunnerType);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    // A hung engine call fails the pass with the check's name instead of hanging the verify.
    const limit = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        reject(new Error(`no answer within ${String(CHECK_LIMIT_SECONDS)} s`));
      }, CHECK_LIMIT_SECONDS * 1000);
    });
    const detail = await Promise.race([
      check.run({ fixture, config, events, runner, parse: variant.parse ?? parseRequest, mutant }),
      limit,
    ]);
    return { ok: true, detail };
  } catch (error) {
    return { ok: false, detail: error instanceof Error ? error.message : String(error) };
  } finally {
    clearTimeout(timer);
    runner.stopTimers();
    // Each pass starts from nothing: the previous pass's sandboxes (and a mutant's) are gone.
    removeContainers(fixture);
  }
}

async function main(argv: readonly string[]): Promise<number> {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      socket: { type: 'string', default: '/var/run/docker.sock' },
      scratch: { type: 'string', default: tmpdir() },
      only: { type: 'string' },
      json: { type: 'string' },
    },
  });
  const only = values.only === undefined ? null : new Set(values.only.split(','));
  const fixture = await createFixture(values.socket, values.scratch);
  const caps = fixture.capabilities;
  process.stdout.write(
    `engine ${caps.engine} ${caps.engineVersion}, ${caps.mode}, runtime ${caps.runtime}, cpu cap ${caps.cpuCap ? 'yes' : 'no'}\n` +
      caps.notes.map((note) => `  note: ${note}\n`).join(''),
  );
  // The thrasher lives with the fixture; checks copy it into their project.
  await copyFile(path.join(import.meta.dirname, 'lib', 'thrash.py'), path.join(fixture.base, 'thrash.py'));
  const outcomes: Outcome[] = [];
  try {
    for (const check of CHECKS) {
      if (only !== null && !only.has(check.id)) continue;
      const started = Date.now();
      process.stdout.write(`… ${check.id}\n`);
      const real = await runOnce(check, fixture, values.socket, {}, false);
      const weak = await runOnce(check, fixture, values.socket, check.mutant.variant, true);
      const outcome: Outcome = {
        id: check.id,
        lines: check.lines,
        claim: check.claim,
        passed: real.ok,
        evidence: real.detail,
        mutant: check.mutant.description,
        mutantCaught: !weak.ok,
        mutantFailure: weak.detail,
        seconds: Math.round((Date.now() - started) / 100) / 10,
      };
      outcomes.push(outcome);
      process.stdout.write(
        `${outcome.passed && outcome.mutantCaught ? 'ok  ' : 'FAIL'} ${check.id} [${check.lines.join(', ')}] ${check.claim} (${String(outcome.seconds)} s)\n` +
          `     real: ${outcome.passed ? 'held' : 'BROKEN'} — ${real.detail}\n` +
          `     mutant (${check.mutant.description}): ${outcome.mutantCaught ? 'caught' : 'NOT CAUGHT'} — ${weak.detail}\n`,
      );
    }
  } finally {
    await cleanup(fixture);
  }
  const failed = outcomes.filter((outcome) => !outcome.passed || !outcome.mutantCaught);
  process.stdout.write(
    `\nverify-sandbox: ${String(outcomes.length - failed.length)}/${String(outcomes.length)} checks held with their mutant caught\n`,
  );
  if (values.json !== undefined) {
    const { writeFile } = await import('node:fs/promises');
    await writeFile(values.json, `${JSON.stringify({ capabilities: caps, outcomes }, null, 2)}\n`);
  }
  return failed.length === 0 ? 0 : 1;
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    process.stderr.write(
      `verify-sandbox: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
    );
    process.exitCode = 2;
  },
);
