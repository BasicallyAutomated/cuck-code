/**
 * verify-self-deploy's child processes, each one a process the verify can kill:
 *
 *   runner      <runner.json> <mutant|none>    the real runner (deploy-runner/src/service.ts), optionally mutated
 *   watchdog    <watchdog.json> <mutant|none>  the real watchdog, optionally mutated
 *   hub         <hub.json>                     a stand-in hub: asks the runner for one deploy, prints the job id, watches
 *   inproc-hub  <inproc.json>                  the NEGATIVE CONTROL: the same deploy run inside the hub's own request
 *                                              handler, with no runner (prints JOB <id> and serves GET /job/<id>)
 */
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { RunnerClient } from '../../../deploy-runner/src/client.ts';
import { loadConfig, parseTarget } from '../../../deploy-runner/src/config.ts';
import { dockerEngine } from '../../../deploy-runner/src/engine.ts';
import { DeployExecutor } from '../../../deploy-runner/src/executor.ts';
import { fetchGet } from '../../../deploy-runner/src/health.ts';
import { Journal } from '../../../deploy-runner/src/journal.ts';
import { startRunner } from '../../../deploy-runner/src/service.ts';
import { fileShipLog } from '../../../deploy-runner/src/shiplog.ts';
import type { DeployRequest } from '../../../deploy-runner/src/types.ts';
import { loadWatchdogConfig } from '../../../deploy-runner/watchdog/config.ts';
import { startWatchdog } from '../../../deploy-runner/watchdog/service.ts';
import { RUNNER_MUTANTS, WATCHDOG_MUTANTS } from './self-deploy-mutants.ts';

const [role, file, mutant = 'none'] = process.argv.slice(2);
const log = (line: string): void => {
  process.stdout.write(`${new Date().toISOString()} ${line}\n`);
};

async function main(): Promise<void> {
  if (file === undefined) throw new Error('usage: self-deploy-child.ts <role> <config> [mutant]');
  if (role === 'runner') {
    const overrides = mutant === 'none' ? {} : RUNNER_MUTANTS[mutant];
    if (overrides === undefined) throw new Error(`no runner mutant ${mutant}`);
    const runner = await startRunner(loadConfig(file), log, overrides);
    process.stdout.write('READY\n');
    process.on('SIGTERM', () => void runner.stop().then(() => process.exit(0)));
    return;
  }
  if (role === 'watchdog') {
    const Kind = mutant === 'none' ? undefined : WATCHDOG_MUTANTS[mutant];
    if (mutant !== 'none' && Kind === undefined) throw new Error(`no watchdog mutant ${mutant}`);
    const running = startWatchdog(loadWatchdogConfig(file), log, Kind === undefined ? {} : { Watchdog: Kind });
    process.stdout.write('READY\n');
    process.on('SIGTERM', () => void running.stop().then(() => process.exit(0)));
    return;
  }
  if (role === 'hub') {
    const spec = JSON.parse(readFileSync(file, 'utf8')) as {
      url: string;
      clientId: string;
      secret: string;
      request: DeployRequest;
    };
    const client = new RunnerClient({ baseUrl: spec.url, clientId: spec.clientId, secret: spec.secret });
    const job = (await client.call('POST', '/v1/jobs', spec.request)) as { id: string };
    process.stdout.write(`JOB ${job.id}\n`);
    // A hub watching its deploy: until the verify kills it.
    for (;;) {
      const view = (await client.call('GET', `/v1/jobs/${job.id}`)) as { status: string };
      process.stdout.write(`STATUS ${view.status}\n`);
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  if (role === 'inproc-hub') {
    const spec = JSON.parse(readFileSync(file, 'utf8')) as {
      port: number;
      journalPath: string;
      shipLogDir: string;
      target: unknown;
      request: DeployRequest;
    };
    const target = parseTarget(spec.target, 'target');
    const journal = new Journal(spec.journalPath);
    const executor = new DeployExecutor({
      runnerId: 'in-the-hub',
      journal,
      engine: dockerEngine(),
      targets: new Map([[target.id, target]]),
      http: fetchGet,
      alerts: { raise: () => undefined },
      shipLog: fileShipLog(spec.shipLogDir),
      fence: null,
      log,
    });
    const server = createServer((request, response) => {
      const url = request.url ?? '/';
      if (request.method === 'POST' && url === '/deploy') {
        // The deploy runs INSIDE this request, the way an agent turn on the hub would run it.
        const job = executor.admit(spec.request);
        process.stdout.write(`JOB ${job.id}\n`);
        void executor.drive(job.id).then(() => {
          response.writeHead(200);
          response.end(JSON.stringify(journal.job(job.id)));
        });
        return;
      }
      const id = /^\/job\/([0-9a-f-]{36})$/.exec(url)?.[1];
      if (request.method === 'GET' && id !== undefined) {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify(executor.view(id)));
        return;
      }
      response.writeHead(404);
      response.end();
    });
    server.listen(spec.port, '127.0.0.1', () => {
      process.stdout.write('READY\n');
    });
    return;
  }
  throw new Error(`unknown role ${String(role)}`);
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
  process.exit(1);
});
