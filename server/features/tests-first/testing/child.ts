/**
 * The local engine exactly as server/main.ts starts it in local mode, with one of tests-first's mutants set, for
 * ../verify-tests-first.test.ts:
 *
 *   node child.ts --mutant gateSkipped        the session's tool host never asks the mode before an edit
 *   node child.ts --mutant approvedEditable   the policy lets an approved test be edited while implementing
 */
import { loadConfig } from '../../../core/config.ts';
import { withLocalAppSecret } from '../../../core/secrets/app-secret.ts';
import { exitOnSignals, startServer } from '../../../core/server.ts';
import { LOCAL_MODULES } from '../../index.ts';
import { setTestsFirstMutant, TESTS_FIRST_MUTANTS } from '../seams.ts';

const args = process.argv.slice(2);
const at = args.indexOf('--mutant');
const name = at < 0 ? null : (args[at + 1] ?? null);
const mutant = TESTS_FIRST_MUTANTS.find((candidate) => candidate === name);
if (mutant === undefined) throw new Error(`unknown mutant ${String(name)}`);
setTestsFirstMutant(mutant);

const config = await withLocalAppSecret(loadConfig());
const server = await startServer(config, LOCAL_MODULES);
exitOnSignals(server);
process.stdout.write(`engine-ready port=${new URL(server.url).port}\n`);
