/**
 * Starts a whole runner from its configuration: the journal, the alert outbox, the executor (resuming every job a
 * previous run left in flight), the HMAC API, the status page and the audit copy. `main.ts` is this plus signals; the
 * self-deploy verify starts the same thing with one rule weakened (`Executor`, `StatusServer`, `sender`).
 */
import type { Server } from 'node:http';
import { AlertOutbox, type Sender } from './alerts/outbox.ts';
import { createApi } from './api.ts';
import { startAuditCopy } from './audit-copy.ts';
import { readSecretFile, type ClientRole, type RunnerConfig } from './config.ts';
import { dockerEngine, type DeployEngine } from './engine.ts';
import { DeployExecutor } from './executor.ts';
import { fetchGet, type HttpGet } from './health.ts';
import { Journal } from './journal.ts';
import { fileShipLog } from './shiplog.ts';
import { StatusServer } from '../status/server.ts';
import { base32Decode } from '../status/totp.ts';

export interface RunnerOverrides {
  readonly Executor?: typeof DeployExecutor;
  readonly StatusServer?: typeof StatusServer;
  readonly sender?: Sender;
  readonly engine?: DeployEngine;
  /** How health checks reach a target (the verify's `pin-ignored` mutant swaps it). */
  readonly http?: HttpGet;
}

export interface RunningRunner {
  readonly executor: DeployExecutor;
  readonly journal: Journal;
  readonly api: Server;
  readonly status: Server | null;
  stop(): Promise<void>;
}

const listen = (server: Server, port: number, host: string): Promise<void> =>
  new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve();
    });
  });

export async function startRunner(
  config: RunnerConfig,
  log: (line: string) => void,
  overrides: RunnerOverrides = {},
): Promise<RunningRunner> {
  const journal = new Journal(config.journalPath);
  const alerts = new AlertOutbox(journal.db, config.alerts, log, overrides.sender);
  const Executor = overrides.Executor ?? DeployExecutor;
  const statusUsers = (config.status?.users ?? []).map((u) => ({
    name: u.name,
    secret: base32Decode(readSecretFile(u.totpSecretFile)),
  }));
  const executor = new Executor({
    runnerId: config.runnerId,
    journal,
    engine: overrides.engine ?? dockerEngine(process.env['CC_DEPLOY_DOCKER'] ?? 'docker'),
    targets: config.targets,
    http: overrides.http ?? fetchGet,
    alerts,
    shipLog: fileShipLog(config.shipLogDir),
    fence: config.watchdog,
    log,
    codeUsers: statusUsers,
    jobsDir: config.jobsDir,
  });
  const secrets = new Map<string, string>();
  const roles = new Map<string, ClientRole>();
  for (const [id, client] of config.clients) {
    secrets.set(id, readSecretFile(client.secretFile));
    roles.set(id, client.role);
  }
  const api = createApi(executor, { secrets, roles }, log);
  await listen(api, config.listen.port, config.listen.host);
  log(`deploy runner ${config.runnerId} listening on ${config.listen.host}:${String(config.listen.port)}`);

  let status: Server | null = null;
  if (config.status !== null) {
    const Status = overrides.StatusServer ?? StatusServer;
    status = new Status({
      runnerId: config.runnerId,
      executor,
      journal,
      secureCookie: config.status.secureCookie,
      users: statusUsers,
    }).server;
    await listen(status, config.status.port, config.status.host);
    log(`status page on ${config.status.host}:${String(config.status.port)}`);
  }

  const audit =
    config.audit === null
      ? null
      : startAuditCopy({
          runnerId: config.runnerId,
          journal,
          url: config.audit.url,
          clientId: config.audit.clientId,
          secret: secrets.get(config.audit.clientId) ?? '',
          ...(config.audit.tlsPin === undefined ? {} : { tlsPin: config.audit.tlsPin }),
          log,
        });

  alerts.start();
  executor.resume();

  return {
    executor,
    journal,
    api,
    status,
    async stop() {
      executor.stop();
      alerts.stop();
      audit?.stop();
      api.closeAllConnections();
      status?.closeAllConnections();
      const page = status;
      await Promise.all([
        new Promise((resolve) => api.close(resolve)),
        page === null ? Promise.resolve() : new Promise((resolve) => page.close(resolve)),
      ]);
      await executor.idle();
      await alerts.settled();
      journal.close();
    },
  };
}
