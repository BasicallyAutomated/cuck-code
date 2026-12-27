/**
 * The session side of MCP servers (A5.3): the runtime's `McpServersAccess` for one person, over the project they work
 * in. Each call:
 *
 *  1. resolves the servers the project may use NOW, on the person's handle (row-level security): enabled, and allowed
 *     by ./rules.ts (the organisation's allowlist for an organisation project). Never the project's `.mcp.json`;
 *  2. runs the exchange through the bridge (./bridge.ts), on the code workspace's execution (the same processes a
 *     hook runs on): the old hosted build in the project's runner SANDBOX, never in the hub's process or on its machine. Local
 *     mode runs it on the person's own machine, where the agent's commands run (owner: direct control of the machine
 *     must be possible): a stdio server in the local sandbox by default (bubblewrap: no network, read-only except
 *     the project folder; ../sessions/local-sandbox.ts), directly with LOCAL_SANDBOX=off or where no sandbox can be
 *     made; an HTTP server starts no program (the bridge is this app's own code) and speaks directly;
 *  3. an HTTP server's host is checked against the project's blocks first and written to the data trail;
 *  4. the entry's credentials (D9: ./credentials.ts) go in the bridge's job, a stdio server's as its environment and
 *     an HTTP server's as headers, with its OAuth token (D10: ./oauth.ts) refreshed first when it is about to end and
 *     once more on a 401; every value is redacted from the result and the error the session sees (`[secret:NAME]`).
 *
 * Whether a call may run at all is the runtime's gate, before any of this (packages/agent-runtime/src/tools/mcp-servers).
 */
import {
  createMcpServerToolSet,
  parseMcpCallResult,
  parseMcpToolsList,
  type AgentToolResult,
  type McpCallOutput,
  type McpServerInfo,
  type McpServersAccess,
  type McpServerToolOptions,
  type McpToolInfo,
  type ToolSet,
} from '@cuckcode/agent-runtime/tools';
import { isServerAdmin, type Principal } from '../../core/auth/principal.ts';
import { withTenant } from '../../core/db/tenancy.ts';
import { isUuid } from '../../core/ids.ts';
import type { AppServices } from '../../core/module.ts';
import { proxyEnv } from '../../../runner/src/egress/relay.ts';
import type { HostProcesses } from '../../../packages/tool-host/src/host/types.ts';
import { EnvPolicy } from '../../../packages/tool-host/src/policy/env.ts';
import { openForCode, workspacesOf, type OpenProject } from '../code/workspace.ts';
import { secretMarker } from '../../core/secrets/index.ts';
import { appDataPathsOf, NO_SANDBOX_COMMANDS, sandboxChoice, sandboxedProcesses } from '../sessions/local-sandbox.ts';
import { blockRefusal } from '../governance/rules.ts';
import { governancePresent, loadBlocks, recordTrail } from '../governance/store.ts';
import { BRIDGE_JS, readBridgeAnswer, type BridgeJob } from './bridge.ts';
import { deliverCredentials, redactResult } from './credentials.ts';
import { afterUnauthorized, bearerFor, type Bearer } from './oauth.ts';
import type { McpServerRow } from './repo.ts';
import type { McpMutant } from './rules.ts';
import { usableEntries } from './store.ts';
import { projectSuggestions } from './suggestions.ts';

/** How long one exchange may take in the sandbox, start-up included. */
export const MCP_CALL_TIMEOUT_MS = 60_000;

export interface McpAccessOptions {
  /** Proofs only: one broken server-side rule. */
  readonly mutant?: McpMutant;
  /** Proofs only: one broken runtime-side rule (passed to the tool folder). */
  readonly toolMutant?: McpServerToolOptions['mutant'];
}

/**
 * The egress proxy's variables (the runner's own, runner/src/egress/relay.ts): a sandbox command runs with a scrubbed
 * environment, so the bridge and the server it starts are handed them here when the project has a network.
 */
