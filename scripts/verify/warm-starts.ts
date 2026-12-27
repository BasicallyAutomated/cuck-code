/**
 * verify-warm-starts (ledger A3.18 warm starts, A2.8 installs and the remembered setup): the claims from INSIDE real
 * sandboxes on a real engine, through the real runner, relay and egress proxy (./lib/warm-checks.ts), each with a
 * mutant that weakens exactly that claim and must be caught (./lib/warm-mutants.ts):
 *
 *   warm-hit           the second start hits the project's cached image, its time and hit recorded (never-hit cache)
 *   manifest-rebuild   a changed requirements.txt rebuilds, and the stopped sandbox is remade (key ignoring manifests)
 *   devcontainer       an imported .devcontainer is honoured: image, env, onCreateCommand (devcontainer never read)
 *   live-install       pip in a RUNNING sandbox through the proxy lands, is remembered, and the image is rebuilt
 *                      through the proxy only; a network-off sandbox then has it (the build on a direct bridge)
 *
 *   node scripts/verify/warm-starts.ts [--socket /var/run/docker.sock] [--scratch <dir>] [--only <check,…>] [--json <file>]
 *
 * Needs: the engine socket, the local images cc-sandbox-node:24 and python:3.12-alpine (no pull) and this host's
 * internet (pypi.org, files.pythonhosted.org). Run it through `heavy --mem 4`; the sandboxes cap themselves.
 */
import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { parseArgs } from 'node:util';
import { createEgressFixture, removeNetworks, type EgressFixture } from './lib/egress-fixture.ts';
import { cleanup, createFixture, removeContainers } from './lib/sandbox-fixture.ts';
import { CHECKS, type Check } from './lib/warm-checks.ts';
import { makeWarmRunner, removeWarmImages, type WarmVariant } from './lib/warm-fixture.ts';

interface Outcome {
  readonly id: string;
  readonly line: string;
  readonly claim: string;
  readonly passed: boolean;
  readonly evidence: string;
  readonly mutant: string;
  readonly mutantCaught: boolean;
  readonly mutantFailure: string;
  readonly seconds: number;
}

const CHECK_LIMIT_SECONDS = 600;

async function runOnce(
  check: Check,
  fixture: EgressFixture,
  variant: WarmVariant,
  mutant: boolean,
): Promise<{ readonly ok: boolean; readonly detail: string }> {
  const run = makeWarmRunner(fixture, variant);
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
    removeWarmImages(fixture);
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
        line: check.line,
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
        `${outcome.passed && outcome.mutantCaught ? 'ok  ' : 'FAIL'} ${check.line} ${check.id} ${check.claim} (${String(outcome.seconds)} s)\n` +
          `     real: ${outcome.passed ? 'held' : 'BROKEN'} — ${real.detail}\n` +
          `     mutant (${check.mutant.description}): ${outcome.mutantCaught ? 'caught' : 'NOT CAUGHT'} — ${weak.detail}\n`,
      );
    }
  } finally {
    await new Promise((resolve) => fixture.server.close(resolve));
    removeContainers(base);
    removeNetworks(fixture);
    removeWarmImages(fixture);
    await cleanup(base);
  }
  const failed = outcomes.filter((outcome) => !outcome.passed || !outcome.mutantCaught);
  process.stdout.write(
    `\nverify-warm-starts: ${String(outcomes.length - failed.length)}/${String(outcomes.length)} checks held with their mutant caught\n`,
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
    process.stderr.write(
      `verify-warm-starts: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
    );
    process.exitCode = 2;
  },
);
