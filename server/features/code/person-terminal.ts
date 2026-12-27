/**
 * The Code tab's terminal for one person (accounts phase 5, 2026-12-01). One of this app's admins gets today's terminal: a shell on this machine in the
 * project's folder (./execution.ts › localExecution). Anyone else gets a shell INSIDE the sandbox their session's
 * commands run in (../sessions/local-sandbox.ts: bubblewrap, the network as in `sandbox-net`, the whole filesystem
 * read-only but the project folder and a private /tmp, the app's own data hidden, its own processes only), with a
 * shell's base environment and none of the app's secrets. With no sandbox on this machine (LOCAL_SANDBOX=off, or no
 * bubblewrap namespace here) theirs is refused (403 `NO_SANDBOX_TERMINAL`), never opened on the machine itself.
 */
import { BASE_ENV_NAMES, isSecretName } from '../../../packages/tool-host/src/policy/env.ts';
import { NodeFs, prefixedPtyAdapter } from '../../../packages/tool-host/src/node/index.ts';
import { isServerAdmin, type Principal } from '../../core/auth/principal.ts';
import { forbidden } from '../../core/errors.ts';
import type { AppServices } from '../../core/module.ts';
import { appDataPathsOf, NO_SANDBOX_TERMINAL, sandboxArgs, sandboxChoice } from '../sessions/local-sandbox.ts';
import { openLocalTerminal, type OpenedTerminal, type TerminalSink } from './execution.ts';
import { workspacesOf, type OpenProject } from './workspace.ts';

/** The environment a sandboxed shell starts with: the base a shell needs from `env`, no secret-looking name, a TERM. */
function shellEnv(env: Readonly<Record<string, string | undefined>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of BASE_ENV_NAMES) {
    const value = env[name];
    if (value !== undefined && !isSecretName(name)) out[name] = value;
  }
  out['TERM'] ??= 'xterm-256color';
  return out;
}

/** Opens `principal`'s terminal on `project` (refused `forbidden` to anyone but an admin when there is no sandbox). */
export async function openPersonTerminal(
  services: AppServices,
  principal: Principal,
  project: OpenProject,
  size: { readonly cols: number; readonly rows: number; readonly cwd: string },
  sink: TerminalSink,
): Promise<OpenedTerminal> {
  if (isServerAdmin(principal)) return (await workspacesOf(services).execution(project)).openTerminal(size, sink);
  const choice = await sandboxChoice(services.config.LOCAL_SANDBOX);
  if (choice.kind !== 'sandboxed') throw forbidden(NO_SANDBOX_TERMINAL);
  const fs = await NodeFs.create(project.dir);
  const env = shellEnv(process.env);
  const prefix = [
    choice.tool,
    ...sandboxArgs(project.dir, { network: true, hide: appDataPathsOf(services.config) }),
    '--chdir',
    await fs.directory(size.cwd),
    '--',
  ];
  return openLocalTerminal(
    prefixedPtyAdapter(fs, prefix, env),
    { cwd: size.cwd, cols: size.cols, rows: size.rows, env },
    sink,
  );
}
