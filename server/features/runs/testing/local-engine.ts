/**
 * Test support for verify-local-runs (L.8): the local engine exactly as server/main.ts starts it (the app secret from
 * the vault, `LOCAL_MODULES`, `startServer`, the `engine-ready port=N` line), plus a line protocol on stdin
 * for the one step no local route takes yet: a project's command in its SANDBOX on the linked runner, with the
 * project's egress policy, as the code workspace does in the old hosted build (../../code/workspace.ts › #ensure; local mode
 * runs commands on this machine until the sandbox default lands). Nothing in the server imports it.
 *
 *   in:  {"id":1,"op":"place","projectId":"…"}                          where the runner keeps the project's folder
 *        {"id":2,"op":"sandboxed","projectId":"…","argv":["node","-e","…"]}   ensure its sandbox, run argv in it
 *        {"id":3,"op":"stop"}
 *   out: {"id":1,"ok":true,…} or {"id":1,"ok":false,"message":"…"}, one line each
 */
import { createInterface } from 'node:readline';
import { loadConfig } from '../../../core/config.ts';
import { withLocalAppSecret } from '../../../core/secrets/app-secret.ts';
import { startServer } from '../../../core/server.ts';
import { localPrincipal } from '../../auth/local.ts';
import { openForCode, type OpenProject } from '../../code/workspace.ts';
import { LOCAL_MODULES } from '../../index.ts';
import { projectEgressPolicy } from '../../sandbox-egress/policy.ts';
import { sandboxesOf } from '../../sandboxes/module.ts';

type Command =
  | { readonly id: number; readonly op: 'place'; readonly projectId: string }
  | { readonly id: number; readonly op: 'sandboxed'; readonly projectId: string; readonly argv: readonly string[] }
  | { readonly id: number; readonly op: 'stop' };

const SERVER_OWNER = '00000000-0000-0000-0000-000000000000';

const config = await withLocalAppSecret(loadConfig());
const server = await startServer(config, LOCAL_MODULES);
process.stdout.write(`engine-ready port=${new URL(server.url).port}\n`);
const services = server.built.services;

const answer = (value: Readonly<Record<string, unknown>>): void => {
  process.stdout.write(`${JSON.stringify(value)}\n`);
};

/** The runner's reference to the project's folder (the storage layout it resolves under its root). */
const refOf = (project: OpenProject) => ({
  scope: project.place.scope,
  ownerId:
    project.place.scope === 'org'
      ? (project.place.orgId ?? '')
      : project.place.scope === 'personal'
        ? (project.place.ownerId ?? '')
        : SERVER_OWNER,
  projectId: project.id,
});

async function open(projectId: string): Promise<OpenProject> {
  return openForCode(services.db, services, await localPrincipal(services.db, services.now()), projectId, 'work');
}

async function run(command: Command): Promise<Readonly<Record<string, unknown>>> {
  switch (command.op) {
    case 'place':
      return { ok: true, ...refOf(await open(command.projectId)) };
    case 'sandboxed': {
      const sandboxes = sandboxesOf(services);
      const runnerId = config.CODE_RUNNER_ID ?? config.FLEET_HUB_RUNNER_ID;
      if (sandboxes === undefined || runnerId === undefined) return { ok: false, message: 'no runner configured' };
      const project = await open(command.projectId);
      // The project's network, cut by its blocks: what the runner's egress proxy lets out (A4b.3).
      const egress = await projectEgressPolicy(services, project);
      const view = await sandboxes.ensure({
        runnerId,
        project: refOf(project),
        profile: config.CODE_SANDBOX_PROFILE,
        label: `Code · ${project.name}`,
        priority: 'interactive',
        ...(egress === undefined ? {} : { egress }),
      });
      const result = (await sandboxes.call(runnerId, 'exec', {
        sandboxId: view.sandboxId,
        argv: command.argv,
        cwd: '/work',
        timeoutSeconds: 30,
      })) as { readonly exitCode: number; readonly stdout: string; readonly stderr: string };
      return { ok: true, sandboxId: view.sandboxId, egress: egress !== undefined, ...result };
    }
    case 'stop':
      await server.stop();
      return { ok: true };
  }
}

createInterface({ input: process.stdin }).on('line', (line) => {
  const command = JSON.parse(line) as Command;
  run(command)
    .then((result) => {
      answer({ id: command.id, ...result });
      if (command.op === 'stop') process.exit(0);
    })
    .catch((error: unknown) => {
      answer({ id: command.id, ok: false, message: error instanceof Error ? error.message : String(error) });
    });
});
