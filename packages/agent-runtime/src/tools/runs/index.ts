/**
 * The `runs` folder (A4.3; DESIGN.md § Multi-machine test runs): the agent starts and reads multi-machine runs.
 *
 *   start_test_run  a run of roles (a server, N clients…) across the server host's sandbox and paired machines;
 *                   answers at once with the run's id. A NON-READ tool: in `auto` it goes through the reviewer, in
 *                   `ask` to the person. A role on a paired machine is a lease as the person the session runs as, so
 *                   the machine's rules decide: below the role's level there is no lease and the run is refused.
 *   get_test_run    one run of this session: each role's state, address and output tail, the topology's edges, the
 *                   artifacts, the newest events. A read.
 *
 * The runtime holds no server client: both go through a `RunsAccess` the HOST supplies (server/features/runs,
 * ./tool-access.ts there), passed as `createRunsToolSet(access)` in the session's `extraToolSets`.
 */
import { f, object } from '../shared/schema.ts';
import { defineTool, defineToolSet, type AgentToolResult, type ToolSet } from '../types.ts';
import { parseRoles, type RunRoleRequest } from './spec.ts';

export type { RunRoleRequest } from './spec.ts';

export const RUN_NETWORKS = ['none', 'isolated', 'run', 'lan'] as const;
export type RunNetworkChoice = (typeof RUN_NETWORKS)[number];

export interface RunRoleListing {
  readonly name: string;
  readonly placement: string;
  readonly machine: string;
  readonly state: string;
  readonly address: string | null;
  readonly exitCode: number | null;
  readonly reason: string | null;
  /** The end of its output. */
  readonly output: string;
}

export interface RunListing {
  readonly id: string;
  readonly name: string;
  /** starting, running, collecting, passed, failed, timed_out or stopped. */
  readonly state: string;
  readonly roles: readonly RunRoleListing[];
  readonly edges: readonly {
    readonly consumer: string;
    readonly provider: string;
    readonly variable: string;
    readonly reachable: boolean;
    /** How it is reached (loopback, run-network, relay, lan), or null. */
    readonly via?: string | null;
    /** Why it cannot be reached, or null. */
    readonly why?: string | null;
  }[];
  /** How the roles reach each other: none, isolated, run or lan. */
  readonly network?: string;
  readonly artifacts: readonly {
    readonly role: string;
    readonly path: string;
    readonly sizeBytes: number | null;
    readonly reason: string | null;
    /** The first 2 KiB of its text. */
    readonly preview: string | null;
  }[];
  /** The newest 20 events, oldest first. */
  readonly events: readonly string[];
}

export type RunStartAnswer =
  { readonly ok: true; readonly run: RunListing } | { readonly ok: false; readonly reason: string };

export interface RunsAccess {
  start(
    request: {
      readonly sessionId: string;
      readonly projectId: string;
      readonly name: string;
      readonly roles: readonly RunRoleRequest[];
      readonly timeoutSeconds: number;
      readonly readinessSeconds?: number;
      /** How the roles reach each other (A4.2); absent: lan. */
      readonly network?: RunNetworkChoice;
    },
    signal: AbortSignal,
  ): Promise<RunStartAnswer>;
  /** Null when the session has no such run. */
  get(sessionId: string, runId: string, signal: AbortSignal): Promise<RunListing | null>;
}

