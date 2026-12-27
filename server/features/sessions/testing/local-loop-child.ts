/**
 * The local engine exactly as server/main.ts starts it in local mode, for ../verify-local-agent-loop.test.ts's
 * negative control and mutants:
 *
 *   node local-loop-child.ts --without sessions          LOCAL_MODULES without the sessions module (no agent)
 *   node local-loop-child.ts --mutant resumeAll          every open run resumes after a restart (../local-resume.ts)
 *   node local-loop-child.ts --mutant approvalBypass     a prompt lets its call through unasked (../local-approvals.ts)
 */
import { loadConfig } from '../../../core/config.ts';
import { withLocalAppSecret } from '../../../core/secrets/app-secret.ts';
import { exitOnSignals, startServer } from '../../../core/server.ts';
import { localModulesWithout } from '../../index.ts';
import { setResumeEverything } from '../local-resume.ts';
import { setPromptBypass } from '../local-approvals.ts';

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
if (mutant === 'approvalBypass') setPromptBypass(true);
else if (mutant === 'resumeAll') setResumeEverything(true);
else if (mutant !== null) throw new Error(`unknown mutant ${mutant}`);

const config = await withLocalAppSecret(loadConfig());
const server = await startServer(config, composed.modules);
exitOnSignals(server);
process.stdout.write(`engine-ready port=${new URL(server.url).port}\n`);