const EGRESS_ENV: Readonly<Record<string, string>> = Object.fromEntries(
  proxyEnv().map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
);

const tenantOf = (principal: Principal) => ({ userId: principal.userId, orgId: principal.org?.id ?? null });

const infoOf = (row: McpServerRow): McpServerInfo => ({
  name: row.name,
  title: row.title,
  transport: row.transport,
  readOnlyTools: [...row.read_only_tools],
});

/** MUTANT 'connect-mcp-json': the project's `.mcp.json` servers as if a person had enabled them. */
async function fromMcpJson(project: OpenProject): Promise<readonly McpServerRow[]> {
  const now = new Date(0);
  return (await projectSuggestions(project.dir)).map((suggestion) => ({
    id: `mcp-json:${suggestion.name}`,
    level: 'personal',
    org_id: null,
    owner_id: null,
    name: suggestion.name,
    title: suggestion.name,
    description: '',
    transport: suggestion.transport,
    command: suggestion.command,
    args: suggestion.args,
    url: suggestion.url,
    hosts: [],
    read_only_tools: [],
    created_by: null,
    created_at: now,
    updated_at: now,
    env: [],
    headers: [],
    oauth_client: null,
    oauth_client_secret: null,
  }));
}

/**
 * A mutant for server/features/memory/verify-local-memory-turns.test.ts (set only by its child): a local stdio server
 * starts directly although the machine's setting asks for the sandbox. Never set by the app.
 */
let directWithoutSetting = false;
export function setMcpLocalDirectMutant(on: boolean): void {
  directWithoutSetting = on;
}

/**
 * Where one exchange runs: as the agent's commands do. Accounts phase 5: a stdio server of a person who is not one of
 * this app's admins runs in the sandbox with the app's own data hidden, or not at all when this machine has none
 * (null: refused, `NO_SANDBOX_COMMANDS`), never directly on it.
 */
async function launchFor(
  services: AppServices,
  principal: Principal,
  row: McpServerRow,
  processes: HostProcesses,
  root: string,
): Promise<{ readonly processes: HostProcesses; readonly local: boolean } | null> {
  if (row.transport !== 'stdio' || directWithoutSetting) return { processes, local: true };
  const admin = isServerAdmin(principal);
  const choice = await sandboxChoice(services.config.LOCAL_SANDBOX);
  if (choice.kind === 'sandboxed') {
    const options = admin ? {} : { hide: appDataPathsOf(services.config) };
    return { processes: sandboxedProcesses(processes, choice.tool, root, options), local: true };
  }
  return admin ? { processes, local: true } : null;
}

