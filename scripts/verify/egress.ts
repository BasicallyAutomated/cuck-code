/**
 * verify-egress (ledger A4b.3): the sandbox egress proxy's claims from INSIDE real sandboxes on a real engine,
 * through the real runner, relay and proxy, each with a mutant that weakens exactly that claim and must be caught
 * (./lib/egress-mutants.ts): network off by default; allow and block lists (a blocked host must not get through);
 * private ranges (a loopback name must not be reachable); no path around the proxy; every request logged; named
 * routes; the canary hook; and a live npm (and pip) install inside a running sandbox once its policy allows it.
 *
 * The server leg (server/features/sandbox-egress/egress-local.test.ts, L.8) reads the egress log through the real
 * routes, on SQLite. The governance leg (server/features/governance/governance-local.test.ts, L.7): the app's AI
 * policy, blocks and the data trail, under Settings. Their archived Postgres halves live on `archive/server-mode`.
 *
 *   node scripts/verify/egress.ts [--legs engine,server,governance] [--socket /var/run/docker.sock] [--scratch <dir>]
 *                                 [--only <check,…>] [--json <file>]
 *
 * Needs: the engine socket, the local images cc-sandbox-node:24 and python:3.12-alpine (no pull), and this host's
 * internet (registry.npmjs.org, pypi.org). Run it through `heavy --mem 4`; the sandboxes cap themselves.
 */
import { spawnSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { CHECKS, type Check } from './lib/egress-checks.ts';
import { createEgressFixture, makeEgressRunner, removeNetworks, type EgressFixture } from './lib/egress-fixture.ts';
import { cleanup, createFixture, removeContainers } from './lib/sandbox-fixture.ts';

interface Outcome {
  readonly id: string;
  readonly claim: string;
  readonly passed: boolean;
  readonly evidence: string;
  readonly mutant: string;
  readonly mutantCaught: boolean;
  readonly mutantFailure: string;
  readonly seconds: number;
}

const CHECK_LIMIT_SECONDS = 420;

async function runOnce(
  check: Check,
  fixture: EgressFixture,
  variant: Check['mutant']['variant'],
  mutant: boolean,
): Promise<{ readonly ok: boolean; readonly detail: string }> {
  const run = makeEgressRunner(fixture, variant);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const limit = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        reject(new Error(`no answer within ${String(CHECK_LIMIT_SECONDS)} s`));
      }, CHECK_LIMIT_SECONDS * 1000);
    });
    return { ok: true, detail: await Promise.race([check.run({ fixture, run, mutant }), limit]) };
  } catch (error) {
    return { ok: false, detail: error instanceof Error ? error.message : String(error) };
  } finally {
    clearTimeout(timer);
    run.runner.stopTimers();
    await run.manager.proxy.closeAll();
    removeContainers(fixture.base);
    removeNetworks(fixture);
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
      legs: { type: 'string', default: 'engine,server' },
    },
  });
  const legs = new Set(values.legs.split(','));
  const engineCode = legs.has('engine') ? await engineLeg(values) : 0;
  const serverCode = legs.has('server') ? serverLeg() : 0;
  const governanceCode = legs.has('governance') ? serverLeg(GOVERNANCE_LEG, 'governance') : 0;
  return Math.max(engineCode, serverCode, governanceCode);
}

/** A server leg: one vitest run on SQLite (each test file has a database of its own). */
function serverLeg(file = SERVER_LEG, name = 'server'): number {
  const root = path.join(import.meta.dirname, '..', '..');
  process.stdout.write(`\n… the ${name} leg\n`);
  const run = spawnSync('pnpm', ['exec', 'vitest', 'run', '--project', 'server', file, '--reporter=verbose'], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, CC_EGRESS_SANDBOX_TEST: '1' },
  });
  process.stdout.write(`verify-egress: the ${name} leg ${run.status === 0 ? 'held' : 'FAILED'}\n`);
  return run.status ?? 1;
}

const SERVER_LEG = 'server/features/sandbox-egress/egress-local.test.ts';
const GOVERNANCE_LEG = 'server/features/governance/governance-local.test.ts';

async function engineLeg(values: {
  readonly socket: string;
  readonly scratch: string;
  readonly only?: string | undefined;
  readonly json?: string | undefined;
}): Promise<number> {
  const only = values.only === undefined ? null : new Set(values.only.split(','));
  const base = await createFixture(values.socket, values.scratch);
  const fixture = await createEgressFixture(base, values.socket);
  const caps = base.capabilities;
  process.stdout.write(`engine ${caps.engine} ${caps.engineVersion}, ${caps.mode}, runtime ${caps.runtime}\n`);
  const outcomes: Outcome[] = [];
  try {
    for (const check of CHECKS) {
      if (only !== null && !only.has(check.id)) continue;
      const started = Date.now();
      process.stdout.write(`… ${check.id}\n`);
      const real = await runOnce(check, fixture, {}, false);
      const weak = await runOnce(check, fixture, check.mutant.variant, true);
      const outcome: Outcome = {
        id: check.id,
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
        `${outcome.passed && outcome.mutantCaught ? 'ok  ' : 'FAIL'} ${check.id} ${check.claim} (${String(outcome.seconds)} s)\n` +
          `     real: ${outcome.passed ? 'held' : 'BROKEN'} — ${real.detail}\n` +
          `     mutant (${check.mutant.description}): ${outcome.mutantCaught ? 'caught' : 'NOT CAUGHT'} — ${weak.detail}\n`,
      );
    }
  } finally {
    await new Promise((resolve) => fixture.server.close(resolve));
    removeContainers(base);
    removeNetworks(fixture);
    await cleanup(base);
  }
  const failed = outcomes.filter((outcome) => !outcome.passed || !outcome.mutantCaught);
  process.stdout.write(
    `\nverify-egress: ${String(outcomes.length - failed.length)}/${String(outcomes.length)} checks held with their mutant caught\n`,
  );
  if (values.json !== undefined)
    await writeFile(values.json, `${JSON.stringify({ capabilities: caps, outcomes }, null, 2)}\n`);
  return failed.length === 0 ? 0 : 1;
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    process.stderr.write(`verify-egress: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
    process.exitCode = 2;
  },
);
