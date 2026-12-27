/**
 * `note_fleet_machine` (ledger A3.25): an agent leaves a note on a machine for the people and agents who place work
 * there next — a quirk it found, a rule it was told, what the machine cannot run. The note is marked AI-written and
 * keeps its author and date; an edit replaces the text and keeps the earlier one in the note's history. Offered only
 * when the host's placement port keeps notes (./types.ts `fleetNotesSinkOf`).
 */
import type { StandardResult, StandardSchemaV1 } from '@cuckcode/memory';
import type { JsonSchema } from '../../ports.ts';
import { SCHEMA_VENDOR } from '../../types.ts';
import { defineTool, type AnyAgentTool } from '../types.ts';
import { fleetNotesSinkOf, type FleetNotesSink } from './types.ts';

export const NOTE_FLEET_MACHINE = 'note_fleet_machine';
const MAX_BODY = 2000;
const ID = /^[A-Za-z0-9._-]{1,64}$/;

interface Input {
  readonly machineId: string;
  readonly body: string;
  readonly noteId?: string;
  readonly revision?: number;
}

const KEYS = ['machineId', 'body', 'noteId', 'revision'];

const input: StandardSchemaV1<Input> = {
  '~standard': {
    version: 1,
    vendor: SCHEMA_VENDOR,
    validate(value: unknown): StandardResult<Input> {
      if (typeof value !== 'object' || value === null) return { issues: [{ message: 'expected an object' }] };
      const record = value as Readonly<Record<string, unknown>>;
      const extra = Object.keys(record).find((key) => !KEYS.includes(key));
      if (extra !== undefined) return { issues: [{ message: `unknown field ${extra}` }] };
      const { machineId, body, noteId, revision } = record;
      if (typeof machineId !== 'string' || !ID.test(machineId))
        return { issues: [{ message: 'machineId: a machine id (letters, digits, . _ -)', path: ['machineId'] }] };
      if (typeof body !== 'string' || body.trim().length === 0 || body.length > MAX_BODY)
        return { issues: [{ message: `body: 1 to ${String(MAX_BODY)} characters`, path: ['body'] }] };
      if (noteId !== undefined && (typeof noteId !== 'string' || noteId.length === 0 || noteId.length > 64))
        return { issues: [{ message: 'noteId: the id of a note on that machine', path: ['noteId'] }] };
      if (revision !== undefined && (typeof revision !== 'number' || !Number.isInteger(revision) || revision < 1))
        return { issues: [{ message: 'revision: the note revision you read (1 or more)', path: ['revision'] }] };
      return {
        value: {
          machineId,
          body,
          ...(noteId === undefined ? {} : { noteId }),
          ...(revision === undefined ? {} : { revision }),
        },
      };
    },
  },
};

const SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    machineId: { type: 'string', description: 'The machine (its id, e.g. "vega"), as get_fleet_resources names it.' },
    body: {
      type: 'string',
      description: 'The note, at most 2000 characters: one quirk, rule or fact per note, in plain words.',
    },
    noteId: { type: 'string', description: 'To edit a note instead of adding one: its id from get_fleet_resources.' },
    revision: {
      type: 'integer',
      description: 'For an edit: the revision you read (an edit made since refuses yours).',
    },
  },
  required: ['machineId', 'body'],
  additionalProperties: false,
};

const DESCRIPTION =
  'Leaves a note on a machine for the people and agents who place work there next: a quirk you found ("browser tests ' +
  'time out above a load of 37"), a rule you were told ("the owner’s apps always win"), what it can or cannot run ' +
  '("no Docker"), or how to reach it. Without noteId it adds a note; with noteId it replaces that note’s text, and ' +
  'the earlier text stays in the note’s history. Your note is marked AI-written, with your session and the date, ' +
  'on the fleet board and in get_fleet_resources. It does not change where work runs: the scheduler decides that. ' +
  'Read the machine’s notes in get_fleet_resources first, and edit a note rather than add a second one saying the ' +
  'same thing.';

/** The note tool, when the host keeps notes. */
export function noteTools(sink: FleetNotesSink | null): readonly Omit<AnyAgentTool, 'folder'>[] {
  if (sink === null) return [];
  return [
    defineTool<StandardSchemaV1<Input>, { readonly id: string; readonly revision: number; readonly body: string }>({
      name: NOTE_FLEET_MACHINE,
      description: DESCRIPTION,
      input,
      inputJsonSchema: SCHEMA,
      readOnly: false,
      effect: 'memory',
      tier: 1,
      target: (value) => (value.noteId === undefined ? `a note on ${value.machineId}` : `note ${value.noteId}`),
      // A note other agents read before placing work there: written after another machine's output, it is checked.
      machineOf: (value) => value.machineId,
      answeredByServer: true,
      async execute(run, value) {
        const notes = fleetNotesSinkOf(run.ports);
        if (notes === null) return { ok: false, reason: 'gap', message: 'this runtime keeps no machine notes' };
        const answer = await notes.noteFleetMachine(
          {
            session: run.session,
            machineId: value.machineId,
            noteId: value.noteId ?? null,
            body: value.body,
            ...(value.revision === undefined ? {} : { revision: value.revision }),
          },
          run.signal,
        );
        if (answer.kind === 'ok') return { ok: true, value: answer.note };
        return { ok: false, reason: answer.kind, message: answer.message };
      },
    }),
  ];
}
