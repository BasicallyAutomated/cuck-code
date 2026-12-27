/**
 * The local engine exactly as server/main.ts starts it in local mode, for ../verify-local-memory.test.ts's negative
 * control and mutant:
 *
 *   node local-memory-child.ts --without memory,mcp,…   LOCAL_MODULES without those modules
 *   node local-memory-child.ts --mutant fenceOff         recall_memory drops the project fence (../../mcp/tools/memory.ts)
 *   node local-memory-child.ts --mutant retrievalOff     a session turn skips its per-turn retrieval (../session.ts)
 *   node local-memory-child.ts --mutant mcpDirect        a local stdio MCP server starts directly whatever the setting
 *   node local-memory-child.ts --mutant unsignedRead     the linked app's memory read goes to the hub UNSIGNED (the
 *                                                        signature headers dropped on the way out; P.17's mutant)
 */
import { loadConfig } from '../../../core/config.ts';
import { withLocalAppSecret } from '../../../core/secrets/app-secret.ts';
import { exitOnSignals, startServer } from '../../../core/server.ts';
import { localModulesWithout } from '../../index.ts';
import { setMcpLocalDirectMutant } from '../../mcp-servers/access.ts';
import { setRecallFenceOff } from '../../mcp/tools/memory.ts';
import { APP_LINK_HEADERS, APP_LINK_PATHS } from '../../../../packages/sdk/src/hub/app-link/index.ts';
import { appLinkSeams } from '../../app-link/seams.ts';
import { setTurnRetrievalOff } from '../session.ts';

const args = process.argv.slice(2);
const valueOf = (flag: string): string | null => {
  const at = args.indexOf(flag);
  return at < 0 ? null : (args[at + 1] ?? null);
};
const without = new Set((valueOf('--without') ?? '').split(',').filter((id) => id !== ''));
// Their dependents go with them (core/db/table-deps.ts): the app without a module must still start.
const composed = localModulesWithout(without);
if (composed.alsoDropped.length > 0)
  process.stderr.write(`also left out (they need it): ${composed.alsoDropped.join(', ')}\n`);
const mutant = valueOf('--mutant');
if (mutant === 'fenceOff') setRecallFenceOff(true);
else if (mutant === 'retrievalOff') setTurnRetrievalOff(true);
else if (mutant === 'mcpDirect') setMcpLocalDirectMutant(true);
else if (mutant === 'unsignedRead') {
  // The memory read leaves without its signature: a hub that took it anyway would answer an unknown device.
  const real = appLinkSeams.fetch;
  appLinkSeams.fetch = (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (!url.endsWith(APP_LINK_PATHS.memoryRead)) return real(input, init);
    const headers = new Headers(init?.headers);
    for (const name of Object.values(APP_LINK_HEADERS)) headers.delete(name);
    return real(input, { ...init, headers });
  };
} else if (mutant !== null) throw new Error(`unknown mutant ${mutant}`);

const config = await withLocalAppSecret(loadConfig());
const server = await startServer(config, composed.modules);
exitOnSignals(server);
process.stdout.write(`engine-ready port=${new URL(server.url).port}\n`);
