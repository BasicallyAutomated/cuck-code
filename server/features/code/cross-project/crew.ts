/**
 * Children in another project (`start_subagent` with `project`): the crew's `projects` port
 * (packages/agent-runtime/src/subagents/crew.ts › CrossProjectPort), the host's half.
 *
 * The model's words are resolved here (./resolve.ts: a project the person can reach, never a hidden one or one that
 * turned cross-project reads off), and the child then runs on THAT project's own runtime: its tool host over that
 * project's folder (the same `turnHost` its own sessions get, so its folder gate, sandbox and approval gates hold), its
 * instruction files, its memory and knowledge (they follow the child session's project), its plans, and its own
 * secrets (the secrets folder reads the session's project, so never the parent's). The runtime is wired with the
 * parent's crew, so its model calls count against the parent's budget and its own children stay in that project.
 *
 * Its mode is the lowest of its parent's, what the parent asked, that project's own mode, the person's ceiling and
 * CROSS_PROJECT_MODE_CAP: a child elsewhere never runs above manual (every write asks the person) without them there.
 */
import type { AgentRuntime, Mode } from '@cuckcode/agent-runtime';
import { subagentMode } from '@cuckcode/agent-runtime';
import type { CrossProjectPort, CrewRuntime } from '@cuckcode/agent-runtime/subagents';
import type { CheckpointPort, ToolHostPort } from '@cuckcode/agent-runtime/ports';
import type { Principal } from '../../../core/auth/principal.ts';
import type { AppServices } from '../../../core/module.ts';
import { harnessFilesFor, type HarnessFiles } from '../../knowledge/files.ts';
import { hostingOf, lazyToolHost, turnHost } from '../../sessions/hosting.ts';
import { resolveOtherProject } from './resolve.ts';

/** The highest mode a child in another project gets: manual, so each edit or command there asks the person. */
export const CROSS_PROJECT_MODE_CAP: Mode = 'ask';

/** The runtime of one turn in `projectId` over `host` (the session service's `runtimeFor`, passed in). */
export type ProjectRuntimeOf = (
  projectId: string,
  host: (ToolHostPort & { readonly checkpoints?: CheckpointPort | null }) | null,
  harness: HarnessFiles | null,
) => AgentRuntime;

export function crossProjectPort(
  services: AppServices,
  principal: Principal,
  /** The person's mode ceiling (the session service's `ceilingOf(principal).max`). */
  ceiling: Mode,
  runtimeIn: ProjectRuntimeOf,
): CrossProjectPort {
  return {
    async open({ project, fromProjectId }) {
      const reached = await resolveOtherProject(services, principal, project, { fromProjectId, allowOwn: true });
      if (!reached.ok) return { ok: false, message: reached.message };
      const target = reached.project;
      const runtime: CrewRuntime = {
        // Making the child's session needs no host: the session store, with the project the crew passes.
        createSubagent: (request) => runtimeIn(target.id, null, null).createSubagent(request),
        async runTurn(sessionId, input, io, signal) {
          const hosting = hostingOf(services);
          const host = lazyToolHost(() => turnHost(services, hosting, principal, target.id, sessionId), sessionId);
          const harness = harnessFilesFor(services, principal, target.id);
          try {
            return await runtimeIn(target.id, host, harness).runTurn(sessionId, input, io, signal);
          } finally {
            await host.close().catch((error: unknown) => {
              services.log.warn({ err: error, sessionId }, 'cross-project: a child’s tool host did not close');
            });
            await harness?.close().catch((error: unknown) => {
              services.log.warn({ err: error, sessionId }, 'cross-project: a child’s project files did not close');
            });
          }
        },
      };
      return {
        ok: true,
        projectId: target.id,
        name: target.name,
        maxMode: subagentMode(subagentMode(target.permissionMode, ceiling), CROSS_PROJECT_MODE_CAP),
        runtime,
      };
    },
  };
}
