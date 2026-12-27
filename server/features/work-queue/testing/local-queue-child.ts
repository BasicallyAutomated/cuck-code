/**
 * The local engine exactly as server/main.ts starts it in local mode (the app secret from the vault, LOCAL_MODULES),
 * for ../verify-local-queue.test.ts's kill check, negative control and mutant:
 *
 *   node local-queue-child.ts --slow 6                    also runs `subagent` work: 6 steps, each one's effect
 *                                                         committed with its checkpoint (a table of effects)
 *   node local-queue-child.ts --without work-queue,...    LOCAL_MODULES without those modules
 *   node local-queue-child.ts --mutant signatureUnchecked  an incoming webhook's signature is not checked
 *
 * The queue's timings come from L6_LEASE_MS / L6_SWEEP_MS / L6_POLL_MS (a short lease, so a killed engine's run is
 * reclaimed within seconds of the relaunch instead of the default 30 s).
 */
import { sql } from 'kysely';
import { loadConfig } from '../../../core/config.ts';
import { defineModule, type ServerModule } from '../../../core/module.ts';
import { withLocalAppSecret } from '../../../core/secrets/app-secret.ts';
import { exitOnSignals, startServer } from '../../../core/server.ts';
import { localModulesWithout } from '../../index.ts';
import { configureTriggers } from '../../triggers/state.ts';
import { configureWorkQueue, setRunExecutor } from '../state.ts';

const args = process.argv.slice(2);
const valueOf = (flag: string): string | null => {
  const at = args.indexOf(flag);
  return at < 0 ? null : (args[at + 1] ?? null);
};
const without = new Set((valueOf('--without') ?? '').split(',').filter((id) => id !== ''));
const mutant = valueOf('--mutant');
if (mutant !== null && mutant !== 'signatureUnchecked') throw new Error(`unknown mutant ${mutant}`);
const slowSteps = Number(valueOf('--slow') ?? '0');
const STEP_MS = 400;
const numberEnv = (name: string): number | undefined => {
  const value = process.env[name];
  return value === undefined || value === '' ? undefined : Number(value);
};

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timer);
        reject(new Error('aborted'));
      },
      { once: true },
    );
  });

/** The proof's knobs, wired before the queue's worker starts (modules' `http` run in order, this one last). */
const harness: ServerModule = defineModule({
  id: 'verify-local-queue-harness',
  http(_app, services) {
    const leaseMs = numberEnv('L6_LEASE_MS');
    const sweepMs = numberEnv('L6_SWEEP_MS');
    const pollMs = numberEnv('L6_POLL_MS');
    configureWorkQueue(services, {
      ...(leaseMs === undefined ? {} : { leaseMs }),
      ...(sweepMs === undefined ? {} : { sweepMs }),
      ...(pollMs === undefined ? {} : { pollMs }),
    });
    if (mutant === 'signatureUnchecked') configureTriggers(services, { decide: { verify: () => null } });
    if (slowSteps > 0) {
      setRunExecutor(services, 'subagent', async ({ row, signal, advance }) => {
        await sql`create table if not exists l6_queue_effects (
          run_id text not null, step integer not null, pid integer not null, at text not null default (now())
        )`.execute(services.db);
        const from = row.checkpoint === null ? 1 : Number(row.checkpoint.replace('step:', '')) + 1;
        for (let step = from; step <= slowSteps; step += 1) {
          await sleep(STEP_MS, signal);
          await advance(`step:${String(step)}`, async (trx) => {
            await sql`insert into l6_queue_effects (run_id, step, pid) values (${row.id}, ${step}, ${process.pid})`.execute(
              trx,
            );
          });
        }
      });
    }
  },
});

const config = await withLocalAppSecret(loadConfig());
const server = await startServer(config, [...localModulesWithout(without).modules, harness]);
exitOnSignals(server);
process.stdout.write(`engine-ready port=${new URL(server.url).port}\n`);
