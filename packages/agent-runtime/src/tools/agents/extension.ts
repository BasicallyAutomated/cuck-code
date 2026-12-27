/**
 * Host extensions for the git, lanes, tests and agents tool folders (lane CC12). Their tools need services the
 * runtime's `RuntimePorts` does not name yet (the lanes view, background test jobs, the agent directory and its
 * messages), so a host ATTACHES them to its ports object before `createRuntime`, and a folder's toolset reads them
 * back: no port attached, no tools (like the memory folder without a `MemoryPort`). The shapes are the runtime's own
 * (it imports nothing from a host). They become optional fields of `RuntimePorts` in the contract's next bump.
 *
 *   attachHostExtension(ports, LANES, lanesPort); createRuntime(ports, CODE_PROFILE, options);
 */
import type { StandardResult, StandardSchemaV1 } from '@cuckcode/memory';
import type { JsonSchema, RuntimePorts } from '../../ports.ts';
import { SCHEMA_VENDOR } from '../../types.ts';

export interface HostExtension<T> {
  readonly name: string;
  /** Marks the type; never read. */
  readonly __type?: T;
}

const attached = new WeakMap<RuntimePorts, Map<string, unknown>>();

export function hostExtension<T>(name: string): HostExtension<T> {
  return { name };
}

/** Attaches `value` as `extension` to `ports` (the same object `createRuntime` gets); answers `ports`. */
export function attachHostExtension<T>(ports: RuntimePorts, extension: HostExtension<T>, value: T): RuntimePorts {
  let map = attached.get(ports);
  if (map === undefined) {
    map = new Map();
    attached.set(ports, map);
  }
  map.set(extension.name, value);
  return ports;
}

export function hostExtensionOf<T>(ports: RuntimePorts, extension: HostExtension<T>): T | null {
  return (attached.get(ports)?.get(extension.name) as T | undefined) ?? null;
}

// ── a small input schema builder (the runtime depends on no validation library) ──────────────────────────────────

type Field =
  | { readonly type: 'string'; readonly min?: number; readonly max: number; readonly description: string }
  | { readonly type: 'integer'; readonly min: number; readonly max: number; readonly description: string }
  | { readonly type: 'boolean'; readonly description: string }
  | { readonly type: 'strings'; readonly maxItems: number; readonly maxLength: number; readonly description: string };

type FieldValue<F extends Field> = F extends { type: 'string' }
  ? string
  : F extends { type: 'integer' }
    ? number
    : F extends { type: 'boolean' }
      ? boolean
      : readonly string[];

export type ObjectOf<R extends Record<string, Field>, Q extends keyof R> = { readonly [K in Q]: FieldValue<R[K]> } & {
  readonly [K in Exclude<keyof R, Q>]?: FieldValue<R[K]>;
};

function check(field: Field, value: unknown): string | null {
  switch (field.type) {
    case 'string':
      return typeof value === 'string' && value.trim().length >= (field.min ?? 1) && value.length <= field.max
        ? null
        : `${String(field.min ?? 1)} to ${String(field.max)} characters`;
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value) && value >= field.min && value <= field.max
        ? null
        : `an integer from ${String(field.min)} to ${String(field.max)}`;
    case 'boolean':
      return typeof value === 'boolean' ? null : 'true or false';
    case 'strings':
      return Array.isArray(value) &&
        value.length <= field.maxItems &&
        value.every((item) => typeof item === 'string' && item !== '' && item.length <= field.maxLength)
        ? null
        : `at most ${String(field.maxItems)} strings`;
  }
}

/** A Standard Schema and the JSON Schema the model sees, for a flat object of `fields` (`required` named). */
export function objectInput<R extends Record<string, Field>, Q extends keyof R & string>(
  fields: R,
  required: readonly Q[],
): { readonly schema: StandardSchemaV1<ObjectOf<R, Q>>; readonly json: JsonSchema } {
  const schema: StandardSchemaV1<ObjectOf<R, Q>> = {
    '~standard': {
      version: 1,
      vendor: SCHEMA_VENDOR,
      validate(value: unknown): StandardResult<ObjectOf<R, Q>> {
        if (typeof value !== 'object' || value === null || Array.isArray(value)) {
          return { issues: [{ message: 'expected an object' }] };
        }
        const record = value as Readonly<Record<string, unknown>>;
        for (const key of Object.keys(record)) {
          if (!(key in fields)) return { issues: [{ message: `unknown field ${key}` }] };
        }
        for (const [key, field] of Object.entries(fields)) {
          const present = record[key] !== undefined;
          if (!present) {
            if ((required as readonly string[]).includes(key))
              return { issues: [{ message: `${key} is required`, path: [key] }] };
            continue;
          }
          const problem = check(field, record[key]);
          if (problem !== null) return { issues: [{ message: `${key}: ${problem}`, path: [key] }] };
        }
        return { value: record as ObjectOf<R, Q> };
      },
    },
  };
  const properties: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(fields)) {
    properties[key] =
      field.type === 'string'
        ? { type: 'string', minLength: field.min ?? 1, maxLength: field.max, description: field.description }
        : field.type === 'integer'
          ? { type: 'integer', minimum: field.min, maximum: field.max, description: field.description }
          : field.type === 'boolean'
            ? { type: 'boolean', description: field.description }
            : {
                type: 'array',
                items: { type: 'string', minLength: 1, maxLength: field.maxLength },
                maxItems: field.maxItems,
                description: field.description,
              };
  }
  return {
    schema,
    json: { type: 'object', properties, required: [...required], additionalProperties: false },
  };
}
