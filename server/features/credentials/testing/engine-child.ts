/**
 * The local engine exactly as server/main.ts starts it in local mode, for ../verify-credentials.test.ts's mutants:
 *
 *   node engine-child.ts --mutant commandText       a command's credentials put into its command TEXT
 *   node engine-child.ts --mutant scrubSkipped      the session tool host's scrub of every result skipped
 *   node engine-child.ts --mutant hostRuleSkipped   an http credential sent to a host it does not allow
 */
import { loadConfig } from '../../../core/config.ts';
import { withLocalAppSecret } from '../../../core/secrets/app-secret.ts';
import { exitOnSignals, startServer } from '../../../core/server.ts';
import { LOCAL_MODULES } from '../../index.ts';
import { setCredentialMutant, type CredentialMutant } from '../broker.ts';

const args = process.argv.slice(2);
const at = args.indexOf('--mutant');
const mutant = at < 0 ? null : (args[at + 1] ?? null);
const MUTANTS: readonly CredentialMutant[] = ['commandText', 'scrubSkipped', 'hostRuleSkipped'];
if (mutant !== null) {
  const known = MUTANTS.find((name) => name === mutant);
  if (known === undefined) throw new Error(`unknown mutant ${mutant}`);
  setCredentialMutant(known);
}

const config = await withLocalAppSecret(loadConfig());
const server = await startServer(config, LOCAL_MODULES);
exitOnSignals(server);
process.stdout.write(`engine-ready port=${new URL(server.url).port}\n`);
