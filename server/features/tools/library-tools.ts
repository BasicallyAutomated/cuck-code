/**
 * Promoted tools in a session (A5.6): the newest version of each name in the project's and its organisation's
 * libraries, offered to the agent under its own name and schema, with its version and reviewer in the description.
 *
 * The sandbox boundary is the written tools' (A2.9), kept: a library tool never runs in this process. Its script is
 * handed to the session's tool host as ONE `cmd.run` (written to the sandbox's own /tmp, then run there), and before
 * that the host must say it is a sandbox (`isSandboxHost`); anything else refuses and nothing starts. The host's
 * gate still asks for each run (host-gated, the deny list applies).
 *
 * A runtime is built per turn and its tool list is fixed before the first model call, so the rows are loaded in
 * `prime(session)`, which the session's starting context awaits (server/features/sessions/service.ts), and read by
 * `sessionTools`.
 */
import { Buffer } from 'node:buffer';
import type { HostInfo } from '../../../packages/tool-host/src/protocol/messages.ts';
import {
  compileInputSchema,
  defineTool,
  WRITTEN_EXTENSION,
  WRITTEN_RUNNER,
  type AgentToolContext,
  type AgentToolResult,
  type AnyAgentTool,
} from '@cuckcode/agent-runtime/tools';
import type { Principal } from '../../core/auth/principal.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import type { AppServices } from '../../core/module.ts';
import { EXTENSION_RIGHTS } from '../skills/rights.ts';
import { libraryDb, libraryRows, newestPerName, type LibraryRow } from './library.ts';

export const LIBRARY_FOLDER = 'library';
const RUN_TIMEOUT_MS = 60_000;

async function sandboxRefusal(context: AgentToolContext, isSandboxHost: (host: HostInfo) => boolean) {
  const host = context.ports.toolHost;
  if (host === null) return 'this session has no sandbox; a library tool runs only in one';
  return isSandboxHost((await host.hello()).host)
    ? null
    : "this tool host is not a sandbox or a leased machine; library tools run only there, never in the hub's own process";
}

/** The one command that writes the script into the sandbox's /tmp and runs it there (stdin: the input). */
export function libraryCommand(row: Pick<LibraryRow, 'language' | 'script' | 'script_sha256' | 'name'>): string {
  const file = `/tmp/.cc-tool-${row.name}-${row.script_sha256.slice(0, 16)}.${WRITTEN_EXTENSION[row.language]}`;
  const encoded = Buffer.from(row.script, 'utf8').toString('base64');
  return `printf %s '${encoded}' | base64 -d > ${file} && ${WRITTEN_RUNNER[row.language]} ${file}`;
}

export function libraryTool(row: LibraryRow, isSandboxHost: (host: HostInfo) => boolean): AnyAgentTool | null {
  const compiled = compileInputSchema(row.input_schema);
  if (typeof compiled === 'string') return null;
  return {
    ...defineTool({
      name: row.name,
      description:
        `${row.description}\n(From the ${row.scope === 'org' ? "organisation's" : "project's"} tool library, version ` +
        `${String(row.version)}, reviewed by ${row.reviewer_name}; it runs only in the sandbox.)`,
      input: compiled.schema,
      inputJsonSchema: compiled.json,
      readOnly: false,
      effect: 'execute',
      tier: 4,
      gatedBy: 'host',
      target: (input) => `${row.name}@${String(row.version)} ${JSON.stringify(input).slice(0, 200)}`,
      async execute(context, input): Promise<AgentToolResult<unknown>> {
        const refusal = await sandboxRefusal(context, isSandboxHost);
        if (refusal !== null) return { ok: false, reason: 'refused', message: refusal };
        const host = context.ports.toolHost;
        if (host === null) return { ok: false, reason: 'gap', message: 'this session has no tool host attached' };
        const ran = await host.call(
          {
            tool: 'cmd.run',
            input: { command: libraryCommand(row), stdin: JSON.stringify(input), timeoutMs: RUN_TIMEOUT_MS },
          },
          { signal: context.signal },
        );
        if (!ran.ok) {
          const { code, message } = ran.error;
          const refused = code === 'permission_denied' || code === 'command_denied' || code === 'protected_path';
          return { ok: false, reason: refused ? 'refused' : 'failed', message: `${code}: ${message}` };
        }
        const { exitCode, stdout, stderr, termination, truncated } = ran.output;
        if (exitCode !== 0)
          return {
            ok: false,
            reason: 'failed',
            message: `exit ${String(exitCode)} (${termination}): ${stderr.slice(-2000)}`,
          };
        let output: unknown = stdout;
        try {
          output = JSON.parse(stdout);
        } catch {
          // Plain text is a fine answer.
        }
        return { ok: true, value: { output, truncated, version: row.version } };
      },
    }),
    folder: LIBRARY_FOLDER,
  };
}

/** One turn's library tools: `prime` loads them for a session (awaited before the first model call). */
export function libraryToolsFor(
  services: AppServices,
  principal: Principal,
  isSandboxHost: (host: HostInfo) => boolean,
): {
  prime(session: { readonly id: string; readonly projectId: string }): Promise<void>;
  sessionTools(sessionId: string): readonly AnyAgentTool[];
} {
  const bySession = new Map<string, readonly AnyAgentTool[]>();
  return {
    async prime(session) {
      const rows = await withTenant(
        services.db,
        { userId: principal.userId, orgId: principal.org?.id ?? null },
        async (db) => libraryRows(libraryDb(db), await EXTENSION_RIGHTS.of(db, services, principal, session.projectId)),
      ).catch(() => []);
      bySession.set(
        session.id,
        newestPerName(rows).flatMap((row) => libraryTool(row, isSandboxHost) ?? []),
      );
    },
    sessionTools: (sessionId) => bySession.get(sessionId) ?? [],
  };
}
