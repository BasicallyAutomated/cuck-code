/**
 * A3.12, `get_fleet_resources` (packages/agent-runtime/src/tools/fleet + server/features/fleet/{resources,
 * placement}.ts): the tool reports each visible machine's reservation, use and queue, counts the machines the caller
 * may not see and names none of them, answers `withheld` for a machine outside the caller's reach (and, to a
 * non-admin, for one that does not exist), and is offered only when the host's placement port can answer it.
 * A mutant source that ignores visibility is caught by the same checks. Also A3.10's PlacementPort over the
 * scheduler: placed, queued with a position, released.
 */
import { describe, expect, it } from 'vitest';
import { createCatalogue } from '../../../packages/agent-runtime/src/tools/catalogue.ts';
import { GET_FLEET_RESOURCES } from '../../../packages/agent-runtime/src/tools/fleet/index.ts';
import type {
  FleetResourcesSource,
  FleetResourcesView,
} from '../../../packages/agent-runtime/src/tools/fleet/types.ts';
import type { AgentToolContext, AnyAgentTool } from '../../../packages/agent-runtime/src/tools/types.ts';
import type { PlacementPort } from '../../../packages/agent-runtime/src/ports.ts';
import { countingIds, fakePorts, scriptedModel } from '../../../packages/agent-runtime/src/testing/index.ts';
import type { AgentSession } from '../../../packages/agent-runtime/src/types.ts';
import type { HostStats } from '../../../server/features/fleet/host.ts';
import { newMachine, type MachineState } from '../../../server/features/fleet/machine.ts';
import { FleetPlacement, type PlacementTarget } from '../../../server/features/fleet/placement.ts';
import { fleetResources, type FleetCaller, type FleetReader } from '../../../server/features/fleet/resources.ts';
import { FleetScheduler } from '../../../server/features/fleet/scheduler.ts';

const GIB = 1024 ** 3;
const STATS: HostStats = { totalBytes: 64 * GIB, availableBytes: 30 * GIB, someAvg10: 3, fullAvg10: 0, cores: 16 };
const ADMIN: FleetCaller = { userId: 'ops', fleetAdmin: true };
const OWNER: FleetCaller = { userId: 'u1', fleetAdmin: false };
const STRANGER: FleetCaller = { userId: 'u9', fleetAdmin: false };

function machine(id: string, ownerId: string | null, reservation = { memoryBytes: 16 * GIB, cores: 8, maxJobs: 4 }) {
  const state = newMachine({
    id,
    label: id,
    isHub: id === 'hub',
    reservation,
    now: () => new Date(0),
    onChange: () => undefined,
  });
  state.ownerId = ownerId;
  state.online = true;
  state.last = STATS;
  state.stats = () => Promise.resolve(STATS);
  return state;
}

function fleet(): { readonly reader: FleetReader & PlacementTarget; readonly machines: readonly MachineState[] } {
  const machines = [machine('hub', null), machine('vega', 'u1'), machine('box', 'u2')];
  machines[1]?.admission.adopt({
    id: 'tests',
    label: 'Tests · api',
    request: { memoryBytes: 6 * GIB, cores: 2 },
    priority: 'background',
    projectId: 'p1',
    sessionId: 's1',
  });
  machines[0]?.admission.adopt({
    id: 'secret',
    label: 'Sandbox · another org',
    request: { memoryBytes: 2 * GIB, cores: 1 },
    priority: 'interactive',
    projectId: 'p-other',
  });
  const scheduler = new FleetScheduler({
    retryMs: 5,
    machines: () =>
      machines.map((m) => ({
        id: m.id,
        label: m.label,
        online: true,
        gpu: false,
        admission: m.admission,
        readPressure: () => Promise.resolve(STATS),
      })),
  });
  const reader: FleetReader & PlacementTarget = {
    machines: () => machines,
    placementQueue: () => scheduler.queue(),
    place: (job) => scheduler.place(job),
    cancelPlacement: (jobId) => scheduler.cancel(jobId),
    settled: () => scheduler.idle(),
    release: (machineId, jobId) => {
      machines.find((m) => m.id === machineId)?.admission.release(jobId);
      scheduler.pump();
    },
  };
  return { reader, machines };
}

const view = (answer: ReturnType<typeof fleetResources>): FleetResourcesView => {
  if (answer.kind !== 'ok') throw new Error(`expected ok, got ${answer.kind}`);
  return answer.view;
};

describe('the fleet resource report', () => {
  it('a fleet admin sees every machine, its reservation, use and queue', () => {
    const report = view(fleetResources(fleet().reader, ADMIN, null, 1000));
    expect(report.machines.map((m) => m.machineId)).toEqual(['hub', 'vega', 'box']);
    expect(report.withheldMachines).toBe(0);
    const vega = report.machines[1];
    expect(vega?.reservation).toEqual({ memoryBytes: 16 * GIB, cores: 8, maxJobs: 4 });
    expect(vega?.reserved).toEqual({ memoryBytes: 6 * GIB, cores: 2, jobs: 1 });
    expect(vega?.memory).toEqual({ totalBytes: 64 * GIB, freeBytes: 30 * GIB, appBytes: 0 });
    expect(vega?.running[0]).toMatchObject({ id: 'tests', sessionId: 's1', frozen: false, containment: 'sandbox' });
    expect(vega?.pressure).toEqual({ someAvg10: 3, step: 'normal' });
  });

  it('anyone else sees only their own machines; the rest are counted, never named', () => {
    const report = view(fleetResources(fleet().reader, OWNER, null, 1000));
    expect(report.machines.map((m) => m.machineId)).toEqual(['vega']);
    expect(report.withheldMachines).toBe(2);
    expect(JSON.stringify(report)).not.toContain('another org');
    expect(JSON.stringify(report)).not.toContain('"box"');
  });

  it('answers withheld for a machine outside the caller’s reach — and for one that does not exist', () => {
    const { reader } = fleet();
    expect(fleetResources(reader, OWNER, 'hub', 0).kind).toBe('withheld');
    expect(fleetResources(reader, OWNER, 'nope', 0).kind).toBe('withheld');
    expect(fleetResources(reader, ADMIN, 'nope', 0).kind).toBe('gap');
    expect(view(fleetResources(reader, OWNER, 'vega', 0)).machines).toHaveLength(1);
    expect(fleetResources(reader, STRANGER, null, 0).kind).toBe('withheld');
  });
});

