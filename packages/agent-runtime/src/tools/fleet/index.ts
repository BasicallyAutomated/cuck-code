/**
 * The `fleet` folder: `get_fleet_resources` (ledger A3.12; DESIGN.md § Resource reservations › AI). Read-only: it
 * reports each machine's reservation, use and queue so the agent can choose a machine and a person can ask "what's
 * running on vega". The scheduler, not the model, decides where a job runs. Offered only when the host's placement
 * port can answer it (./types.ts `fleetSourceOf`).
 */
import type { StandardResult, StandardSchemaV1 } from '@cuckcode/memory';
import type { JsonSchema } from '../../ports.ts';
import { defineTool, defineToolSet } from '../types.ts';
import { fleetNotesSinkOf, fleetSourceOf, type FleetResourcesView } from './types.ts';
import { noteTools } from './notes.ts';
import { SCHEMA_VENDOR } from '../../types.ts';

export type * from './types.ts';
export { fleetNotesSinkOf, fleetSourceOf } from './types.ts';
export { NOTE_FLEET_MACHINE } from './notes.ts';

export const GET_FLEET_RESOURCES = 'get_fleet_resources';

interface Input {
  readonly machineId?: string;
}

const input: StandardSchemaV1<Input> = {
  '~standard': {
    version: 1,
    vendor: SCHEMA_VENDOR,
    validate(value: unknown): StandardResult<Input> {
      if (value === undefined || value === null) return { value: {} };
      if (typeof value !== 'object') return { issues: [{ message: 'expected an object' }] };
      const record = value as Readonly<Record<string, unknown>>;
      const extra = Object.keys(record).filter((key) => key !== 'machineId');
      if (extra.length > 0) return { issues: [{ message: `unknown field ${extra[0] ?? ''}` }] };
      const machineId = record['machineId'];
      if (machineId === undefined) return { value: {} };
      if (typeof machineId !== 'string' || !/^[A-Za-z0-9._-]{1,64}$/.test(machineId))
        return { issues: [{ message: 'machineId: a machine id (letters, digits, . _ -)', path: ['machineId'] }] };
      return { value: { machineId } };
    },
  },
};

const SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    machineId: {
      type: 'string',
      description: 'Only this machine (its id, e.g. "hub" or "vega"). Omit for every machine you may see.',
    },
  },
  additionalProperties: false,
};

const DESCRIPTION =
  'Reports the machines this agent may run work on: for each, the reservation in force (memory in bytes, cores, ' +
  'jobs at once; null = not opted in, monitored only), what running jobs reserved, memory now (total, free, the ' +
  "app's own use, in bytes), memory pressure (Linux PSI some avg10 percent, and the pressure ladder's step: " +
  'normal, tight = admissions stopped, shedding = a low-priority job frozen, stopped), how firmly it can cap a job ' +
  '(hard, weak or none per memory, cpu, pids, gpu), its GPUs, each running job (its request, measured memory, ' +
  'whether frozen) and each waiting job with its position and why it waits, and the notes people and agents left ' +
  'on it (quirks, rules, what it can and cannot run; an AI-written note says so): read them before placing work ' +
  'there. Also the jobs waiting for whichever ' +
  'machine frees first. Machines you may not see are only counted (withheldMachines), never named: a missing ' +
  'machine is not proof it does not exist. Read-only: it does not place, start, pause or stop anything, and the ' +
  'scheduler, not you, decides where a job runs.';

export const toolset = defineToolSet('fleet', (context) => {
  if (fleetSourceOf(context.ports) === null) return [];
  return [
    ...noteTools(fleetNotesSinkOf(context.ports)),
    defineTool<StandardSchemaV1<Input>, FleetResourcesView>({
      name: GET_FLEET_RESOURCES,
      description: DESCRIPTION,
      input,
      inputJsonSchema: SCHEMA,
      readOnly: true,
      effect: 'execute',
      tier: 1,
      target: (value) => value.machineId ?? 'every machine',
      // One machine's report is its words in the session (../../gate/cross-machine.ts).
      machineOf: (value) => value.machineId ?? null,
      async execute(run, value) {
        const source = fleetSourceOf(run.ports);
        if (source === null) return { ok: false, reason: 'gap', message: 'this runtime has no fleet to report' };
        const answer = await source.fleetResources(
          { session: run.session, machineId: value.machineId ?? null },
          run.signal,
        );
        if (answer.kind === 'ok') return { ok: true, value: answer.view };
        return { ok: false, reason: answer.kind, message: answer.message };
      },
    }),
  ];
});
