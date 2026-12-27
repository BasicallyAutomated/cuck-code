/**
 * The local engine exactly as server/main.ts starts it in local mode, for ../verify-local-project-folders.test.ts's
 * negative control and mutants:
 *
 *   node local-folders-child.ts --without project-folders    LOCAL_MODULES without the project-folders module
 *   node local-folders-child.ts --mutant gateSkipped         the session's port has no folder gate (../wiring.ts)
 *   node local-folders-child.ts --mutant keepScratch         closing a session leaves its scratch folder
 *   node local-folders-child.ts --mutant scratchOutside      the session's scratch (its TMPDIR) is outside the project
 */
import { loadConfig } from '../../../core/config.ts';
import { withLocalAppSecret } from '../../../core/secrets/app-secret.ts';
import { exitOnSignals, startServer } from '../../../core/server.ts';
import { localModulesWithout } from '../../index.ts';
import { folderSeams, type FolderMutant } from '../wiring.ts';

const MUTANTS: readonly FolderMutant[] = ['gateSkipped', 'keepScratch', 'scratchOutside'];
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
if (mutant !== null) {
  const known = MUTANTS.find((each) => each === mutant);
  if (known === undefined) throw new Error(`unknown mutant ${mutant}`);
  folderSeams.mutant = known;
}

const config = await withLocalAppSecret(loadConfig());
const server = await startServer(config, composed.modules);
exitOnSignals(server);
process.stdout.write(`engine-ready port=${new URL(server.url).port}\n`);
