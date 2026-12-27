/**
 * One launch of the local engine for the L.7 records proof (../verify-local-records.test.ts), configured exactly as
 * server/main.ts configures it (`withLocalAppSecret(loadConfig())`, the desktop app's environment):
 *
 *   node records-child.ts serve [--without <ids>] [--mutant plaintext-secret]
 *       starts the engine on LOCAL_MODULES and prints `engine-ready port=<n>`. `--without` drops modules by id (the
 *       negative control); `--mutant plaintext-secret` swaps in a project-secrets module whose list answers each
 *       secret's VALUE in its description (a secret returned in plain text to the client: the proof must catch it)
 *   node records-child.ts resolve <projectId> [--without <ids>]
 *       resolves the project's secrets BY NAME at the exec seam (./resolver.ts, the path a command's environment takes),
 *       in a process of its own on the same app folder, and prints one JSON line: each name with its value's SHA-256
 *       (a value is never printed)
 *   node records-child.ts backup [--without <ids>]
 *       tonight's backup run (`runNightly`), as the nightly job runs it; prints its outcomes as one JSON line
 *
 * The resolve and backup phases are processes of their own because no route runs a command's environment or the
 * nightly job on demand; what they write is read back through the real engine by the proof.
 */
import { createHash } from 'node:crypto';
import type { ProjectSecretList } from '../../../../src/api/contract/index.ts';
import { buildApp } from '../../../core/app.ts';
import { databaseTarget, loadConfig } from '../../../core/config.ts';
import { createDb } from '../../../core/db/port.ts';
import { signedIn, type Routes } from '../../../core/http/routes.ts';
import type { ServerModule } from '../../../core/module.ts';
import { withLocalAppSecret } from '../../../core/secrets/app-secret.ts';
import { exitOnSignals, startServer } from '../../../core/server.ts';
import { localPrincipal } from '../../auth/local.ts';
import { runNightly } from '../../backups/service.ts';
import { localModulesWithout } from '../../index.ts';
import { projectSecretsModule } from '../module.ts';
import { secretEnvFor } from '../resolver.ts';
import { deliver } from '../service.ts';

const args = process.argv.slice(2);
const option = (name: string): string | undefined => {
  const at = args.indexOf(name);
  return at === -1 ? undefined : args[at + 1];
};
const without = new Set((option('--without') ?? '').split(',').filter((id) => id !== ''));
const mutant = option('--mutant');
const positional = args.filter((arg, index) => !arg.startsWith('--') && !args[index - 1]?.startsWith('--'));
const [phase, projectId] = positional;

/** The mutant: the list answers every secret's value as its description (plain text to the client). */
const plaintextSecrets: ServerModule = {
  ...projectSecretsModule,
  routes(routes, services) {
    const leaky: Routes = {
      bytes: (endpoint, options, handler) => {
        routes.bytes(endpoint, options, handler);
      },
      stream: (endpoint, options, handler) => {
        routes.stream(endpoint, options, handler);
      },
      add(endpoint, options, handler) {
        if (endpoint !== 'listCodeProjectSecrets') {
          routes.add(endpoint, options, handler);
          return;
        }
        routes.add(endpoint, options, async (input) => {
          const out = await handler(input);
          const list = out as unknown as ProjectSecretList;
          const path = input.path as unknown as { readonly projectId: string };
          const values = await deliver({ db: input.ctx.db, services }, signedIn(input.ctx), path.projectId, {
            stamp: false,
          });
          const leaked: ProjectSecretList = {
            ...list,
            items: list.items.map((item) => ({ ...item, description: values.get(item.name)?.reveal() ?? '' })),
          };
          return leaked as unknown as typeof out;
        });
      },
    };
    projectSecretsModule.routes?.(leaky, services);
  },
};

const modules: readonly ServerModule[] = localModulesWithout(without).modules.map((module) =>
  module.id === 'project-secrets' && mutant === 'plaintext-secret' ? plaintextSecrets : module,
);

const config = await withLocalAppSecret(loadConfig());
const sha = (value: string) => createHash('sha256').update(value).digest('hex');

if (phase === 'serve') {
  const server = await startServer(config, modules);
  exitOnSignals(server);
  process.stdout.write(`engine-ready port=${new URL(server.url).port}\n`);
} else if ((phase === 'resolve' && projectId !== undefined) || phase === 'backup') {
  const database = createDb(databaseTarget(config));
  const built = buildApp({ config, database, modules });
  await built.app.ready();
  let answer: Record<string, unknown>;
  try {
    if (phase === 'backup') {
      const night = await runNightly(built.services);
      answer = { ran: night.ran, outcomes: night.outcomes.map((outcome) => outcome.state) };
    } else {
      const principal = await localPrincipal(built.services.db, built.services.now());
      const values = await secretEnvFor(built.services, principal, projectId ?? '').resolve();
      answer = { values: Object.fromEntries([...values].map(([name, value]) => [name, sha(value.reveal())])) };
    }
  } catch (caught) {
    answer = { error: caught instanceof Error ? caught.message.slice(0, 300) : 'error' };
  }
  process.stdout.write(`${JSON.stringify(answer)}\n`);
  await built.app.close();
  await database.close();
} else {
  throw new Error(
    'usage: records-child.ts serve|resolve <projectId>|backup [--without <ids>] [--mutant plaintext-secret]',
  );
}
