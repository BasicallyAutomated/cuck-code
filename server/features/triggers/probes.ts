/**
 * How a monitor looks at its target (A2b.6): a URL's answer, a command's exit in the project's sandbox, or a pattern
 * in the last lines of a log in the project. The command and the log run through the code module's execution
 * (server/features/code/workspace.ts), AS the trigger's person, in their project: nothing runs on the hub itself.
 */
import type { MonitorCheck } from '../../../src/api/contract/index.ts';
import { isServerAdmin, type Principal } from '../../core/auth/principal.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import type { AppServices } from '../../core/module.ts';
import { safeFetch, type UrlRules } from '../../core/net/safe-fetch.ts';
import { EnvPolicy } from '../../../packages/tool-host/src/policy/env.ts';
import { openForCode, workspacesOf } from '../code/workspace.ts';
import { appDataPathsOf, NO_SANDBOX_COMMANDS, sandboxChoice, sandboxedProcesses } from '../sessions/local-sandbox.ts';

export interface ProbeResult {
  readonly healthy: boolean;
  /** One line on what was seen (a status, an exit code, the matching line), for the firing's detail. */
  readonly detail: string;
}

export interface CommandResult {
  readonly exitCode: number | null;
  readonly output: string;
}

export interface MonitorProbes {
  readonly url: (
    check: Extract<MonitorCheck, { kind: 'url' }>,
    rules: UrlRules,
    signal: AbortSignal,
  ) => Promise<ProbeResult>;
  /** Runs `command` in the project for `principal`. */
  readonly command: (
    principal: Principal,
    projectId: string,
    command: string,
    signal: AbortSignal,
  ) => Promise<CommandResult>;
  /** Quotes one argument for the project's shell. */
  readonly quote: (argument: string) => string;
}

const OUTPUT_LIMIT = 64 * 1024;
export const LOG_LINES = 500;

export const shellQuote = (argument: string): string => `'${argument.replaceAll("'", "'\\''")}'`;

export function defaultProbes(services: AppServices): MonitorProbes {
  return {
    url: async (check, rules, signal) => {
      try {
        const answer = await safeFetch(check.url, { ...rules, timeoutMs: 10_000, maxResponseBytes: 4_096, signal });
        const healthy =
          check.expectStatus === null
            ? answer.status >= 200 && answer.status < 300
            : answer.status === check.expectStatus;
        return { healthy, detail: `answered ${String(answer.status)}` };
      } catch (error) {
        return { healthy: false, detail: error instanceof Error ? error.message : 'no answer' };
      }
    },
    command: async (principal, projectId, command, signal) => {
      const project = await withTenant(
        services.db,
        { userId: principal.userId, orgId: principal.org?.id ?? null },
        (trx) => openForCode(trx, services, principal, projectId, 'read'),
      );
      const execution = await workspacesOf(services).execution(project);
      // The check runs in the same sandbox as the agent's commands (no network, only the project folder writable)
      // unless this machine runs commands directly (LOCAL_SANDBOX=off, or no sandbox here; L.6).
      // Accounts phase 5: a person who is not one of this app's admins gets the app's own data hidden in it, and with no
      // sandbox here their check never runs (never directly on this machine): it answers why.
      const admin = isServerAdmin(principal);
      const choice = await sandboxChoice(services.config.LOCAL_SANDBOX);
      if (choice.kind !== 'sandboxed' && !admin) return { exitCode: null, output: NO_SANDBOX_COMMANDS };
      const processes =
        choice.kind === 'sandboxed'
          ? sandboxedProcesses(
              execution.processes,
              choice.tool,
              project.dir,
              admin ? {} : { hide: appDataPathsOf(services.config) },
            )
          : execution.processes;
      let output = '';
      const exit = await processes.run({
        command,
        // A local host takes its cwd relative to the project folder (the printed root is an absolute path there).
        cwd: '.',
        env: new EnvPolicy().build(execution.baseEnv),
        signal,
        onOutput: (_stream, chunk) => {
          if (output.length < OUTPUT_LIMIT) output += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString();
        },
      });
      return { exitCode: exit.exitCode, output: output.slice(0, OUTPUT_LIMIT) };
    },
    quote: shellQuote,
  };
}

/** Looks at `check` once: healthy or not, and why. */
export async function probe(
  probes: MonitorProbes,
  rules: UrlRules,
  principal: Principal,
  projectId: string,
  check: MonitorCheck,
  signal: AbortSignal,
): Promise<ProbeResult> {
  switch (check.kind) {
    case 'url':
      return probes.url(check, rules, signal);
    case 'command': {
      const result = await probes.command(principal, projectId, check.command, signal);
      return { healthy: result.exitCode === 0, detail: `exited ${String(result.exitCode)}` };
    }
    case 'log': {
      const result = await probes.command(
        principal,
        projectId,
        `tail -n ${String(LOG_LINES)} -- ${probes.quote(check.path)}`,
        signal,
      );
      const pattern = new RegExp(check.pattern, 'm');
      const line = result.output.split('\n').find((candidate) => pattern.test(candidate));
      return line === undefined
        ? { healthy: true, detail: 'no line matches' }
        : { healthy: false, detail: line.slice(0, 300) };
    }
  }
}
