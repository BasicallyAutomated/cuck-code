/**
 * A minimal valid value for a JSON Schema (the hang hunter's request bodies, queries and tool inputs): required
 * properties only, the first enum value or union member, the smallest length, count and number the schema allows,
 * a plausible string for a format. It aims at "passes validation"; a value a handler then refuses (a 404 for an id
 * nothing has) still runs the handler, which is all the hunter needs.
 */
import * as z from 'zod';

export type JsonSchema = Readonly<Record<string, unknown>>;

/** Ids the hunter's seed made, by what they name; a uuid nothing has otherwise. */
export const NOTHING_UUID = '00000000-0000-4000-8000-000000000000';

const STRING_CANDIDATES = [
  'x',
  'a',
  'abc',
  'main',
  'notes.md',
  'src/x.ts',
  'abc-def',
  'a1',
  '1',
  'x@example.com',
  'https://example.com',
  NOTHING_UUID,
];

const isSchema = (value: unknown): value is JsonSchema => typeof value === 'object' && value !== null;

function resolve(schema: JsonSchema, root: JsonSchema): JsonSchema {
  const ref = schema['$ref'];
  if (typeof ref !== 'string' || !ref.startsWith('#/')) return schema;
  let at: unknown = root;
  for (const part of ref.slice(2).split('/')) at = isSchema(at) ? at[part] : undefined;
  return isSchema(at) ? resolve(at, root) : {};
}

function stringFor(schema: JsonSchema, uuid: string): string {
  switch (schema['format']) {
    case 'uuid':
      return uuid;
    case 'email':
      return 'x@example.com';
    case 'date-time':
      return new Date().toISOString();
    case 'date':
      return '2026-01-01';
    case 'uri':
    case 'url':
      return 'https://example.com';
    default:
      break;
  }
  const min = typeof schema['minLength'] === 'number' ? schema['minLength'] : 1;
  const max = typeof schema['maxLength'] === 'number' ? schema['maxLength'] : Number.POSITIVE_INFINITY;
  const pattern = typeof schema['pattern'] === 'string' ? safeRegExp(schema['pattern']) : null;
  for (const candidate of STRING_CANDIDATES) {
    if (candidate.length < min || candidate.length > max) continue;
    if (pattern === null || pattern.test(candidate)) return candidate;
  }
  return 'x'.repeat(Math.max(1, Math.min(min, 64)));
}

function safeRegExp(source: string): RegExp | null {
  try {
    return new RegExp(source, 'u');
  } catch {
    return null;
  }
}

function numberFor(schema: JsonSchema, integer: boolean): number {
  const min =
    typeof schema['minimum'] === 'number'
      ? schema['minimum']
      : typeof schema['exclusiveMinimum'] === 'number'
        ? schema['exclusiveMinimum'] + (integer ? 1 : 0.5)
        : 1;
  const max =
    typeof schema['maximum'] === 'number'
      ? schema['maximum']
      : typeof schema['exclusiveMaximum'] === 'number'
        ? schema['exclusiveMaximum'] - (integer ? 1 : 0.5)
        : Number.POSITIVE_INFINITY;
  const value = Math.min(Math.max(min, 1), max);
  return integer ? Math.ceil(value) : value;
}

/** A minimal value of `schema` (`root` resolves `$ref`s; `uuid` is what a uuid-shaped string gets). */
export function sampleOf(schema: JsonSchema, root: JsonSchema = schema, uuid = NOTHING_UUID, depth = 0): unknown {
  const at = resolve(schema, root);
  if (depth > 12) return null;
  if ('const' in at) return at['const'];
  if ('default' in at && at['default'] !== undefined) return at['default'];
  const options: unknown = at['anyOf'] ?? at['oneOf'];
  if (Array.isArray(options)) {
    const each: readonly unknown[] = options;
    const picked: unknown = each.filter(isSchema).find((option) => resolve(option, root)['type'] !== 'null') ?? each[0];
    return isSchema(picked) ? sampleOf(picked, root, uuid, depth + 1) : null;
  }
  if (Array.isArray(at['allOf'])) {
    const merged: Record<string, unknown> = {};
    for (const part of at['allOf'].filter(isSchema)) {
      const value = sampleOf(part, root, uuid, depth + 1);
      if (isSchema(value) && !Array.isArray(value)) Object.assign(merged, value);
    }
    return merged;
  }
  const enumerated: unknown = at['enum'];
  if (Array.isArray(enumerated)) return (enumerated as readonly unknown[])[0];
  const typed: unknown = at['type'];
  const types: readonly unknown[] = Array.isArray(typed) ? typed : [typed];
  const type: unknown = types.find((each) => each !== 'null') ?? types[0];
  switch (type) {
    case 'object': {
      const out: Record<string, unknown> = {};
      const properties = isSchema(at['properties']) ? at['properties'] : {};
      const required = Array.isArray(at['required']) ? (at['required'] as string[]) : [];
      for (const name of required) {
        const property = properties[name];
        out[name] = isSchema(property) ? sampleOf(property, root, uuid, depth + 1) : 'x';
      }
      return out;
    }
    case 'array': {
      const min = typeof at['minItems'] === 'number' ? at['minItems'] : 0;
      const prefix = Array.isArray(at['prefixItems']) ? at['prefixItems'].filter(isSchema) : [];
      const items = isSchema(at['items']) ? at['items'] : {};
      const out: unknown[] = prefix.map((each) => sampleOf(each, root, uuid, depth + 1));
      while (out.length < min) out.push(sampleOf(items, root, uuid, depth + 1));
      return out;
    }
    case 'string':
      return stringFor(at, uuid);
    case 'integer':
      return numberFor(at, true);
    case 'number':
      return numberFor(at, false);
    case 'boolean':
      return false;
    case 'null':
      return null;
    default:
      if (isSchema(at['properties'])) return sampleOf({ ...at, type: 'object' }, root, uuid, depth + 1);
      return {};
  }
}

/** A zod schema's JSON Schema of its INPUT (what a request carries), or an empty one when it cannot be drawn. */
export function jsonSchemaOf(schema: z.ZodType): JsonSchema {
  try {
    return z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' });
  } catch {
    return {};
  }
}

/** A minimal value a zod schema ACCEPTS: the JSON Schema's sample when it parses, else the closest it can find. */
export function sampleFor(schema: z.ZodType, uuid = NOTHING_UUID): unknown {
  const json = jsonSchemaOf(schema);
  const first = sampleOf(json, json, uuid);
  if (schema.safeParse(first).success) return first;
  for (const fallback of [{}, [], 'x', 1, true]) if (schema.safeParse(fallback).success) return fallback;
  return first;
}
