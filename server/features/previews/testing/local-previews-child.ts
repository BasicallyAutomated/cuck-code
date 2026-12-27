/**
 * The local engine exactly as server/main.ts starts it in local mode (the vault's app secret, LOCAL_MODULES), for
 * ../verify-local-previews.test.ts's negative control and mutant:
 *
 *   node local-previews-child.ts --without previews,forks,coordination,cost-reports   those modules left out
 *   node local-previews-child.ts --mutant sameOrigin    a published page served WITHOUT its sandbox CSP (it would run
 *                                                       at the engine's own origin, next to the person's token)
 */
import { loadConfig } from '../../../core/config.ts';
import type { ServerModule } from '../../../core/module.ts';
import { withLocalAppSecret } from '../../../core/secrets/app-secret.ts';
import { exitOnSignals, startServer } from '../../../core/server.ts';
import { localModulesWithout } from '../../index.ts';
import { safetyHeaders } from '../headers.ts';
import { createPreviewsModule } from '../module.ts';

const args = process.argv.slice(2);
const valueOf = (flag: string): string | null => {
  const at = args.indexOf(flag);
  return at < 0 ? null : (args[at + 1] ?? null);
};
const without = new Set((valueOf('--without') ?? '').split(',').filter((id) => id !== ''));
const mutant = valueOf('--mutant');
if (mutant !== null && mutant !== 'sameOrigin') throw new Error(`unknown mutant ${mutant}`);

const sameOrigin = createPreviewsModule({
  pageHeaders: (options) => ({ ...safetyHeaders(options), 'content-security-policy': "default-src 'self'" }),
});
const modules: ServerModule[] = localModulesWithout(without).modules.map((module) =>
  mutant === 'sameOrigin' && module.id === 'previews' ? sameOrigin : module,
);

const config = await withLocalAppSecret(loadConfig());
const server = await startServer(config, modules);
exitOnSignals(server);
process.stdout.write(`engine-ready port=${new URL(server.url).port}\n`);
