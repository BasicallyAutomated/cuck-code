/**
 * verify-runs' mutants: each weakens ONE rule, and the check named beside it must FAIL against it. A check that still
 * passes against its mutant proves nothing, and the verify fails.
 *
 *   orchestrator mutants   installed as the server's runs service (server/features/runs/module.ts › buildRunsService)
 *   tool mutants           the session's tool set or its host side
 *   source mutant          one line of the view's code changed in place, its test run, the file restored
 */
import { createRunsToolSet, type RunsAccess, type ToolSet } from '@cuckcode/agent-runtime/tools';
import type { RunNetworkMode } from '../../../../src/api/contract/runs.ts';
import { addressesFor, type PlacedRole } from '../addresses.ts';
import { HubRoleHosts } from '../hub-host.ts';
import { RunOrchestrator } from '../orchestrator.ts';
import type { RoleRecord, RunRecord } from '../record.ts';
import { runsOf, serverAdminOf } from '../module.ts';
import { runListing } from '../tool-access.ts';
import type { Principal } from '../../../core/auth/principal.ts';
import type { RunsStack } from './fixture.ts';
import type { ToolMutants } from './tool-checks.ts';

/** Every role in one start group: clients start beside the server instead of after it. */
class NoOrder extends RunOrchestrator {
  protected override groups(run: RunRecord): readonly (readonly RoleRecord[])[] {
    return [[...run.roles.values()]];
  }
}

/** Never waits for readiness. */
class NoReadiness extends RunOrchestrator {
  protected override waitReady(): Promise<void> {
    return Promise.resolve();
  }
}

/** Hands out no addresses. */
class NoAddresses extends RunOrchestrator {
  protected override earlier(): never[] {
    return [];
  }
}

/** Reads no artifact back. */
class NoArtifacts extends RunOrchestrator {
  protected override collect(): Promise<void> {
    return Promise.resolve();
  }
}

/** Ends the run without tearing anything down: no kill, no host closed, no run finished. */
class NoTeardown extends RunOrchestrator {
  protected override teardown(run: RunRecord): Promise<void> {
    run.state = 'collecting';
    return Promise.resolve();
  }
}

/** Hands out addresses as if every run had the run network: an isolated run's client is given its server. */
class WideAddresses extends RunOrchestrator {
  protected override handOut(
    self: PlacedRole,
    earlier: readonly PlacedRole[],
    _mode: RunNetworkMode,
  ): ReturnType<typeof addressesFor> {
    return addressesFor(self, earlier, 'run');
  }
}

/** Never bridges a worker's Direct role onto the run network: its address is handed out, and nothing answers it. */
class NoRelay extends RunOrchestrator {
  protected override bridge(): Promise<void> {
    return Promise.resolve();
  }
}

/** Every hub role of a run in one sandbox, whatever the mode: an isolated client shares its server's loopback. */
class IsolatedShared extends HubRoleHosts {
  protected override sharesSandbox(): boolean {
    return true;
  }
}

/** One run network per PROJECT, not per run: two runs of a project share it. */
class OneNetwork extends HubRoleHosts {
  protected override runNetworkId(_runId: string, projectId: string): string {
    return projectId;
  }
}

export interface HubMutant {
  readonly id: string;
  readonly what: string;
  readonly Type: typeof HubRoleHosts;
  readonly check: string;
}

/** The network modes' reachability rules (A4.2), each widened once. */
export const HUB_MUTANTS: readonly HubMutant[] = [
  {
    id: 'isolated-shared',
    what: 'an isolated run’s roles share one sandbox',
    Type: IsolatedShared,
    check: 'net-isolated',
  },
  { id: 'one-network', what: 'two runs of a project share a run network', Type: OneNetwork, check: 'net-run-apart' },
];

export interface OrchestratorMutant {
  readonly id: string;
  readonly what: string;
  readonly Type: typeof RunOrchestrator;
  /** The check that must fail against it. */
  readonly check: string;
}

export const ORCHESTRATOR_MUTANTS: readonly OrchestratorMutant[] = [
  { id: 'no-order', what: 'every role in one start group', Type: NoOrder, check: 'three-roles' },
  { id: 'no-readiness', what: 'never waits for readiness', Type: NoReadiness, check: 'three-roles' },
  { id: 'no-addresses', what: 'hands out no addresses', Type: NoAddresses, check: 'three-roles' },
  { id: 'no-artifacts', what: 'reads no artifact back', Type: NoArtifacts, check: 'three-roles' },
  { id: 'no-teardown', what: 'leaves the hosts at the timeout', Type: NoTeardown, check: 'timeout-teardown' },
  { id: 'wide-addresses', what: 'hands out addresses whatever the mode', Type: WideAddresses, check: 'net-isolated' },
  { id: 'no-relay', what: 'no relay to a worker’s Direct role', Type: NoRelay, check: 'net-run' },
];

/** start_test_run marked a read: the gate lets it through without the reviewer. */
const readOnlyStart = (access: RunsAccess): ToolSet => {
  const set = createRunsToolSet(access);
  return { folder: set.folder, create: (context) => set.create(context).map((tool) => ({ ...tool, readOnly: true })) };
};

/** The host side without the level check: the run starts, and its role fails later without a lease. */
const noLevelCheck = (stack: RunsStack, principal: Principal): RunsAccess => ({
  async start(request) {
    const service = await runsOf(stack.stack.server.built.services);
    const run = service.start({
      projectId: request.projectId,
      userId: principal.userId,
      serverAdmin: serverAdminOf(principal),
      sourceDir: null,
      request: {
        name: request.name,
        roles: request.roles,
        timeoutSeconds: request.timeoutSeconds,
        sessionId: request.sessionId,
      },
    });
    return { ok: true, run: runListing(run, service) };
  },
  get: () => Promise.resolve(null),
});

export const TOOL_MUTANTS: readonly (ToolMutants & {
  readonly id: string;
  readonly what: string;
  readonly check: string;
})[] = [
  { id: 'start-as-read', what: 'start_test_run marked read-only', toolSet: readOnlyStart, check: 'tool-gate' },
  {
    id: 'no-level-check',
    what: 'the host starts the run without the level check',
    access: noLevelCheck,
    check: 'tool-lease',
  },
];

/** A one-line change to a source file whose test must then fail (restored whatever happens). */
export interface SourceMutant {
  readonly id: string;
  readonly what: string;
  readonly file: string;
  readonly from: string;
  readonly to: string;
  /** The vitest file that must fail against it. */
  readonly test: string;
}

export const SOURCE_MUTANTS: readonly SourceMutant[] = [
  {
    id: 'no-live-updates',
    what: 'the view never reads the runs again while one is going',
    file: 'src/features/code/views/topology/use-runs.ts',
    from: 'some(isLive) ? LIVE_INTERVAL_MS : false',
    to: 'some(isLive) ? false : false',
    test: 'tests/unit/features/code/topology.test.tsx',
  },
  {
    id: 'unreachable-unsaid',
    what: 'the view draws an unreachable edge as a reachable one',
    file: 'src/features/code/views/topology/RoleCard.tsx',
    from: '{edge.reachable\n',
    to: '{true\n',
    test: 'tests/unit/features/code/topology.test.tsx',
  },
];