const startInput = object({
  name: f.string('A short name for the run ("lobby join").', { min: 1, max: 100 }),
  roles: f.any(
    'The roles, 1 to 16, each an object: name (lowercase, unique), command (its shell command line), machine_id (a ' +
      'paired machine from list_machines; leave out for the server host’s sandbox), level (on a machine: "direct" or ' +
      '"sandbox"), workdir (on a machine: its folder there, inside one of the worker’s --root folders), order (0 to 9: ' +
      'lower groups start first, the next group only once every role before it is ready), ready_output (a regular ' +
      'expression one line of its output must match: Direct roles only, a sandbox’s output arrives when it exits) or ' +
      'ready_command (a command that exits 0 once it is ready), port (it listens there: later roles get its address ' +
      'as <NAME>_ADDR, e.g. SERVER_ADDR), until ("exit": it must finish with 0, the default; "teardown": it runs until ' +
      'the run ends, like a server), artifacts (files relative to its folder, read back at the end).',
  ),
  timeout_seconds: f.integer('The whole run, starts included (5 to 3600). At it everything is torn down.', {
    min: 5,
    max: 3600,
  }),
  readiness_seconds: f
    .integer('Per role, from its start: not ready by then fails the run (default 60).', {
      min: 1,
      max: 3600,
    })
    .optional(),
  network: f
    .enum(
      'How the roles reach each other. "lan" (default): the server host’s sandbox roles share one sandbox and its ' +
        'loopback, Direct roles on two machines reach each other on the LAN. "run": a run network: each server-host ' +
        'sandbox role in its own sandbox, reaching the others as <role>:<port>, and a Direct role on a machine through ' +
        'a relay to its LAN address only; nothing else (no other run, the host or the internet) is on it. "none": only ' +
        'inside one sandbox or one machine. "isolated": every role alone, no role reaches another (no Direct roles).',
      RUN_NETWORKS,
    )
    .optional(),
});
const getInput = object({ run_id: f.string('The id start_test_run answered.', { min: 1, max: 100 }) });

export function createRunsToolSet(access: RunsAccess): ToolSet {
  return defineToolSet('runs', () => [
    defineTool({
      name: 'start_test_run',
      description:
        'Starts a MULTI-MACHINE test run in the background and answers at once with its id: roles (a game server and two ' +
        'clients, say) on the server host’s sandbox and on paired machines, started in order, each waiting until the ' +
        'ones before it are ready. Addresses are handed out only where the run’s network makes them reachable (see ' +
        'network: "run" joins the server host’s sandboxes to each other and to Direct roles on machines); an ' +
        'unreachable one is said, with why, instead of setting the variable. The run ends when every "exit" role finished, when one fails, or at its timeout; then ' +
        'the artifacts are read back and EVERYTHING is torn down (processes, sandboxes, leases). A role on a machine ' +
        'needs your level there: without it there is no lease and the run is refused. Follow it with get_test_run.',
      input: startInput.schema,
      inputJsonSchema: startInput.json,
      readOnly: false,
      effect: 'execute',
      tier: 2,
      target: (input) => `test run ${input.name}`,
      async execute(context, input): Promise<AgentToolResult<RunListing>> {
        const roles = parseRoles(input.roles);
        if (!roles.ok) return { ok: false, reason: 'invalid', message: roles.message };
        const answer = await access.start(
          {
            sessionId: context.session.id,
            projectId: context.session.projectId,
            name: input.name,
            roles: roles.roles,
            timeoutSeconds: input.timeout_seconds,
            ...(input.readiness_seconds === undefined ? {} : { readinessSeconds: input.readiness_seconds }),
            ...(input.network === undefined ? {} : { network: input.network }),
          },
          context.signal,
        );
        return answer.ok ? { ok: true, value: answer.run } : { ok: false, reason: 'refused', message: answer.reason };
      },
    }),
    defineTool({
      name: 'get_test_run',
      description:
        'Reads a run start_test_run started in THIS session: its state (starting, running, collecting, passed, failed, ' +
        'timed_out, stopped), each role’s machine, state, address, exit code, why it failed and the end of its output, ' +
        'which role got whose address (and which could not reach it), the artifacts with a preview, and the newest ' +
        'events. Reading changes nothing.',
      input: getInput.schema,
      inputJsonSchema: getInput.json,
      readOnly: true,
      effect: 'execute',
      tier: 2,
      target: (input) => `test run ${input.run_id}`,
      async execute(context, input): Promise<AgentToolResult<RunListing>> {
        const run = await access.get(context.session.id, input.run_id, context.signal);
        return run === null
          ? { ok: false, reason: 'gap', message: 'no such run in this session' }
          : { ok: true, value: run };
      },
    }),
  ]);
}

/** The folder's registered default: empty until a host supplies its access (see `createRunsToolSet`). */
export const toolset: ToolSet = defineToolSet('runs', () => []);
