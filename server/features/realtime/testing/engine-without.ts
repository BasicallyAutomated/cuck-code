/**
 * The local engine exactly as server/main.ts starts it in local mode, but with some modules taken out of
 * LOCAL_MODULES: the negative control of ../verify-local-realtime-approvals.test.ts (with realtime, notifications and
 * approvals left out, the proof's checks must fail).
 *
 *   node engine-without.ts realtime,notifications,approvals
 */
import { loadConfig } from '../../../core/config.ts';
import { withLocalAppSecret } from '../../../core/secrets/app-secret.ts';
import { exitOnSignals, startServer } from '../../../core/server.ts';
import { localModulesWithout } from '../../index.ts';

const without = new Set((process.argv[2] ?? '').split(',').filter((id) => id !== ''));
const config = await withLocalAppSecret(loadConfig());
const server = await startServer(config, localModulesWithout(without).modules);
exitOnSignals(server);
process.stdout.write(`engine-ready port=${new URL(server.url).port}\n`);
