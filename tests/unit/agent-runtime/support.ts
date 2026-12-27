/** Shared test pieces for the engine tests: a schema helper, a counting write tool, a person who answers, a fake checkpoint store. */
import type { ActionRequest, CheckpointPort, CheckpointRef, RuntimeEvent, TurnIo } from '@cuckcode/agent-runtime';
import { defineTool, defineToolSet, type StandardSchemaV1, type ToolSet } from '@cuckcode/agent-runtime/tools';
import type { PermissionDecision } from '../../../packages/tool-host/src/protocol/index.ts';

export function strings<const K extends string>(...keys: K[]): StandardSchemaV1<Record<K, string>> {
  return {
    '~standard': {
      version: 1,
      vendor: 'test',
      validate(value: unknown) {
        if (typeof value !== 'object' || value === null) return { issues: [{ message: 'object' }] };
        const record = value as Readonly<Record<string, unknown>>;
        for (const key of keys) if (typeof record[key] !== 'string') return { issues: [{ message: `${key}: string` }] };
        return { value: record as Record<K, string> };
      },
    },
  };
}

export const jsonSchemaOf = (): Readonly<Record<string, unknown>> => ({ type: 'object' });

export interface Effects {
  /** Every write that RAN (a side effect): what "no doubled step" counts. */
  readonly writes: string[];
  /** Set to make the next write hang forever (the engine "dies" while it runs). */
  hangNext: boolean;
}

/** A `local` folder: `write_note` (an edit; hangs on demand) and `read_note` (a read). */
export function noteTools(effects: Effects): ToolSet {
  return defineToolSet('local', () => [
    defineTool({
      name: 'write_note',
      description: 'Writes a note.',
      input: strings('path'),
      inputJsonSchema: { type: 'object' },
      readOnly: false,
      effect: 'edit',
      tier: 1,
      target: (input) => input.path,
      async execute(_context, input) {
        effects.writes.push(input.path);
        if (effects.hangNext) {
          effects.hangNext = false;
          await new Promise<never>(() => undefined);
        }
        return { ok: true, value: { wrote: input.path } };
      },
    }),
    defineTool({
      name: 'read_note',
      description: 'Reads a note.',
      input: strings('path'),
      inputJsonSchema: { type: 'object' },
      readOnly: true,
      effect: 'edit',
      tier: 1,
      target: (input) => input.path,
      execute: (_context, input) => Promise.resolve({ ok: true, value: { read: input.path } }),
    }),
  ]);
}

export function person(answer: PermissionDecision = 'allow_once'): TurnIo & {
  readonly events: RuntimeEvent[];
  readonly asked: (ActionRequest & { escalation: string | null })[];
} {
  const events: RuntimeEvent[] = [];
  const asked: (ActionRequest & { escalation: string | null })[] = [];
  return {
    events,
    asked,
    emit: (event) => events.push(event),
    askPerson(request, escalation) {
      asked.push({ ...request, escalation });
      return Promise.resolve(answer);
    },
  };
}

export function fakeCheckpoints(): CheckpointPort & { readonly restoredIds: string[]; readonly made: CheckpointRef[] } {
  const made: CheckpointRef[] = [];
  const restoredIds: string[] = [];
  return {
    made,
    restoredIds,
    create(request) {
      const ref: CheckpointRef = {
        checkpointId: `cp-${String(made.length + 1)}`,
        sessionId: request.sessionId,
        label: request.label,
        files: [],
        createdAt: made.length,
      };
      made.push(ref);
      return Promise.resolve(ref);
    },
    restore(checkpointId) {
      restoredIds.push(checkpointId);
      return Promise.resolve({ restored: ['notes/a.md'], deleted: [] });
    },
    list: (sessionId) => Promise.resolve(made.filter((ref) => ref.sessionId === sessionId)),
  };
}

/** Lets pending promise callbacks run until `ready` holds (the turn reaches the await it hangs in). */
export const settle = async (ready: () => boolean = () => false, rounds = 2000): Promise<void> => {
  for (let index = 0; index < rounds && !ready(); index += 1) await new Promise((resolve) => setImmediate(resolve));
};
