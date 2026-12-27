/**
 * The SSH targets module (A6.1, A6.2; DESIGN § Phases 6, Network hardware without agents): routers, NAS and
 * hypervisors that run no agent, reached over SSH through a paired worker, with the credential a project secret the
 * AI never sees and the device's host key pinned.
 *
 *   ./levels.ts     none < read < write; DENY wins; what counts as a read command (pure)
 *   ./targets.ts    adding a target, its rules, who may use it how far
 *   ./service.ts    leases (on a Direct lease of the worker), commands, the audit, the kill switch
 *   ./outcome.ts    what a command's answer means; the credential's scrubbing registry
 *   ./scan.ts       reading a device's host keys for the person to confirm and pin
 *   ./panel.ts      the panel's HTTP API (src/api/contract/ssh-targets.ts)
 *   ./tool-port.ts  the agent's `ssh` folder for one person (packages/agent-runtime/src/tools/ssh)
 *   ./repo.ts       the tables (system scope; ./migrations/0001_ssh_targets.sql)
 *   packages/cli/src/worker/ssh.ts   what the worker's shell runs: the pinned key, the key in a throwaway agent
 *
 * Other modules reach it through `sshTargetsOf(services)`. Removing it: delete this folder and its line in
 * server/features/index.ts.
 */
import {
  createSshTargetRequestSchema,
  scanSshHostKeysRequestSchema,
  sshHostKeysResultSchema,
  sshKillResultSchema,
  sshTargetEntrySchema,
  sshTargetsDataSchema,
  updateSshTargetRequestSchema,
} from '../../../src/api/worker/http/ssh-targets.ts';
import type { Principal } from '../../core/auth/principal.ts';
import { notFound } from '../../core/errors.ts';
import { signedIn, type HandlerContext } from '../../core/http/routes.ts';
import { defineModule, type AppServices } from '../../core/module.ts';
import { machinesOf } from '../machines/module.ts';
import { secretEnvFor } from '../project-secrets/resolver.ts';
import { answering, SshTargetsPanel } from './panel.ts';
import type { SshTables } from './repo.ts';
import { SshTargetsService } from './service.ts';
import { actorOf, secretNamesOf } from './tool-port.ts';

const live = new WeakMap<AppServices, { readonly service: SshTargetsService; readonly panel: SshTargetsPanel }>();

/** This app's SSH targets (undefined before the server is ready, or without the machines module). */
export const sshTargetsOf = (app: AppServices): SshTargetsService | undefined => live.get(app)?.service;

function ready(app: AppServices) {
  const found = live.get(app);
  if (found === undefined) throw notFound('SSH targets on this server');
  return found;
}

/** The signed-in person, refused unless they may give the project's commands its secrets (the targets' credentials). */
async function inProject(app: AppServices, ctx: HandlerContext, projectId: string): Promise<Principal> {
  const principal = signedIn(ctx);
  try {
    await secretEnvFor(app, principal, projectId).names();
  } catch {
    throw notFound('The project');
  }
  return principal;
}

export const sshTargetsModule = defineModule({
  id: 'ssh-targets',
  migrations: new URL('./migrations/', import.meta.url),
  routes(routes, app) {
    // Every route on the system handle (`db: 'system'`): the service reads its tables on the app's handle and the
    // project-secrets check opens its own transaction, so a request transaction around them would hold SQLite's one
    // writer and the route would wait on itself (L.8).
    routes.add('listSshTargets', { db: 'system', response: sshTargetsDataSchema }, async ({ path, ctx }) => {
      const principal = await inProject(app, ctx, path.projectId);
      return ready(app).panel.list(path.projectId, actorOf(principal), app.now());
    });
    routes.add(
      'createSshTarget',
      { db: 'system', body: createSshTargetRequestSchema, response: sshTargetEntrySchema },
      async ({ path, body, ctx }) => {
        const principal = await inProject(app, ctx, path.projectId);
        const { service, panel } = ready(app);
        const created = await answering(() =>
          service.targets.create(
            actorOf(principal),
            { ...body, projectId: path.projectId },
            secretNamesOf(app, principal),
          ),
        );
        return panel.entry(path.projectId, created.id, actorOf(principal));
      },
    );
    routes.add(
      'scanSshHostKeys',
      { db: 'system', body: scanSshHostKeysRequestSchema, response: sshHostKeysResultSchema },
      async ({ path, body, ctx }) => {
        const principal = await inProject(app, ctx, path.projectId);
        const keys = await answering(() => ready(app).service.scanHostKeys(actorOf(principal), body));
        return {
          keys: keys.map((key) => ({ type: key.type, fingerprint: key.fingerprint, line: `${key.type} ${key.blob}` })),
        };
      },
    );
    routes.add(
      'updateSshTarget',
      { db: 'system', body: updateSshTargetRequestSchema, response: sshTargetEntrySchema },
      async ({ path, body, ctx }) => {
        const actor = actorOf(await inProject(app, ctx, path.projectId));
        const { service, panel } = ready(app);
        return panel.change(path.projectId, path.targetId, actor, () =>
          service.targets.setDisabled(path.targetId, actor, body.disabled),
        );
      },
    );
    routes.add('endSshTargetLease', { db: 'system', response: sshTargetEntrySchema }, async ({ path, ctx }) => {
      const actor = actorOf(await inProject(app, ctx, path.projectId));
      const { service, panel } = ready(app);
      return panel.change(path.projectId, path.targetId, actor, () => service.endLease(path.leaseId, actor));
    });
    routes.add('killSshTargetLeases', { db: 'system', response: sshKillResultSchema }, async ({ path, ctx }) => {
      const actor = actorOf(await inProject(app, ctx, path.projectId));
      return ready(app).panel.kill(path.projectId, path.targetId, actor);
    });
  },
  http(fastify, app) {
    const machines = machinesOf(app);
    if (machines === undefined) return;
    // System scope: targets are server-wide rows behind the service's owner / admin / rule checks.
    const db = app.db.$extendTables<SshTables>();
    const service = new SshTargetsService({ db, machines, now: app.now });
    live.set(app, { service, panel: new SshTargetsPanel(db, service, machines) });
    fastify.addHook('preClose', () => {
      live.delete(app);
      service.close();
      return Promise.resolve();
    });
  },
});
