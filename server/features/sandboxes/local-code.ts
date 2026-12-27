/**
 * The sandbox for a local code command (L.8; 2026-11-17, Q3: sandboxed commands are optional and default ON).
 * In the local app this machine is the person's own, and its setting is `LOCAL_SANDBOX`: `on` (the default) is the
 * Sandbox level, `off` is Direct. A command the Code tab starts on the project's behalf (its test runs: the project's
 * own test command, code from the repository) is run where the agent's commands run:
 *
 *   Sandbox   bubblewrap on Linux (../sessions/local-sandbox.ts): no network but loopback, the whole filesystem
 *             read-only except the project folder and a private, empty /tmp
 *   Direct    on this machine, with the person's own settings and network (`LOCAL_SANDBOX=off`)
 *
 * A machine that cannot make the namespace (no bubblewrap, a kernel that refuses user namespaces, Windows) runs the
 * command directly, as the agent's commands do there (an admin's only, accounts phase 5), and says so in the log once
 * per project. An admin's own terminal in the Code tab is not wrapped (anyone else's is: ../code/person-terminal.ts),
 * and neither is git (the person's own repository).
 *
 * `ensureLocalCodeSandbox` is called by the route BEFORE the command starts, so the choice is the one of that moment.
 */
import type { HostProcesses } from '../../../packages/tool-host/src/host/types.ts';
import { forbidden } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { appDataPathsOf, NO_SANDBOX_COMMANDS, sandboxChoice, sandboxedProcesses } from '../sessions/local-sandbox.ts';

/** Where a local code command runs, and the wrapper that puts it there. */
export interface LocalCodeSandbox {
  readonly where: 'sandbox' | 'direct';
  /** Why it runs directly: the person turned the sandbox off, or this machine cannot make one. */
  readonly reason: 'off' | 'unavailable' | null;
  /** The project's processes as the command must run them. */
  readonly wrap: (inner: HostProcesses) => HostProcesses;
}

const warned = new WeakMap<AppServices, Set<string>>();

/**
 * The sandbox a local code command in `projectDir` runs in, decided now (this machine's setting, its bubblewrap).
 * Accounts phase 5: for a person who is not one of this app's admins (`admin` false) the app's own data is hidden in
 * it, as in their sessions' sandbox, and with no sandbox here the command is refused (403 `NO_SANDBOX_COMMANDS`),
 * never run directly on this machine. An admin's run is as before.
 */
export async function ensureLocalCodeSandbox(
  services: AppServices,
  projectId: string,
  projectDir: string,
  admin: boolean,
): Promise<LocalCodeSandbox> {
  const choice = await sandboxChoice(services.config.LOCAL_SANDBOX);
  if (choice.kind === 'sandboxed') {
    const tool = choice.tool;
    const options = admin ? {} : { hide: appDataPathsOf(services.config) };
    return { where: 'sandbox', reason: null, wrap: (inner) => sandboxedProcesses(inner, tool, projectDir, options) };
  }
  if (!admin) throw forbidden(NO_SANDBOX_COMMANDS);
  if (choice.reason === 'unavailable') {
    const seen = warned.get(services) ?? new Set<string>();
    if (!seen.has(projectId)) {
      seen.add(projectId);
      warned.set(services, seen);
      services.log.warn(
        { projectId },
        'code: this machine cannot make the command sandbox (bubblewrap); the project’s commands run directly',
      );
    }
  }
  return { where: 'direct', reason: choice.reason, wrap: (inner) => inner };
}
