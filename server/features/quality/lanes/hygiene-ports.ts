/**
 * Lane HYGIENE's server ports (A5.49; docs/architecture/quality-hygiene.md), kept apart from ./hygiene.ts because
 * they read the switches through ../wiring.ts, which imports the lanes (a lane importing it would be a cycle):
 *
 *  - `runnerOutputPort`: the runner-output switch (`runnerOutput`) and keeping a session's full logs (its scratch
 *    folder, `<data folder>/scratch/<session>/logs`, removed with the session). The session's tests port carries it
 *    (../../lanes/tool-ports.ts › sessionTestsPort) and the turn's wiring attaches it as `RUNNER_OUTPUT`
 *    (../../sessions/wiring.ts › sessionTestsWiring), so `run_tests`, `get_test_job` and `run_command` read it.
 *  - `withMutationFeedback`: a definition-of-done loader whose mutation settings carry the `mutationFeedback` switch,
 *    so surviving mutants are fed back to the test writer (runtime verifier/mutation.ts).
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { DoneDefinition } from '../../../../packages/agent-runtime/src/contract/done.ts';
import { sessionScratch, type RunnerOutputPort } from '@cuckcode/agent-runtime/tools';
import type { Principal } from '../../../core/auth/principal.ts';
import { withTenant } from '../../../core/db/tenancy.ts';
import type { AppServices } from '../../../core/module.ts';
import { openForCode } from '../../code/workspace.ts';
import { layoutOf } from '../../project-folders/service.ts';
import { projectSwitches } from '../wiring.ts';

let saved = 0;

/**
 * The runner-output port of `principal`'s sessions. A log is written by the server itself into the project folder's
 * copy of the session's scratch on this hub's disk (never through the tool host: keeping a log is not an edit to ask
 * the person about), at the project-relative path the session's tools read it by. The runtime then asks the
 * session's own tool host for it (runtime tools/tests/output.ts › saveRunnerLog): a session whose files are on a
 * worker's lease or in a lane's tree cannot see it, and its output stays as it was. A project the server cannot open
 * keeps no log either.
 */
export function runnerOutputPort(services: AppServices, principal: Principal): RunnerOutputPort {
  return {
    async enabled(session) {
      return (await projectSwitches(services, principal, session.projectId, session.id)).runnerOutput;
    },
    async saveLog(session, name, text) {
      try {
        const project = await withTenant(
          services.db,
          { userId: principal.userId, orgId: principal.org?.id ?? null },
          (db) => openForCode(db, services, principal, session.projectId, 'read'),
        );
        saved += 1;
        const relative = `${sessionScratch(layoutOf(services), session.id)}/logs/${name}-${String(services.now().getTime())}-${String(saved)}.log`;
        const absolute = path.join(project.dir, ...relative.split('/'));
        await mkdir(path.dirname(absolute), { recursive: true });
        await writeFile(absolute, text, 'utf8');
        return relative;
      } catch (error) {
        services.log.warn({ err: error, sessionId: session.id }, 'quality: a runner log was not kept');
        return null;
      }
    },
  };
}

type DefinitionLoader = (projectId: string) => Promise<DoneDefinition | null>;

/**
 * `load` with the `mutationFeedback` switch on the definition's mutation settings (read for the definition's
 * project at each load, like the definition itself). Off: the definition exactly as loaded.
 */
export function withMutationFeedback(
  services: AppServices,
  principal: Principal,
  load: DefinitionLoader,
): DefinitionLoader {
  return async (projectId) => {
    const definition = await load(projectId);
    if (definition === null) return null;
    if (!(await projectSwitches(services, principal, projectId)).mutationFeedback) return definition;
    const mutation: DoneDefinition['mutation'] & { readonly feedback: boolean } = {
      ...definition.mutation,
      feedback: true,
    };
    return { ...definition, mutation };
  };
}
