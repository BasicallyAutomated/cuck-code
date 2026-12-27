/**
 * The MUTANT launch for ../verify-chat-billing.test.ts: the local engine configured exactly as server/main.ts
 * configures it (`withLocalAppSecret(loadConfig())`, LOCAL_MODULES), with one change: the chat's agent turns are
 * paid off the chat's payer, on the session's own port (the agent's feature, the project's pool), so no row names
 * the chat and its refusal is not the chat's typed one (`chatBillingSeam.viaGateway`).
 * Prints `engine-ready port=<n>` as main.ts does. The proof must FAIL against it.
 *
 *   node chat-billing-child.ts serve --bypass
 */
import { loadConfig } from '../../../core/config.ts';
import { withLocalAppSecret } from '../../../core/secrets/app-secret.ts';
import { exitOnSignals, startServer } from '../../../core/server.ts';
import { LOCAL_MODULES } from '../../index.ts';
import { chatBillingSeam } from '../billing.ts';

const args = process.argv.slice(2);
if (args[0] !== 'serve') throw new Error('usage: chat-billing-child.ts serve [--bypass]');
if (args.includes('--bypass')) chatBillingSeam.viaGateway = true;

const config = await withLocalAppSecret(loadConfig());
const server = await startServer(config, LOCAL_MODULES);
exitOnSignals(server);
process.stdout.write(`engine-ready port=${new URL(server.url).port}\n`);