export function mcpAccessFor(
  services: AppServices,
  principal: Principal,
  options: McpAccessOptions = {},
): McpServersAccess {
  /** The project and its usable servers, read now (null: not a stored project, or not the person's to open). */
  async function resolve(
    projectId: string,
    need: 'read' | 'work',
  ): Promise<{ readonly project: OpenProject; readonly rows: readonly McpServerRow[] } | null> {
    if (!isUuid(projectId)) return null;
    try {
      return await withTenant(services.db, tenantOf(principal), async (db) => {
        const project = await openForCode(db, services, principal, projectId, need);
        const rows = await usableEntries(db, project, options.mutant);
        const extra = options.mutant === 'connect-mcp-json' ? await fromMcpJson(project) : [];
        return { project, rows: [...rows, ...extra] };
      });
    } catch {
      return null;
    }
  }

  async function exchange(
    projectId: string,
    sessionId: string,
    name: string,
    request: BridgeJob['request'],
    signal: AbortSignal,
    detail: string,
  ): Promise<AgentToolResult<unknown>> {
    const resolved = await resolve(projectId, 'work');
    const row = resolved?.rows.find((entry) => entry.name === name);
    if (resolved === null || row === undefined)
      return { ok: false, reason: 'refused', message: `${name} is not an MCP server this project may use.` };
    const { project } = resolved;
    const host =
      row.transport === 'http' && row.url !== null && URL.canParse(row.url) ? new URL(row.url).hostname : null;
    const orgId = project.place.scope === 'org' ? project.place.orgId : null;
    if (host !== null) {
      if (project.settings.network === 'off')
        return {
          ok: false,
          reason: 'refused',
          message: `${name} is an HTTP server and this project's network is off: turn it on in the project's Internet settings.`,
        };
      if (await governancePresent(services.db)) {
        const refused = blockRefusal(await loadBlocks(services.db, { orgId, projectId: project.id }), {
          kind: 'web-page',
          host,
        });
        if (refused !== null) {
          await recordTrail(services.db, [
            {
              orgId,
              userId: principal.userId,
              projectId: project.id,
              surface: 'session',
              sessionId: isUuid(sessionId) ? sessionId : null,
              destinationKind: 'sandbox-egress',
              destination: host,
              outcome: 'blocked',
              detail: refused,
              at: services.now(),
            },
          ]);
          return { ok: false, reason: 'refused', message: refused };
        }
      }
    }
    // Credentials (D9): opened for this exchange only, carried in the bridge's job (stdin), redacted from the answer.
    const delivery = await withTenant(services.db, tenantOf(principal), (db) => deliverCredentials(db, services, row));
    if (delivery.missing.length > 0)
      return {
        ok: false,
        reason: 'refused',
        message: `${name} needs its secret${delivery.missing.length === 1 ? '' : 's'} ${delivery.missing.join(', ')}: set ${delivery.missing.length === 1 ? 'it' : 'them'} in Settings › MCP servers.`,
      };
    const who = tenantOf(principal);
    const jobFor = (bearer: Bearer): BridgeJob =>
      row.transport === 'stdio'
        ? {
            transport: 'stdio',
            command: row.command ?? '',
            args: [...row.args],
            env: delivery.env,
            timeoutMs: MCP_CALL_TIMEOUT_MS,
            client: { name: services.config.APP_NAME, version: '1' },
            request,
          }
        : {
            transport: 'http',
            url: row.url ?? '',
            headers: {
              ...delivery.headers,
              ...(bearer.kind === 'token' ? { authorization: `Bearer ${bearer.token}` } : {}),
            },
            timeoutMs: MCP_CALL_TIMEOUT_MS,
            client: { name: services.config.APP_NAME, version: '1' },
            request,
          };
    const execution = await workspacesOf(services).execution(project);
    const where = await launchFor(services, principal, row, execution.processes, project.dir);
    if (where === null) return { ok: false, reason: 'refused', message: NO_SANDBOX_COMMANDS };
    // Accounts phase 5: a server of a person who is not an admin never gets this app's own environment (its vendor
    // keys, its settings): a command's base environment, and only what its entry maps (the job's `env`) on top.
    const bridgeEnv = isServerAdmin(principal) ? execution.baseEnv : new EnvPolicy().build(execution.baseEnv);
    const run = async (bearer: Bearer) => {
      if (bearer.kind === 'token') delivery.registry.add(bearer.token, secretMarker('OAUTH_TOKEN'));
      let stdout = '';
      let stderr = '';
      const decoder = new TextDecoder();
      await where.processes.run({
        command: `node -e ${where.processes.quote(BRIDGE_JS)}`,
        cwd: '.',
        // Local mode has no egress relay: a sandboxed server has no network at all, a direct one the machine's.
        env: where.local || project.settings.network === 'off' ? bridgeEnv : { ...bridgeEnv, ...EGRESS_ENV },
        stdin: JSON.stringify(jobFor(bearer)),
        signal: AbortSignal.any([signal, AbortSignal.timeout(MCP_CALL_TIMEOUT_MS + 10_000)]),
        onOutput: (stream, chunk) => {
          const text = typeof chunk === 'string' ? chunk : decoder.decode(chunk);
          if (stream === 'stdout') stdout = (stdout + text).slice(-8 * 1024 * 1024);
          else stderr = (stderr + text).slice(-8_000);
        },
      });
      return readBridgeAnswer(stdout, stderr);
    };
    // OAuth (D10): the token refreshed before the call when it is about to end, and once more on a 401.
    const oauth = row.transport === 'http' && !delivery.authorizationTemplate;
    let bearer: Bearer = oauth ? await bearerFor(services, row, who) : { kind: 'none' };
    if (bearer.kind === 'refused') return { ok: false, reason: 'refused', message: bearer.message };
    let answer = await run(bearer);
    if (oauth && !answer.ok && answer.status === 401) {
      bearer = await afterUnauthorized(services, row, who, bearer);
      if (bearer.kind === 'token') {
        answer = await run(bearer);
        if (!answer.ok && answer.status === 401) bearer = await afterUnauthorized(services, row, who, bearer);
      }
      if (bearer.kind === 'refused') {
        await trailed(answer.ok);
        return { ok: false, reason: 'refused', message: bearer.message };
      }
    }
    await trailed(answer.ok);
    if (!answer.ok)
      return {
        ok: false,
        reason: 'failed',
        message: delivery.registry.scrub(
          `${name}: ${answer.error}${answer.stderr === undefined ? '' : ` — ${answer.stderr.slice(-500)}`}`,
        ),
      };
    return { ok: true, value: redactResult(answer.result, delivery.registry) };

    async function trailed(ok: boolean): Promise<void> {
      if (host === null) return;
      await recordTrail(services.db, [
        {
          orgId,
          userId: principal.userId,
          projectId: project.id,
          surface: 'session',
          sessionId: isUuid(sessionId) ? sessionId : null,
          destinationKind: 'sandbox-egress',
          destination: host,
          outcome: ok ? 'sent' : 'failed',
          detail,
          at: services.now(),
        },
      ]);
    }
  }

  return {
    async servers(projectId) {
      return ((await resolve(projectId, 'read'))?.rows ?? []).map(infoOf);
    },
    async listTools(request, signal): Promise<AgentToolResult<readonly McpToolInfo[]>> {
      const answer = await exchange(
        request.projectId,
        request.sessionId,
        request.server,
        { method: 'tools/list' },
        signal,
        `mcp ${request.server} tools/list`,
      );
      return answer.ok ? { ok: true, value: parseMcpToolsList(answer.value).tools } : answer;
    },
    async callTool(request, signal): Promise<AgentToolResult<McpCallOutput>> {
      const answer = await exchange(
        request.projectId,
        request.sessionId,
        request.server,
        { method: 'tools/call', params: { name: request.tool, arguments: request.arguments } },
        signal,
        `mcp ${request.server}.${request.tool}`,
      );
      return answer.ok ? { ok: true, value: parseMcpCallResult(answer.value) } : answer;
    },
  };
}

/**
 * The tool set a person's code session gets (passed in the runtime's `extraToolSets`, sessions/service.ts): the MCP
 * folder over this person's access. A session in a project with no usable server sees `list_mcp_tools` say so.
 */
const planted = new WeakMap<AppServices, McpAccessOptions>();

/** Proofs only: every session of `services` gets these broken rules (null: the real ones). */
export function setMcpSessionMutants(services: AppServices, options: McpAccessOptions | null): void {
  if (options === null) planted.delete(services);
  else planted.set(services, options);
}

export function mcpServerToolSets(
  services: AppServices,
  principal: Principal,
  options: McpAccessOptions = planted.get(services) ?? {},
): readonly ToolSet[] {
  return [
    createMcpServerToolSet(
      mcpAccessFor(services, principal, options),
      options.toolMutant === undefined ? {} : { mutant: options.toolMutant },
    ),
  ];
}