const session: AgentSession = {
  id: 's1',
  projectId: 'p1',
  profile: 'code',
  mode: 'ask',
  parentId: null,
  subagent: null,
  title: 'test',
  status: 'idle',
  ledger: { kind: 'session', projectId: 'p1', sessionId: 's1' },
  createdAt: 0,
  updatedAt: 0,
};

function catalogueWith(placement: PlacementPort | null) {
  const ports = fakePorts({ model: scriptedModel([]), placement });
  return { ports, catalogue: createCatalogue({ ports, jsonSchemaOf: () => ({}) }) };
}

async function call(tool: AnyAgentTool, ports: ReturnType<typeof fakePorts>, input: unknown) {
  const parsed = await tool.input['~standard'].validate(input);
  if ('issues' in parsed && parsed.issues !== undefined) throw new Error('invalid input');
  const context: AgentToolContext = {
    session,
    ports,
    ledger: session.ledger,
    signal: new AbortController().signal,
    emitPart: () => undefined,
  };
  return tool.execute(context, (parsed as { value: unknown }).value);
}

describe('get_fleet_resources', () => {
  it('is offered only when the placement port can answer it, and is read-only', () => {
    expect(catalogueWith(null).catalogue.get(GET_FLEET_RESOURCES)).toBeUndefined();
    const placement = new FleetPlacement(fleet().reader, OWNER, countingIds('t'));
    const tool = catalogueWith(placement).catalogue.get(GET_FLEET_RESOURCES);
    expect(tool?.readOnly).toBe(true);
    expect(tool?.folder).toBe('fleet');
    expect(tool?.description).toMatch(/withheldMachines/);
  });

  it('reports through the tool and maps withheld', async () => {
    const placement = new FleetPlacement(fleet().reader, OWNER, countingIds('t'));
    const { ports, catalogue } = catalogueWith(placement);
    const tool = catalogue.get(GET_FLEET_RESOURCES) as AnyAgentTool;
    const all = await call(tool, ports, {});
    expect(all.ok && (all.value as FleetResourcesView).machines.map((m) => m.machineId)).toEqual(['vega']);
    expect(await call(tool, ports, { machineId: 'hub' })).toMatchObject({ ok: false, reason: 'withheld' });
  });

  it('mutant: a source that ignores visibility fails the same checks', async () => {
    const { reader } = fleet();
    const leaky: PlacementPort & FleetResourcesSource = {
      place: () => Promise.reject(new Error('unused')),
      status: () => Promise.reject(new Error('unused')),
      release: () => Promise.resolve(),
      fleetResources: () => Promise.resolve(fleetResources(reader, ADMIN, null, 0)),
    };
    const { ports, catalogue } = catalogueWith(leaky);
    const result = await call(catalogue.get(GET_FLEET_RESOURCES) as AnyAgentTool, ports, {});
    const leaked = result.ok ? (result.value as FleetResourcesView).machines.map((m) => m.machineId) : [];
    // The check the real source passes: only the caller's own machine. The mutant shows all three.
    expect(leaked).not.toEqual(['vega']);
  });
});

describe('the PlacementPort over the scheduler', () => {
  it('places, queues with a position, and releases', async () => {
    const { reader, machines } = fleet();
    const placement = new FleetPlacement(reader, ADMIN, countingIds('t'));
    const request = { kind: 'test' as const, ledger: session.ledger, label: 'suite', machineId: null };
    const signal = new AbortController().signal;
    const first = await placement.place(
      { ...request, resources: { memoryBytes: 12 * GIB, cpus: 2, gpu: false } },
      signal,
    );
    expect(first.status).toMatchObject({ state: 'placed' });
    // Fill every machine, then one more waits with its place in line.
    await placement.place({ ...request, resources: { memoryBytes: 14 * GIB, cpus: 2, gpu: false } }, signal);
    await placement.place({ ...request, resources: { memoryBytes: 10 * GIB, cpus: 2, gpu: false } }, signal);
    const waiting = await placement.place(
      { ...request, resources: { memoryBytes: 15 * GIB, cpus: 2, gpu: false } },
      signal,
    );
    expect(waiting.status).toEqual({ state: 'queued', position: 1 });
    await placement.release(first.ticketId);
    await expect.poll(async () => (await placement.status(waiting.ticketId)).status.state).toBe('placed');
    const refused = await placement.place(
      { ...request, resources: { memoryBytes: 99 * GIB, cpus: 1, gpu: false } },
      signal,
    );
    expect(refused.status.state).toBe('refused');
    expect(machines.every((m) => m.admission.reservedNow().memoryBytes <= 16 * GIB)).toBe(true);
  });
});
